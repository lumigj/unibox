import { ImapFlow } from 'imapflow';
import { simpleParser, type AddressObject } from 'mailparser';
import nodemailer from 'nodemailer';
import type { AttachmentMeta } from '@unibox/shared';
import type {
  ChannelAdapter,
  OutboundSendPayload,
  OutboundSendResult,
  SyncFetchResult,
  UnifiedSyncedMessage
} from './types.js';

export interface EmailAccountCredentials {
  displayName: string;
  accountAddress: string;
  username: string;
  password: string;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
}

interface EmailSyncCursor {
  inboxLastUid?: number;
  sentLastUid?: number;
  sentFolderPath?: string;
}

function createImapClient(cfg: EmailAccountCredentials): ImapFlow {
  return new ImapFlow({
    host: cfg.imapHost,
    port: cfg.imapPort,
    secure: cfg.imapSecure,
    auth: {
      user: cfg.username,
      pass: cfg.password
    },
    logger: false,
    connectionTimeout: 15000,
    greetingTimeout: 12000,
    socketTimeout: 25000
  });
}

function createSmtpTransporter(cfg: EmailAccountCredentials) {
  return nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpSecure,
    auth: {
      user: cfg.username,
      pass: cfg.password
    },
    connectionTimeout: 15000,
    greetingTimeout: 12000,
    socketTimeout: 20000
  });
}

function extractAllAddresses(obj: AddressObject | AddressObject[] | undefined): string[] {
  if (!obj) return [];
  const list = Array.isArray(obj) ? obj : [obj];
  const out: string[] = [];
  for (const item of list) {
    for (const v of item.value || []) {
      const addr = (v.address || '').trim().toLowerCase();
      if (addr && !out.includes(addr)) out.push(addr);
    }
  }
  return out;
}

function extractFirstAddress(obj: AddressObject | AddressObject[] | undefined): { address: string; name: string } {
  if (!obj) return { address: '', name: '' };
  const list = Array.isArray(obj) ? obj : [obj];
  for (const item of list) {
    if (item.value && item.value.length > 0) {
      const first = item.value[0];
      const addr = (first.address || '').trim().toLowerCase();
      const name = (first.name || '').trim();
      if (addr) return { address: addr, name };
    }
  }
  return { address: '', name: '' };
}

function stripQuotedText(rawText: string): string {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';
  const lines = normalized.split('\n');
  const cutPatterns = [
    /^On .+wrote:\s*$/i,
    /^在 .+写道[：:]\s*$/,
    /^-{2,}\s*Original Message\s*-{2,}$/i,
    /^-{2,}\s*原始邮件\s*-{2,}$/,
    /^From:\s.+$/i
  ];
  const out: string[] = [];
  for (const line of lines) {
    if (cutPatterns.some((re) => re.test(line.trim()))) break;
    if (line.trim().startsWith('>') && out.length > 0) continue;
    out.push(line);
  }
  const cleaned = out.join('\n').trim();
  return cleaned || normalized;
}

function htmlToPlainText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function normalizeEmailSubject(subject: string): string {
  let s = (subject || '').trim();
  const prefix = /^(?:(?:re|fwd|fw|回复|转发)\s*[:：]\s*)+/i;
  while (prefix.test(s)) {
    s = s.replace(prefix, '').trim();
  }
  return s || '(No Subject)';
}

function normalizeMessageId(id: string | undefined | null): string | null {
  if (!id) return null;
  const trimmed = id.trim();
  return trimmed || null;
}

async function detectSentFolder(client: ImapFlow): Promise<string | null> {
  try {
    const boxes = await client.list();
    const bySpecial = boxes.find((b) => b.specialUse === '\\Sent');
    if (bySpecial) return bySpecial.path;
    const candidateNames = new Set([
      '[gmail]/sent mail',
      'sent',
      'sent items',
      'sent messages',
      '已发送'
    ]);
    const byName = boxes.find((b) => candidateNames.has(b.path.toLowerCase()));
    return byName ? byName.path : null;
  } catch {
    return null;
  }
}

