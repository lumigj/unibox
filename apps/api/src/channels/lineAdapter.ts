import crypto from 'node:crypto';
import type { AttachmentMeta } from '@unibox/shared';
import type { GenericInboundItem } from '../services/syncService.js';

export interface LineBotInfo {
  userId: string;
  basicId: string;
  displayName: string;
}

export function verifyLineSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  channelSecret: string
): boolean {
  if (!channelSecret) return true;
  if (!signatureHeader) return false;
  const expected = crypto
    .createHmac('sha256', channelSecret)
    .update(rawBody, 'utf8')
    .digest('base64');
  const a = Buffer.from(signatureHeader);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function fetchLineProfile(accessToken: string, userId: string): Promise<string> {
  try {
    const res = await fetch(`https://api.line.me/v2/bot/profile/${encodeURIComponent(userId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(6000)
    });
    if (!res.ok) return `LINE ${userId.slice(-6)}`;
    const data = (await res.json()) as { displayName?: string };
    return data.displayName || `LINE ${userId.slice(-6)}`;
  } catch {
    return `LINE ${userId.slice(-6)}`;
  }
}

export const lineAdapter = {
  async verifyCredentials(channelAccessToken: string): Promise<LineBotInfo> {
    const res = await fetch('https://api.line.me/v2/bot/info', {
      headers: { Authorization: `Bearer ${channelAccessToken.trim()}` },
      signal: AbortSignal.timeout(12000)
    });
    const data = (await res.json()) as {
      userId?: string;
      basicId?: string;
      displayName?: string;
      message?: string;
    };
    if (!res.ok || !data.userId) {
      throw new Error(data.message || `LINE 凭证校验失败 (${res.status})`);
    }
    return {
      userId: data.userId,
      basicId: data.basicId || data.userId,
      displayName: data.displayName || 'LINE Official Account'
    };
  },

  async parseWebhook(body: unknown, channelAccessToken: string): Promise<GenericInboundItem[]> {
    const items: GenericInboundItem[] = [];
    const payload = body as {
      events?: Array<{
        type?: string;
        timestamp?: number;
        source?: { type?: string; userId?: string; groupId?: string; roomId?: string };
        message?: {
          id?: string;
          type?: string;
          text?: string;
          fileName?: string;
          fileSize?: number;
        };
      }>;
    };

    for (const ev of payload?.events || []) {
      if (ev.type !== 'message' || !ev.message || !ev.source) continue;
      const peerId = ev.source.userId || ev.source.groupId || ev.source.roomId;
      if (!peerId) continue;

      const msgType = ev.message.type || 'text';
      let bodyText = '';
      const attachments: AttachmentMeta[] = [];

      if (msgType === 'text') {
        bodyText = (ev.message.text || '').trim();
      } else if (msgType === 'image') {
        bodyText = '[LINE 图片]';
        attachments.push({ filename: 'line_image.jpg', contentType: 'image/jpeg', size: 0 });
      } else if (msgType === 'file') {
        bodyText = `[LINE 文件] ${ev.message.fileName || '附件'}`;
        attachments.push({
          filename: ev.message.fileName || 'file',
          contentType: 'application/octet-stream',
          size: ev.message.fileSize || 0
        });
      } else {
        bodyText = `[LINE ${msgType}]`;
      }

      if (!bodyText) continue;

      const displayName = ev.source.userId
        ? await fetchLineProfile(channelAccessToken, ev.source.userId)
        : `LINE Group ${peerId.slice(-6)}`;

      items.push({
        externalMessageId: `line:${ev.message.id || Date.now()}`,
        externalThreadKey: `line:${peerId}`,
        externalContactId: peerId,
        contactHandle: `line:${peerId.slice(0, 12)}`,
        contactName: displayName,
        direction: 'inbound',
        bodyText,
        attachments,
        sentAt: new Date(ev.timestamp || Date.now()).toISOString()
      });
    }

    return items;
  },

  async sendOutbound(
    channelAccessToken: string,
    toId: string,
    text: string,
    imageUrl?: string
  ): Promise<{ externalMessageId: string; sentAt: string }> {
    const messages: Array<Record<string, unknown>> = [];
    if (text.trim()) {
      messages.push({ type: 'text', text: text.trim().slice(0, 4900) });
    }
    if (imageUrl && imageUrl.startsWith('https://')) {
      messages.push({
        type: 'image',
        originalContentUrl: imageUrl,
        previewImageUrl: imageUrl
      });
    }
    if (messages.length === 0) {
      throw new Error('LINE 消息内容不能为空');
    }

    const res = await fetch('https://api.line.me/v2/bot/message/push', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${channelAccessToken.trim()}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ to: toId, messages }),
      signal: AbortSignal.timeout(15000)
    });

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(errBody.message || `LINE 发送失败 (${res.status})`);
    }

    return {
      externalMessageId: `line_out:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`,
      sentAt: new Date().toISOString()
    };
  }
};
