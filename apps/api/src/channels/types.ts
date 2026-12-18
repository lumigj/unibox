import type { AttachmentMeta, ChannelType } from '@unibox/shared';

export interface RawBinaryAttachment {
  filename: string;
  contentType: string;
  size: number;
  content: Buffer;
}

export interface UnifiedSyncedMessage {
  externalMessageId: string;
  inReplyTo: string | null;
  referencesHeader: string | null;
  direction: 'inbound' | 'outbound';
  counterpartyAddress: string;
  counterpartyName: string;
  senderAddress: string;
  senderName: string;
  recipientAddress: string;
  ccAddresses?: string[];
  subject: string;
  bodyText: string;
  bodyHtml: string | null;
  attachments: AttachmentMeta[];
  rawAttachments?: RawBinaryAttachment[];
  sentAt: string;
}

export interface SyncFetchResult {
  messages: UnifiedSyncedMessage[];
  nextCursor: Record<string, unknown>;
}

export interface OutboundSendPayload {
  toAddress: string;
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyText: string;
  inReplyTo?: string | null;
  referencesHeader?: string | null;
  isNewEmail?: boolean;
  attachments?: Array<{
    filename: string;
    contentType: string;
    content: Buffer;
  }>;
}

export interface OutboundSendResult {
  externalMessageId: string;
  sentAt: string;
}

export interface ChannelAdapter<TCredentials = Record<string, unknown>> {
  readonly channelType: ChannelType;
  verifyCredentials(credentials: TCredentials): Promise<void>;
  fetchMessages(
    credentials: TCredentials,
    cursor: Record<string, unknown>,
    limit?: number
  ): Promise<SyncFetchResult>;
  sendOutbound(credentials: TCredentials, payload: OutboundSendPayload): Promise<OutboundSendResult>;
}
