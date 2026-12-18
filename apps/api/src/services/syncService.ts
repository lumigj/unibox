import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AttachmentMeta, ChannelType, MessageDTO } from '@unibox/shared';
import { decryptJson } from '../crypto.js';
import {
  emailAdapter,
  normalizeEmailSubject,
  type EmailAccountCredentials
} from '../channels/emailAdapter.js';
import { telegramAdapter } from '../channels/telegramAdapter.js';
import type { UnifiedSyncedMessage } from '../channels/types.js';
import { createAdminClient, createUserClient } from '../supabase.js';
import { wsHub } from '../wsHub.js';
import { env } from '../env.js';

export interface ChannelAccountDbRow {
  id: string;
  workspace_id: string;
  channel_type: ChannelType;
  provider_preset: string;
  display_name: string;
  account_address: string;
  config_public: Record<string, unknown>;
  credentials_enc: string;
  status: string;
  last_synced_at: string | null;
  last_error: string | null;
  sync_cursor: Record<string, unknown> | null;
  created_at: string;
}

export interface GenericInboundItem {
  externalMessageId: string;
  externalThreadKey: string;
  externalContactId: string;
  contactHandle: string;
  contactName: string;
  email?: string | null;
  phone?: string | null;
  direction: 'inbound' | 'outbound';
  senderName?: string;
  senderAddress?: string;
  recipientAddress?: string;
  subject?: string;
  bodyText: string;
  attachments?: AttachmentMeta[];
  sentAt: string;
}

const inFlightSyncs = new Set<string>();

export function buildEmailCredentials(row: ChannelAccountDbRow): EmailAccountCredentials {
  const pub = row.config_public || {};
  const secret = decryptJson<{ password: string }>(row.credentials_enc);
  return {
    displayName: row.display_name,
    accountAddress: row.account_address,
    username: String(pub.username || row.account_address),
    password: secret.password,
    imapHost: String(pub.imapHost || ''),
    imapPort: Number(pub.imapPort || 993),
    imapSecure: pub.imapSecure !== false,
    smtpHost: String(pub.smtpHost || ''),
    smtpPort: Number(pub.smtpPort || 465),
    smtpSecure: pub.smtpSecure !== false
  };
}

export function getDecryptedSecret<T = Record<string, unknown>>(row: ChannelAccountDbRow): T {
  return decryptJson<T>(row.credentials_enc);
}

/**
 * Resolves a Supabase client + account row for public unauthenticated endpoints
 * (Meta webhooks & WebChat visitor widget). Uses SUPABASE_SECRET_KEY in production
 * or falls back to an online workspace session JWT during local development.
 */
export async function resolvePublicAccountContext(accountId: string): Promise<{
  supabase: SupabaseClient;
  account: ChannelAccountDbRow;
} | null> {
  const admin = createAdminClient();
  if (admin) {
    const { data } = await admin
      .from('channel_accounts')
      .select('*')
      .eq('id', accountId)
      .maybeSingle();
    if (data) return { supabase: admin, account: data as ChannelAccountDbRow };
    return null;
  }

  for (const [, jwt] of wsHub.getActiveWorkspaceTokens().entries()) {
    const client = createUserClient(jwt);
    const { data } = await client
      .from('channel_accounts')
      .select('*')
      .eq('id', accountId)
      .maybeSingle();
    if (data) return { supabase: client, account: data as ChannelAccountDbRow };
  }
  return null;
}

function makeEmailThreadKey(counterpartyEmail: string, normalizedSubject: string): string {
  return crypto
    .createHash('sha256')
    .update(`${counterpartyEmail.toLowerCase()}::${normalizedSubject.toLowerCase()}`)
    .digest('hex')
    .slice(0, 32);
}

