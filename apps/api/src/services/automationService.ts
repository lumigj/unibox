import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BusinessHoursConfig,
  ChannelType,
  ConversationPriority,
  MessageDTO,
  NotificationWebhookEvent,
  NotificationWebhookProvider,
  RoutingCondition,
  RoutingRuleDTO,
  WeekdayKey,
  WorkspaceSettingsDTO
} from '@unibox/shared';
import { decryptJson } from '../crypto.js';
import { emailAdapter } from '../channels/emailAdapter.js';
import { telegramAdapter } from '../channels/telegramAdapter.js';
import { whatsappAdapter } from '../channels/whatsappAdapter.js';
import { metaSocialAdapter } from '../channels/metaSocialAdapter.js';
import { lineAdapter } from '../channels/lineAdapter.js';
import { wsHub } from '../wsHub.js';
import type { ChannelAccountDbRow } from './syncService.js';

export const DEFAULT_BUSINESS_HOURS: BusinessHoursConfig = {
  enabled: false,
  schedule: {
    mon: { enabled: true, start: '09:00', end: '18:00' },
    tue: { enabled: true, start: '09:00', end: '18:00' },
    wed: { enabled: true, start: '09:00', end: '18:00' },
    thu: { enabled: true, start: '09:00', end: '18:00' },
    fri: { enabled: true, start: '09:00', end: '18:00' },
    sat: { enabled: false, start: '09:00', end: '13:00' },
    sun: { enabled: false, start: '09:00', end: '13:00' }
  }
};

export function isWithinBusinessHours(
  timezone: string,
  businessHours: BusinessHoursConfig | null | undefined,
  now = new Date()
): boolean {
  if (!businessHours || !businessHours.enabled) return true;
  const tz = timezone || 'Asia/Singapore';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(now);

    const weekdayRaw = (parts.find((p) => p.type === 'weekday')?.value || 'Mon').toLowerCase().slice(0, 3) as WeekdayKey;
    const hour = parts.find((p) => p.type === 'hour')?.value || '00';
    const minute = parts.find((p) => p.type === 'minute')?.value || '00';
    const currentHm = `${hour === '24' ? '00' : hour}:${minute}`;

    const dayCfg = businessHours.schedule?.[weekdayRaw];
    if (!dayCfg || !dayCfg.enabled) return false;
    return currentHm >= dayCfg.start && currentHm <= dayCfg.end;
  } catch {
    return true;
  }
}

export async function getOrCreateWorkspaceSettings(
  supabase: SupabaseClient,
  workspaceId: string
): Promise<WorkspaceSettingsDTO & { round_robin_cursor: number }> {
  const { data } = await supabase
    .from('workspace_settings')
    .select('*')
    .eq('workspace_id', workspaceId)
    .maybeSingle();

  if (data) {
    return {
      workspace_id: String(data.workspace_id),
      timezone: String(data.timezone || 'Asia/Singapore'),
      business_hours: (data.business_hours as BusinessHoursConfig) || DEFAULT_BUSINESS_HOURS,
      welcome_enabled: Boolean(data.welcome_enabled),
      welcome_message: String(data.welcome_message || ''),
      away_enabled: Boolean(data.away_enabled),
      away_message: String(data.away_message || ''),
      auto_reply_cooldown_minutes: Number(data.auto_reply_cooldown_minutes ?? 60),
      sla_first_response_minutes: Number(data.sla_first_response_minutes ?? 15),
      email_signature: String(data.email_signature || ''),
      round_robin_cursor: Number(data.round_robin_cursor ?? 0),
      updated_at: String(data.updated_at || new Date().toISOString())
    };
  }

  const defaults = {
    workspace_id: workspaceId,
    timezone: 'Asia/Singapore',
    business_hours: DEFAULT_BUSINESS_HOURS,
    welcome_enabled: false,
    welcome_message: '您好，已收到您的消息，我们的团队会尽快回复您。',
    away_enabled: false,
    away_message: '您好，当前为非工作时间，我们已记录您的消息，将在工作时间第一时间回复。',
    auto_reply_cooldown_minutes: 60,
    sla_first_response_minutes: 15,
    email_signature: '',
    round_robin_cursor: 0
  };
  await supabase.from('workspace_settings').upsert(defaults, { onConflict: 'workspace_id' });
  return { ...defaults, updated_at: new Date().toISOString() };
}

