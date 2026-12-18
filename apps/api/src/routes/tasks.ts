import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { dispatchWorkspaceWebhooks } from '../services/automationService.js';
import { wsHub } from '../wsHub.js';

const createTaskSchema = z.object({
  title: z.string().trim().min(1, '请输入待办标题').max(200),
  description: z.string().max(4000).optional().default(''),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional().default('normal'),
  assignee_id: z.string().uuid().nullable().optional(),
  conversation_id: z.string().uuid().nullable().optional(),
  contact_id: z.string().uuid().nullable().optional(),
  due_at: z.string().datetime().nullable().optional()
});

const patchTaskSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(4000).optional(),
  priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
  status: z.enum(['open', 'done']).optional(),
  assignee_id: z.string().uuid().nullable().optional(),
  due_at: z.string().datetime().nullable().optional()
});

const TASK_SELECT = `
  id, workspace_id, conversation_id, contact_id, assignee_id, created_by,
  title, description, priority, status, due_at, completed_at, created_at, updated_at,
  assignee:profiles!tasks_assignee_id_fkey(id, email, full_name),
  contact:contacts(id, display_name, email, company),
  conversation:conversations(id, channel_type, subject, last_message_preview)
`;

export async function registerTaskRoutes(app: FastifyInstance) {
  app.get<{
    Params: { wsId: string };
    Querystring: { status?: string; assignee?: string; contactId?: string; conversationId?: string };
  }>('/api/workspaces/:wsId/tasks', async (req, reply) => {
    const { wsId } = req.params;
    const { status, assignee, contactId, conversationId } = req.query;

    let query = req.supabase!
      .from('tasks')
      .select(TASK_SELECT)
      .eq('workspace_id', wsId)
      .order('status', { ascending: true })
      .order('due_at', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: false })
      .limit(200);

    if (status && status !== 'all') query = query.eq('status', status);
    if (contactId) query = query.eq('contact_id', contactId);
    if (conversationId) query = query.eq('conversation_id', conversationId);
    if (assignee === 'me') {
      query = query.eq('assignee_id', req.authUser!.id);
    } else if (assignee === 'unassigned') {
      query = query.is('assignee_id', null);
    } else if (assignee && assignee !== 'all') {
      query = query.eq('assignee_id', assignee);
    }

    const { data, error } = await query;
    if (error) return reply.code(500).send({ error: error.message });

    const tasks = (data || []).map((t) => ({
      ...t,
      assignee: Array.isArray(t.assignee) ? t.assignee[0] || null : t.assignee || null,
      contact: Array.isArray(t.contact) ? t.contact[0] || null : t.contact || null,
      conversation: Array.isArray(t.conversation) ? t.conversation[0] || null : t.conversation || null
    }));

    return { tasks };
  });

  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/tasks',
    async (req, reply) => {
      const parsed = createTaskSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const d = parsed.data;
      const { wsId } = req.params;

      const { data, error } = await req.supabase!
        .from('tasks')
        .insert({
          workspace_id: wsId,
          title: d.title,
          description: d.description,
          priority: d.priority,
          assignee_id: d.assignee_id ?? req.authUser!.id,
          conversation_id: d.conversation_id ?? null,
          contact_id: d.contact_id ?? null,
          due_at: d.due_at ?? null,
          created_by: req.authUser!.id,
          status: 'open'
        })
        .select(TASK_SELECT)
        .single();

      if (error || !data) return reply.code(400).send({ error: error?.message || '创建待办失败' });

      const formatted = {
        ...data,
        assignee: Array.isArray(data.assignee) ? data.assignee[0] || null : data.assignee || null,
        contact: Array.isArray(data.contact) ? data.contact[0] || null : data.contact || null,
        conversation: Array.isArray(data.conversation) ? data.conversation[0] || null : data.conversation || null
      };

      wsHub.broadcast(wsId, { type: 'task:updated', workspaceId: wsId, taskId: String(data.id) });

      void dispatchWorkspaceWebhooks({
        supabase: req.supabase!,
        workspaceId: wsId,
        event: 'task_assigned',
        title: `新待办任务 · ${d.title}`,
        text: `负责人：${formatted.assignee?.full_name || formatted.assignee?.email || '未指定'}\n优先级：${d.priority}`,
        extra: { taskId: data.id, conversationId: d.conversation_id, contactId: d.contact_id }
      });

      return reply.code(201).send({ task: formatted });
    }
  );

  app.patch<{ Params: { wsId: string; taskId: string } }>(
    '/api/workspaces/:wsId/tasks/:taskId',
    async (req, reply) => {
      const parsed = patchTaskSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const d = parsed.data;
      const patch: Record<string, unknown> = { ...d, updated_at: new Date().toISOString() };
      if (d.status === 'done') patch.completed_at = new Date().toISOString();
      if (d.status === 'open') patch.completed_at = null;

      const { data, error } = await req.supabase!
        .from('tasks')
        .update(patch)
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.taskId)
        .select(TASK_SELECT)
        .single();

      if (error || !data) return reply.code(400).send({ error: error?.message || '更新待办失败' });

      wsHub.broadcast(req.params.wsId, {
        type: 'task:updated',
        workspaceId: req.params.wsId,
        taskId: String(data.id)
      });

      return {
        task: {
          ...data,
          assignee: Array.isArray(data.assignee) ? data.assignee[0] || null : data.assignee || null,
          contact: Array.isArray(data.contact) ? data.contact[0] || null : data.contact || null,
          conversation: Array.isArray(data.conversation) ? data.conversation[0] || null : data.conversation || null
        }
      };
    }
  );

  app.delete<{ Params: { wsId: string; taskId: string } }>(
    '/api/workspaces/:wsId/tasks/:taskId',
    async (req, reply) => {
      const { error } = await req.supabase!
        .from('tasks')
        .delete()
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.taskId);
      if (error) return reply.code(400).send({ error: error.message });
      wsHub.broadcast(req.params.wsId, {
        type: 'task:updated',
        workspaceId: req.params.wsId,
        taskId: req.params.taskId
      });
      return { ok: true };
    }
  );
}