async function resolveOrCreateContact(params: {
  supabase: SupabaseClient;
  workspaceId: string;
  channelType: ChannelType;
  externalId: string;
  handle: string;
  displayName: string;
  email?: string | null;
  phone?: string | null;
}): Promise<string> {
  const { supabase, workspaceId, channelType, externalId, handle, displayName, email, phone } = params;
  const normExtId = externalId.trim().toLowerCase();

  const { data: existingIdentity } = await supabase
    .from('contact_identities')
    .select('contact_id')
    .eq('workspace_id', workspaceId)
    .eq('channel_type', channelType)
    .eq('external_id', normExtId)
    .maybeSingle();

  if (existingIdentity?.contact_id) {
    return existingIdentity.contact_id as string;
  }

  let contactId: string | undefined;
  if (email) {
    const { data: byEmail } = await supabase
      .from('contacts')
      .select('id')
      .eq('workspace_id', workspaceId)
      .ilike('email', email.trim().toLowerCase())
      .maybeSingle();
    contactId = byEmail?.id as string | undefined;
  }

  if (!contactId) {
    const cleanName = (displayName || handle || normExtId).trim();
    const { data: created, error: createErr } = await supabase
      .from('contacts')
      .insert({
        workspace_id: workspaceId,
        display_name: cleanName,
        email: email ? email.trim().toLowerCase() : null,
        phone: phone || null
      })
      .select('id')
      .single();
    if (createErr || !created) {
      throw new Error(`Failed to create contact: ${createErr?.message || 'unknown'}`);
    }
    contactId = created.id as string;
  }

  await supabase
    .from('contact_identities')
    .upsert(
      {
        workspace_id: workspaceId,
        contact_id: contactId,
        channel_type: channelType,
        external_id: normExtId,
        handle: handle || normExtId
      },
      { onConflict: 'workspace_id,channel_type,external_id', ignoreDuplicates: true }
    );

  return contactId;
}

/**
 * Shared ingestion pipeline for non-email channels (Telegram, WhatsApp, Messenger, Instagram, WebChat).
 */
export async function ingestChannelMessages(params: {
  supabase: SupabaseClient;
  account: ChannelAccountDbRow;
  items: GenericInboundItem[];
  broadcastRealtime?: boolean;
}): Promise<{ newMessages: number; conversationIds: string[] }> {
  const { supabase, account, items, broadcastRealtime = true } = params;
  const workspaceId = account.workspace_id;
  let newMessages = 0;
  const touched = new Map<string, { lastAt: string; preview: string; addedInbound: number }>();

  for (const item of items) {
    const contactId = await resolveOrCreateContact({
      supabase,
      workspaceId,
      channelType: account.channel_type,
      externalId: item.externalContactId,
      handle: item.contactHandle,
      displayName: item.contactName,
      email: item.email,
      phone: item.phone
    });

    const { data: existingConv } = await supabase
      .from('conversations')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('channel_account_id', account.id)
      .eq('external_thread_key', item.externalThreadKey)
      .maybeSingle();

    let conversationId = existingConv?.id as string | undefined;
    if (!conversationId) {
      const preview = item.bodyText.replace(/\s+/g, ' ').slice(0, 160);
      const { data: createdConv, error: convErr } = await supabase
        .from('conversations')
        .insert({
          workspace_id: workspaceId,
          channel_account_id: account.id,
          contact_id: contactId,
          channel_type: account.channel_type,
          subject: item.subject || '',
          external_thread_key: item.externalThreadKey,
          status: 'open',
          unread_count: 0,
          last_message_preview: preview,
          last_message_at: item.sentAt
        })
        .select('id')
        .single();
      if (convErr || !createdConv) {
        throw new Error(`Failed creating conversation: ${convErr?.message || 'unknown'}`);
      }
      conversationId = createdConv.id as string;
    }

    const { data: insertedRows, error: insErr } = await supabase
      .from('messages')
      .upsert(
        {
          workspace_id: workspaceId,
          channel_account_id: account.id,
          conversation_id: conversationId,
          direction: item.direction,
          sender_name: item.senderName || (item.direction === 'outbound' ? account.display_name : item.contactName),
          sender_address: item.senderAddress || (item.direction === 'outbound' ? account.account_address : item.contactHandle),
          recipient_address: item.recipientAddress || (item.direction === 'outbound' ? item.contactHandle : account.account_address),
          external_message_id: item.externalMessageId,
          subject: item.subject || '',
          body_text: item.bodyText,
          attachments: item.attachments || [],
          delivery_status: 'delivered',
          sent_at: item.sentAt
        },
        { onConflict: 'channel_account_id,external_message_id', ignoreDuplicates: true }
      )
      .select('*');

    if (insErr) {
      throw new Error(`Failed inserting message: ${insErr.message}`);
    }

    if (insertedRows && insertedRows.length > 0) {
      const saved = insertedRows[0] as MessageDTO;
      newMessages++;
      const preview = item.bodyText.replace(/\s+/g, ' ').slice(0, 160);
      const prev = touched.get(conversationId);
      const addIn = item.direction === 'inbound' ? 1 : 0;
      if (!prev || new Date(item.sentAt).getTime() >= new Date(prev.lastAt).getTime()) {
        touched.set(conversationId, {
          lastAt: item.sentAt,
          preview,
          addedInbound: (prev?.addedInbound ?? 0) + addIn
        });
      } else {
        prev.addedInbound += addIn;
      }

      if (broadcastRealtime) {
        wsHub.broadcast(workspaceId, {
          type: 'message:created',
          workspaceId,
          conversationId,
          message: saved
        });
      }
    }
  }

  for (const [convId, info] of touched.entries()) {
    const { data: cur } = await supabase
      .from('conversations')
      .select('last_message_at, unread_count')
      .eq('id', convId)
      .maybeSingle();

    const curLastTime = cur?.last_message_at ? new Date(cur.last_message_at as string).getTime() : 0;
    const incomingTime = new Date(info.lastAt).getTime();

    await supabase
      .from('conversations')
      .update({
        last_message_at: incomingTime >= curLastTime ? info.lastAt : (cur?.last_message_at as string),
        last_message_preview: incomingTime >= curLastTime ? info.preview : undefined,
        unread_count: Number(cur?.unread_count ?? 0) + info.addedInbound,
        updated_at: new Date().toISOString()
      })
      .eq('id', convId);

    wsHub.broadcast(workspaceId, {
      type: 'conversation:updated',
      workspaceId,
      conversationId: convId
    });
  }

  return { newMessages, conversationIds: [...touched.keys()] };
}

