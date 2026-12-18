import type {
  ChannelAccountDTO,
  ConnectEmailPayload,
  ContactDTO,
  ConversationDTO,
  MessageDTO,
  RealtimeEvent,
  WorkspaceDTO
} from '@workai/shared';
import { supabase } from './supabase.ts';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) || '';

async function getAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || '';
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getAccessToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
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

export const api = {
  listWorkspaces: () => apiFetch<{ workspaces: WorkspaceDTO[] }>('/api/workspaces'),

  createWorkspace: (payload: { name: string; tagline?: string; accent_color?: string }) =>
    apiFetch<{ workspace: WorkspaceDTO }>('/api/workspaces', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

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
      {
        method: 'POST',
        body: JSON.stringify(payload)
      }
    ),

  syncChannel: (wsId: string, accountId: string) =>
    apiFetch<{ ok: boolean; newMessages: number }>(
      `/api/workspaces/${wsId}/channels/${accountId}/sync`,
      { method: 'POST', body: '{}' }
    ),

  updateChannel: (
    wsId: string,
    accountId: string,
    payload: { display_name?: string; status?: 'connected' | 'paused' }
  ) =>
    apiFetch<{ channel: ChannelAccountDTO }>(`/api/workspaces/${wsId}/channels/${accountId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }),

  deleteChannel: (wsId: string, accountId: string) =>
    apiFetch<{ ok: boolean }>(`/api/workspaces/${wsId}/channels/${accountId}`, {
      method: 'DELETE'
    }),

  listConversations: (
    wsId: string,
    params?: { accountId?: string; q?: string; status?: string }
  ) => {
    const qs = new URLSearchParams();
    if (params?.accountId && params.accountId !== 'all') qs.set('accountId', params.accountId);
    if (params?.q) qs.set('q', params.q);
    if (params?.status && params.status !== 'all') qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ conversations: ConversationDTO[] }>(
      `/api/workspaces/${wsId}/conversations${suffix}`
    );
  },

  getConversationMessages: (wsId: string, convId: string) =>
    apiFetch<{ conversation: ConversationDTO; messages: MessageDTO[] }>(
      `/api/workspaces/${wsId}/conversations/${convId}/messages`
    ),

  replyConversation: (wsId: string, convId: string, bodyText: string) =>
    apiFetch<{ message: MessageDTO }>(`/api/workspaces/${wsId}/conversations/${convId}/reply`, {
      method: 'POST',
      body: JSON.stringify({ bodyText })
    }),

  updateConversation: (
    wsId: string,
    convId: string,
    payload: { status?: 'open' | 'snoozed' | 'closed'; ai_enabled?: boolean }
  ) =>
    apiFetch<{ conversation: ConversationDTO }>(`/api/workspaces/${wsId}/conversations/${convId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    }),

  updateContact: (
    wsId: string,
    contactId: string,
    payload: { display_name?: string; company?: string; phone?: string | null; notes?: string }
  ) =>
    apiFetch<{ contact: ContactDTO }>(`/api/workspaces/${wsId}/contacts/${contactId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload)
    })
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
        // ignore malformed frames
      }
    };
    socket.onclose = () => {
      if (!closed) {
        retryTimer = setTimeout(open, 3500);
      }
    };
  };

  void open();

  return () => {
    closed = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (socket && socket.readyState <= 1) socket.close();
  };
}
