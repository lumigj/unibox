import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AttachmentMeta, MessageDTO, TagDTO } from '@unibox/shared';
import { emailAdapter, normalizeEmailSubject } from '../channels/emailAdapter.js';
import { telegramAdapter } from '../channels/telegramAdapter.js';
import { whatsappAdapter } from '../channels/whatsappAdapter.js';
import { metaSocialAdapter } from '../channels/metaSocialAdapter.js';
import { lineAdapter } from '../channels/lineAdapter.js';
import {
  buildEmailCredentials,
  getDecryptedSecret,
  makeEmailThreadKey,
  resolveOrCreateContact,
  type ChannelAccountDbRow
} from '../services/syncService.js';
import {
  createSignedAttachmentUrl,
  downloadAttachmentBuffer,
  enrichMessagesWithSignedUrls,
  enrichSingleMessageSignedUrls
} from '../services/storageService.js';
import { getOrCreateWorkspaceSettings } from '../services/automationService.js';
import { wsHub } from '../wsHub.js';

const attachmentInputSchema = z.object({
  filename: z.string().min(1).max(200),
  contentType: z.string().min(1).max(120),
  size: z.number().int().min(0),
  storagePath: z.string().min(1).max(400),
  url: z.string().optional()
});

const replySchema = z.object({
  bodyText: z.string().trim().max(20000).optional().default(''),
  isInternal: z.boolean().optional().default(false),
  mentionedUserIds: z.array(z.string().uuid()).max(20).optional().default([]),
  cc: z.array(z.string().trim().email()).max(20).optional().default([]),
  bcc: z.array(z.string().trim().email()).max(20).optional().default([]),
  attachments: z.array(attachmentInputSchema).max(5).optional().default([])
});

const composeEmailSchema = z.object({
  channelAccountId: z.string().uuid('请选择发件邮箱渠道'),
  to: z.string().trim().email('请输入有效收件人邮箱'),
  cc: z.array(z.string().trim().email()).max(20).optional().default([]),
  bcc: z.array(z.string().trim().email()).max(20).optional().default([]),
  subject: z.string().trim().min(1, '请输入邮件主题').max(300),
  bodyText: z.string().trim().min(1, '请输入邮件正文').max(20000),
  attachments: z.array(attachmentInputSchema).max(5).optional().default([])
});

const patchConvSchema = z.object({
  status: z.enum(['open', 'snoozed', 'closed']).optional(),
  snoozed_until: z.string().datetime().nullable().optional(),
  assignee_id: z.string().uuid().nullable().optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  ai_enabled: z.boolean().optional()
});

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

const CONV_SELECT = `
  id, workspace_id, channel_account_id, contact_id, channel_type, subject, status,
  priority, assignee_id, snoozed_until, first_inbound_at, first_response_at, sla_breached_at,
  closed_at, ai_enabled, unread_count, last_message_preview, last_message_at, created_at,
  assignee:profiles!conversations_assignee_id_fkey(id, email, full_name),
  contact:contacts(id, workspace_id, display_name, email, phone, company, notes, custom_fields, created_at),
  channel_account:channel_accounts(id, display_name, account_address, channel_type, provider_preset)
`;

