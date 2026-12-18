import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AttachmentMeta, MessageDTO } from '@unibox/shared';
import { createAdminClient } from '../supabase.js';

export const ATTACHMENTS_BUCKET = 'unibox-attachments';
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024; // 20 MB

function sanitizeFilename(name: string): string {
  const base = (name || 'file').split(/[\\/]/).pop() || 'file';
  const cleaned = base.replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, '_').slice(0, 100);
  return cleaned || 'file';
}

export async function uploadAttachmentBuffer(params: {
  supabase: SupabaseClient;
  workspaceId: string;
  filename: string;
  contentType: string;
  buffer: Buffer;
}): Promise<AttachmentMeta> {
  const { supabase, workspaceId, filename, contentType, buffer } = params;
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new Error('单个附件大小不能超过 20MB');
  }

  const now = new Date();
  const ym = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const safeName = sanitizeFilename(filename);
  const storagePath = `${workspaceId}/${ym}/${crypto.randomUUID()}_${safeName}`;

  const client = createAdminClient() || supabase;
  const { error } = await client.storage
    .from(ATTACHMENTS_BUCKET)
    .upload(storagePath, buffer, {
      contentType: contentType || 'application/octet-stream',
      upsert: false
    });

  if (error) {
    throw new Error(`附件上传失败：${error.message}`);
  }

  const { data: signed } = await client.storage
    .from(ATTACHMENTS_BUCKET)
    .createSignedUrl(storagePath, 3600);

  return {
    filename: safeName,
    contentType: contentType || 'application/octet-stream',
    size: buffer.length,
    storagePath,
    url: signed?.signedUrl
  };
}

export async function downloadAttachmentBuffer(
  supabase: SupabaseClient,
  storagePath: string
): Promise<Buffer> {
  const client = createAdminClient() || supabase;
  const { data, error } = await client.storage
    .from(ATTACHMENTS_BUCKET)
    .download(storagePath);

  if (error || !data) {
    throw new Error(`读取附件失败：${error?.message || '文件不存在'}`);
  }
  const ab = await data.arrayBuffer();
  return Buffer.from(ab);
}

export async function createSignedAttachmentUrl(
  supabase: SupabaseClient,
  storagePath: string,
  expiresInSeconds = 3600
): Promise<string | null> {
  const client = createAdminClient() || supabase;
  const { data, error } = await client.storage
    .from(ATTACHMENTS_BUCKET)
    .createSignedUrl(storagePath, expiresInSeconds);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export async function enrichMessagesWithSignedUrls<T extends { attachments?: AttachmentMeta[] }>(
  supabase: SupabaseClient,
  messages: T[]
): Promise<T[]> {
  const paths = new Set<string>();
  for (const m of messages) {
    if (!Array.isArray(m.attachments)) continue;
    for (const a of m.attachments) {
      if (a.storagePath) paths.add(a.storagePath);
    }
  }
  if (paths.size === 0) return messages;

  const client = createAdminClient() || supabase;
  const pathArr = Array.from(paths);
  const { data: signedList } = await client.storage
    .from(ATTACHMENTS_BUCKET)
    .createSignedUrls(pathArr, 3600);

  const urlMap = new Map<string, string>();
  if (Array.isArray(signedList)) {
    for (const item of signedList) {
      if (item.path && item.signedUrl) {
        urlMap.set(item.path, item.signedUrl);
      }
    }
  }

  return messages.map((m) => {
    if (!Array.isArray(m.attachments) || m.attachments.length === 0) return m;
    return {
      ...m,
      attachments: m.attachments.map((a) => ({
        ...a,
        url: a.storagePath ? urlMap.get(a.storagePath) || a.url : a.url
      }))
    };
  });
}

export async function enrichSingleMessageSignedUrls(
  supabase: SupabaseClient,
  msg: MessageDTO
): Promise<MessageDTO> {
  const [enriched] = await enrichMessagesWithSignedUrls(supabase, [msg]);
  return enriched;
}
