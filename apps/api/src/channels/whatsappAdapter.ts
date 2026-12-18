import crypto from 'node:crypto';
import type { AttachmentMeta } from '@workai/shared';

export interface WhatsAppInboundItem {
  externalMessageId: string;
  externalThreadKey: string;
  externalContactId: string;
  contactHandle: string;
  contactName: string;
  phone: string;
  direction: 'inbound';
  bodyText: string;
  attachments: AttachmentMeta[];
  sentAt: string;
}

const GRAPH_BASE = 'https://graph.facebook.com/v21.0';

export function verifyMetaSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  appSecret: string | undefined
): boolean {
  if (!appSecret) return true;
  if (!signatureHeader || !signatureHeader.startsWith('sha256=')) return false;
  const expected =
    'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex');
  const a = Buffer.from(signatureHeader, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export const whatsappAdapter = {
  async verifyCredentials(
    phoneNumberId: string,
    accessToken: string
  ): Promise<{ displayPhoneNumber: string; verifiedName: string }> {
    const url = `${GRAPH_BASE}/${encodeURIComponent(phoneNumberId.trim())}?fields=display_phone_number,verified_name`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken.trim()}` },
      signal: AbortSignal.timeout(15000)
    });
    const data = (await res.json()) as {
      display_phone_number?: string;
      verified_name?: string;
      error?: { message?: string };
    };
    if (!res.ok || data.error) {
      throw new Error(data.error?.message || `Meta Graph API 验证失败 (${res.status})`);
    }
    return {
      displayPhoneNumber: data.display_phone_number || phoneNumberId,
      verifiedName: data.verified_name || 'WhatsApp Business'
    };
  },

  parseWebhook(payload: unknown): WhatsAppInboundItem[] {
    const body = payload as {
      entry?: Array<{
        changes?: Array<{
          value?: {
            contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
            messages?: Array<{
              id?: string;
              from?: string;
              timestamp?: string;
              type?: string;
              text?: { body?: string };
              image?: { caption?: string; mime_type?: string };
              document?: { filename?: string; caption?: string; mime_type?: string };
              audio?: { mime_type?: string };
              button?: { text?: string };
              interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
            }>;
          };
        }>;
      }>;
    };

    const items: WhatsAppInboundItem[] = [];
    for (const entry of body.entry || []) {
      for (const ch of entry.changes || []) {
        const val = ch.value;
        if (!val?.messages) continue;
        const nameByWa = new Map<string, string>();
        for (const c of val.contacts || []) {
          if (c.wa_id && c.profile?.name) nameByWa.set(c.wa_id, c.profile.name);
        }

        for (const m of val.messages) {
          if (!m.from || !m.id) continue;
          const waId = m.from;
          const phone = waId.startsWith('+') ? waId : `+${waId}`;
          const contactName = nameByWa.get(waId) || phone;
          const attachments: AttachmentMeta[] = [];
          let bodyText = '';

          if (m.type === 'text') {
            bodyText = m.text?.body || '';
          } else if (m.type === 'image') {
            attachments.push({ filename: 'whatsapp_image.jpg', contentType: m.image?.mime_type || 'image/jpeg', size: 0 });
            bodyText = m.image?.caption || '[图片]';
          } else if (m.type === 'document') {
            attachments.push({
              filename: m.document?.filename || 'document',
              contentType: m.document?.mime_type || 'application/octet-stream',
              size: 0
            });
            bodyText = m.document?.caption || `[文件] ${m.document?.filename || '附件'}`;
          } else if (m.type === 'audio') {
            attachments.push({ filename: 'voice.ogg', contentType: m.audio?.mime_type || 'audio/ogg', size: 0 });
            bodyText = '[语音消息]';
          } else if (m.type === 'button') {
            bodyText = m.button?.text || '[按钮回复]';
          } else if (m.type === 'interactive') {
            bodyText =
              m.interactive?.button_reply?.title ||
              m.interactive?.list_reply?.title ||
              '[交互消息]';
          } else {
            bodyText = `[${m.type || '消息'}]`;
          }

          items.push({
            externalMessageId: m.id,
            externalThreadKey: `wa:${waId}`,
            externalContactId: waId,
            contactHandle: phone,
            contactName,
            phone,
            direction: 'inbound',
            bodyText: bodyText.trim() || '[空消息]',
            attachments,
            sentAt: m.timestamp
              ? new Date(Number(m.timestamp) * 1000).toISOString()
              : new Date().toISOString()
          });
        }
      }
    }
    return items;
  },

  async sendOutbound(
    phoneNumberId: string,
    accessToken: string,
    toWaId: string,
    text: string
  ): Promise<{ externalMessageId: string; sentAt: string }> {
    const url = `${GRAPH_BASE}/${encodeURIComponent(phoneNumberId.trim())}/messages`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken.trim()}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: toWaId.replace(/^\+/, ''),
        type: 'text',
        text: { preview_url: false, body: text }
      }),
      signal: AbortSignal.timeout(15000)
    });
    const data = (await res.json()) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string };
    };
    if (!res.ok || data.error) {
      throw new Error(data.error?.message || `WhatsApp 发送失败 (${res.status})`);
    }
    return {
      externalMessageId: data.messages?.[0]?.id || `wa_out:${Date.now()}`,
      sentAt: new Date().toISOString()
    };
  }
};