export async function registerConversationRoutes(app: FastifyInstance) {
  app.get<{
    Params: { wsId: string };
    Querystring: {
      accountId?: string;
      channelType?: string;
      q?: string;
      status?: string;
      assignee?: string;
      tagId?: string;
      priority?: string;
    };
  }>('/api/workspaces/:wsId/conversations', async (req, reply) => {
    const { wsId } = req.params;
    const { accountId, channelType, q, status, assignee, tagId, priority } = req.query;

    let tagConvIds: string[] | null = null;
    if (tagId && tagId !== 'all') {
      const { data: tagRows } = await req.supabase!
        .from('conversation_tags')
        .select('conversation_id')
        .eq('workspace_id', wsId)
        .eq('tag_id', tagId);
      tagConvIds = (tagRows || []).map((r) => String(r.conversation_id));
      if (tagConvIds.length === 0) return { conversations: [] };
    }

    let query = req.supabase!
      .from('conversations')
      .select(CONV_SELECT)
      .eq('workspace_id', wsId)
      .order('last_message_at', { ascending: false })
      .limit(150);

    if (accountId && accountId !== 'all') query = query.eq('channel_account_id', accountId);
    if (channelType && channelType !== 'all') query = query.eq('channel_type', channelType);
    if (status && status !== 'all') query = query.eq('status', status);
    if (priority && priority !== 'all') query = query.eq('priority', priority);
    if (assignee === 'me') {
      query = query.eq('assignee_id', req.authUser!.id);
    } else if (assignee === 'unassigned') {
      query = query.is('assignee_id', null);
    } else if (assignee && assignee !== 'all') {
      query = query.eq('assignee_id', assignee);
    }
    if (tagConvIds) {
      query = query.in('id', tagConvIds);
    }

    const { data, error } = await query;
    if (error) return reply.code(500).send({ error: error.message });

    const convIds = (data || []).map((r) => String(r.id));
    const tagsByConv = new Map<string, TagDTO[]>();
    if (convIds.length > 0) {
      const { data: ctRows } = await req.supabase!
        .from('conversation_tags')
        .select('conversation_id, tag:tags(id, workspace_id, name, color, created_at)')
        .in('conversation_id', convIds);

      for (const row of ctRows || []) {
        const cid = String(row.conversation_id);
        const t = Array.isArray(row.tag) ? row.tag[0] : row.tag;
        if (!t) continue;
        const arr = tagsByConv.get(cid) || [];
        arr.push(t as TagDTO);
        tagsByConv.set(cid, arr);
      }
    }

    let list = (data || []).map((row) => ({
      ...row,
      assignee: Array.isArray(row.assignee) ? row.assignee[0] || null : row.assignee || null,
      contact: Array.isArray(row.contact) ? row.contact[0] : row.contact,
      channel_account: Array.isArray(row.channel_account) ? row.channel_account[0] : row.channel_account,
      tags: tagsByConv.get(String(row.id)) || []
    }));

    if (q && q.trim()) {
      const needle = q.trim().toLowerCase();
      list = list.filter((c) => {
        const hay = [
          c.subject,
          c.last_message_preview,
          c.contact?.display_name,
          c.contact?.email,
          c.contact?.phone,
          c.contact?.company,
          c.channel_account?.display_name,
          c.channel_account?.account_address,
          ...(c.tags || []).map((t) => t.name)
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(needle);
      });
    }

    return { conversations: list };
  });

  // Export conversations CSV
  app.get<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/conversations/export.csv',
    async (req, reply) => {
      const { wsId } = req.params;
      const { data, error } = await req.supabase!
        .from('conversations')
        .select(CONV_SELECT)
        .eq('workspace_id', wsId)
        .order('last_message_at', { ascending: false })
        .limit(1000);
      if (error) return reply.code(500).send({ error: error.message });

      const headers = [
        'Conversation ID',
        'Channel',
        'Account',
        'Contact Name',
        'Contact Email',
        'Contact Phone',
        'Status',
        'Priority',
        'Assignee',
        'Subject',
        'Last Message Preview',
        'First Inbound At',
        'First Response At',
        'SLA Breached At',
        'Last Message At'
      ];
      const rows = (data || []).map((r) => {
        const contact = Array.isArray(r.contact) ? r.contact[0] : r.contact;
        const acc = Array.isArray(r.channel_account) ? r.channel_account[0] : r.channel_account;
        const asg = Array.isArray(r.assignee) ? r.assignee[0] : r.assignee;
        return [
          r.id,
          r.channel_type,
          acc?.display_name || '',
          contact?.display_name || '',
          contact?.email || '',
          contact?.phone || '',
          r.status,
          r.priority,
          asg?.full_name || asg?.email || '',
          r.subject || '',
          r.last_message_preview || '',
          r.first_inbound_at || '',
          r.first_response_at || '',
          r.sla_breached_at || '',
          r.last_message_at || ''
        ]
          .map(csvEscape)
          .join(',');
      });

      const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="unibox-conversations.csv"')
        .send(csv);
    }
  );

  // Compose brand-new outbound email
  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/conversations/compose-email',
    async (req, reply) => {
      const parsed = composeEmailSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const { wsId } = req.params;
      const d = parsed.data;

      const { data: account, error: aErr } = await req.supabase!
        .from('channel_accounts')
        .select('*')
        .eq('workspace_id', wsId)
        .eq('id', d.channelAccountId)
        .eq('channel_type', 'email')
        .single();

      if (aErr || !account) {
        return reply.code(404).send({ error: '未找到有效的发件邮箱渠道' });
      }

      const accRow = account as ChannelAccountDbRow;
      const settings = await getOrCreateWorkspaceSettings(req.supabase!, wsId);
      const signature = String(accRow.config_public?.emailSignature || settings.email_signature || '').trim();
      const finalBodyText = signature ? `${d.bodyText}\n\n--\n${signature}` : d.bodyText;

      const safeAttachments = d.attachments.filter((a) => a.storagePath.startsWith(`${wsId}/`));
      const emailAttachments: Array<{ filename: string; contentType: string; content: Buffer }> = [];
      for (const att of safeAttachments) {
        const buf = await downloadAttachmentBuffer(req.supabase!, att.storagePath);
        emailAttachments.push({ filename: att.filename, contentType: att.contentType, content: buf });
      }

      const creds = buildEmailCredentials(accRow);
      let sent: { externalMessageId: string; sentAt: string };
      try {
        sent = await emailAdapter.sendOutbound(creds, {
          toAddress: d.to,
          cc: d.cc,
          bcc: d.bcc,
          subject: d.subject,
          bodyText: finalBodyText,
          isNewEmail: true,
          attachments: emailAttachments
        });
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : '邮件发送失败' });
      }

      const contactId = await resolveOrCreateContact({
        supabase: req.supabase!,
        workspaceId: wsId,
        channelType: 'email',
        externalId: d.to,
        handle: d.to,
        displayName: d.to.split('@')[0],
        email: d.to
      });

      const normSubj = normalizeEmailSubject(d.subject);
      const threadKey = makeEmailThreadKey(d.to, normSubj);
      const preview = finalBodyText.replace(/\s+/g, ' ').slice(0, 160);

      const { data: existingConv } = await req.supabase!
        .from('conversations')
        .select('id')
        .eq('workspace_id', wsId)
        .eq('channel_account_id', accRow.id)
        .eq('external_thread_key', threadKey)
        .maybeSingle();

      let convId = existingConv?.id as string | undefined;
      if (!convId) {
        const { data: createdConv, error: cErr } = await req.supabase!
          .from('conversations')
          .insert({
            workspace_id: wsId,
            channel_account_id: accRow.id,
            contact_id: contactId,
            channel_type: 'email',
            subject: normSubj,
            external_thread_key: threadKey,
            status: 'open',
            assignee_id: req.authUser!.id,
            unread_count: 0,
            last_message_preview: preview,
            last_message_at: sent.sentAt
          })
          .select('id')
          .single();
        if (cErr || !createdConv) return reply.code(500).send({ error: cErr?.message || '创建会话失败' });
        convId = createdConv.id as string;
      } else {
        await req.supabase!
          .from('conversations')
          .update({
            last_message_preview: preview,
            last_message_at: sent.sentAt,
            status: 'open',
            updated_at: new Date().toISOString()
          })
          .eq('id', convId);
      }

      const storedMetas: AttachmentMeta[] = safeAttachments.map((a) => ({
        filename: a.filename,
        contentType: a.contentType,
        size: a.size,
        storagePath: a.storagePath
      }));

      const { data: savedMsg } = await req.supabase!
        .from('messages')
        .insert({
          workspace_id: wsId,
          channel_account_id: accRow.id,
          conversation_id: convId,
          direction: 'outbound',
          is_internal: false,
          sender_user_id: req.authUser!.id,
          sender_name: accRow.display_name || req.authUser!.fullName,
          sender_address: accRow.account_address,
          recipient_address: d.to,
          cc_addresses: d.cc,
          bcc_addresses: d.bcc,
          external_message_id: sent.externalMessageId,
          subject: d.subject,
          body_text: finalBodyText,
          attachments: storedMetas,
          delivery_status: 'sent',
          sent_at: sent.sentAt
        })
        .select('*')
        .single();

      const enrichedMsg = savedMsg
        ? await enrichSingleMessageSignedUrls(req.supabase!, savedMsg as MessageDTO)
        : null;

      wsHub.broadcast(wsId, { type: 'conversation:updated', workspaceId: wsId, conversationId: convId });
      if (enrichedMsg) {
        wsHub.broadcast(wsId, {
          type: 'message:created',
          workspaceId: wsId,
          conversationId: convId,
          message: enrichedMsg
        });
      }

      return reply.code(201).send({ conversationId: convId, message: enrichedMsg });
    }
  );

  // Get messages + cross-channel contact context + tags + tasks
  app.get<{ Params: { wsId: string; convId: string } }>(
    '/api/workspaces/:wsId/conversations/:convId/messages',
    async (req, reply) => {
      const { wsId, convId } = req.params;

      const [{ data: conv, error: cErr }, { data: messages, error: mErr }, { data: convTags }] =
        await Promise.all([
          req.supabase!
            .from('conversations')
            .select(CONV_SELECT)
            .eq('workspace_id', wsId)
            .eq('id', convId)
            .single(),
          req.supabase!
            .from('messages')
            .select('*')
            .eq('workspace_id', wsId)
            .eq('conversation_id', convId)
            .order('sent_at', { ascending: true })
            .limit(400),
          req.supabase!
            .from('conversation_tags')
            .select('tag:tags(id, workspace_id, name, color, created_at)')
            .eq('conversation_id', convId)
        ]);

      if (cErr || !conv) return reply.code(404).send({ error: '会话不存在' });
      if (mErr) return reply.code(500).send({ error: mErr.message });

      const contactId = String(conv.contact_id);
      const [{ data: identities }, { data: contactTags }, { data: relatedConvs }, { data: contactTasks }] =
        await Promise.all([
          req.supabase!
            .from('contact_identities')
            .select('id, contact_id, channel_type, external_id, handle, created_at')
            .eq('contact_id', contactId),
          req.supabase!
            .from('contact_tags')
            .select('tag:tags(id, workspace_id, name, color, created_at)')
            .eq('contact_id', contactId),
          req.supabase!
            .from('conversations')
            .select('id, channel_type, subject, status, last_message_preview, last_message_at')
            .eq('workspace_id', wsId)
            .eq('contact_id', contactId)
            .neq('id', convId)
            .order('last_message_at', { ascending: false })
            .limit(10),
          req.supabase!
            .from('tasks')
            .select('id, workspace_id, conversation_id, contact_id, assignee_id, created_by, title, description, priority, status, due_at, completed_at, created_at, updated_at')
            .eq('workspace_id', wsId)
            .or(`conversation_id.eq.${convId},contact_id.eq.${contactId}`)
            .order('status', { ascending: true })
            .order('due_at', { ascending: true, nullsFirst: false })
            .limit(20)
        ]);

      if (Number(conv.unread_count || 0) > 0) {
        await req.supabase!.from('conversations').update({ unread_count: 0 }).eq('id', convId);
      }

      const signedMessages = await enrichMessagesWithSignedUrls(
        req.supabase!,
        (messages || []) as MessageDTO[]
      );

      const contactObj = Array.isArray(conv.contact) ? conv.contact[0] : conv.contact;
      const cTags = (contactTags || [])
        .map((r) => (Array.isArray(r.tag) ? r.tag[0] : r.tag))
        .filter(Boolean) as TagDTO[];
      const vTags = (convTags || [])
        .map((r) => (Array.isArray(r.tag) ? r.tag[0] : r.tag))
        .filter(Boolean) as TagDTO[];

      return {
        conversation: {
          ...conv,
          unread_count: 0,
          assignee: Array.isArray(conv.assignee) ? conv.assignee[0] || null : conv.assignee || null,
          contact: contactObj
            ? {
                ...contactObj,
                identities: identities || [],
                tags: cTags
              }
            : undefined,
          channel_account: Array.isArray(conv.channel_account)
            ? conv.channel_account[0]
            : conv.channel_account,
          tags: vTags
        },
        messages: signedMessages,
        relatedConversations: relatedConvs || [],
        tasks: contactTasks || []
      };
    }
  );

  // Unified Reply / Internal Note Dispatcher (supports attachments, CC/BCC, signature, @mentions, SLA tracking)
  app.post<{ Params: { wsId: string; convId: string } }>(
    '/api/workspaces/:wsId/conversations/:convId/reply',
    async (req, reply) => {
      const parsed = replySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const d = parsed.data;
      if (!d.bodyText && d.attachments.length === 0) {
        return reply.code(400).send({ error: '请输入内容或添加附件' });
      }
      const { wsId, convId } = req.params;

      const { data: conv, error: cErr } = await req.supabase!
        .from('conversations')
        .select('id, workspace_id, channel_account_id, contact_id, channel_type, subject, external_thread_key, first_response_at')
        .eq('workspace_id', wsId)
        .eq('id', convId)
        .single();

      if (cErr || !conv) return reply.code(404).send({ error: '会话不存在' });

      const safeAttachments = d.attachments.filter((a) => a.storagePath.startsWith(`${wsId}/`));
      const storedMetas: AttachmentMeta[] = safeAttachments.map((a) => ({
        filename: a.filename,
        contentType: a.contentType,
        size: a.size,
        storagePath: a.storagePath
      }));

      // INTERNAL NOTE branch (never dispatched to external customer channel!)
      if (d.isInternal) {
        const nowIso = new Date().toISOString();
        const { data: savedNote, error: nErr } = await req.supabase!
          .from('messages')
          .insert({
            workspace_id: wsId,
            channel_account_id: conv.channel_account_id,
            conversation_id: convId,
            direction: 'outbound',
            is_internal: true,
            mentioned_user_ids: d.mentionedUserIds,
            sender_user_id: req.authUser!.id,
            sender_name: req.authUser!.fullName || req.authUser!.email,
            sender_address: req.authUser!.email,
            recipient_address: 'internal_note',
            external_message_id: `note:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
            subject: '',
            body_text: d.bodyText || `[内部附件] ${safeAttachments[0]?.filename || ''}`,
            attachments: storedMetas,
            delivery_status: 'delivered',
            sent_at: nowIso
          })
          .select('*')
          .single();

        if (nErr || !savedNote) {
          return reply.code(500).send({ error: nErr?.message || '保存内部备注失败' });
        }

        const enriched = await enrichSingleMessageSignedUrls(req.supabase!, savedNote as MessageDTO);
        wsHub.broadcast(wsId, {
          type: 'message:created',
          workspaceId: wsId,
          conversationId: convId,
          message: enriched
        });
        return reply.code(201).send({ message: enriched });
      }

      // EXTERNAL CUSTOMER REPLY branch
      const [{ data: account, error: aErr }, { data: contact }, { data: identity }, { data: lastMsgs }] =
        await Promise.all([
          req.supabase!.from('channel_accounts').select('*').eq('id', conv.channel_account_id).single(),
          req.supabase!.from('contacts').select('email, phone, display_name').eq('id', conv.contact_id).single(),
          req.supabase!
            .from('contact_identities')
            .select('external_id, handle')
            .eq('contact_id', conv.contact_id)
            .eq('channel_type', conv.channel_type)
            .maybeSingle(),
          req.supabase!
            .from('messages')
            .select('external_message_id, references_header, subject')
            .eq('conversation_id', convId)
            .eq('is_internal', false)
            .order('sent_at', { ascending: false })
            .limit(1)
        ]);

      if (aErr || !account) {
        return reply.code(404).send({ error: '关联渠道账号不存在或已解绑' });
      }

      const accRow = account as ChannelAccountDbRow;
      const latest = lastMsgs?.[0];
      let sent: { externalMessageId: string; sentAt: string };
      let recipientAddress = identity?.handle || contact?.email || contact?.phone || '';
      let replySubject = '';
      let inReplyTo: string | null = null;
      let referencesHeader: string | null = null;
      let outboundBodyText = d.bodyText;

      try {
        if (accRow.channel_type === 'email') {
          const recipientEmail = (contact?.email as string | undefined) || identity?.external_id;
          if (!recipientEmail) {
            return reply.code(400).send({ error: '该联系人缺少邮箱地址，无法发信' });
          }
          recipientAddress = recipientEmail;
          const settings = await getOrCreateWorkspaceSettings(req.supabase!, wsId);
          const signature = String(accRow.config_public?.emailSignature || settings.email_signature || '').trim();
          if (signature) {
            outboundBodyText = outboundBodyText
              ? `${outboundBodyText}\n\n--\n${signature}`
              : `--\n${signature}`;
          }

          const emailAttachments: Array<{ filename: string; contentType: string; content: Buffer }> = [];
          for (const att of safeAttachments) {
            const buf = await downloadAttachmentBuffer(req.supabase!, att.storagePath);
            emailAttachments.push({ filename: att.filename, contentType: att.contentType, content: buf });
          }

          const creds = buildEmailCredentials(accRow);
          inReplyTo = (latest?.external_message_id as string | undefined) || null;
          referencesHeader = latest?.references_header
            ? `${latest.references_header} ${inReplyTo || ''}`.trim()
            : inReplyTo;

          sent = await emailAdapter.sendOutbound(creds, {
            toAddress: recipientEmail,
            cc: d.cc,
            bcc: d.bcc,
            subject: (conv.subject as string) || (latest?.subject as string) || '(No Subject)',
            bodyText: outboundBodyText || '(见附件)',
            inReplyTo,
            referencesHeader,
            attachments: emailAttachments
          });
          replySubject = /^re\s*[:：]/i.test(String(conv.subject || ''))
            ? String(conv.subject)
            : `Re: ${conv.subject || '(No Subject)'}`;
        } else if (accRow.channel_type === 'telegram') {
          const chatId =
            identity?.external_id || String(conv.external_thread_key || '').replace(/^tg:/, '');
          if (!chatId) return reply.code(400).send({ error: '缺少 Telegram chat_id' });
          const { botToken } = getDecryptedSecret<{ botToken: string }>(accRow);

          if (safeAttachments.length > 0) {
            let lastSent: { externalMessageId: string; sentAt: string } | null = null;
            for (let i = 0; i < safeAttachments.length; i++) {
              const att = safeAttachments[i];
              const buf = await downloadAttachmentBuffer(req.supabase!, att.storagePath);
              lastSent = await telegramAdapter.sendOutboundAttachment(
                botToken,
                chatId,
                i === 0 ? outboundBodyText : '',
                { filename: att.filename, contentType: att.contentType, buffer: buf }
              );
            }
            sent = lastSent!;
          } else {
            sent = await telegramAdapter.sendOutbound(botToken, chatId, outboundBodyText);
          }
          recipientAddress = identity?.handle || `tg:${chatId}`;
        } else if (accRow.channel_type === 'whatsapp') {
          const waId =
            identity?.external_id || String(conv.external_thread_key || '').replace(/^wa:/, '');
          if (!waId) return reply.code(400).send({ error: '缺少 WhatsApp 客户号码' });
          const { accessToken } = getDecryptedSecret<{ accessToken: string }>(accRow);
          const phoneNumberId = String(accRow.config_public?.phoneNumberId || '');
          sent = await whatsappAdapter.sendOutbound(
            phoneNumberId,
            accessToken,
            waId,
            outboundBodyText || `[附件] ${safeAttachments[0]?.filename || ''}`
          );
          recipientAddress = identity?.handle || waId;
        } else if (accRow.channel_type === 'messenger' || accRow.channel_type === 'instagram') {
          const psid =
            identity?.external_id ||
            String(conv.external_thread_key || '').replace(/^(?:fb|ig):/, '');
          if (!psid) return reply.code(400).send({ error: '缺少 Meta 接收人 ID' });
          const { accessToken } = getDecryptedSecret<{ accessToken: string }>(accRow);
          sent = await metaSocialAdapter.sendOutbound(
            accessToken,
            psid,
            outboundBodyText || `[附件] ${safeAttachments[0]?.filename || ''}`
          );
          recipientAddress = identity?.handle || psid;
        } else if (accRow.channel_type === 'line') {
          const lineId =
            identity?.external_id || String(conv.external_thread_key || '').replace(/^line:/, '');
          if (!lineId) return reply.code(400).send({ error: '缺少 LINE 接收人 ID' });
          const { channelAccessToken } = getDecryptedSecret<{ channelAccessToken: string }>(accRow);
          let imageUrl: string | undefined;
          const imgAtt = safeAttachments.find((a) => a.contentType.startsWith('image/'));
          if (imgAtt) {
            imageUrl = (await createSignedAttachmentUrl(req.supabase!, imgAtt.storagePath, 3600)) || undefined;
          }
          sent = await lineAdapter.sendOutbound(channelAccessToken, lineId, outboundBodyText, imageUrl);
          recipientAddress = identity?.handle || lineId;
        } else {
          // webchat
          sent = {
            externalMessageId: `wc_out:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
            sentAt: new Date().toISOString()
          };
          recipientAddress = identity?.handle || 'website_visitor';
        }
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : '发送失败'
        });
      }

      const displayBody =
        outboundBodyText || (safeAttachments.length > 0 ? `[附件] ${safeAttachments[0].filename}` : '');

      const { data: savedMsg, error: insErr } = await req.supabase!
        .from('messages')
        .insert({
          workspace_id: wsId,
          channel_account_id: accRow.id,
          conversation_id: convId,
          direction: 'outbound',
          is_internal: false,
          sender_user_id: req.authUser!.id,
          sender_name: req.authUser!.fullName || accRow.display_name,
          sender_address: accRow.account_address,
          recipient_address: recipientAddress,
          cc_addresses: d.cc,
          bcc_addresses: d.bcc,
          external_message_id: sent.externalMessageId,
          in_reply_to: inReplyTo,
          references_header: referencesHeader,
          subject: replySubject,
          body_text: displayBody,
          attachments: storedMetas,
          delivery_status: 'sent',
          sent_at: sent.sentAt
        })
        .select('*')
        .single();

      if (insErr || !savedMsg) {
        return reply.code(500).send({ error: insErr?.message || '消息已发出，但入库失败' });
      }

      const enriched = await enrichSingleMessageSignedUrls(req.supabase!, savedMsg as MessageDTO);
      const preview = displayBody.replace(/\s+/g, ' ').slice(0, 160);
      const convPatch: Record<string, unknown> = {
        last_message_preview: preview,
        last_message_at: sent.sentAt,
        unread_count: 0,
        updated_at: new Date().toISOString()
      };
      if (!conv.first_response_at) {
        convPatch.first_response_at = sent.sentAt;
      }

      await req.supabase!.from('conversations').update(convPatch).eq('id', convId);

      wsHub.broadcast(wsId, {
        type: 'message:created',
        workspaceId: wsId,
        conversationId: convId,
        message: enriched
      });
      wsHub.broadcast(wsId, {
        type: 'conversation:updated',
        workspaceId: wsId,
        conversationId: convId
      });

      return reply.code(201).send({ message: enriched });
    }
  );

  // Update conversation status / snooze / assignee / priority / ai_enabled
  app.patch<{ Params: { wsId: string; convId: string } }>(
    '/api/workspaces/:wsId/conversations/:convId',
    async (req, reply) => {
      const parsed = patchConvSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: '参数无效' });
      const d = parsed.data;
      const patch: Record<string, unknown> = {
        ...d,
        updated_at: new Date().toISOString()
      };
      if (d.status === 'closed') {
        patch.closed_at = new Date().toISOString();
        patch.snoozed_until = null;
      } else if (d.status === 'open') {
        patch.closed_at = null;
        patch.snoozed_until = null;
      }

      const { data, error } = await req.supabase!
        .from('conversations')
        .update(patch)
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.convId)
        .select(CONV_SELECT)
        .single();

      if (error || !data) return reply.code(400).send({ error: error?.message || '更新失败' });

      wsHub.broadcast(req.params.wsId, {
        type: 'conversation:updated',
        workspaceId: req.params.wsId,
        conversationId: req.params.convId
      });

      return {
        conversation: {
          ...data,
          assignee: Array.isArray(data.assignee) ? data.assignee[0] || null : data.assignee || null,
          contact: Array.isArray(data.contact) ? data.contact[0] : data.contact,
          channel_account: Array.isArray(data.channel_account)
            ? data.channel_account[0]
            : data.channel_account
        }
      };
    }
  );

  // Add tag to conversation
  app.post<{ Params: { wsId: string; convId: string } }>(
    '/api/workspaces/:wsId/conversations/:convId/tags',
    async (req, reply) => {
      const schema = z.object({ tagId: z.string().uuid() });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: '请选择标签' });

      const { error } = await req.supabase!.from('conversation_tags').upsert(
        {
          workspace_id: req.params.wsId,
          conversation_id: req.params.convId,
          tag_id: parsed.data.tagId
        },
        { ignoreDuplicates: true }
      );
      if (error) return reply.code(400).send({ error: error.message });
      wsHub.broadcast(req.params.wsId, {
        type: 'conversation:updated',
        workspaceId: req.params.wsId,
        conversationId: req.params.convId
      });
      return { ok: true };
    }
  );

  // Remove tag from conversation
  app.delete<{ Params: { wsId: string; convId: string; tagId: string } }>(
    '/api/workspaces/:wsId/conversations/:convId/tags/:tagId',
    async (req, reply) => {
      const { error } = await req.supabase!
        .from('conversation_tags')
        .delete()
        .eq('workspace_id', req.params.wsId)
        .eq('conversation_id', req.params.convId)
        .eq('tag_id', req.params.tagId);
      if (error) return reply.code(400).send({ error: error.message });
      wsHub.broadcast(req.params.wsId, {
        type: 'conversation:updated',
        workspaceId: req.params.wsId,
        conversationId: req.params.convId
      });
      return { ok: true };
    }
  );
}