async function fetchFolderMessages(
  client: ImapFlow,
  folderPath: string,
  isSentFolder: boolean,
  ownEmail: string,
  lastUid: number | undefined,
  limit: number
): Promise<{ messages: UnifiedSyncedMessage[]; maxUid: number }> {
  const lock = await client.getMailboxLock(folderPath);
  const results: UnifiedSyncedMessage[] = [];
  let maxUid = lastUid ?? 0;

  try {
    const total = client.mailbox ? client.mailbox.exists : 0;
    if (!total) return { messages: [], maxUid };

    let range: string;
    let useUid = false;

    if (lastUid && lastUid > 0) {
      range = `${lastUid + 1}:*`;
      useUid = true;
    } else {
      const startSeq = Math.max(1, total - limit + 1);
      range = `${startSeq}:${total}`;
      useUid = false;
    }

    for await (const msg of client.fetch(
      range,
      { uid: true, envelope: true, internalDate: true, source: true },
      { uid: useUid }
    )) {
      if (lastUid && msg.uid <= lastUid) continue;
      if (msg.uid > maxUid) maxUid = msg.uid;
      if (!msg.source) continue;

      const parsed = await simpleParser(msg.source);
      const from = extractFirstAddress(parsed.from);
      const to = extractFirstAddress(parsed.to);
      const ccAddresses = extractAllAddresses(parsed.cc);

      const direction: 'inbound' | 'outbound' =
        isSentFolder || from.address === ownEmail ? 'outbound' : 'inbound';

      const counterparty =
        direction === 'inbound'
          ? { address: from.address || ownEmail, name: from.name || from.address }
          : { address: to.address || ownEmail, name: to.name || to.address };

      if (!counterparty.address) continue;

      const rawText = parsed.text
        ? parsed.text
        : typeof parsed.html === 'string'
          ? htmlToPlainText(parsed.html)
          : '';
      const bodyText = stripQuotedText(rawText) || '(空正文)';
      const subject = (parsed.subject || '').trim() || '(无主题)';
      const extId =
        normalizeMessageId(parsed.messageId) ||
        `uid:${folderPath.toLowerCase()}:${msg.uid}`;

      const refsRaw = parsed.references;
      const referencesHeader = Array.isArray(refsRaw)
        ? refsRaw.join(' ')
        : typeof refsRaw === 'string'
          ? refsRaw
          : null;

      const attachments: AttachmentMeta[] = [];
      const rawAttachments: Array<{
        filename: string;
        contentType: string;
        size: number;
        content: Buffer;
      }> = [];
      for (const a of (parsed.attachments || []).slice(0, 5)) {
        const filename = a.filename || 'attachment';
        const contentType = a.contentType || 'application/octet-stream';
        const size = a.size || (Buffer.isBuffer(a.content) ? a.content.length : 0);
        attachments.push({ filename, contentType, size });
        if (Buffer.isBuffer(a.content) && a.content.length > 0 && a.content.length <= 10 * 1024 * 1024) {
          rawAttachments.push({ filename, contentType, size: a.content.length, content: a.content });
        }
      }

      const sentDate =
        parsed.date instanceof Date
          ? parsed.date
          : msg.internalDate instanceof Date
            ? msg.internalDate
            : new Date();

      results.push({
        externalMessageId: extId,
        inReplyTo: normalizeMessageId(parsed.inReplyTo),
        referencesHeader,
        direction,
        counterpartyAddress: counterparty.address,
        counterpartyName: counterparty.name || counterparty.address.split('@')[0],
        senderAddress: from.address || ownEmail,
        senderName: from.name || from.address || ownEmail,
        recipientAddress: to.address || ownEmail,
        ccAddresses,
        subject,
        bodyText,
        bodyHtml: typeof parsed.html === 'string' ? parsed.html.slice(0, 120000) : null,
        attachments,
        rawAttachments,
        sentAt: sentDate.toISOString()
      });
    }
  } finally {
    lock.release();
  }

  return { messages: results, maxUid };
}

export class EmailChannelAdapter implements ChannelAdapter<EmailAccountCredentials> {
  readonly channelType = 'email' as const;

