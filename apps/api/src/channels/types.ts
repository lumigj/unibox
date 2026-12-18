import type { AttachmentMeta, ChannelType } from '@unibox/shared';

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
  subject: string;
  bodyText: string;
  bodyHtml: string | null;
  attachments: AttachmentMeta[];
  sentAt: string;
}

export interface SyncFetchResult {
  messages: UnifiedSyncedMessage[];
  nextCursor: Record<string, unknown>;
}

export interface OutboundSendPayload {
  toAddress: string;
  subject: string;
  bodyText: string;
  inReplyTo?: string | null;
  referencesHeader?: string | null;
}

export interface OutboundSendResult {
  externalMessageId: string;
  sentAt: string;
}

export interface ChannelAdapter<TConfig> {
  readonly channelType: ChannelType;
  verifyCredentials(config: TConfig): Promise<void>;
  fetchMessages(
    config: TConfig,
    cursor: Record<string, unknown>,
    limit?: number
  ): Promise<SyncFetchResult>;
  sendOutbound(config: TConfig, payload: OutboundSendPayload): Promise<OutboundSendResult>;
}
