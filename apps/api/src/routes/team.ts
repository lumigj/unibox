import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createAdminClient } from '../supabase.js';

const inviteSchema = z.object({
  email: z.string().trim().email('请输入有效邮箱地址'),
  role: z.enum(['admin', 'agent', 'member']).default('agent')
});

const patchMemberSchema = z.object({
  role: z.enum(['admin', 'agent', 'member'])
});

export async function registerTeamRoutes(app: FastifyInstance) {
  app.get<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/team',
    async (req, reply) => {
      const { wsId } = req.params;
      const { data: members, error: mErr } = await req.supabase!
        .from('workspace_members')
        .select('id, workspace_id, user_id, role, created_at')
        .eq('workspace_id', wsId)
        .order('created_at', { ascending: true });

      if (mErr) return reply.code(500).send({ error: mErr.message });

      const userIds = (members || []).map((m) => String(m.user_id));
      const { data: profiles } =
        userIds.length > 0
          ? await req.supabase!.from('profiles').select('id, email, full_name').in('id', userIds)
          : { data: [] };

      const profileMap = new Map<string, { email: string; full_name: string }>();
      for (const p of profiles || []) {
        profileMap.set(String(p.id), {
          email: String(p.email || ''),
          full_name: String(p.full_name || '')
        });
      }

      const { data: invites } = await req.supabase!
        .from('workspace_invites')
        .select('id, workspace_id, email, role, token, expires_at, accepted_at, created_at')
        .eq('workspace_id', wsId)
        .is('accepted_at', null)
        .order('created_at', { ascending: false });

      const formattedMembers = (members || []).map((m) => {
        const prof = profileMap.get(String(m.user_id));
        return {
          id: m.id,
          workspace_id: m.workspace_id,
          user_id: m.user_id,
          role: m.role,
          email: prof?.email || '',
          full_name: prof?.full_name || prof?.email?.split('@')[0] || '成员',
          created_at: m.created_at
        };
      });

      return {
        members: formattedMembers,
        invites: invites || []
      };
    }
  );

  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/team/invites',
    async (req, reply) => {
      const parsed = inviteSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const { wsId } = req.params;
      const token = crypto.randomBytes(20).toString('hex');

      const { data, error } = await req.supabase!
        .from('workspace_invites')
        .insert({
          workspace_id: wsId,
          email: parsed.data.email.toLowerCase(),
          role: parsed.data.role,
          token,
          invited_by: req.authUser!.id
        })
        .select('id, workspace_id, email, role, token, expires_at, accepted_at, created_at')
        .single();

      if (error || !data) {
        return reply.code(403).send({ error: error?.message || '仅管理员可创建团队邀请' });
      }

      return reply.code(201).send({ invite: data });
    }
  );

  app.delete<{ Params: { wsId: string; inviteId: string } }>(
    '/api/workspaces/:wsId/team/invites/:inviteId',
    async (req, reply) => {
      const { error } = await req.supabase!
        .from('workspace_invites')
        .delete()
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.inviteId);
      if (error) return reply.code(400).send({ error: error.message });
      return { ok: true };
    }
  );

  app.patch<{ Params: { wsId: string; memberId: string } }>(
    '/api/workspaces/:wsId/team/members/:memberId',
    async (req, reply) => {
      const parsed = patchMemberSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: '无效的角色' });

      const { data: target } = await req.supabase!
        .from('workspace_members')
        .select('id, role')
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.memberId)
        .single();

      if (!target) return reply.code(404).send({ error: '成员不存在' });
      if (target.role === 'owner') {
        return reply.code(400).send({ error: '不能修改空间所有者的角色' });
      }

      const { data, error } = await req.supabase!
        .from('workspace_members')
        .update({ role: parsed.data.role })
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.memberId)
        .select('id, workspace_id, user_id, role, created_at')
        .single();

      if (error || !data) return reply.code(403).send({ error: error?.message || '无权修改角色' });
      return { member: data };
    }
  );

  app.delete<{ Params: { wsId: string; memberId: string } }>(
    '/api/workspaces/:wsId/team/members/:memberId',
    async (req, reply) => {
      const { data: target } = await req.supabase!
        .from('workspace_members')
        .select('id, role, user_id')
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.memberId)
        .single();

      if (!target) return reply.code(404).send({ error: '成员不存在' });
      if (target.role === 'owner') {
        return reply.code(400).send({ error: '不能移出空间所有者' });
      }
      if (target.user_id === req.authUser!.id) {
        return reply.code(400).send({ error: '不能移出自己' });
      }

      const { error } = await req.supabase!
        .from('workspace_members')
        .delete()
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.memberId);

      if (error) return reply.code(403).send({ error: error.message });
      return { ok: true };
    }
  );

  // Public invite preview (so invite landing card can display workspace name)
  app.get<{ Params: { token: string } }>(
    '/api/public/invites/:token',
    async (req, reply) => {
      const admin = createAdminClient();
      if (!admin) {
        return reply.code(503).send({ error: '服务端未启用邀请校验密钥' });
      }
      const { data: inv } = await admin
        .from('workspace_invites')
        .select('id, email, role, expires_at, accepted_at, workspace:workspaces(id, name)')
        .eq('token', req.params.token)
        .maybeSingle();

      if (!inv) return reply.code(404).send({ error: '邀请链接无效' });
      if (inv.accepted_at) return reply.code(410).send({ error: '该邀请已被使用' });
      if (new Date(String(inv.expires_at)).getTime() < Date.now()) {
        return reply.code(410).send({ error: '该邀请链接已过期' });
      }
      const ws = Array.isArray(inv.workspace) ? inv.workspace[0] : inv.workspace;
      return {
        invite: {
          email: inv.email,
          role: inv.role,
          workspaceName: ws?.name || 'Unibox Workspace',
          expiresAt: inv.expires_at
        }
      };
    }
  );

  // Authenticated invite acceptance
  app.post<{ Params: { token: string } }>(
    '/api/invites/:token/accept',
    async (req, reply) => {
      const admin = createAdminClient();
      if (!admin) {
        return reply.code(503).send({ error: '服务端未配置 SUPABASE_SECRET_KEY，无法核销邀请' });
      }

      const { data: inv } = await admin
        .from('workspace_invites')
        .select('*')
        .eq('token', req.params.token)
        .maybeSingle();

      if (!inv) return reply.code(404).send({ error: '邀请链接无效或已撤销' });
      if (inv.accepted_at) return reply.code(410).send({ error: '该邀请已被接受' });
      if (new Date(String(inv.expires_at)).getTime() < Date.now()) {
        return reply.code(410).send({ error: '该邀请已过期' });
      }

      const { error: memErr } = await admin.from('workspace_members').upsert(
        {
          workspace_id: inv.workspace_id,
          user_id: req.authUser!.id,
          role: inv.role
        },
        { onConflict: 'workspace_id,user_id' }
      );
      if (memErr) return reply.code(500).send({ error: memErr.message });

      await admin
        .from('workspace_invites')
        .update({ accepted_at: new Date().toISOString(), accepted_by: req.authUser!.id })
        .eq('id', inv.id);

      return { ok: true, workspaceId: inv.workspace_id };
    }
  );
}
