import type { AttachmentMeta } from '@unibox/shared';

export interface MetaSocialInboundItem {
  externalMessageId: string;
  externalThreadKey: string;
  externalContactId: string;
  contactHandle: string;
  contactName: string;
  direction: 'inbound' | 'outbound';
  bodyText: string;
  attachments: AttachmentMeta[];
  sentAt: string;
}

const GRAPH_BASE = 'https://graph.facebook.com/v21.0';

export const metaSocialAdapter = {
  async verifyPage(
    pageId: string,
    accessToken: string
  ): Promise<{ id: string; name: string }> {
    const url = `${GRAPH_BASE}/${encodeURIComponent(pageId.trim())}?fields=id,name`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken.trim()}` },
      signal: AbortSignal.timeout(15000)
    });
    const data = (await res.json()) as {
      id?: string;
      name?: string;
      error?: { message?: string };
    };
    if (!res.ok || data.error) {
      throw new Error(data.error?.message || `Meta Page / IG Token 验证失败 (${res.status})`);
    }
    return {
      id: data.id || pageId,
      name: data.name || pageId
    };
  },

  parseWebhook(payload: unknown, channelType: 'messenger' | 'instagram'): MetaSocialInboundItem[] {
    const prefix = channelType === 'instagram' ? 'ig' : 'fb';
    const body = payload as {
      entry?: Array<{
        messaging?: Array<{
          sender?: { id?: string };
          recipient?: { id?: string };
          timestamp?: number;
          message?: {
            mid?: string;
            text?: string;
            is_echo?: boolean;
            attachments?: Array<{ type?: string; payload?: { url?: string } }>;
          };
        }>;
      }>;
    };

    const items: MetaSocialInboundItem[] = [];
    for (const entry of body.entry || []) {
      for (const ev of entry.messaging || []) {
        if (!ev.message?.mid) continue;
        const isEcho = Boolean(ev.message.is_echo);
        const contactId = isEcho ? ev.recipient?.id : ev.sender?.id;
        if (!contactId) continue;

        const attachments: AttachmentMeta[] = (ev.message.attachments || []).map((a, idx) => ({
          filename: `${a.type || 'attachment'}_${idx + 1}`,
          contentType: a.type === 'image' ? 'image/jpeg' : 'application/octet-stream',
          size: 0
        }));

        const bodyText =
          (ev.message.text || '').trim() ||
          (attachments.length ? `[${attachments[0].filename}]` : '[非文本消息]');

        items.push({
          externalMessageId: ev.message.mid,
          externalThreadKey: `${prefix}:${contactId}`,
          externalContactId: contactId,
          contactHandle: `${prefix}:${contactId}`,
          contactName: `${channelType === 'instagram' ? 'IG' : 'FB'} User ${contactId.slice(-4)}`,
          direction: isEcho ? 'outbound' : 'inbound',
          bodyText,
          attachments,
          sentAt: ev.timestamp ? new Date(ev.timestamp).toISOString() : new Date().toISOString()
        });
      }
    }
    return items;
  },

  async sendOutbound(
    accessToken: string,
    recipientId: string,
    text: string
  ): Promise<{ externalMessageId: string; sentAt: string }> {
    const url = `${GRAPH_BASE}/me/messages`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken.trim()}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_type: 'RESPONSE',
        recipient: { id: recipientId },
        message: { text }
      }),
      signal: AbortSignal.timeout(15000)
    });
    const data = (await res.json()) as {
      message_id?: string;
      error?: { message?: string };
    };
    if (!res.ok || data.error) {
      throw new Error(data.error?.message || `Meta 私信发送失败 (${res.status})`);
    }
    return {
      externalMessageId: data.message_id || `meta_out:${Date.now()}`,
      sentAt: new Date().toISOString()
    };
  }
};
