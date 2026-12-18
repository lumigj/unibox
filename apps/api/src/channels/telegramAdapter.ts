import type { AttachmentMeta } from '@unibox/shared';

export interface TelegramBotInfo {
  id: number;
  username: string;
  firstName: string;
}

export interface TelegramMediaRef {
  fileId: string;
  filename: string;
  contentType: string;
  size: number;
}

export interface TelegramInboundItem {
  externalMessageId: string;
  externalThreadKey: string;
  externalContactId: string;
  contactHandle: string;
  contactName: string;
  direction: 'inbound';
  bodyText: string;
  attachments: AttachmentMeta[];
  mediaRefs: TelegramMediaRef[];
  sentAt: string;
}

interface TgApiResp<T> {
  ok: boolean;
  result?: T;
  description?: string;
}

interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  edited_message?: TgMessage;
}

interface TgMessage {
  message_id: number;
  date: number;
  chat: {
    id: number;
    type: string;
    title?: string;
    username?: string;
    first_name?: string;
    last_name?: string;
  };
  from?: {
    id: number;
    is_bot?: boolean;
    first_name?: string;
    last_name?: string;
    username?: string;
  };
  text?: string;
  caption?: string;
  photo?: Array<{ file_id: string; file_size?: number }>;
  document?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
  voice?: { file_id: string; duration?: number; mime_type?: string; file_size?: number };
  audio?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
  sticker?: { emoji?: string };
}

async function tgCall<T>(token: string, method: string, body?: Record<string, unknown>): Promise<T> {
  const url = `https://api.telegram.org/bot${encodeURIComponent(token.trim())}/${method}`;
  const res = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000)
  });

  const data = (await res.json()) as TgApiResp<T>;
  if (!res.ok || !data.ok || data.result === undefined) {
    throw new Error(data.description || `Telegram API 请求失败 (${res.status})`);
  }
  return data.result;
}