export function evaluateRuleConditions(
  rule: Pick<RoutingRuleDTO, 'match_mode' | 'conditions'>,
  ctx: {
    channelType: ChannelType;
    channelAccountId: string;
    text: string;
    sender: string;
    outOfHours: boolean;
  }
): boolean {
  const conditions = Array.isArray(rule.conditions) ? rule.conditions : [];
  if (conditions.length === 0) return false;

  const checkOne = (cond: RoutingCondition): boolean => {
    const val = (cond.value || '').trim().toLowerCase();
    if (cond.field === 'channel_type') {
      return ctx.channelType.toLowerCase() === val;
    }
    if (cond.field === 'channel_account_id') {
      return ctx.channelAccountId === cond.value;
    }
    if (cond.field === 'keyword_contains') {
      if (!val) return false;
      const keywords = val.split(/[,，|]/).map((s) => s.trim()).filter(Boolean);
      const hay = ctx.text.toLowerCase();
      return keywords.some((k) => hay.includes(k));
    }
    if (cond.field === 'sender_contains') {
      if (!val) return false;
      return ctx.sender.toLowerCase().includes(val);
    }
    if (cond.field === 'out_of_hours') {
      return ctx.outOfHours;
    }
    return false;
  };

  return rule.match_mode === 'any' ? conditions.some(checkOne) : conditions.every(checkOne);
}

export async function sendWebhookPayload(params: {
  provider: NotificationWebhookProvider;
  targetUrl: string;
  title: string;
  text: string;
  event: NotificationWebhookEvent;
  extra?: Record<string, unknown>;
}): Promise<{ ok: boolean; statusText: string }> {
  const { provider, targetUrl, title, text, event, extra } = params;
  const fullText = `[Unibox] ${title}\n${text}`;

  let url = targetUrl.trim();
  let body: Record<string, unknown>;

  if (provider === 'slack') {
    body = { text: fullText };
  } else if (provider === 'feishu') {
    body = { msg_type: 'text', content: { text: fullText } };
  } else if (provider === 'dingtalk') {
    body = { msgtype: 'text', text: { content: fullText } };
  } else if (provider === 'telegram') {
    // Support either full URL https://api.telegram.org/bot<TOKEN>/sendMessage?chat_id=<ID> or "TOKEN|CHAT_ID"
    if (!url.startsWith('http')) {
      const [token, chatId] = url.split('|').map((s) => s.trim());
      if (!token || !chatId) return { ok: false, statusText: 'Telegram 通知格式应为 BotToken|ChatID' };
      url = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
      body = { chat_id: chatId, text: fullText };
    } else {
      const parsed = new URL(url);
      const chatId = parsed.searchParams.get('chat_id') || '';
      body = chatId ? { chat_id: chatId, text: fullText } : { text: fullText };
    }
  } else {
    body = {
      event,
      title,
      text,
      timestamp: new Date().toISOString(),
      ...(extra || {})
    };
  }

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000)
    });
    return { ok: res.ok, statusText: `${res.status} ${res.statusText}`.trim() };
  } catch (err) {
    return {
      ok: false,
      statusText: err instanceof Error ? err.message.slice(0, 120) : '请求失败'
    };
  }
}

