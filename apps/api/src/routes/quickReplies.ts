import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const quickReplySchema = z.object({
  shortcut: z
    .string()
    .trim()
    .min(1, '请输入快捷指令')
    .max(40)
    .transform((s) => s.replace(/^\/+/, '').toLowerCase().replace(/\s+/g, '-')),
  title: z.string().trim().min(1, '请输入标题').max(100),
  body: z.string().trim().min(1, '请输入回复模板内容').max(8000),
  category: z.string().trim().max(40).optional().default('通用')
});

const patchSchema = quickReplySchema.partial();

export async function registerQuickReplyRoutes(app: FastifyInstance) {
  app.get<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/quick-replies',
    async (req, reply) => {
      const { data, error } = await req.supabase!
        .from('quick_replies')
        .select('*')
        .eq('workspace_id', req.params.wsId)
        .order('category', { ascending: true })
        .order('shortcut', { ascending: true });

      if (error) return reply.code(500).send({ error: error.message });
      return { quickReplies: data || [] };
    }
  );

  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/quick-replies',
    async (req, reply) => {
      const parsed = quickReplySchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const d = parsed.data;
      const { data, error } = await req.supabase!
        .from('quick_replies')
        .insert({
          workspace_id: req.params.wsId,
          shortcut: d.shortcut,
          title: d.title,
          body: d.body,
          category: d.category,
          created_by: req.authUser!.id
        })
        .select('*')
        .single();

      if (error || !data) {
        if (error?.code === '23505') {
          return reply.code(409).send({ error: `快捷指令 /${d.shortcut} 已存在` });
        }
        return reply.code(400).send({ error: error?.message || '创建失败' });
      }
      return reply.code(201).send({ quickReply: data });
    }
  );

  app.patch<{ Params: { wsId: string; id: string } }>(
    '/api/workspaces/:wsId/quick-replies/:id',
    async (req, reply) => {
      const parsed = patchSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const { data, error } = await req.supabase!
        .from('quick_replies')
        .update({ ...parsed.data, updated_at: new Date().toISOString() })
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.id)
        .select('*')
        .single();

      if (error || !data) return reply.code(400).send({ error: error?.message || '更新失败' });
      return { quickReply: data };
    }
  );

  app.delete<{ Params: { wsId: string; id: string } }>(
    '/api/workspaces/:wsId/quick-replies/:id',
    async (req, reply) => {
      const { error } = await req.supabase!
        .from('quick_replies')
        .delete()
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.id);
      if (error) return reply.code(400).send({ error: error.message });
      return { ok: true };
    }
  );
}
