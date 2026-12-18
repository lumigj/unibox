import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

const createWsSchema = z.object({
  name: z.string().trim().min(1, '请输入空间名称').max(80),
  tagline: z.string().trim().max(160).optional().default(''),
  accent_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().default('#111111')
});

const updateWsSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  tagline: z.string().trim().max(160).optional(),
  accent_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional()
});

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${base || 'ws'}-${rand}`;
}

export async function registerWorkspaceRoutes(app: FastifyInstance) {
  app.get('/api/workspaces', async (req, reply) => {
    const supabase = req.supabase!;
    const userId = req.authUser!.id;

    const { data: memberships, error: mErr } = await supabase
      .from('workspace_members')
      .select('role, workspace:workspaces(id, name, slug, tagline, accent_color, created_at)')
      .eq('user_id', userId)
      .order('created_at', { ascending: true });

    if (mErr) {
      return reply.code(500).send({ error: mErr.message });
    }

    const workspaces = (memberships || [])
      .map((row) => {
        const ws = Array.isArray(row.workspace) ? row.workspace[0] : row.workspace;
        if (!ws) return null;
        return {
          ...ws,
          role: row.role
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (workspaces.length === 0) {
      return { workspaces: [] };
    }

    const wsIds = workspaces.map((w) => w.id as string);
    const [{ data: channels }, { data: convs }] = await Promise.all([
      supabase.from('channel_accounts').select('workspace_id').in('workspace_id', wsIds),
      supabase.from('conversations').select('workspace_id, unread_count').in('workspace_id', wsIds)
    ]);

    const chCounts = new Map<string, number>();
    for (const c of channels || []) {
      const k = c.workspace_id as string;
      chCounts.set(k, (chCounts.get(k) || 0) + 1);
    }

    const unreadCounts = new Map<string, number>();
    for (const c of convs || []) {
      const k = c.workspace_id as string;
      unreadCounts.set(k, (unreadCounts.get(k) || 0) + Number(c.unread_count || 0));
    }

    return {
      workspaces: workspaces.map((w) => ({
        ...w,
        channel_count: chCounts.get(w.id as string) || 0,
        unread_count: unreadCounts.get(w.id as string) || 0
      }))
    };
  });

  app.post('/api/workspaces', async (req, reply) => {
    const parsed = createWsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message || 'Invalid payload' });
    }

    const supabase = req.supabase!;
    const { name, tagline, accent_color } = parsed.data;
    const { data, error } = await supabase
      .from('workspaces')
      .insert({
        name,
        slug: slugify(name),
        tagline,
        accent_color,
        created_by: req.authUser!.id
      })
      .select('id, name, slug, tagline, accent_color, created_at')
      .single();

    if (error || !data) {
      return reply.code(400).send({ error: error?.message || 'Failed to create workspace' });
    }

    return reply.code(201).send({
      workspace: {
        ...data,
        role: 'owner',
        channel_count: 0,
        unread_count: 0
      }
    });
  });

  app.patch<{ Params: { wsId: string } }>('/api/workspaces/:wsId', async (req, reply) => {
    const parsed = updateWsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.issues[0]?.message || 'Invalid payload' });
    }
    const { data, error } = await req.supabase!
      .from('workspaces')
      .update({ ...parsed.data, updated_at: new Date().toISOString() })
      .eq('id', req.params.wsId)
      .select('id, name, slug, tagline, accent_color, created_at')
      .single();

    if (error || !data) {
      return reply.code(400).send({ error: error?.message || 'Failed to update workspace' });
    }
    return { workspace: data };
  });

  app.delete<{ Params: { wsId: string } }>('/api/workspaces/:wsId', async (req, reply) => {
    const { error } = await req.supabase!.from('workspaces').delete().eq('id', req.params.wsId);
    if (error) {
      return reply.code(400).send({ error: error.message });
    }
    return { ok: true };
  });
}