async function resolveOrCreateEmailConversation(
  supabase: SupabaseClient,
  workspaceId: string,
  accountId: string,
  contactId: string,
  msg: UnifiedSyncedMessage
): Promise<string> {
  const refIds: string[] = [];
  if (msg.inReplyTo) refIds.push(msg.inReplyTo);
  if (msg.referencesHeader) {
    for (const part of msg.referencesHeader.split(/\s+/)) {
      const cleaned = part.trim();
      if (cleaned && !refIds.includes(cleaned)) refIds.push(cleaned);
    }
  }

  if (refIds.length > 0) {
    const { data: refMsg } = await supabase
      .from('messages')
      .select('conversation_id')
      .eq('channel_account_id', accountId)
      .in('external_message_id', refIds.slice(0, 12))
      .limit(1)
      .maybeSingle();
    if (refMsg?.conversation_id) {
      return refMsg.conversation_id as string;
    }
  }

  const normSubj = normalizeEmailSubject(msg.subject);
  const threadKey = makeEmailThreadKey(msg.counterpartyAddress, normSubj);

  const { data: existingConv } = await supabase
    .from('conversations')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('channel_account_id', accountId)
    .eq('external_thread_key', threadKey)
    .maybeSingle();

  if (existingConv?.id) {
    return existingConv.id as string;
  }

  const preview = msg.bodyText.replace(/\s+/g, ' ').slice(0, 160);
  const { data: createdConv, error: convErr } = await supabase
    .from('conversations')
    .insert({
      workspace_id: workspaceId,
      channel_account_id: accountId,
      contact_id: contactId,
      channel_type: 'email',
      subject: normSubj,
      external_thread_key: threadKey,
      status: 'open',
      unread_count: 0,
      last_message_preview: preview,
      last_message_at: msg.sentAt
    })
    .select('id')
    .single();

  if (convErr || !createdConv) {
    throw new Error(`Failed to create conversation: ${convErr?.message || 'unknown'}`);
  }
  return createdConv.id as string;
}

