import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MessageDTO } from '@workai/shared';
import { emailAdapter } from '../channels/emailAdapter.js';
import { telegramAdapter } from '../channels/telegramAdapter.js';
import { whatsappAdapter } from '../channels/whatsappAdapter.js';
import { metaSocialAdapter } from '../channels/metaSocialAdapter.js';
import {
  buildEmailCredentials,
  getDecryptedSecret,
  type ChannelAccountDbRow
} from '../services/syncService.js';
import { wsHub } from '../wsHub.js';

const replySchema = z.object({
  bodyText: z.string().trim().min(1, '回复内容不能为空').max(20000)
});

const patchConvSchema = z.object({
  status: z.enum(['open', 'snoozed', 'closed']).optional(),
  ai_enabled: z.boolean().optional()
});

const patchContactSchema = z.object({
  display_name: z.string().trim().min(1).max(120).optional(),
  company: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(60).nullable().optional(),
  notes: z.string().max(4000).optional()
});

export async function registerConversationRoutes(app: FastifyInstance) {
  app.get<{
    Params: { wsId: string };
    Querystring: { accountId?: string; channelType?: string; q?: string; status?: string };
  }>('/api/workspaces/:wsId/conversations', async (req, reply) => {
    const { wsId } = req.params;
    const { accountId, channelType, q, status } = req.query;

    let query = req.supabase!
      .from('conversations')
      .select(
        `
        id, workspace_id, channel_account_id, contact_id, channel_type, subject, status,
        ai_enabled, unread_count, last_message_preview, last_message_at, created_at,
        contact:contacts(id, workspace_id, display_name, email, phone, company, notes, created_at),
        channel_account:channel_accounts(id, display_name, account_address, channel_type, provider_preset)
      `
      )
      .eq('workspace_id', wsId)
      .order('last_message_at', { ascending: false })
      .limit(120);

    if (accountId && accountId !== 'all') {
      query = query.eq('channel_account_id', accountId);
    }
    if (channelType && channelType !== 'all') {
      query = query.eq('channel_type', channelType);
    }
    if (status && status !== 'all') {
      query = query.eq('status', status);
    }

    const { data, error } = await query;
    if (error) return reply.code(500).send({ error: error.message });

    let list = (data || []).map((row) => ({
      ...row,
      contact: Array.isArray(row.contact) ? row.contact[0] : row.contact,
      channel_account: Array.isArray(row.channel_account) ? row.channel_account[0] : row.channel_account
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
          c.channel_account?.account_address
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(needle);
      });
    }

    return { conversations: list };
  });

  app.get<{ Params: { wsId: string; convId: string } }>(
    '/api/workspaces/:wsId/conversations/:convId/messages',
    async (req, reply) => {
      const { wsId, convId } = req.params;

      const [{ data: conv, error: cErr }, { data: messages, error: mErr }] = await Promise.all([
        req.supabase!
          .from('conversations')
          .select(
            `
            id, workspace_id, channel_account_id, contact_id, channel_type, subject, status,
            ai_enabled, unread_count, last_message_preview, last_message_at, created_at,
            contact:contacts(id, workspace_id, display_name, email, phone, company, notes, created_at),
            channel_account:channel_accounts(id, display_name, account_address, channel_type, provider_preset)
          `
          )
          .eq('workspace_id', wsId)
          .eq('id', convId)
          .single(),
        req.supabase!
          .from('messages')
          .select('*')
          .eq('workspace_id', wsId)
          .eq('conversation_id', convId)
          .order('sent_at', { ascending: true })
          .limit(300)
      ]);

      if (cErr || !conv) return reply.code(404).send({ error: '会话不存在' });
      if (mErr) return reply.code(500).send({ error: mErr.message });

      if (Number(conv.unread_count || 0) > 0) {
        await req.supabase!.from('conversations').update({ unread_count: 0 }).eq('id', convId);
      }

      return {
        conversation: {
          ...conv,
          unread_count: 0,
          contact: Array.isArray(conv.contact) ? conv.contact[0] : conv.contact,
          channel_account: Array.isArray(conv.channel_account) ? conv.channel_account[0] : conv.channel_account
        },
        messages: messages || []
      };
    }
  );

  // Unified Multi-Channel Outbound Reply Dispatcher (Email / Telegram / WhatsApp / Messenger / Instagram / WebChat)
  app.post<{ Params: { wsId: string; convId: string } }>(
    '/api/workspaces/:wsId/conversations/:convId/reply',
    async (req, reply) => {
      const parsed = replySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '请输入回复内容' });
      }
      const { wsId, convId } = req.params;

      const { data: conv, error: cErr } = await req.supabase!
        .from('conversations')
        .select('id, workspace_id, channel_account_id, contact_id, channel_type, subject, external_thread_key')
        .eq('workspace_id', wsId)
        .eq('id', convId)
        .single();

      if (cErr || !conv) return reply.code(404).send({ error: '会话不存在' });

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

      try {
        if (accRow.channel_type === 'email') {
          const recipientEmail = (contact?.email as string | undefined) || identity?.external_id;
          if (!recipientEmail) {
            return reply.code(400).send({ error: '该联系人缺少邮箱地址，无法发信' });
          }
          recipientAddress = recipientEmail;
          const creds = buildEmailCredentials(accRow);
          inReplyTo = (latest?.external_message_id as string | undefined) || null;
          referencesHeader = latest?.references_header
            ? `${latest.references_header} ${inReplyTo || ''}`.trim()
            : inReplyTo;

          sent = await emailAdapter.sendOutbound(creds, {
            toAddress: recipientEmail,
            subject: (conv.subject as string) || (latest?.subject as string) || '(No Subject)',
            bodyText: parsed.data.bodyText,
            inReplyTo,
            referencesHeader
          });
          replySubject = /^re\s*[:：]/i.test(String(conv.subject || ''))
            ? String(conv.subject)
            : `Re: ${conv.subject || '(No Subject)'}`;
        } else if (accRow.channel_type === 'telegram') {
          const chatId =
            identity?.external_id || String(conv.external_thread_key || '').replace(/^tg:/, '');
          if (!chatId) return reply.code(400).send({ error: '缺少 Telegram chat_id' });
          const { botToken } = getDecryptedSecret<{ botToken: string }>(accRow);
          sent = await telegramAdapter.sendOutbound(botToken, chatId, parsed.data.bodyText);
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
            parsed.data.bodyText
          );
          recipientAddress = identity?.handle || waId;
        } else if (accRow.channel_type === 'messenger' || accRow.channel_type === 'instagram') {
          const psid =
            identity?.external_id ||
            String(conv.external_thread_key || '').replace(/^(?:fb|ig):/, '');
          if (!psid) return reply.code(400).send({ error: '缺少 Meta 接收人 ID' });
          const { accessToken } = getDecryptedSecret<{ accessToken: string }>(accRow);
          sent = await metaSocialAdapter.sendOutbound(accessToken, psid, parsed.data.bodyText);
          recipientAddress = identity?.handle || psid;
        } else {
          // webchat: store directly; visitor widget reads it in real time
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

      const { data: savedMsg, error: insErr } = await req.supabase!
        .from('messages')
        .insert({
          workspace_id: wsId,
          channel_account_id: accRow.id,
          conversation_id: convId,
          direction: 'outbound',
          sender_name: accRow.display_name || req.authUser!.fullName,
          sender_address: accRow.account_address,
          recipient_address: recipientAddress,
          external_message_id: sent.externalMessageId,
          in_reply_to: inReplyTo,
          references_header: referencesHeader,
          subject: replySubject,
          body_text: parsed.data.bodyText,
          attachments: [],
          delivery_status: 'sent',
          sent_at: sent.sentAt
        })
        .select('*')
        .single();

      if (insErr || !savedMsg) {
        return reply.code(500).send({ error: insErr?.message || '消息已发出，但入库失败' });
      }

      const preview = parsed.data.bodyText.replace(/\s+/g, ' ').slice(0, 160);
      await req.supabase!
        .from('conversations')
        .update({
          last_message_preview: preview,
          last_message_at: sent.sentAt,
          unread_count: 0,
          updated_at: new Date().toISOString()
        })
        .eq('id', convId);

      wsHub.broadcast(wsId, {
        type: 'message:created',
        workspaceId: wsId,
        conversationId: convId,
        message: savedMsg as MessageDTO
      });

      return reply.code(201).send({ message: savedMsg });
    }
  );

  app.patch<{ Params: { wsId: string; convId: string } }>(
    '/api/workspaces/:wsId/conversations/:convId',
    async (req, reply) => {
      const parsed = patchConvSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: '参数无效' });
      const { data, error } = await req.supabase!
        .from('conversations')
        .update({ ...parsed.data, updated_at: new Date().toISOString() })
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.convId)
        .select('*')
        .single();

      if (error || !data) return reply.code(400).send({ error: error?.message || '更新失败' });
      return { conversation: data };
    }
  );

  app.patch<{ Params: { wsId: string; contactId: string } }>(
    '/api/workspaces/:wsId/contacts/:contactId',
    async (req, reply) => {
      const parsed = patchContactSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: '参数无效' });
      const { data, error } = await req.supabase!
        .from('contacts')
        .update({ ...parsed.data, updated_at: new Date().toISOString() })
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.contactId)
        .select('*')
        .single();

      if (error || !data) return reply.code(400).send({ error: error?.message || '保存联系人失败' });
      return { contact: data };
    }
  );
}
