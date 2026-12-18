import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ingestChannelMessages, resolvePublicAccountContext } from '../services/syncService.js';
import {
  getOrCreateWorkspaceSettings,
  isWithinBusinessHours
} from '../services/automationService.js';
import {
  enrichMessagesWithSignedUrls,
  uploadAttachmentBuffer
} from '../services/storageService.js';

const attachmentSchema = z.object({
  filename: z.string().min(1).max(200),
  contentType: z.string().min(1).max(120),
  size: z.number().int().min(0),
  storagePath: z.string().min(1).max(400).optional(),
  url: z.string().optional()
});

const widgetMsgSchema = z.object({
  visitorId: z.string().trim().min(4).max(80),
  visitorName: z.string().trim().max(80).optional().default('官网访客'),
  visitorEmail: z.string().trim().email().optional().or(z.literal('')),
  bodyText: z.string().trim().max(4000).optional().default(''),
  attachments: z.array(attachmentSchema).max(5).optional().default([])
});

const MAX_WIDGET_UPLOAD_BYTES = 10 * 1024 * 1024; // 10MB for public visitors

export async function registerWidgetRoutes(app: FastifyInstance) {
  app.get<{ Params: { accountId: string } }>(
    '/api/widget/:accountId/config',
    async (req, reply) => {
      const ctx = await resolvePublicAccountContext(req.params.accountId);
      if (!ctx || ctx.account.channel_type !== 'webchat') {
        return reply.code(404).send({
          error: '挂件未在线或账号不存在'
        });
      }
      const pub = ctx.account.config_public || {};
      const settings = await getOrCreateWorkspaceSettings(ctx.supabase, ctx.account.workspace_id);
      const online = isWithinBusinessHours(settings.timezone, settings.business_hours);

      return {
        accountId: ctx.account.id,
        displayName: ctx.account.display_name,
        welcomeMessage: String(pub.welcomeMessage || '您好，有什么可以帮您？'),
        accentColor: String(pub.accentColor || '#111111'),
        position: pub.position === 'left' ? 'left' : 'right',
        isWithinBusinessHours: online,
        awayMessage: settings.away_enabled ? settings.away_message : ''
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
        .select('id, direction, sender_name, body_text, attachments, sent_at')
        .eq('conversation_id', conv.id)
        .eq('is_internal', false)
        .order('sent_at', { ascending: true })
        .limit(100);

      const signed = await enrichMessagesWithSignedUrls(ctx.supabase, (messages || []) as Array<{
        id: string;
        direction: string;
        sender_name: string;
        body_text: string;
        attachments?: Array<{ filename: string; contentType: string; size: number; storagePath?: string; url?: string }>;
        sent_at: string;
      }>);

      return { messages: signed };
    }
  );

  app.post<{ Params: { accountId: string } }>(
    '/api/widget/:accountId/uploads',
    async (req, reply) => {
      const ctx = await resolvePublicAccountContext(req.params.accountId);
      if (!ctx || ctx.account.channel_type !== 'webchat') {
        return reply.code(404).send({ error: '挂件未在线' });
      }

      const file = await req.file({ limits: { fileSize: MAX_WIDGET_UPLOAD_BYTES } });
      if (!file) return reply.code(400).send({ error: '请选择文件' });

      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of file.file) {
        total += chunk.length;
        if (total > MAX_WIDGET_UPLOAD_BYTES) {
          return reply.code(413).send({ error: '文件大小不能超过 10MB' });
        }
        chunks.push(chunk);
      }

      try {
        const attachment = await uploadAttachmentBuffer({
          supabase: ctx.supabase,
          workspaceId: ctx.account.workspace_id,
          filename: file.filename || 'visitor_file',
          contentType: file.mimetype || 'application/octet-stream',
          buffer: Buffer.concat(chunks)
        });
        return reply.code(201).send({ attachment });
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : '上传失败' });
      }
    }
  );

  app.post<{ Params: { accountId: string } }>(
    '/api/widget/:accountId/messages',
    async (req, reply) => {
      const parsed = widgetMsgSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const d = parsed.data;
      if (!d.bodyText && d.attachments.length === 0) {
        return reply.code(400).send({ error: '请输入消息内容或上传附件' });
      }

      const ctx = await resolvePublicAccountContext(req.params.accountId);
      if (!ctx || ctx.account.channel_type !== 'webchat') {
        return reply.code(404).send({ error: '挂件暂未在线' });
      }

      const safeAttachments = d.attachments
        .filter((a) => !a.storagePath || a.storagePath.startsWith(`${ctx.account.workspace_id}/`))
        .map((a) => ({
          filename: a.filename,
          contentType: a.contentType,
          size: a.size,
          storagePath: a.storagePath
        }));

      const nowIso = new Date().toISOString();
      const extMsgId = `wc_in:${d.visitorId}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`;
      const displayBody =
        d.bodyText || (safeAttachments.length > 0 ? `[附件] ${safeAttachments[0].filename}` : '');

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
            bodyText: displayBody,
            attachments: safeAttachments,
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
          body_text: displayBody,
          attachments: d.attachments,
          sent_at: nowIso
        }
      });
    }
  );
}