export async function dispatchWorkspaceWebhooks(params: {
  supabase: SupabaseClient;
  workspaceId: string;
  event: NotificationWebhookEvent;
  title: string;
  text: string;
  extra?: Record<string, unknown>;
}): Promise<void> {
  const { supabase, workspaceId, event, title, text, extra } = params;
  const { data: hooks } = await supabase
    .from('notification_webhooks')
    .select('*')
    .eq('workspace_id', workspaceId)
    .eq('enabled', true);

  for (const hook of hooks || []) {
    const events = Array.isArray(hook.events) ? (hook.events as string[]) : [];
    if (!events.includes(event)) continue;

    try {
      const { url } = decryptJson<{ url: string }>(String(hook.url_enc));
      const res = await sendWebhookPayload({
        provider: hook.provider as NotificationWebhookProvider,
        targetUrl: url,
        title,
        text,
        event,
        extra
      });
      await supabase
        .from('notification_webhooks')
        .update({
          last_triggered_at: new Date().toISOString(),
          last_status: res.ok ? `OK (${res.statusText})` : `ERR (${res.statusText})`,
          updated_at: new Date().toISOString()
        })
        .eq('id', hook.id);
    } catch {
      // Never block message ingestion if an external webhook fails
    }
  }
}

async function sendRealAutoReply(params: {
  supabase: SupabaseClient;
  account: ChannelAccountDbRow;
  conversationId: string;
  externalThreadKey: string;
  subject: string;
  contactId: string;
  contactName: string;
  contactEmail: string | null;
  replyText: string;
}): Promise<void> {
  const {
    supabase,
    account,
    conversationId,
    externalThreadKey,
    subject,
    contactId,
    contactEmail,
    replyText
  } = params;

  const { data: identity } = await supabase
    .from('contact_identities')
    .select('external_id, handle')
    .eq('contact_id', contactId)
    .eq('channel_type', account.channel_type)
    .maybeSingle();

  let sent: { externalMessageId: string; sentAt: string };
  let recipientAddress = identity?.handle || contactEmail || '';

  if (account.channel_type === 'telegram') {
    const chatId = identity?.external_id || externalThreadKey.replace(/^tg:/, '');
    if (!chatId) return;
    const { botToken } = decryptJson<{ botToken: string }>(account.credentials_enc);
    sent = await telegramAdapter.sendOutbound(botToken, chatId, replyText);
    recipientAddress = identity?.handle || `tg:${chatId}`;
  } else if (account.channel_type === 'email') {
    const toEmail = contactEmail || identity?.external_id;
    if (!toEmail) return;
    const pub = account.config_public || {};
    const { password } = decryptJson<{ password: string }>(account.credentials_enc);
    sent = await emailAdapter.sendOutbound(
      {
        displayName: account.display_name,
        accountAddress: account.account_address,
        username: String(pub.username || account.account_address),
        password,
        imapHost: String(pub.imapHost || ''),
        imapPort: Number(pub.imapPort || 993),
        imapSecure: pub.imapSecure !== false,
        smtpHost: String(pub.smtpHost || ''),
        smtpPort: Number(pub.smtpPort || 465),
        smtpSecure: pub.smtpSecure !== false
      },
      {
        toAddress: toEmail,
        subject: subject || 'Auto-reply',
        bodyText: replyText
      }
    );
    recipientAddress = toEmail;
  } else if (account.channel_type === 'whatsapp') {
    const waId = identity?.external_id || externalThreadKey.replace(/^wa:/, '');
    if (!waId) return;
    const { accessToken } = decryptJson<{ accessToken: string }>(account.credentials_enc);
    const phoneNumberId = String(account.config_public?.phoneNumberId || '');
    sent = await whatsappAdapter.sendOutbound(phoneNumberId, accessToken, waId, replyText);
    recipientAddress = waId;
  } else if (account.channel_type === 'messenger' || account.channel_type === 'instagram') {
    const psid = identity?.external_id || externalThreadKey.replace(/^(?:fb|ig):/, '');
    if (!psid) return;
    const { accessToken } = decryptJson<{ accessToken: string }>(account.credentials_enc);
    sent = await metaSocialAdapter.sendOutbound(accessToken, psid, replyText);
    recipientAddress = psid;
  } else if (account.channel_type === 'line') {
    const lineId = identity?.external_id || externalThreadKey.replace(/^line:/, '');
    if (!lineId) return;
    const { channelAccessToken } = decryptJson<{ channelAccessToken: string }>(account.credentials_enc);
    sent = await lineAdapter.sendOutbound(channelAccessToken, lineId, replyText);
    recipientAddress = lineId;
  } else {
    // webchat
    sent = {
      externalMessageId: `auto:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
      sentAt: new Date().toISOString()
    };
    recipientAddress = identity?.handle || 'website_visitor';
  }

  const { data: savedMsg } = await supabase
    .from('messages')
    .insert({
      workspace_id: account.workspace_id,
      channel_account_id: account.id,
      conversation_id: conversationId,
      direction: 'system',
      is_internal: false,
      sender_name: '自动回复',
      sender_address: account.account_address,
      recipient_address: recipientAddress,
      external_message_id: sent.externalMessageId,
      subject: subject || '',
      body_text: replyText,
      attachments: [],
      delivery_status: 'sent',
      sent_at: sent.sentAt
    })
    .select('*')
    .single();

  await supabase
    .from('conversations')
    .update({
      last_auto_reply_at: sent.sentAt,
      last_message_preview: `[自动回复] ${replyText.replace(/\s+/g, ' ').slice(0, 140)}`,
      last_message_at: sent.sentAt,
      updated_at: new Date().toISOString()
    })
    .eq('id', conversationId);

  if (savedMsg) {
    wsHub.broadcast(account.workspace_id, {
      type: 'message:created',
      workspaceId: account.workspace_id,
      conversationId,
      message: savedMsg as MessageDTO
    });
  }
}

export async function runInboundAutomation(params: {
  supabase: SupabaseClient;
  account: ChannelAccountDbRow;
  conversationId: string;
  externalThreadKey: string;
  contactId: string;
  contactName: string;
  contactHandle: string;
  contactEmail?: string | null;
  subject: string;
  bodyText: string;
  isNewConversation: boolean;
}): Promise<void> {
  const {
    supabase,
    account,
    conversationId,
    externalThreadKey,
    contactId,
    contactName,
    contactHandle,
    contactEmail,
    subject,
    bodyText,
    isNewConversation
  } = params;
  const workspaceId = account.workspace_id;

  try {
    const [settings, { data: rules }, { data: convRow }] = await Promise.all([
      getOrCreateWorkspaceSettings(supabase, workspaceId),
      supabase
        .from('routing_rules')
        .select('*')
        .eq('workspace_id', workspaceId)
        .eq('enabled', true)
        .order('priority', { ascending: true }),
      supabase
        .from('conversations')
        .select('id, assignee_id, priority, last_auto_reply_at')
        .eq('id', conversationId)
        .maybeSingle()
    ]);

    const inHours = isWithinBusinessHours(settings.timezone, settings.business_hours);
    let customAutoReplyText: string | null = null;
    const convPatch: Record<string, unknown> = {};

    for (const rawRule of rules || []) {
      const rule = rawRule as unknown as RoutingRuleDTO;
      const matched = evaluateRuleConditions(rule, {
        channelType: account.channel_type,
        channelAccountId: account.id,
        text: `${subject} ${bodyText}`,
        sender: `${contactName} ${contactHandle} ${contactEmail || ''}`,
        outOfHours: !inHours
      });
      if (!matched) continue;

      for (const action of rule.actions || []) {
        if (action.type === 'assign_user' && action.value) {
          convPatch.assignee_id = action.value;
        } else if (action.type === 'assign_round_robin') {
          const { data: members } = await supabase
            .from('workspace_members')
            .select('user_id')
            .eq('workspace_id', workspaceId)
            .order('created_at', { ascending: true });
          if (members && members.length > 0) {
            const idx = settings.round_robin_cursor % members.length;
            convPatch.assignee_id = members[idx].user_id;
            settings.round_robin_cursor += 1;
            await supabase
              .from('workspace_settings')
              .update({ round_robin_cursor: settings.round_robin_cursor })
              .eq('workspace_id', workspaceId);
          }
        } else if (action.type === 'set_priority' && ['low', 'normal', 'high', 'urgent'].includes(action.value)) {
          convPatch.priority = action.value as ConversationPriority;
        } else if (action.type === 'add_tag' && action.value.trim()) {
          const tagName = action.value.trim();
          let tagId: string | null = null;
          const { data: existingTag } = await supabase
            .from('tags')
            .select('id')
            .eq('workspace_id', workspaceId)
            .eq('name', tagName)
            .maybeSingle();
          if (existingTag?.id) {
            tagId = String(existingTag.id);
          } else {
            const { data: newTag } = await supabase
              .from('tags')
              .insert({ workspace_id: workspaceId, name: tagName, color: '#111111' })
              .select('id')
              .single();
            tagId = newTag?.id ? String(newTag.id) : null;
          }
          if (tagId) {
            await supabase
              .from('conversation_tags')
              .upsert({ workspace_id: workspaceId, conversation_id: conversationId, tag_id: tagId }, { ignoreDuplicates: true });
            await supabase
              .from('contact_tags')
              .upsert({ workspace_id: workspaceId, contact_id: contactId, tag_id: tagId }, { ignoreDuplicates: true });
          }
        } else if (action.type === 'create_task' && action.value.trim()) {
          const title = action.value.trim().replace(/\{\{contact\.name\}\}/g, contactName);
          const { data: createdTask } = await supabase
            .from('tasks')
            .insert({
              workspace_id: workspaceId,
              conversation_id: conversationId,
              contact_id: contactId,
              assignee_id: (convPatch.assignee_id as string | undefined) || (convRow?.assignee_id as string | null) || null,
              title,
              description: `由自动化规则「${rule.name}」自动创建`,
              priority: (convPatch.priority as ConversationPriority | undefined) || 'normal',
              status: 'open',
              due_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
            })
            .select('id')
            .single();
          if (createdTask?.id) {
            wsHub.broadcast(workspaceId, {
              type: 'task:updated',
              workspaceId,
              taskId: String(createdTask.id)
            });
          }
        } else if (action.type === 'send_auto_reply' && action.value.trim()) {
          customAutoReplyText = action.value.trim().replace(/\{\{contact\.name\}\}/g, contactName);
        }
      }

      await supabase
        .from('routing_rules')
        .update({
          hit_count: Number(rule.hit_count || 0) + 1,
          last_hit_at: new Date().toISOString()
        })
        .eq('id', rule.id);
    }

    if (Object.keys(convPatch).length > 0) {
      await supabase
        .from('conversations')
        .update({ ...convPatch, updated_at: new Date().toISOString() })
        .eq('id', conversationId);
      wsHub.broadcast(workspaceId, { type: 'conversation:updated', workspaceId, conversationId });
    }

    // Decide Welcome / Away / Rule Auto-reply respecting cooldown
    const lastAuto = convRow?.last_auto_reply_at ? new Date(String(convRow.last_auto_reply_at)).getTime() : 0;
    const cooldownMs = Math.max(0, settings.auto_reply_cooldown_minutes) * 60 * 1000;
    const canAutoReply = !lastAuto || Date.now() - lastAuto >= cooldownMs;

    let replyToSend: string | null = null;
    if (customAutoReplyText && canAutoReply) {
      replyToSend = customAutoReplyText;
    } else if (!inHours && settings.away_enabled && settings.away_message.trim() && canAutoReply) {
      replyToSend = settings.away_message.trim();
    } else if (isNewConversation && settings.welcome_enabled && settings.welcome_message.trim() && canAutoReply) {
      replyToSend = settings.welcome_message.trim();
    }

    if (replyToSend) {
      await sendRealAutoReply({
        supabase,
        account,
        conversationId,
        externalThreadKey,
        subject,
        contactId,
        contactName,
        contactEmail: contactEmail || null,
        replyText: replyToSend
      }).catch(() => {
        // Don't break inbound sync if channel auto-reply fails
      });
    }

    // Dispatch outbound notification webhooks asynchronously
    const shortPreview = bodyText.replace(/\s+/g, ' ').slice(0, 140);
    if (isNewConversation) {
      void dispatchWorkspaceWebhooks({
        supabase,
        workspaceId,
        event: 'new_conversation',
        title: `新会话 · ${account.channel_type.toUpperCase()}`,
        text: `客户：${contactName} (${contactHandle})\n渠道：${account.display_name}\n内容：${shortPreview}`,
        extra: { conversationId, contactId, channelType: account.channel_type }
      });
    }
    void dispatchWorkspaceWebhooks({
      supabase,
      workspaceId,
      event: 'new_message',
      title: `新消息 · ${account.channel_type.toUpperCase()}`,
      text: `客户：${contactName}\n内容：${shortPreview}`,
      extra: { conversationId, contactId, channelType: account.channel_type }
    });
  } catch {
    // Keep automation resilient
  }
}

export async function runPeriodicHousekeeping(supabase: SupabaseClient): Promise<void> {
  const nowIso = new Date().toISOString();

  // 1. Auto-reopen snoozed conversations whose timer has elapsed
  const { data: dueSnoozed } = await supabase
    .from('conversations')
    .select('id, workspace_id')
    .eq('status', 'snoozed')
    .not('snoozed_until', 'is', null)
    .lte('snoozed_until', nowIso)
    .limit(100);

  for (const row of dueSnoozed || []) {
    await supabase
      .from('conversations')
      .update({ status: 'open', snoozed_until: null, updated_at: nowIso })
      .eq('id', row.id);
    wsHub.broadcast(String(row.workspace_id), {
      type: 'conversation:updated',
      workspaceId: String(row.workspace_id),
      conversationId: String(row.id)
    });
  }

  // 2. Check SLA first-response breaches across workspaces
  const { data: pendingSla } = await supabase
    .from('conversations')
    .select('id, workspace_id, channel_type, subject, last_message_preview, first_inbound_at')
    .eq('status', 'open')
    .not('first_inbound_at', 'is', null)
    .is('first_response_at', null)
    .is('sla_breached_at', null)
    .limit(150);

  if (!pendingSla || pendingSla.length === 0) return;

  const wsIds = Array.from(new Set(pendingSla.map((c) => String(c.workspace_id))));
  const { data: settingsRows } = await supabase
    .from('workspace_settings')
    .select('workspace_id, sla_first_response_minutes')
    .in('workspace_id', wsIds);

  const slaMap = new Map<string, number>();
  for (const s of settingsRows || []) {
    slaMap.set(String(s.workspace_id), Number(s.sla_first_response_minutes || 15));
  }

  const nowMs = Date.now();
  for (const conv of pendingSla) {
    const wsId = String(conv.workspace_id);
    const limitMin = slaMap.get(wsId) ?? 15;
    const firstAtMs = new Date(String(conv.first_inbound_at)).getTime();
    if (nowMs - firstAtMs >= limitMin * 60 * 1000) {
      await supabase
        .from('conversations')
        .update({ sla_breached_at: nowIso, updated_at: nowIso })
        .eq('id', conv.id);

      wsHub.broadcast(wsId, { type: 'sla:breached', workspaceId: wsId, conversationId: String(conv.id) });
      wsHub.broadcast(wsId, { type: 'conversation:updated', workspaceId: wsId, conversationId: String(conv.id) });

      void dispatchWorkspaceWebhooks({
        supabase,
        workspaceId: wsId,
        event: 'sla_breach',
        title: `SLA 超时告警（>${limitMin} 分钟未首次回复）`,
        text: `渠道：${String(conv.channel_type).toUpperCase()}\n摘要：${String(conv.last_message_preview || conv.subject || '(无内容)').slice(0, 120)}`,
        extra: { conversationId: conv.id, slaMinutes: limitMin }
      });
    }
  }
}
