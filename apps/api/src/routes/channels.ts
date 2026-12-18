import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { encryptJson } from '../crypto.js';
import { emailAdapter, type EmailAccountCredentials } from '../channels/emailAdapter.js';
import { telegramAdapter } from '../channels/telegramAdapter.js';
import { whatsappAdapter } from '../channels/whatsappAdapter.js';
import { metaSocialAdapter } from '../channels/metaSocialAdapter.js';
import { lineAdapter } from '../channels/lineAdapter.js';
import {
  syncEmailAccount,
  syncTelegramAccount,
  type ChannelAccountDbRow
} from '../services/syncService.js';

const emailCredSchema = z.object({
  provider_preset: z.enum(['gmail', 'outlook', 'qq_exmail', 'aliyun', 'zoho', 'custom']).default('custom'),
  display_name: z.string().trim().min(1, '请输入发件/显示名称').max(80),
  account_address: z.string().trim().email('请输入有效邮箱地址'),
  username: z.string().trim().min(1, '请输入登录账号'),
  password: z.string().min(1, '请输入密码或应用专用密码'),
  imapHost: z.string().trim().min(1, '请输入 IMAP 服务器'),
  imapPort: z.coerce.number().int().min(1).max(65535),
  imapSecure: z.boolean().default(true),
  smtpHost: z.string().trim().min(1, '请输入 SMTP 服务器'),
  smtpPort: z.coerce.number().int().min(1).max(65535),
  smtpSecure: z.boolean().default(true),
  initialSyncLimit: z.coerce.number().int().min(5).max(100).optional().default(30),
  emailSignature: z.string().max(2000).optional().default('')
});

const telegramSchema = z.object({
  display_name: z.string().trim().max(80).optional().default(''),
  botToken: z.string().trim().min(15, '请输入有效的 Telegram Bot Token')
});

const whatsappSchema = z.object({
  display_name: z.string().trim().min(1, '请输入显示名称').max(80),
  phoneNumberId: z.string().trim().min(4, '请输入 Phone Number ID'),
  displayPhoneNumber: z.string().trim().optional().default(''),
  wabaId: z.string().trim().optional().default(''),
  accessToken: z.string().trim().min(10, '请输入 Meta Access Token'),
  verifyToken: z.string().trim().min(4, '请输入 Webhook Verify Token'),
  appSecret: z.string().trim().optional().default(''),
  skipVerify: z.boolean().optional().default(false)
});

const metaSocialSchema = z.object({
  channel_type: z.enum(['messenger', 'instagram']),
  display_name: z.string().trim().min(1, '请输入显示名称').max(80),
  pageId: z.string().trim().min(3, '请输入 Page / IG Business ID'),
  pageHandle: z.string().trim().optional().default(''),
  accessToken: z.string().trim().min(10, '请输入 Page Access Token'),
  verifyToken: z.string().trim().min(4, '请输入 Webhook Verify Token'),
  appSecret: z.string().trim().optional().default(''),
  skipVerify: z.boolean().optional().default(false)
});

const lineSchema = z.object({
  display_name: z.string().trim().min(1, '请输入显示名称').max(80),
  channelAccessToken: z.string().trim().min(10, '请输入 Channel Access Token'),
  channelSecret: z.string().trim().min(6, '请输入 Channel Secret'),
  basicId: z.string().trim().optional().default(''),
  skipVerify: z.boolean().optional().default(false)
});

const webchatSchema = z.object({
  display_name: z.string().trim().min(1, '请输入挂件名称').max(80),
  allowedDomain: z.string().trim().optional().default('*'),
  welcomeMessage: z.string().trim().max(300).optional().default('您好，有什么可以帮您？'),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().default('#111111'),
  position: z.enum(['right', 'left']).optional().default('right')
});

const patchChannelSchema = z.object({
  display_name: z.string().trim().min(1).max(80).optional(),
  status: z.enum(['connected', 'paused']).optional(),
  config_public: z.record(z.unknown()).optional()
});

const SAFE_CHANNEL_SELECT =
  'id, workspace_id, channel_type, provider_preset, display_name, account_address, config_public, status, last_synced_at, last_error, created_at';

