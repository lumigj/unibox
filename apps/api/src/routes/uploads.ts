import type { FastifyInstance } from 'fastify';
import {
  createSignedAttachmentUrl,
  MAX_ATTACHMENT_BYTES,
  uploadAttachmentBuffer
} from '../services/storageService.js';

export async function registerUploadRoutes(app: FastifyInstance) {
  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/uploads',
    async (req, reply) => {
      const { wsId } = req.params;
      const { data: membership } = await req.supabase!
        .from('workspace_members')
        .select('id')
        .eq('workspace_id', wsId)
        .eq('user_id', req.authUser!.id)
        .maybeSingle();

      if (!membership) {
        return reply.code(403).send({ error: '无权上传文件到该空间' });
      }

      const file = await req.file({ limits: { fileSize: MAX_ATTACHMENT_BYTES } });
      if (!file) {
        return reply.code(400).send({ error: '请选择要上传的文件' });
      }

      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of file.file) {
        total += chunk.length;
        if (total > MAX_ATTACHMENT_BYTES) {
          return reply.code(413).send({ error: '文件大小超过 20MB 限制' });
        }
        chunks.push(chunk);
      }

      try {
        const attachment = await uploadAttachmentBuffer({
          supabase: req.supabase!,
          workspaceId: wsId,
          filename: file.filename || 'upload',
          contentType: file.mimetype || 'application/octet-stream',
          buffer: Buffer.concat(chunks)
        });
        return reply.code(201).send({ attachment });
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : '上传失败'
        });
      }
    }
  );

  app.get<{ Params: { wsId: string }; Querystring: { path?: string } }>(
    '/api/workspaces/:wsId/attachments/sign',
    async (req, reply) => {
      const { wsId } = req.params;
      const storagePath = (req.query.path || '').trim();
      if (!storagePath || !storagePath.startsWith(`${wsId}/`)) {
        return reply.code(400).send({ error: '无效的附件路径' });
      }
      const { data: membership } = await req.supabase!
        .from('workspace_members')
        .select('id')
        .eq('workspace_id', wsId)
        .eq('user_id', req.authUser!.id)
        .maybeSingle();

      if (!membership) {
        return reply.code(403).send({ error: '无权访问该附件' });
      }

      const url = await createSignedAttachmentUrl(req.supabase!, storagePath, 3600);
      if (!url) return reply.code(404).send({ error: '附件不存在或签名失败' });
      return { url };
    }
  );
}
