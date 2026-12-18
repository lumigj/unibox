import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ingestChannelMessages, resolvePublicAccountContext } from '../services/syncService.js';

const widgetMsgSchema = z.object({
  visitorId: z.string().trim().min(4).max(80),
  visitorName: z.string().trim().max(80).optional().default('Website Visitor'),
  visitorEmail: z.string().trim().email().optional().or(z.literal('')),
  bodyText: z.string().trim().min(1, '请输入消息内容').max(4000)
});

export async function registerWidgetRoutes(app: FastifyInstance) {
  app.get<{ Params: { accountId: string } }>(
    '/api/widget/:accountId/config',
    async (req, reply) => {
      const ctx = await resolvePublicAccountContext(req.params.accountId);
      if (!ctx || ctx.account.channel_type !== 'webchat') {
        return reply.code(404).send({
          error: '挂件未在线（本地开发未配置 SUPABASE_SECRET_KEY 时，请先保持工作台页面登录打开）'
        });
      }
      const pub = ctx.account.config_public || {};
      return {
        accountId: ctx.account.id,
        displayName: ctx.account.display_name,
        welcomeMessage: String(pub.welcomeMessage || '您好，有什么可以帮您？'),
        accentColor: String(pub.accentColor || '#111111')
      };
    }
  );

  app.get<{ Params: { accountId: string }; Querystring: { visitorId?: string } }>(
    '/api/widget/:accountId/messages',
    async (req, reply) => {
      const visitorId = (req.query.visitorId || '').trim();
      if (!visitorId) return { messages: [] };

      const ctx = await resolvePublicAccountContext(req.params.accountId);
      if (!ctx || ctx.account.channel_type !== 'webchat') {
        return reply.code(404).send({ error: '挂件未在线' });
      }

      const { data: conv } = await ctx.supabase
        .from('conversations')
        .select('id')
        .eq('channel_account_id', ctx.account.id)
        .eq('external_thread_key', `wc:${visitorId}`)
        .maybeSingle();

      if (!conv) return { messages: [] };

      const { data: messages } = await ctx.supabase
        .from('messages')
        .select('id, direction, sender_name, body_text, sent_at')
        .eq('conversation_id', conv.id)
        .order('sent_at', { ascending: true })
        .limit(100);

      return { messages: messages || [] };
    }
  );

  app.post<{ Params: { accountId: string } }>(
    '/api/widget/:accountId/messages',
    async (req, reply) => {
      const parsed = widgetMsgSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const ctx = await resolvePublicAccountContext(req.params.accountId);
      if (!ctx || ctx.account.channel_type !== 'webchat') {
        return reply.code(404).send({
          error: '挂件暂未在线，请先在另一标签页保持 WorkAI Nexus 登录打开'
        });
      }

      const d = parsed.data;
      const nowIso = new Date().toISOString();
      const extMsgId = `wc_in:${d.visitorId}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;

      await ingestChannelMessages({
        supabase: ctx.supabase,
        account: ctx.account,
        items: [
          {
            externalMessageId: extMsgId,
            externalThreadKey: `wc:${d.visitorId}`,
            externalContactId: d.visitorId,
            contactHandle: d.visitorEmail || `visitor:${d.visitorId.slice(0, 8)}`,
            contactName: d.visitorName || '官网访客',
            email: d.visitorEmail || null,
            direction: 'inbound',
            bodyText: d.bodyText,
            sentAt: nowIso
          }
        ],
        broadcastRealtime: true
      });

      return reply.code(201).send({
        ok: true,
        message: {
          id: extMsgId,
          direction: 'inbound',
          sender_name: d.visitorName || '我',
          body_text: d.bodyText,
          sent_at: nowIso
        }
      });
    }
  );
}
