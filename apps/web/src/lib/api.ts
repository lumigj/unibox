import type {
  AnalyticsResponseDTO,
  AttachmentMeta,
  ChannelAccountDTO,
  ConnectEmailPayload,
  ConnectLinePayload,
  ConnectMetaSocialPayload,
  ConnectTelegramPayload,
  ConnectWebchatPayload,
  ConnectWhatsAppPayload,
  ContactDTO,
  ConversationDTO,
  ConversationPriority,
  MessageDTO,
  NotificationWebhookDTO,
  NotificationWebhookEvent,
  NotificationWebhookProvider,
  QuickReplyDTO,
  RealtimeEvent,
  RoutingAction,
  RoutingCondition,
  RoutingRuleDTO,
  TagDTO,
  TaskDTO,
  WorkspaceDTO,
  WorkspaceInviteDTO,
  WorkspaceMemberDTO,
  WorkspaceSettingsDTO
} from '@unibox/shared';
import { supabase } from './supabase.ts';

export const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) || '').replace(/\/+$/, '');

export async function getAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || '';
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getAccessToken();
  const isFormData = init?.body instanceof FormData;
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers || {})
    }
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export async function downloadAuthenticatedCsv(path: string, filename: string): Promise<void> {
  const token = await getAccessToken();
  const res = await fetch(`${API_BASE}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
  if (!res.ok) {
    throw new Error(`导出失败 (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const api = {
  // Workspaces
  listWorkspaces: () => apiFetch<{ workspaces: WorkspaceDTO[] }>('/api/workspaces'),

  createWorkspace: (payload: { name: string; tagline?: string; accent_color?: string }) =>
    apiFetch<{ workspace: WorkspaceDTO }>('/api/workspaces', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  // Uploads
  uploadAttachment: (wsId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiFetch<{ attachment: AttachmentMeta }>(`/api/workspaces/${wsId}/uploads`, {
      method: 'POST',
      body: fd
    });
  },

  // Channels
  listChannels: (wsId: string) =>
    apiFetch<{ channels: ChannelAccountDTO[] }>(`/api/workspaces/${wsId}/channels`),

  testEmailChannel: (wsId: string, payload: ConnectEmailPayload) =>
    apiFetch<{ ok: boolean; message: string }>(`/api/workspaces/${wsId}/channels/email/test`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  connectEmailChannel: (wsId: string, payload: ConnectEmailPayload) =>
    apiFetch<{ channel: ChannelAccountDTO; syncing: boolean }>(
      `/api/workspaces/${wsId}/channels/email`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  testTelegramChannel: (wsId: string, payload: ConnectTelegramPayload) =>
    apiFetch<{ ok: boolean; message: string; bot?: { username: string; firstName: string } }>(
      `/api/workspaces/${wsId}/channels/telegram/test`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  connectTelegramChannel: (wsId: string, payload: ConnectTelegramPayload) =>
    apiFetch<{ channel: ChannelAccountDTO; syncing: boolean }>(
      `/api/workspaces/${wsId}/channels/telegram`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  testWhatsAppChannel: (wsId: string, payload: ConnectWhatsAppPayload) =>
    apiFetch<{ ok: boolean; message: string }>(`/api/workspaces/${wsId}/channels/whatsapp/test`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  connectWhatsAppChannel: (wsId: string, payload: ConnectWhatsAppPayload) =>
    apiFetch<{ channel: ChannelAccountDTO }>(`/api/workspaces/${wsId}/channels/whatsapp`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  testMetaSocialChannel: (wsId: string, payload: ConnectMetaSocialPayload) =>
    apiFetch<{ ok: boolean; message: string }>(`/api/workspaces/${wsId}/channels/meta/test`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  connectMetaSocialChannel: (wsId: string, payload: ConnectMetaSocialPayload) =>
    apiFetch<{ channel: ChannelAccountDTO }>(`/api/workspaces/${wsId}/channels/meta`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  testLineChannel: (wsId: string, payload: ConnectLinePayload) =>
    apiFetch<{ ok: boolean; message: string }>(`/api/workspaces/${wsId}/channels/line/test`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  connectLineChannel: (wsId: string, payload: ConnectLinePayload) =>
    apiFetch<{ channel: ChannelAccountDTO }>(`/api/workspaces/${wsId}/channels/line`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  connectWebchatChannel: (wsId: string, payload: ConnectWebchatPayload) =>
    apiFetch<{ channel: ChannelAccountDTO }>(`/api/workspaces/${wsId}/channels/webchat`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  syncChannel: (wsId: string, accountId: string) =>
    apiFetch<{ ok: boolean; newMessages: number; note?: string }>(
      `/api/workspaces/${wsId}/channels/${accountId}/sync`,
      { method: 'POST', body: '{}' }
    ),

  updateChannel: (
    wsId: string,
    accountId: string,
    payload: { display_name?: string; status?: 'connected' | 'paused'; config_public?: Record<string, unknown> }
  ) =>
    apiFetch<{ channel: ChannelAccountDTO }>(`/api/workspaces/${wsId}/channels/${accountId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }),

  deleteChannel: (wsId: string, accountId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/channels/${accountId}`, {
      method: 'DELETE'
    }),

  // Conversations
  listConversations: (
    wsId: string,
    params?: {
      accountId?: string;
      channelType?: string;
      q?: string;
      status?: string;
      assignee?: string;
      tagId?: string;
      priority?: string;
    }
  ) => {
    const qs = new URLSearchParams();
    if (params?.accountId && params.accountId !== 'all') qs.set('accountId', params.accountId);
    if (params?.channelType && params.channelType !== 'all') qs.set('channelType', params.channelType);
    if (params?.q) qs.set('q', params.q);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.assignee && params.assignee !== 'all') qs.set('assignee', params.assignee);
    if (params?.tagId && params.tagId !== 'all') qs.set('tagId', params.tagId);
    if (params?.priority && params.priority !== 'all') qs.set('priority', params.priority);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ conversations: ConversationDTO[] }>(
      `/api/workspaces/${wsId}/conversations${suffix}`
    );
  },

  getConversationMessages: (wsId: string, convId: string) =>
    apiFetch<{
      conversation: ConversationDTO;
      messages: MessageDTO[];
      relatedConversations: Array<{
        id: string;
        channel_type: string;
        subject: string;
        status: string;
        last_message_preview: string;
        last_message_at: string;
      }>;
      tasks: TaskDTO[];
    }>(`/api/workspaces/${wsId}/conversations/${convId}/messages`),

  replyConversation: (
    wsId: string,
    convId: string,
    payload: {
      bodyText: string;
      isInternal?: boolean;
      mentionedUserIds?: string[];
      cc?: string[];
      bcc?: string[];
      attachments?: AttachmentMeta[];
    }
  ) =>
    apiFetch<{ message: MessageDTO }>(`/api/workspaces/${wsId}/conversations/${convId}/reply`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  composeEmail: (
    wsId: string,
    payload: {
      channelAccountId: string;
      to: string;
      cc?: string[];
      bcc?: string[];
      subject: string;
      bodyText: string;
      attachments?: AttachmentMeta[];
    }
  ) =>
    apiFetch<{ conversationId: string; message: MessageDTO | null }>(
      `/api/workspaces/${wsId}/conversations/compose-email`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateConversation: (
    wsId: string,
    convId: string,
    payload: {
      status?: 'open' | 'snoozed' | 'closed';
      snoozed_until?: string | null;
      assignee_id?: string | null;
      priority?: ConversationPriority;
      ai_enabled?: boolean;
    }
  ) =>
    apiFetch<{ conversation: ConversationDTO }>(`/api/workspaces/${wsId}/conversations/${convId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }),

  addConversationTag: (wsId: string, convId: string, tagId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/conversations/${convId}/tags`, {
      method: 'POST',
      body: JSON.stringify({ tagId })
    }),

  removeConversationTag: (wsId: string, convId: string, tagId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/conversations/${convId}/tags/${tagId}`, {
      method: 'DELETE'
    }),

  // Contacts & Tags
  listTags: (wsId: string) => apiFetch<{ tags: TagDTO[] }>(`/api/workspaces/${wsId}/tags`),

  createTag: (wsId: string, payload: { name: string; color?: string }) =>
    apiFetch<{ tag: TagDTO }>(`/api/workspaces/${wsId}/tags`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  deleteTag: (wsId: string, tagId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/tags/${tagId}`, { method: 'DELETE' }),

  listContacts: (wsId: string, params?: { q?: string; tagId?: string; channelType?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.tagId && params.tagId !== 'all') qs.set('tagId', params.tagId);
    if (params?.channelType && params.channelType !== 'all') qs.set('channelType', params.channelType);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ contacts: ContactDTO[] }>(`/api/workspaces/${wsId}/contacts${suffix}`);
  },

  createContact: (
    wsId: string,
    payload: {
      display_name: string;
      email?: string | null;
      phone?: string | null;
      company?: string;
      notes?: string;
      custom_fields?: Record<string, string>;
    }
  ) =>
    apiFetch<{ contact: ContactDTO }>(`/api/workspaces/${wsId}/contacts`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  updateContact: (
    wsId: string,
    contactId: string,
    payload: {
      display_name?: string;
      email?: string | null;
      company?: string;
      phone?: string | null;
      notes?: string;
      custom_fields?: Record<string, string>;
    }
  ) =>
    apiFetch<{ contact: ContactDTO }>(`/api/workspaces/${wsId}/contacts/${contactId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }),

  deleteContact: (wsId: string, contactId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/contacts/${contactId}`, {
      method: 'DELETE'
    }),

  addContactTag: (wsId: string, contactId: string, tagId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/contacts/${contactId}/tags`, {
      method: 'POST',
      body: JSON.stringify({ tagId })
    }),

  removeContactTag: (wsId: string, contactId: string, tagId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/contacts/${contactId}/tags/${tagId}`, {
      method: 'DELETE'
    }),

  mergeContacts: (wsId: string, sourceContactId: string, targetContactId: string) =>
    apiFetch<{ ok: boolean; contact: ContactDTO }>(`/api/workspaces/${wsId}/contacts/merge`, {
      method: 'POST',
      body: JSON.stringify({ sourceContactId, targetContactId })
    }),

  // Quick Replies
  listQuickReplies: (wsId: string) =>
    apiFetch<{ quickReplies: QuickReplyDTO[] }>(`/api/workspaces/${wsId}/quick-replies`),

  createQuickReply: (
    wsId: string,
    payload: { shortcut: string; title: string; body: string; category?: string }
  ) =>
    apiFetch<{ quickReply: QuickReplyDTO }>(`/api/workspaces/${wsId}/quick-replies`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  updateQuickReply: (
    wsId: string,
    id: string,
    payload: Partial<{ shortcut: string; title: string; body: string; category: string }>
  ) =>
    apiFetch<{ quickReply: QuickReplyDTO }>(`/api/workspaces/${wsId}/quick-replies/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }),

  deleteQuickReply: (wsId: string, id: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/quick-replies/${id}`, {
      method: 'DELETE'
    }),

  // Tasks
  listTasks: (
    wsId: string,
    params?: { status?: string; assignee?: string; contactId?: string; conversationId?: string }
  ) => {
    const qs = new URLSearchParams();
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    if (params?.assignee && params.assignee !== 'all') qs.set('assignee', params.assignee);
    if (params?.contactId) qs.set('contactId', params.contactId);
    if (params?.conversationId) qs.set('conversationId', params.conversationId);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ tasks: TaskDTO[] }>(`/api/workspaces/${wsId}/tasks${suffix}`);
  },

  createTask: (
    wsId: string,
    payload: {
      title: string;
      description?: string;
      priority?: ConversationPriority;
      assignee_id?: string | null;
      conversation_id?: string | null;
      contact_id?: string | null;
      due_at?: string | null;
    }
  ) =>
    apiFetch<{ task: TaskDTO }>(`/api/workspaces/${wsId}/tasks`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  updateTask: (
    wsId: string,
    taskId: string,
    payload: Partial<{
      title: string;
      description: string;
      priority: ConversationPriority;
      status: 'open' | 'done';
      assignee_id: string | null;
      due_at: string | null;
    }>
  ) =>
    apiFetch<{ task: TaskDTO }>(`/api/workspaces/${wsId}/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }),

  deleteTask: (wsId: string, taskId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/tasks/${taskId}`, { method: 'DELETE' }),

  // Team & Invites
  getTeam: (wsId: string) =>
    apiFetch<{ members: WorkspaceMemberDTO[]; invites: WorkspaceInviteDTO[] }>(
      `/api/workspaces/${wsId}/team`
    ),

  createInvite: (wsId: string, payload: { email: string; role: 'admin' | 'agent' | 'member' }) =>
    apiFetch<{ invite: WorkspaceInviteDTO }>(`/api/workspaces/${wsId}/team/invites`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  deleteInvite: (wsId: string, inviteId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/team/invites/${inviteId}`, {
      method: 'DELETE'
    }),

  updateMemberRole: (wsId: string, memberId: string, role: 'admin' | 'agent' | 'member') =>
    apiFetch<{ member: WorkspaceMemberDTO }>(`/api/workspaces/${wsId}/team/members/${memberId}`, {
      method: 'PATCH',
      body: JSON.stringify({ role })
    }),

  removeMember: (wsId: string, memberId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/team/members/${memberId}`, {
      method: 'DELETE'
    }),

  previewInvite: (token: string) =>
    apiFetch<{
      invite: { email: string; role: string; workspaceName: string; expiresAt: string };
    }>(`/api/public/invites/${encodeURIComponent(token)}`),

  acceptInvite: (token: string) =>
    apiFetch<{ ok: boolean; workspaceId: string }>(`/api/invites/${encodeURIComponent(token)}/accept`, {
      method: 'POST',
      body: '{}'
    }),

  // Automation (Settings, Rules, Notification Webhooks)
  getSettings: (wsId: string) =>
    apiFetch<{ settings: WorkspaceSettingsDTO; isWithinBusinessHours: boolean }>(
      `/api/workspaces/${wsId}/settings`
    ),

  updateSettings: (wsId: string, payload: Partial<WorkspaceSettingsDTO>) =>
    apiFetch<{ settings: WorkspaceSettingsDTO; isWithinBusinessHours: boolean }>(
      `/api/workspaces/${wsId}/settings`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  listRules: (wsId: string) =>
    apiFetch<{ rules: RoutingRuleDTO[] }>(`/api/workspaces/${wsId}/rules`),

  createRule: (
    wsId: string,
    payload: {
      name: string;
      enabled?: boolean;
      priority?: number;
      match_mode?: 'all' | 'any';
      conditions: RoutingCondition[];
      actions: RoutingAction[];
    }
  ) =>
    apiFetch<{ rule: RoutingRuleDTO }>(`/api/workspaces/${wsId}/rules`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  updateRule: (
    wsId: string,
    ruleId: string,
    payload: Partial<{
      name: string;
      enabled: boolean;
      priority: number;
      match_mode: 'all' | 'any';
      conditions: RoutingCondition[];
      actions: RoutingAction[];
    }>
  ) =>
    apiFetch<{ rule: RoutingRuleDTO }>(`/api/workspaces/${wsId}/rules/${ruleId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }),

  deleteRule: (wsId: string, ruleId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/rules/${ruleId}`, { method: 'DELETE' }),

  simulateRules: (
    wsId: string,
    payload: {
      channelType: string;
      channelAccountId?: string;
      sender?: string;
      text: string;
      outOfHours?: boolean;
    }
  ) =>
    apiFetch<{
      matchedCount: number;
      matchedRules: Array<{ id: string; name: string; priority: number; actions: RoutingAction[] }>;
    }>(`/api/workspaces/${wsId}/rules/simulate`, {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  listNotificationWebhooks: (wsId: string) =>
    apiFetch<{ webhooks: NotificationWebhookDTO[] }>(
      `/api/workspaces/${wsId}/notification-webhooks`
    ),

  createNotificationWebhook: (
    wsId: string,
    payload: {
      name: string;
      provider: NotificationWebhookProvider;
      url: string;
      events: NotificationWebhookEvent[];
      enabled?: boolean;
    }
  ) =>
    apiFetch<{ webhook: NotificationWebhookDTO }>(
      `/api/workspaces/${wsId}/notification-webhooks`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  updateNotificationWebhook: (
    wsId: string,
    hookId: string,
    payload: Partial<{ name: string; enabled: boolean; events: NotificationWebhookEvent[] }>
  ) =>
    apiFetch<{ webhook: NotificationWebhookDTO }>(
      `/api/workspaces/${wsId}/notification-webhooks/${hookId}`,
      { method: 'PATCH', body: JSON.stringify(payload) }
    ),

  deleteNotificationWebhook: (wsId: string, hookId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/notification-webhooks/${hookId}`, {
      method: 'DELETE'
    }),

  testNotificationWebhook: (wsId: string, hookId: string) =>
    apiFetch<{ ok: boolean; status: string }>(
      `/api/workspaces/${wsId}/notification-webhooks/${hookId}/test`,
      { method: 'POST', body: '{}' }
    ),

  // Analytics
  getAnalytics: (wsId: string, range: '7d' | '30d' | '90d' = '7d') =>
    apiFetch<AnalyticsResponseDTO>(`/api/workspaces/${wsId}/analytics?range=${range}`)
};

export function connectWorkspaceWs(
  workspaceId: string,
  onEvent: (ev: RealtimeEvent) => void
): () => void {
  let closed = false;
  let socket: WebSocket | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const open = async () => {
    if (closed) return;
    const token = await getAccessToken();
    if (!token || closed) return;

    const base = API_BASE
      ? API_BASE.replace(/^http/, 'ws')
      : `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}`;
    const url = `${base}/ws?token=${encodeURIComponent(token)}&workspaceId=${encodeURIComponent(workspaceId)}`;

    socket = new WebSocket(url);
    socket.onmessage = (evt) => {
      try {
        const parsed = JSON.parse(String(evt.data)) as RealtimeEvent;
        onEvent(parsed);
      } catch {
        // ignore
      }
    };
    socket.onclose = () => {
      if (!closed) retryTimer = setTimeout(open, 3500);
    };
  };

  void open();

  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (socket && socket.readyState <= 1) socket.close();
  };
}
