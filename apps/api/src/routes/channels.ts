import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { encryptJson } from '../crypto.js';
import { emailAdapter, type EmailAccountCredentials } from '../channels/emailAdapter.js';
import { syncEmailAccount, type ChannelAccountDbRow } from '../services/syncService.js';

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
  initialSyncLimit: z.coerce.number().int().min(5).max(100).optional().default(30)
});

const patchChannelSchema = z.object({
  display_name: z.string().trim().min(1).max(80).optional(),
  status: z.enum(['connected', 'paused']).optional()
});

const SAFE_CHANNEL_SELECT =
  'id, workspace_id, channel_type, provider_preset, display_name, account_address, config_public, status, last_synced_at, last_error, created_at';

export async function registerChannelRoutes(app: FastifyInstance) {
  app.get<{ Params: { wsId: string } }>('/api/workspaces/:wsId/channels', async (req, reply) => {
    const { data, error } = await req.supabase!
      .from('channel_accounts')
      .select(SAFE_CHANNEL_SELECT)
      .eq('workspace_id', req.params.wsId)
      .order('created_at', { ascending: false });

    if (error) {
      return reply.code(500).send({ error: error.message });
    }
    return { channels: data || [] };
  });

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
        return reply.code(400).send({
          error: err instanceof Error ? err.message : '连接测试失败'
        });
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

      // Verify IMAP + SMTP live before persisting
      try {
        await emailAdapter.verifyCredentials(creds);
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : '连接测试失败，未保存该账号'
        });
      }

      const credentialsEnc = encryptJson({ password: d.password });
      const configPublic = {
        imapHost: d.imapHost,
        imapPort: d.imapPort,
        imapSecure: d.imapSecure,
        smtpHost: d.smtpHost,
        smtpPort: d.smtpPort,
        smtpSecure: d.smtpSecure,
        username: d.username
      };

      const { data: inserted, error } = await req.supabase!
        .from('channel_accounts')
        .upsert(
          {
            workspace_id: req.params.wsId,
            channel_type: 'email',
            provider_preset: d.provider_preset,
            display_name: d.display_name,
            account_address: d.account_address.toLowerCase(),
            config_public: configPublic,
            credentials_enc: credentialsEnc,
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
      // Kick off initial history sync asynchronously so user gets immediate response & WS progress
      void syncEmailAccount({
        supabase: req.supabase!,
        account: dbRow,
        limit: d.initialSyncLimit
      }).catch((err) => {
        app.log.warn(`Initial email sync failed for ${dbRow.id}: ${err instanceof Error ? err.message : String(err)}`);
      });

      const { credentials_enc: _hidden, sync_cursor: _cursor, ...safeAccount } = dbRow;
      return reply.code(201).send({ channel: safeAccount, syncing: true });
    }
  );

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

      try {
        const result = await syncEmailAccount({
          supabase: req.supabase!,
          account: account as ChannelAccountDbRow,
          limit: 30
        });
        return { ok: true, newMessages: result.newMessages };
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : '同步失败'
        });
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
      const { data, error } = await req.supabase!
        .from('channel_accounts')
        .update({ ...parsed.data, updated_at: new Date().toISOString() })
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

      if (error) {
        return reply.code(400).send({ error: error.message });
      }
      return { ok: true };
    }
  );
}