  async verifyCredentials(cfg: EmailAccountCredentials): Promise<void> {
    // 1. Test IMAP login + INBOX access
    const imap = createImapClient(cfg);
    try {
      await imap.connect();
      const lock = await imap.getMailboxLock('INBOX');
      lock.release();
      await imap.logout();
    } catch (err) {
      try {
        imap.close();
      } catch {
        // ignore
      }
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`IMAP 连接失败（${cfg.imapHost}:${cfg.imapPort}）：${msg}`);
    }

    // 2. Test SMTP authentication
    const smtp = createSmtpTransporter(cfg);
    try {
      await smtp.verify();
      smtp.close();
    } catch (err) {
      smtp.close();
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`SMTP 发信验证失败（${cfg.smtpHost}:${cfg.smtpPort}）：${msg}`);
    }
  }

  async fetchMessages(
    cfg: EmailAccountCredentials,
    rawCursor: Record<string, unknown>,
    limit = 30
  ): Promise<SyncFetchResult> {
    const cursor = (rawCursor || {}) as EmailSyncCursor;
    const ownEmail = cfg.accountAddress.trim().toLowerCase();
    const imap = createImapClient(cfg);
    const allMessages: UnifiedSyncedMessage[] = [];
    const nextCursor: EmailSyncCursor = { ...cursor };

    try {
      await imap.connect();

      // Sync INBOX
      const inboxRes = await fetchFolderMessages(
        imap,
        'INBOX',
        false,
        ownEmail,
        cursor.inboxLastUid,
        limit
      );
      allMessages.push(...inboxRes.messages);
      if (inboxRes.maxUid > 0) nextCursor.inboxLastUid = inboxRes.maxUid;

      // Auto-discover & sync Sent folder so outbound replies appear in full history
      const sentPath = cursor.sentFolderPath || (await detectSentFolder(imap));
      if (sentPath) {
        nextCursor.sentFolderPath = sentPath;
        try {
          const sentRes = await fetchFolderMessages(
            imap,
            sentPath,
            true,
            ownEmail,
            cursor.sentLastUid,
            Math.max(15, Math.floor(limit / 2))
          );
          allMessages.push(...sentRes.messages);
          if (sentRes.maxUid > 0) nextCursor.sentLastUid = sentRes.maxUid;
        } catch {
          // Some IMAP servers restrict Sent mailbox selection; INBOX sync still succeeds
        }
      }

      await imap.logout();
    } catch (err) {
      try {
        imap.close();
      } catch {
        // ignore
      }
      throw err;
    }

    allMessages.sort((a, b) => new Date(a.sentAt).getTime() - new Date(b.sentAt).getTime());

    return {
      messages: allMessages,
      nextCursor: nextCursor as Record<string, unknown>
    };
  }

  async sendOutbound(
    cfg: EmailAccountCredentials,
    payload: OutboundSendPayload
  ): Promise<OutboundSendResult> {
    const smtp = createSmtpTransporter(cfg);
    const finalSubject = payload.isNewEmail
      ? payload.subject || '(No Subject)'
      : /^re\s*[:：]/i.test(payload.subject)
        ? payload.subject
        : `Re: ${payload.subject || '(No Subject)'}`;

    try {
      const info = await smtp.sendMail({
        from: cfg.displayName
          ? `"${cfg.displayName.replace(/"/g, '')}" <${cfg.accountAddress}>`
          : cfg.accountAddress,
        to: payload.toAddress,
        cc: payload.cc && payload.cc.length > 0 ? payload.cc : undefined,
        bcc: payload.bcc && payload.bcc.length > 0 ? payload.bcc : undefined,
        subject: finalSubject,
        text: payload.bodyText,
        inReplyTo: payload.inReplyTo || undefined,
        references: payload.referencesHeader || payload.inReplyTo || undefined,
        attachments:
          payload.attachments && payload.attachments.length > 0
            ? payload.attachments.map((a) => ({
                filename: a.filename,
                content: a.content,
                contentType: a.contentType
              }))
            : undefined
      });
      smtp.close();
      return {
        externalMessageId: info.messageId || `local:${Date.now()}:${Math.random().toString(36).slice(2)}`,
        sentAt: new Date().toISOString()
      };
    } catch (err) {
      smtp.close();
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`邮件发送失败：${msg}`);
    }
  }
}

export const emailAdapter = new EmailChannelAdapter();