export async function syncEmailAccount(params: {
  supabase: SupabaseClient;
  account: ChannelAccountDbRow;
  limit?: number;
}): Promise<{ newMessages: number }> {
  const { supabase, account, limit = 30 } = params;
  if (inFlightSyncs.has(account.id) || account.status === 'paused') {
    return { newMessages: 0 };
  }

  inFlightSyncs.add(account.id);
  const workspaceId = account.workspace_id;
  const isInitialSync = !account.last_synced_at;

  try {
    wsHub.broadcast(workspaceId, { type: 'sync:started', workspaceId, accountId: account.id });

    await supabase
      .from('channel_accounts')
      .update({ status: 'syncing', updated_at: new Date().toISOString() })
      .eq('id', account.id);

    const creds = buildEmailCredentials(account);
    const { messages, nextCursor } = await emailAdapter.fetchMessages(
      creds,
      account.sync_cursor || {},
      limit
    );

    let newMessages = 0;
    const touchedConversations = new Map<
      string,
      { lastAt: string; preview: string; addedInbound: number }
    >();

    for (const msg of messages) {
      const contactId = await resolveOrCreateContact({
        supabase,
        workspaceId,
        channelType: 'email',
        externalId: msg.counterpartyAddress,
        handle: msg.counterpartyAddress,
        displayName: msg.counterpartyName,
        email: msg.counterpartyAddress
      });
      const conversationId = await resolveOrCreateEmailConversation(
        supabase,
        workspaceId,
        account.id,
        contactId,
        msg
      );

      const { data: insertedRows, error: insErr } = await supabase
        .from('messages')
        .upsert(
          {
            workspace_id: workspaceId,
            channel_account_id: account.id,
            conversation_id: conversationId,
            direction: msg.direction,
            sender_name: msg.senderName,
            sender_address: msg.senderAddress,
            recipient_address: msg.recipientAddress,
            external_message_id: msg.externalMessageId,
            in_reply_to: msg.inReplyTo,
            references_header: msg.referencesHeader,
            subject: msg.subject,
            body_text: msg.bodyText,
            body_html: msg.bodyHtml,
            attachments: msg.attachments,
            delivery_status: 'delivered',
            sent_at: msg.sentAt
          },
          { onConflict: 'channel_account_id,external_message_id', ignoreDuplicates: true }
        )
        .select('*');

      if (insErr) throw new Error(`Failed inserting message: ${insErr.message}`);

      if (insertedRows && insertedRows.length > 0) {
        const saved = insertedRows[0] as MessageDTO;
        newMessages++;
        const preview = msg.bodyText.replace(/\s+/g, ' ').slice(0, 160);
        const prev = touchedConversations.get(conversationId);
        const addedInbound = msg.direction === 'inbound' ? 1 : 0;
        if (!prev || new Date(msg.sentAt).getTime() >= new Date(prev.lastAt).getTime()) {
          touchedConversations.set(conversationId, {
            lastAt: msg.sentAt,
            preview,
            addedInbound: (prev?.addedInbound ?? 0) + addedInbound
          });
        } else {
          prev.addedInbound += addedInbound;
        }

        if (!isInitialSync) {
          wsHub.broadcast(workspaceId, {
            type: 'message:created',
            workspaceId,
            conversationId,
            message: saved
          });
        }
      }
    }

    for (const [convId, info] of touchedConversations.entries()) {
      const { data: curConv } = await supabase
        .from('conversations')
        .select('last_message_at, unread_count')
        .eq('id', convId)
        .maybeSingle();

      const curLastTime = curConv?.last_message_at
        ? new Date(curConv.last_message_at as string).getTime()
        : 0;
      const incomingTime = new Date(info.lastAt).getTime();
      const currentUnread = Number(curConv?.unread_count ?? 0);
      const nextUnread = isInitialSync
        ? Math.min(1, currentUnread + (info.addedInbound > 0 ? 1 : 0))
        : currentUnread + info.addedInbound;

      await supabase
        .from('conversations')
        .update({
          last_message_at:
            incomingTime >= curLastTime ? info.lastAt : (curConv?.last_message_at as string),
          last_message_preview: incomingTime >= curLastTime ? info.preview : undefined,
          unread_count: nextUnread,
          updated_at: new Date().toISOString()
        })
        .eq('id', convId);

      wsHub.broadcast(workspaceId, {
        type: 'conversation:updated',
        workspaceId,
        conversationId: convId
      });
    }

    await supabase
      .from('channel_accounts')
      .update({
        status: 'connected',
        last_synced_at: new Date().toISOString(),
        last_error: null,
        sync_cursor: nextCursor,
        updated_at: new Date().toISOString()
      })
      .eq('id', account.id);

    wsHub.broadcast(workspaceId, {
      type: 'sync:completed',
      workspaceId,
      accountId: account.id,
      newMessages
    });

    return { newMessages };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await supabase
      .from('channel_accounts')
      .update({
        status: 'error',
        last_error: message.slice(0, 500),
        updated_at: new Date().toISOString()
      })
      .eq('id', account.id);

    wsHub.broadcast(workspaceId, {
      type: 'sync:error',
      workspaceId,
      accountId: account.id,
      error: message
    });
    throw err;
  } finally {
    inFlightSyncs.delete(account.id);
  }
}

