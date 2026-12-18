import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MessageDTO } from '@workai/shared';
import { emailAdapter } from '../channels/emailAdapter.js';
import { buildEmailCredentials, type ChannelAccountDbRow } from '../services/syncService.js';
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
    Querystring: { accountId?: string; q?: string; status?: string };
  }>('/api/workspaces/:wsId/conversations', async (req, reply) => {
    const { wsId } = req.params;
    const { accountId, q, status } = req.query;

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
      .limit(100);

    if (accountId && accountId !== 'all') {
      query = query.eq('channel_account_id', accountId);
    }
    if (status && status !== 'all') {
      query = query.eq('status', status);
    }

    const { data, error } = await query;
    if (error) {
      return reply.code(500).send({ error: error.message });
    }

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
          c.contact?.company,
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

      if (cErr || !conv) {
        return reply.code(404).send({ error: '会话不存在' });
      }
      if (mErr) {
        return reply.code(500).send({ error: mErr.message });
      }

      if (Number(conv.unread_count || 0) > 0) {
        await req.supabase!
          .from('conversations')
          .update({ unread_count: 0 })
          .eq('id', convId);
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
        .select('id, workspace_id, channel_account_id, contact_id, subject')
        .eq('workspace_id', wsId)
        .eq('id', convId)
        .single();

      if (cErr || !conv) {
        return reply.code(404).send({ error: '会话不存在' });
      }

      const [{ data: account, error: aErr }, { data: contact }, { data: lastMsgs }] = await Promise.all([
        req.supabase!
          .from('channel_accounts')
          .select('*')
          .eq('id', conv.channel_account_id)
          .single(),
        req.supabase!
          .from('contacts')
          .select('email, display_name')
          .eq('id', conv.contact_id)
          .single(),
        req.supabase!
          .from('messages')
          .select('external_message_id, references_header, subject')
          .eq('conversation_id', convId)
          .order('sent_at', { ascending: false })
          .limit(1)
      ]);

      if (aErr || !account) {
        return reply.code(404).send({ error: '关联邮箱账号不存在或已解绑' });
      }
      const recipientEmail = contact?.email as string | undefined;
      if (!recipientEmail) {
        return reply.code(400).send({ error: '该联系人缺少邮箱地址，无法发信' });
      }

      const accRow = account as ChannelAccountDbRow;
      const creds = buildEmailCredentials(accRow);
      const latest = lastMsgs?.[0];
      const inReplyTo = (latest?.external_message_id as string | undefined) || null;
      const referencesHeader = latest?.references_header
        ? `${latest.references_header} ${inReplyTo || ''}`.trim()
        : inReplyTo;

      let sent: { externalMessageId: string; sentAt: string };
      try {
        sent = await emailAdapter.sendOutbound(creds, {
          toAddress: recipientEmail,
          subject: (conv.subject as string) || (latest?.subject as string) || '(No Subject)',
          bodyText: parsed.data.bodyText,
          inReplyTo,
          referencesHeader
        });
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : 'SMTP 发送失败'
        });
      }

      const replySubject = /^re\s*[:：]/i.test(String(conv.subject || ''))
        ? String(conv.subject)
        : `Re: ${conv.subject || '(No Subject)'}`;

      const { data: savedMsg, error: insErr } = await req.supabase!
        .from('messages')
        .insert({
          workspace_id: wsId,
          channel_account_id: accRow.id,
          conversation_id: convId,
          direction: 'outbound',
          sender_name: accRow.display_name || req.authUser!.fullName,
          sender_address: accRow.account_address,
          recipient_address: recipientEmail,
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
        return reply.code(500).send({ error: insErr?.message || '邮件已发送，但入库失败' });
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
      if (!parsed.success) {
        return reply.code(400).send({ error: '参数无效' });
      }
      const { data, error } = await req.supabase!
        .from('conversations')
        .update({ ...parsed.data, updated_at: new Date().toISOString() })
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.convId)
        .select('*')
        .single();

      if (error || !data) {
        return reply.code(400).send({ error: error?.message || '更新失败' });
      }
      return { conversation: data };
    }
  );

  app.patch<{ Params: { wsId: string; contactId: string } }>(
    '/api/workspaces/:wsId/contacts/:contactId',
    async (req, reply) => {
      const parsed = patchContactSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: '参数无效' });
      }
      const { data, error } = await req.supabase!
        .from('contacts')
        .update({ ...parsed.data, updated_at: new Date().toISOString() })
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.contactId)
        .select('*')
        .single();

      if (error || !data) {
        return reply.code(400).send({ error: error?.message || '保存联系人失败' });
      }
      return { contact: data };
    }
  );
}