function stripSecrets(row: ChannelAccountDbRow) {
  const { credentials_enc: _h, sync_cursor: _c, ...safe } = row;
  return safe;
}

export async function registerChannelRoutes(app: FastifyInstance) {
  app.get<{ Params: { wsId: string } }>('/api/workspaces/:wsId/channels', async (req, reply) => {
    const { data, error } = await req.supabase!
      .from('channel_accounts')
      .select(SAFE_CHANNEL_SELECT)
      .eq('workspace_id', req.params.wsId)
      .order('created_at', { ascending: false });

    if (error) return reply.code(500).send({ error: error.message });
    return { channels: data || [] };
  });

  // =========================================================================
  // 1. EMAIL (IMAP / SMTP)
  // =========================================================================
  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/channels/email/test',
    async (req, reply) => {
      const parsed = emailCredSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数校验失败' });
      }
      const d = parsed.data;
      const creds: EmailAccountCredentials = {
        displayName: d.display_name,
        accountAddress: d.account_address,
        username: d.username,
        password: d.password,
        imapHost: d.imapHost,
        imapPort: d.imapPort,
        imapSecure: d.imapSecure,
        smtpHost: d.smtpHost,
        smtpPort: d.smtpPort,
        smtpSecure: d.smtpSecure
      };

      try {
        await emailAdapter.verifyCredentials(creds);
        return { ok: true, message: 'IMAP 收信与 SMTP 发信连接均已验证通过' };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : '连接测试失败' });
      }
    }
  );

  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/channels/email',
    async (req, reply) => {
      const parsed = emailCredSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数校验失败' });
      }
      const d = parsed.data;
      const creds: EmailAccountCredentials = {
        displayName: d.display_name,
        accountAddress: d.account_address.toLowerCase(),
        username: d.username,
        password: d.password,
        imapHost: d.imapHost,
        imapPort: d.imapPort,
        imapSecure: d.imapSecure,
        smtpHost: d.smtpHost,
        smtpPort: d.smtpPort,
        smtpSecure: d.smtpSecure
      };

      try {
        await emailAdapter.verifyCredentials(creds);
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : '连接测试失败，未保存该账号'
        });
      }

      const { data: inserted, error } = await req.supabase!
        .from('channel_accounts')
        .upsert(
          {
            workspace_id: req.params.wsId,
            channel_type: 'email',
            provider_preset: d.provider_preset,
            display_name: d.display_name,
            account_address: d.account_address.toLowerCase(),
            config_public: {
              imapHost: d.imapHost,
              imapPort: d.imapPort,
              imapSecure: d.imapSecure,
              smtpHost: d.smtpHost,
              smtpPort: d.smtpPort,
              smtpSecure: d.smtpSecure,
              username: d.username,
              emailSignature: d.emailSignature
            },
            credentials_enc: encryptJson({ password: d.password }),
            status: 'connected',
            last_error: null,
            created_by: req.authUser!.id,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'workspace_id,channel_type,account_address' }
        )
        .select('*')
        .single();

      if (error || !inserted) {
        return reply.code(400).send({ error: error?.message || '保存邮箱账号失败' });
      }

      const dbRow = inserted as ChannelAccountDbRow;
      void syncEmailAccount({
        supabase: req.supabase!,
        account: dbRow,
        limit: d.initialSyncLimit
      }).catch((err) => {
        app.log.warn(`Initial email sync failed for ${dbRow.id}: ${err instanceof Error ? err.message : String(err)}`);
      });

      return reply.code(201).send({ channel: stripSecrets(dbRow), syncing: true });
    }
  );

  // =========================================================================
  // 2. TELEGRAM BOT (REAL LONG POLLING — ZERO PUBLIC DOMAIN REQUIRED!)
  // =========================================================================
  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/channels/telegram/test',
    async (req, reply) => {
      const parsed = telegramSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || 'Token 格式无效' });
      }
      try {
        const info = await telegramAdapter.verifyBotToken(parsed.data.botToken);
        return {
          ok: true,
          bot: info,
          message: `连接成功：${info.firstName} (@${info.username})`
        };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'Telegram Bot 校验失败' });
      }
    }
  );

  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/channels/telegram',
    async (req, reply) => {
      const parsed = telegramSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || 'Token 格式无效' });
      }

      let botInfo: { id: number; username: string; firstName: string };
      try {
        botInfo = await telegramAdapter.verifyBotToken(parsed.data.botToken);
        await telegramAdapter.clearWebhook(parsed.data.botToken);
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'Telegram Bot 连接失败' });
      }

      const handle = `@${botInfo.username}`;
      const displayName = parsed.data.display_name || botInfo.firstName || handle;

      const { data: inserted, error } = await req.supabase!
        .from('channel_accounts')
        .upsert(
          {
            workspace_id: req.params.wsId,
            channel_type: 'telegram',
            provider_preset: 'telegram_bot',
            display_name: displayName,
            account_address: handle,
            config_public: {
              botId: botInfo.id,
              username: botInfo.username,
              firstName: botInfo.firstName,
              mode: 'long_polling'
            },
            credentials_enc: encryptJson({ botToken: parsed.data.botToken.trim() }),
            status: 'connected',
            last_error: null,
            created_by: req.authUser!.id,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'workspace_id,channel_type,account_address' }
        )
        .select('*')
        .single();

      if (error || !inserted) {
        return reply.code(400).send({ error: error?.message || '保存 Telegram Bot 失败' });
      }

      const dbRow = inserted as ChannelAccountDbRow;
      void syncTelegramAccount({ supabase: req.supabase!, account: dbRow }).catch((err) => {
        app.log.warn(`Initial Telegram sync failed for ${dbRow.id}: ${err instanceof Error ? err.message : String(err)}`);
      });

      return reply.code(201).send({ channel: stripSecrets(dbRow), syncing: true });
    }
  );

  // =========================================================================
  // 3. WHATSAPP CLOUD API (META WABA)
  // =========================================================================
  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/channels/whatsapp/test',
    async (req, reply) => {
      const parsed = whatsappSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      try {
        const info = await whatsappAdapter.verifyCredentials(
          parsed.data.phoneNumberId,
          parsed.data.accessToken
        );
        return {
          ok: true,
          message: `WABA 验证通过：${info.verifiedName} (${info.displayPhoneNumber})`
        };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'WABA 校验失败' });
      }
    }
  );

  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/channels/whatsapp',
    async (req, reply) => {
      const parsed = whatsappSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const d = parsed.data;
      let phoneLabel = d.displayPhoneNumber || d.phoneNumberId;
      let status: 'connected' | 'paused' = 'connected';

      if (!d.skipVerify) {
        try {
          const info = await whatsappAdapter.verifyCredentials(d.phoneNumberId, d.accessToken);
          phoneLabel = info.displayPhoneNumber || phoneLabel;
        } catch (err) {
          return reply.code(400).send({
            error: err instanceof Error ? err.message : 'WABA 验证失败（如暂无 WABA 可勾选「仅保存配置」）'
          });
        }
      } else {
        status = 'paused';
      }

      const { data: inserted, error } = await req.supabase!
        .from('channel_accounts')
        .upsert(
          {
            workspace_id: req.params.wsId,
            channel_type: 'whatsapp',
            provider_preset: 'meta_waba',
            display_name: d.display_name,
            account_address: phoneLabel,
            config_public: {
              phoneNumberId: d.phoneNumberId,
              wabaId: d.wabaId,
              displayPhoneNumber: phoneLabel,
              verifyToken: d.verifyToken
            },
            credentials_enc: encryptJson({
              accessToken: d.accessToken,
              verifyToken: d.verifyToken,
              appSecret: d.appSecret || ''
            }),
            status,
            last_error: null,
            created_by: req.authUser!.id,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'workspace_id,channel_type,account_address' }
        )
        .select('*')
        .single();

      if (error || !inserted) {
        return reply.code(400).send({ error: error?.message || '保存 WhatsApp 配置失败' });
      }
      return reply.code(201).send({ channel: stripSecrets(inserted as ChannelAccountDbRow) });
    }
  );

  // =========================================================================
  // 4. FACEBOOK MESSENGER & INSTAGRAM DM (META GRAPH)
  // =========================================================================
  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/channels/meta/test',
    async (req, reply) => {
      const parsed = metaSocialSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      try {
        const info = await metaSocialAdapter.verifyPage(parsed.data.pageId, parsed.data.accessToken);
        return { ok: true, message: `主页授权验证通过：${info.name} (ID: ${info.id})` };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'Meta 校验失败' });
      }
    }
  );

  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/channels/meta',
    async (req, reply) => {
      const parsed = metaSocialSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const d = parsed.data;
      let handle = d.pageHandle || d.pageId;
      let status: 'connected' | 'paused' = 'connected';

      if (!d.skipVerify) {
        try {
          const info = await metaSocialAdapter.verifyPage(d.pageId, d.accessToken);
          handle = d.pageHandle || info.name || d.pageId;
        } catch (err) {
          return reply.code(400).send({
            error: err instanceof Error ? err.message : 'Meta 校验失败（可勾选「仅保存配置」跳过线上验证）'
          });
        }
      } else {
        status = 'paused';
      }

      const { data: inserted, error } = await req.supabase!
        .from('channel_accounts')
        .upsert(
          {
            workspace_id: req.params.wsId,
            channel_type: d.channel_type,
            provider_preset: d.channel_type === 'instagram' ? 'meta_ig' : 'meta_fb',
            display_name: d.display_name,
            account_address: handle,
            config_public: {
              pageId: d.pageId,
              verifyToken: d.verifyToken
            },
            credentials_enc: encryptJson({
              accessToken: d.accessToken,
              verifyToken: d.verifyToken,
              appSecret: d.appSecret || ''
            }),
            status,
            last_error: null,
            created_by: req.authUser!.id,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'workspace_id,channel_type,account_address' }
        )
        .select('*')
        .single();

      if (error || !inserted) {
        return reply.code(400).send({ error: error?.message || '保存配置失败' });
      }
      return reply.code(201).send({ channel: stripSecrets(inserted as ChannelAccountDbRow) });
    }
  );

  // =========================================================================
  // 5. LINE OFFICIAL ACCOUNT (MESSAGING API)
  // =========================================================================
  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/channels/line/test',
    async (req, reply) => {
      const parsed = lineSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      try {
        const info = await lineAdapter.verifyCredentials(parsed.data.channelAccessToken);
        return { ok: true, bot: info, message: `校验成功：${info.displayName} (${info.basicId})` };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : '校验失败' });
      }
    }
  );

  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/channels/line',
    async (req, reply) => {
      const parsed = lineSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const d = parsed.data;
      let basicId = d.basicId;
      let displayName = d.display_name;
      let status: 'connected' | 'paused' = 'connected';

      if (!d.skipVerify) {
        try {
          const info = await lineAdapter.verifyCredentials(d.channelAccessToken);
          basicId = info.basicId || basicId;
          displayName = displayName || info.displayName;
        } catch (err) {
          return reply.code(400).send({ error: err instanceof Error ? err.message : 'LINE 校验失败' });
        }
      } else {
        status = 'paused';
      }

      const accountAddress = basicId || `line_${crypto.randomBytes(4).toString('hex')}`;
      const { data: inserted, error } = await req.supabase!
        .from('channel_accounts')
        .upsert(
          {
            workspace_id: req.params.wsId,
            channel_type: 'line',
            provider_preset: 'line_messaging_api',
            display_name: displayName,
            account_address: accountAddress,
            config_public: { basicId: accountAddress },
            credentials_enc: encryptJson({
              channelAccessToken: d.channelAccessToken,
              channelSecret: d.channelSecret
            }),
            status,
            last_error: null,
            created_by: req.authUser!.id,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'workspace_id,channel_type,account_address' }
        )
        .select('*')
        .single();

      if (error || !inserted) {
        return reply.code(400).send({ error: error?.message || '保存 LINE 配置失败' });
      }
      return reply.code(201).send({ channel: stripSecrets(inserted as ChannelAccountDbRow) });
    }
  );

  // =========================================================================
  // 6. WEBSITE LIVE CHAT WIDGET
  // =========================================================================
  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/channels/webchat',
    async (req, reply) => {
      const parsed = webchatSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const d = parsed.data;
      const widgetKey = `wc_${crypto.randomBytes(4).toString('hex')}`;
      const addr = d.allowedDomain && d.allowedDomain !== '*' ? d.allowedDomain : `${widgetKey}.webchat`;

      const { data: inserted, error } = await req.supabase!
        .from('channel_accounts')
        .insert({
          workspace_id: req.params.wsId,
          channel_type: 'webchat',
          provider_preset: 'native_widget',
          display_name: d.display_name,
          account_address: addr,
          config_public: {
            widgetKey,
            allowedDomain: d.allowedDomain || '*',
            welcomeMessage: d.welcomeMessage,
            accentColor: d.accentColor,
            position: d.position
          },
          credentials_enc: encryptJson({ widgetKey }),
          status: 'connected',
          last_synced_at: new Date().toISOString(),
          last_error: null,
          created_by: req.authUser!.id,
          updated_at: new Date().toISOString()
        })
        .select('*')
        .single();

      if (error || !inserted) {
        return reply.code(400).send({ error: error?.message || '创建官网挂件失败' });
      }
      return reply.code(201).send({ channel: stripSecrets(inserted as ChannelAccountDbRow) });
    }
  );

  // =========================================================================
  // COMMON ACTIONS: SYNC / PATCH / DELETE
  // =========================================================================
  app.post<{ Params: { wsId: string; accountId: string } }>(
    '/api/workspaces/:wsId/channels/:accountId/sync',
    async (req, reply) => {
      const { data: account, error } = await req.supabase!
        .from('channel_accounts')
        .select('*')
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.accountId)
        .single();

      if (error || !account) {
        return reply.code(404).send({ error: '未找到该渠道账号' });
      }

      const row = account as ChannelAccountDbRow;
      try {
        if (row.channel_type === 'email') {
          const result = await syncEmailAccount({ supabase: req.supabase!, account: row, limit: 30 });
          return { ok: true, newMessages: result.newMessages };
        }
        if (row.channel_type === 'telegram') {
          const result = await syncTelegramAccount({ supabase: req.supabase!, account: row });
          return { ok: true, newMessages: result.newMessages };
        }
        return { ok: true, newMessages: 0, note: 'Webhook / Widget 渠道采用实时推送，无需手动拉取' };
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : '同步失败' });
      }
    }
  );

  app.patch<{ Params: { wsId: string; accountId: string } }>(
    '/api/workspaces/:wsId/channels/:accountId',
    async (req, reply) => {
      const parsed = patchChannelSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const updateBody: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (parsed.data.display_name !== undefined) updateBody.display_name = parsed.data.display_name;
      if (parsed.data.status !== undefined) updateBody.status = parsed.data.status;
      if (parsed.data.config_public !== undefined) {
        const { data: existing } = await req.supabase!
          .from('channel_accounts')
          .select('config_public')
          .eq('workspace_id', req.params.wsId)
          .eq('id', req.params.accountId)
          .single();
        updateBody.config_public = {
          ...((existing?.config_public as Record<string, unknown>) || {}),
          ...parsed.data.config_public
        };
      }
      const { data, error } = await req.supabase!
        .from('channel_accounts')
        .update(updateBody)
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.accountId)
        .select(SAFE_CHANNEL_SELECT)
        .single();

      if (error || !data) {
        return reply.code(400).send({ error: error?.message || '更新失败' });
      }
      return { channel: data };
    }
  );

  app.delete<{ Params: { wsId: string; accountId: string } }>(
    '/api/workspaces/:wsId/channels/:accountId',
    async (req, reply) => {
      const { error } = await req.supabase!
        .from('channel_accounts')
        .delete()
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.accountId);

      if (error) return reply.code(400).send({ error: error.message });
      return { ok: true };
    }
  );
}
