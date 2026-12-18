import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ChannelType, NotificationWebhookProvider, RoutingRuleDTO } from '@unibox/shared';
import { decryptJson, encryptJson } from '../crypto.js';
import {
  evaluateRuleConditions,
  getOrCreateWorkspaceSettings,
  isWithinBusinessHours,
  sendWebhookPayload
} from '../services/automationService.js';

const daySchema = z.object({
  enabled: z.boolean(),
  start: z.string().regex(/^\d{2}:\d{2}$/),
  end: z.string().regex(/^\d{2}:\d{2}$/)
});

const settingsPatchSchema = z.object({
  timezone: z.string().trim().min(2).max(60).optional(),
  business_hours: z
    .object({
      enabled: z.boolean(),
      schedule: z.object({
        mon: daySchema,
        tue: daySchema,
        wed: daySchema,
        thu: daySchema,
        fri: daySchema,
        sat: daySchema,
        sun: daySchema
      })
    })
    .optional(),
  welcome_enabled: z.boolean().optional(),
  welcome_message: z.string().max(2000).optional(),
  away_enabled: z.boolean().optional(),
  away_message: z.string().max(2000).optional(),
  auto_reply_cooldown_minutes: z.coerce.number().int().min(0).max(10080).optional(),
  sla_first_response_minutes: z.coerce.number().int().min(1).max(10080).optional(),
  email_signature: z.string().max(2000).optional()
});

const ruleSchema = z.object({
  name: z.string().trim().min(1, '请输入规则名称').max(100),
  enabled: z.boolean().optional().default(true),
  priority: z.coerce.number().int().min(1).max(999).optional().default(100),
  match_mode: z.enum(['all', 'any']).optional().default('all'),
  conditions: z
    .array(
      z.object({
        field: z.enum([
          'channel_type',
          'channel_account_id',
          'keyword_contains',
          'sender_contains',
          'out_of_hours'
        ]),
        operator: z.enum(['equals', 'contains', 'is_true']).default('contains'),
        value: z.string().max(300).default('')
      })
    )
    .min(1, '请至少添加一条触发条件'),
  actions: z
    .array(
      z.object({
        type: z.enum([
          'assign_user',
          'assign_round_robin',
          'add_tag',
          'set_priority',
          'send_auto_reply',
          'create_task'
        ]),
        value: z.string().max(1000).default('')
      })
    )
    .min(1, '请至少添加一条执行动作')
});

const webhookSchema = z.object({
  name: z.string().trim().min(1, '请输入通知渠道名称').max(80),
  provider: z.enum(['generic', 'slack', 'feishu', 'dingtalk', 'telegram']).default('generic'),
  url: z.string().trim().min(8, '请输入有效的 Webhook URL 或 BotToken|ChatID').max(800),
  events: z
    .array(z.enum(['new_message', 'new_conversation', 'sla_breach', 'task_assigned']))
    .min(1, '请至少选择一个监听事件'),
  enabled: z.boolean().optional().default(true)
});

function maskUrlPreview(url: string): string {
  const s = url.trim();
  if (s.length <= 24) return s.slice(0, 8) + '***';
  return `${s.slice(0, 26)}...${s.slice(-6)}`;
}