export async function syncTelegramAccount(params: {
  supabase: SupabaseClient;
  account: ChannelAccountDbRow;
  silent?: boolean;
}): Promise<{ newMessages: number }> {
  const { supabase, account, silent = false } = params;
  if (inFlightSyncs.has(account.id) || account.status === 'paused') {
    return { newMessages: 0 };
  }

  inFlightSyncs.add(account.id);
  const workspaceId = account.workspace_id;

  try {
    if (!silent) {
      wsHub.broadcast(workspaceId, { type: 'sync:started', workspaceId, accountId: account.id });
    }
    const { botToken } = getDecryptedSecret<{ botToken: string }>(account);
    const { messages, nextCursor } = await telegramAdapter.fetchUpdates(
      botToken,
      account.sync_cursor || {}
    );

    const { newMessages } = await ingestChannelMessages({
      supabase,
      account,
      items: messages,
      broadcastRealtime: true
    });

    const prevUid = Number((account.sync_cursor || {}).lastUpdateId || 0);
    const nextUid = Number(nextCursor.lastUpdateId || 0);
    if (!silent || newMessages > 0 || nextUid !== prevUid || account.status !== 'connected') {
      await supabase
        .from('channel_accounts')
        .update({
          status: 'connected',
          last_synced_at: new Date().toISOString(),
          last_error: null,
          sync_cursor: nextCursor,
          updated_at: new Date().toISOString()
        })
        .eq('id', account.id);
    }

    if (!silent || newMessages > 0) {
      wsHub.broadcast(workspaceId, {
        type: 'sync:completed',
        workspaceId,
        accountId: account.id,
        newMessages
      });
    }

    return { newMessages };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await supabase
      .from('channel_accounts')
      .update({
        status: 'error',
        last_error: message.slice(0, 500),
        updated_at: new Date().toISOString()
      })
      .eq('id', account.id);

    wsHub.broadcast(workspaceId, {
      type: 'sync:error',
      workspaceId,
      accountId: account.id,
      error: message
    });
    throw err;
  } finally {
    inFlightSyncs.delete(account.id);
  }
}

export function startBackgroundSyncLoop(log: { info: (msg: string) => void; warn: (msg: string) => void }) {
  const adminClient = createAdminClient();

  // 1. Email poller (every 30s)
  const emailTimer = setInterval(async () => {
    try {
      if (adminClient) {
        const { data: accounts } = await adminClient
          .from('channel_accounts')
          .select('*')
          .eq('channel_type', 'email')
          .in('status', ['connected', 'error']);

        for (const acc of (accounts || []) as ChannelAccountDbRow[]) {
          await syncEmailAccount({ supabase: adminClient, account: acc, limit: 20 }).catch((e) => {
            log.warn(`[bg-email] account=${acc.id} failed: ${e instanceof Error ? e.message : String(e)}`);
          });
        }
        return;
      }

      for (const [workspaceId, jwt] of wsHub.getActiveWorkspaceTokens().entries()) {
        const client = createUserClient(jwt);
        const { data: accounts } = await client
          .from('channel_accounts')
          .select('*')
          .eq('workspace_id', workspaceId)
          .eq('channel_type', 'email')
          .eq('status', 'connected');

        for (const acc of (accounts || []) as ChannelAccountDbRow[]) {
          await syncEmailAccount({ supabase: client, account: acc, limit: 20 }).catch((e) => {
            log.warn(`[ws-email] account=${acc.id} failed: ${e instanceof Error ? e.message : String(e)}`);
          });
        }
      }
    } catch (err) {
      log.warn(`[email-poll] error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, env.SYNC_POLL_INTERVAL_MS);

  // 2. Fast Telegram Bot poller (every 4s for snappy real-time chat!)
  const tgTimer = setInterval(async () => {
    try {
      if (adminClient) {
        const { data: accounts } = await adminClient
          .from('channel_accounts')
          .select('*')
          .eq('channel_type', 'telegram')
          .eq('status', 'connected');

        for (const acc of (accounts || []) as ChannelAccountDbRow[]) {
          await syncTelegramAccount({ supabase: adminClient, account: acc, silent: true }).catch((e) => {
            log.warn(`[bg-tg] account=${acc.id} failed: ${e instanceof Error ? e.message : String(e)}`);
          });
        }
        return;
      }

      for (const [workspaceId, jwt] of wsHub.getActiveWorkspaceTokens().entries()) {
        const client = createUserClient(jwt);
        const { data: accounts } = await client
          .from('channel_accounts')
          .select('*')
          .eq('workspace_id', workspaceId)
          .eq('channel_type', 'telegram')
          .eq('status', 'connected');

        for (const acc of (accounts || []) as ChannelAccountDbRow[]) {
          await syncTelegramAccount({ supabase: client, account: acc, silent: true }).catch((e) => {
            log.warn(`[ws-tg] account=${acc.id} failed: ${e instanceof Error ? e.message : String(e)}`);
          });
        }
      }
    } catch (err) {
      log.warn(`[tg-poll] error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, 4000);

  log.info(`[sync] background pollers started (email=${env.SYNC_POLL_INTERVAL_MS}ms, telegram=4000ms)`);
  return () => {
    clearInterval(emailTimer);
    clearInterval(tgTimer);
  };
}
