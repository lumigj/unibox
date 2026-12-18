import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MessageDTO } from '@workai/shared';
import { decryptJson } from '../crypto.js';
import {
  emailAdapter,
  normalizeEmailSubject,
  type EmailAccountCredentials
} from '../channels/emailAdapter.js';
import type { UnifiedSyncedMessage } from '../channels/types.js';
import { createAdminClient, createUserClient } from '../supabase.js';
import { wsHub } from '../wsHub.js';
import { env } from '../env.js';

export interface ChannelAccountDbRow {
  id: string;
  workspace_id: string;
  channel_type: string;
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

function makeThreadKey(counterpartyEmail: string, normalizedSubject: string): string {
  return crypto
    .createHash('sha256')
    .update(`${counterpartyEmail.toLowerCase()}::${normalizedSubject.toLowerCase()}`)
    .digest('hex')
    .slice(0, 32);
}

async function resolveOrCreateContact(
  supabase: SupabaseClient,
  workspaceId: string,
  email: string,
  displayName: string
): Promise<string> {
  const normEmail = email.trim().toLowerCase();
  const { data: existingIdentity } = await supabase
    .from('contact_identities')
    .select('contact_id')
    .eq('workspace_id', workspaceId)
    .eq('channel_type', 'email')
    .eq('external_id', normEmail)
    .maybeSingle();

  if (existingIdentity?.contact_id) {
    return existingIdentity.contact_id as string;
  }

  const { data: existingContact } = await supabase
    .from('contacts')
    .select('id')
    .eq('workspace_id', workspaceId)
    .ilike('email', normEmail)
    .maybeSingle();

  let contactId = existingContact?.id as string | undefined;

  if (!contactId) {
    const cleanName = (displayName || normEmail.split('@')[0] || normEmail).trim();
    const { data: created, error: createErr } = await supabase
      .from('contacts')
      .insert({
        workspace_id: workspaceId,
        display_name: cleanName,
        email: normEmail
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
        channel_type: 'email',
        external_id: normEmail,
        handle: normEmail
      },
      { onConflict: 'workspace_id,channel_type,external_id', ignoreDuplicates: true }
    );

  return contactId;
}

async function resolveOrCreateConversation(
  supabase: SupabaseClient,
  workspaceId: string,
  accountId: string,
  contactId: string,
  msg: UnifiedSyncedMessage
): Promise<string> {
  // 1. Try matching existing thread via In-Reply-To / References headers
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

  // 2. Fallback to deterministic (counterpartyEmail + normalizedSubject) thread key
  const normSubj = normalizeEmailSubject(msg.subject);
  const threadKey = makeThreadKey(msg.counterpartyAddress, normSubj);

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
  if (inFlightSyncs.has(account.id)) {
    return { newMessages: 0 };
  }
  if (account.status === 'paused') {
    return { newMessages: 0 };
  }

  inFlightSyncs.add(account.id);
  const workspaceId = account.workspace_id;
  const isInitialSync = !account.last_synced_at;

  try {
    wsHub.broadcast(workspaceId, {
      type: 'sync:started',
      workspaceId,
      accountId: account.id
    });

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
      const contactId = await resolveOrCreateContact(
        supabase,
        workspaceId,
        msg.counterpartyAddress,
        msg.counterpartyName
      );
      const conversationId = await resolveOrCreateConversation(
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

      if (insErr) {
        throw new Error(`Failed inserting message: ${insErr.message}`);
      }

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
          last_message_at: incomingTime >= curLastTime ? info.lastAt : (curConv?.last_message_at as string),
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

export function startBackgroundSyncLoop(log: { info: (msg: string) => void; warn: (msg: string) => void }) {
  const adminClient = createAdminClient();
  const interval = setInterval(async () => {
    try {
      if (adminClient) {
        const { data: accounts } = await adminClient
          .from('channel_accounts')
          .select('*')
          .eq('channel_type', 'email')
          .in('status', ['connected', 'error']);

        for (const acc of (accounts || []) as ChannelAccountDbRow[]) {
          await syncEmailAccount({ supabase: adminClient, account: acc, limit: 20 }).catch((e) => {
            log.warn(`[bg-sync] account=${acc.id} failed: ${e instanceof Error ? e.message : String(e)}`);
          });
        }
        return;
      }

      // Session-backed polling for every workspace with an active WebSocket tab
      const activeWorkspaces = wsHub.getActiveWorkspaceTokens();
      for (const [workspaceId, jwt] of activeWorkspaces.entries()) {
        const client = createUserClient(jwt);
        const { data: accounts } = await client
          .from('channel_accounts')
          .select('*')
          .eq('workspace_id', workspaceId)
          .eq('channel_type', 'email')
          .eq('status', 'connected');

        for (const acc of (accounts || []) as ChannelAccountDbRow[]) {
          await syncEmailAccount({ supabase: client, account: acc, limit: 20 }).catch((e) => {
            log.warn(`[ws-sync] account=${acc.id} failed: ${e instanceof Error ? e.message : String(e)}`);
          });
        }
      }
    } catch (err) {
      log.warn(`[poll-loop] error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, env.SYNC_POLL_INTERVAL_MS);

  log.info(`[sync] background email poller started (${env.SYNC_POLL_INTERVAL_MS}ms interval)`);
  return () => clearInterval(interval);
}