export async function registerAutomationRoutes(app: FastifyInstance) {
  // ---- WORKSPACE SETTINGS (Business Hours / Welcome / Away / SLA / Email Signature) ----
  app.get<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/settings',
    async (req) => {
      const settings = await getOrCreateWorkspaceSettings(req.supabase!, req.params.wsId);
      const isOnline = isWithinBusinessHours(settings.timezone, settings.business_hours);
      return { settings, isWithinBusinessHours: isOnline };
    }
  );

  app.patch<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/settings',
    async (req, reply) => {
      const parsed = settingsPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const { wsId } = req.params;
      await getOrCreateWorkspaceSettings(req.supabase!, wsId);
      const { data, error } = await req.supabase!
        .from('workspace_settings')
        .update({ ...parsed.data, updated_at: new Date().toISOString() })
        .eq('workspace_id', wsId)
        .select('*')
        .single();

      if (error || !data) {
        return reply.code(403).send({ error: error?.message || '仅管理员可修改自动化设置' });
      }
      return {
        settings: data,
        isWithinBusinessHours: isWithinBusinessHours(String(data.timezone), data.business_hours)
      };
    }
  );

  // ---- DETERMINISTIC ROUTING RULES ----
  app.get<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/rules',
    async (req, reply) => {
      const { data, error } = await req.supabase!
        .from('routing_rules')
        .select('*')
        .eq('workspace_id', req.params.wsId)
        .order('priority', { ascending: true })
        .order('created_at', { ascending: true });
      if (error) return reply.code(500).send({ error: error.message });
      return { rules: data || [] };
    }
  );

  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/rules',
    async (req, reply) => {
      const parsed = ruleSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '规则配置无效' });
      }
      const d = parsed.data;
      const { data, error } = await req.supabase!
        .from('routing_rules')
        .insert({
          workspace_id: req.params.wsId,
          name: d.name,
          enabled: d.enabled,
          priority: d.priority,
          match_mode: d.match_mode,
          conditions: d.conditions,
          actions: d.actions
        })
        .select('*')
        .single();

      if (error || !data) return reply.code(403).send({ error: error?.message || '仅管理员可创建规则' });
      return reply.code(201).send({ rule: data });
    }
  );

  app.patch<{ Params: { wsId: string; ruleId: string } }>(
    '/api/workspaces/:wsId/rules/:ruleId',
    async (req, reply) => {
      const parsed = ruleSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const { data, error } = await req.supabase!
        .from('routing_rules')
        .update({ ...parsed.data, updated_at: new Date().toISOString() })
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.ruleId)
        .select('*')
        .single();

      if (error || !data) return reply.code(403).send({ error: error?.message || '更新规则失败' });
      return { rule: data };
    }
  );

  app.delete<{ Params: { wsId: string; ruleId: string } }>(
    '/api/workspaces/:wsId/rules/:ruleId',
    async (req, reply) => {
      const { error } = await req.supabase!
        .from('routing_rules')
        .delete()
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.ruleId);
      if (error) return reply.code(403).send({ error: error.message });
      return { ok: true };
    }
  );

  // Rule simulator: dry-run all enabled rules against a sample message without writing DB
  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/rules/simulate',
    async (req, reply) => {
      const simSchema = z.object({
        channelType: z.enum(['email', 'telegram', 'whatsapp', 'messenger', 'instagram', 'line', 'webchat']),
        channelAccountId: z.string().optional().default(''),
        sender: z.string().optional().default(''),
        text: z.string().min(1, '请输入测试消息文本'),
        outOfHours: z.boolean().optional().default(false)
      });
      const parsed = simSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });

      const { data: rules } = await req.supabase!
        .from('routing_rules')
        .select('*')
        .eq('workspace_id', req.params.wsId)
        .eq('enabled', true)
        .order('priority', { ascending: true });

      const matched = ((rules || []) as unknown as RoutingRuleDTO[]).filter((r) =>
        evaluateRuleConditions(r, {
          channelType: parsed.data.channelType as ChannelType,
          channelAccountId: parsed.data.channelAccountId,
          text: parsed.data.text,
          sender: parsed.data.sender,
          outOfHours: parsed.data.outOfHours
        })
      );

      return {
        matchedCount: matched.length,
        matchedRules: matched.map((r) => ({
          id: r.id,
          name: r.name,
          priority: r.priority,
          actions: r.actions
        }))
      };
    }
  );

  // ---- OUTBOUND NOTIFICATION WEBHOOKS ----
  app.get<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/notification-webhooks',
    async (req, reply) => {
      const { data, error } = await req.supabase!
        .from('notification_webhooks')
        .select('id, workspace_id, name, provider, url_preview, events, enabled, last_triggered_at, last_status, created_at')
        .eq('workspace_id', req.params.wsId)
        .order('created_at', { ascending: false });
      if (error) return reply.code(500).send({ error: error.message });
      return { webhooks: data || [] };
    }
  );

  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/notification-webhooks',
    async (req, reply) => {
      const parsed = webhookSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const d = parsed.data;
      const { data, error } = await req.supabase!
        .from('notification_webhooks')
        .insert({
          workspace_id: req.params.wsId,
          name: d.name,
          provider: d.provider,
          url_enc: encryptJson({ url: d.url }),
          url_preview: maskUrlPreview(d.url),
          events: d.events,
          enabled: d.enabled
        })
        .select('id, workspace_id, name, provider, url_preview, events, enabled, last_triggered_at, last_status, created_at')
        .single();

      if (error || !data) return reply.code(403).send({ error: error?.message || '仅管理员可配置外部通知' });
      return reply.code(201).send({ webhook: data });
    }
  );

  app.patch<{ Params: { wsId: string; hookId: string } }>(
    '/api/workspaces/:wsId/notification-webhooks/:hookId',
    async (req, reply) => {
      const patchSchema = z.object({
        name: z.string().trim().min(1).max(80).optional(),
        enabled: z.boolean().optional(),
        events: z.array(z.enum(['new_message', 'new_conversation', 'sla_breach', 'task_assigned'])).min(1).optional()
      });
      const parsed = patchSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: '参数无效' });

      const { data, error } = await req.supabase!
        .from('notification_webhooks')
        .update({ ...parsed.data, updated_at: new Date().toISOString() })
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.hookId)
        .select('id, workspace_id, name, provider, url_preview, events, enabled, last_triggered_at, last_status, created_at')
        .single();

      if (error || !data) return reply.code(403).send({ error: error?.message || '更新失败' });
      return { webhook: data };
    }
  );

  app.delete<{ Params: { wsId: string; hookId: string } }>(
    '/api/workspaces/:wsId/notification-webhooks/:hookId',
    async (req, reply) => {
      const { error } = await req.supabase!
        .from('notification_webhooks')
        .delete()
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.hookId);
      if (error) return reply.code(403).send({ error: error.message });
      return { ok: true };
    }
  );

  app.post<{ Params: { wsId: string; hookId: string } }>(
    '/api/workspaces/:wsId/notification-webhooks/:hookId/test',
    async (req, reply) => {
      const { data: hook, error } = await req.supabase!
        .from('notification_webhooks')
        .select('*')
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.hookId)
        .single();

      if (error || !hook) return reply.code(404).send({ error: '通知配置不存在' });

      const { url } = decryptJson<{ url: string }>(String(hook.url_enc));
      const res = await sendWebhookPayload({
        provider: hook.provider as NotificationWebhookProvider,
        targetUrl: url,
        event: 'new_message',
        title: '连通性测试通知',
        text: `来自 Unibox 工作空间的测试推送（${new Date().toLocaleString('zh-CN')}）`
      });

      await req.supabase!
        .from('notification_webhooks')
        .update({
          last_triggered_at: new Date().toISOString(),
          last_status: res.ok ? `OK (${res.statusText})` : `ERR (${res.statusText})`
        })
        .eq('id', hook.id);

      if (!res.ok) {
        return reply.code(400).send({ error: `推送失败：${res.statusText}` });
      }
      return { ok: true, status: res.statusText };
    }
  );
}