export const telegramAdapter = {
  async verifyBotToken(botToken: string): Promise<TelegramBotInfo> {
    const me = await tgCall<{ id: number; username?: string; first_name?: string }>(
      botToken,
      'getMe'
    );
    return {
      id: me.id,
      username: me.username || `bot_${me.id}`,
      firstName: me.first_name || me.username || 'Telegram Bot'
    };
  },

  async clearWebhook(botToken: string): Promise<void> {
    await tgCall<boolean>(botToken, 'deleteWebhook', { drop_pending_updates: false });
  },

  async downloadFile(botToken: string, fileId: string): Promise<Buffer | null> {
    try {
      const fileInfo = await tgCall<{ file_path?: string; file_size?: number }>(botToken, 'getFile', {
        file_id: fileId
      });
      if (!fileInfo.file_path) return null;
      if (fileInfo.file_size && fileInfo.file_size > 15 * 1024 * 1024) return null;

      const fileUrl = `https://api.telegram.org/file/bot${encodeURIComponent(botToken.trim())}/${fileInfo.file_path}`;
      const res = await fetch(fileUrl, { signal: AbortSignal.timeout(20000) });
      if (!res.ok) return null;
      const ab = await res.arrayBuffer();
      return Buffer.from(ab);
    } catch {
      return null;
    }
  },

  async fetchUpdates(
    botToken: string,
    rawCursor: Record<string, unknown>
  ): Promise<{ messages: TelegramInboundItem[]; nextCursor: Record<string, unknown> }> {
    const lastUpdateId = Number(rawCursor?.lastUpdateId || 0);
    const params: Record<string, unknown> = {
      limit: 50,
      timeout: 0,
      allowed_updates: ['message', 'edited_message']
    };
    if (lastUpdateId > 0) {
      params.offset = lastUpdateId + 1;
    }

    let updates: TgUpdate[];
    try {
      updates = await tgCall<TgUpdate[]>(botToken, 'getUpdates', params);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/webhook is active|can't use getUpdates/i.test(msg)) {
        await this.clearWebhook(botToken);
        updates = await tgCall<TgUpdate[]>(botToken, 'getUpdates', params);
      } else {
        throw err;
      }
    }

    let maxUpdateId = lastUpdateId;
    const items: TelegramInboundItem[] = [];

    for (const upd of updates) {
      if (upd.update_id > maxUpdateId) maxUpdateId = upd.update_id;
      const m = upd.message || upd.edited_message;
      if (!m || !m.chat) continue;
      if (m.from?.is_bot) continue;

      const chatId = String(m.chat.id);
      const fromName = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ').trim();
      const chatName = [m.chat.first_name, m.chat.last_name].filter(Boolean).join(' ').trim();
      const username = m.from?.username || m.chat.username || '';
      const displayName = m.chat.title || fromName || chatName || (username ? `@${username}` : `Telegram ${chatId}`);
      const handle = username ? `@${username}` : `tg:${chatId}`;

      const attachments: AttachmentMeta[] = [];
      const mediaRefs: TelegramMediaRef[] = [];
      let bodyText = (m.text || m.caption || '').trim();

      if (m.document) {
        const meta = {
          filename: m.document.file_name || 'document',
          contentType: m.document.mime_type || 'application/octet-stream',
          size: m.document.file_size || 0
        };
        attachments.push(meta);
        if (m.document.file_id) mediaRefs.push({ fileId: m.document.file_id, ...meta });
        if (!bodyText) bodyText = `[文件] ${meta.filename}`;
      } else if (m.photo && m.photo.length > 0) {
        const largest = m.photo[m.photo.length - 1];
        const meta = {
          filename: `photo_${m.message_id}.jpg`,
          contentType: 'image/jpeg',
          size: largest.file_size || 0
        };
        attachments.push(meta);
        if (largest.file_id) mediaRefs.push({ fileId: largest.file_id, ...meta });
        if (!bodyText) bodyText = '[图片]';
      } else if (m.voice) {
        const meta = {
          filename: `voice_${m.voice.duration || 0}s.ogg`,
          contentType: m.voice.mime_type || 'audio/ogg',
          size: m.voice.file_size || 0
        };
        attachments.push(meta);
        if (m.voice.file_id) mediaRefs.push({ fileId: m.voice.file_id, ...meta });
        if (!bodyText) bodyText = `[语音消息 ${m.voice.duration || 0}s]`;
      } else if (m.audio) {
        const meta = {
          filename: m.audio.file_name || 'audio.mp3',
          contentType: m.audio.mime_type || 'audio/mpeg',
          size: m.audio.file_size || 0
        };
        attachments.push(meta);
        if (m.audio.file_id) mediaRefs.push({ fileId: m.audio.file_id, ...meta });
        if (!bodyText) bodyText = `[音频] ${meta.filename}`.trim();
      } else if (m.sticker) {
        if (!bodyText) bodyText = `[贴纸] ${m.sticker.emoji || ''}`.trim();
      }

      if (!bodyText) bodyText = '[非文本消息]';

      items.push({
        externalMessageId: `tg:${chatId}:${m.message_id}`,
        externalThreadKey: `tg:${chatId}`,
        externalContactId: chatId,
        contactHandle: handle,
        contactName: displayName,
        direction: 'inbound',
        bodyText,
        attachments,
        mediaRefs,
        sentAt: new Date((m.date || Math.floor(Date.now() / 1000)) * 1000).toISOString()
      });
    }

    return {
      messages: items,
      nextCursor: { ...rawCursor, lastUpdateId: maxUpdateId }
    };
  },

  async sendOutbound(
    botToken: string,
    chatId: string,
    text: string
  ): Promise<{ externalMessageId: string; sentAt: string }> {
    const sent = await tgCall<{ message_id: number; date: number }>(botToken, 'sendMessage', {
      chat_id: chatId,
      text
    });
    return {
      externalMessageId: `tg:${chatId}:${sent.message_id}`,
      sentAt: new Date((sent.date || Math.floor(Date.now() / 1000)) * 1000).toISOString()
    };
  },

  async sendOutboundAttachment(
    botToken: string,
    chatId: string,
    caption: string,
    file: { filename: string; contentType: string; buffer: Buffer }
  ): Promise<{ externalMessageId: string; sentAt: string }> {
    const isPhoto = /^image\/(jpeg|jpg|png|webp)$/i.test(file.contentType);
    const method = isPhoto ? 'sendPhoto' : 'sendDocument';
    const fieldName = isPhoto ? 'photo' : 'document';

    const form = new FormData();
    form.append('chat_id', chatId);
    if (caption.trim()) {
      form.append('caption', caption.trim().slice(0, 1000));
    }
    form.append(fieldName, new Blob([new Uint8Array(file.buffer)], { type: file.contentType }), file.filename);

    const url = `https://api.telegram.org/bot${encodeURIComponent(botToken.trim())}/${method}`;
    const res = await fetch(url, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(25000)
    });
    const data = (await res.json()) as TgApiResp<{ message_id: number; date: number }>;
    if (!res.ok || !data.ok || !data.result) {
      throw new Error(data.description || `Telegram 附件发送失败 (${res.status})`);
    }
    return {
      externalMessageId: `tg:${chatId}:${data.result.message_id}`,
      sentAt: new Date((data.result.date || Math.floor(Date.now() / 1000)) * 1000).toISOString()
    };
  }
};
