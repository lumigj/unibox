import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ContactIdentityDTO, TagDTO } from '@unibox/shared';

const createContactSchema = z.object({
  display_name: z.string().trim().min(1, '请输入联系人姓名').max(120),
  email: z.string().trim().email('邮箱格式无效').nullable().optional().or(z.literal('')),
  phone: z.string().trim().max(60).nullable().optional(),
  company: z.string().trim().max(120).optional().default(''),
  notes: z.string().max(4000).optional().default(''),
  custom_fields: z.record(z.string().max(300)).optional().default({})
});

const patchContactSchema = z.object({
  display_name: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().email().nullable().optional().or(z.literal('')),
  phone: z.string().trim().max(60).nullable().optional(),
  company: z.string().trim().max(120).optional(),
  notes: z.string().max(4000).optional(),
  custom_fields: z.record(z.string().max(300)).optional()
});

const tagSchema = z.object({
  name: z.string().trim().min(1, '请输入标签名称').max(40),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional().default('#111111')
});

const mergeSchema = z.object({
  sourceContactId: z.string().uuid(),
  targetContactId: z.string().uuid()
});

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export async function registerContactRoutes(app: FastifyInstance) {
  // ---- TAGS ----
  app.get<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/tags',
    async (req, reply) => {
      const { data, error } = await req.supabase!
        .from('tags')
        .select('*')
        .eq('workspace_id', req.params.wsId)
        .order('name', { ascending: true });
      if (error) return reply.code(500).send({ error: error.message });
      return { tags: data || [] };
    }
  );

  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/tags',
    async (req, reply) => {
      const parsed = tagSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const { data, error } = await req.supabase!
        .from('tags')
        .insert({
          workspace_id: req.params.wsId,
          name: parsed.data.name,
          color: parsed.data.color
        })
        .select('*')
        .single();
      if (error || !data) {
        if (error?.code === '23505') return reply.code(409).send({ error: '标签已存在' });
        return reply.code(400).send({ error: error?.message || '创建标签失败' });
      }
      return reply.code(201).send({ tag: data });
    }
  );

  app.delete<{ Params: { wsId: string; tagId: string } }>(
    '/api/workspaces/:wsId/tags/:tagId',
    async (req, reply) => {
      const { error } = await req.supabase!
        .from('tags')
        .delete()
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.tagId);
      if (error) return reply.code(403).send({ error: error.message });
      return { ok: true };
    }
  );

  // ---- CONTACTS CRM ----
  app.get<{
    Params: { wsId: string };
    Querystring: { q?: string; tagId?: string; channelType?: string };
  }>('/api/workspaces/:wsId/contacts', async (req, reply) => {
    const { wsId } = req.params;
    const { q, tagId, channelType } = req.query;

    const { data: contacts, error } = await req.supabase!
      .from('contacts')
      .select('*')
      .eq('workspace_id', wsId)
      .order('updated_at', { ascending: false })
      .limit(500);

    if (error) return reply.code(500).send({ error: error.message });

    const ids = (contacts || []).map((c) => String(c.id));
    if (ids.length === 0) return { contacts: [] };

    const [{ data: identities }, { data: cTags }, { data: convCounts }] = await Promise.all([
      req.supabase!
        .from('contact_identities')
        .select('id, contact_id, channel_type, external_id, handle, created_at')
        .in('contact_id', ids),
      req.supabase!
        .from('contact_tags')
        .select('contact_id, tag:tags(id, workspace_id, name, color, created_at)')
        .in('contact_id', ids),
      req.supabase!
        .from('conversations')
        .select('contact_id')
        .eq('workspace_id', wsId)
        .in('contact_id', ids)
    ]);

    const idMap = new Map<string, ContactIdentityDTO[]>();
    for (const i of identities || []) {
      const cid = String(i.contact_id);
      const arr = idMap.get(cid) || [];
      arr.push(i as ContactIdentityDTO);
      idMap.set(cid, arr);
    }

    const tagMap = new Map<string, TagDTO[]>();
    for (const r of cTags || []) {
      const cid = String(r.contact_id);
      const t = Array.isArray(r.tag) ? r.tag[0] : r.tag;
      if (!t) continue;
      const arr = tagMap.get(cid) || [];
      arr.push(t as TagDTO);
      tagMap.set(cid, arr);
    }

    const countMap = new Map<string, number>();
    for (const c of convCounts || []) {
      const cid = String(c.contact_id);
      countMap.set(cid, (countMap.get(cid) || 0) + 1);
    }

    let list = (contacts || []).map((c) => ({
      ...c,
      identities: idMap.get(String(c.id)) || [],
      tags: tagMap.get(String(c.id)) || [],
      conversation_count: countMap.get(String(c.id)) || 0
    }));

    if (tagId && tagId !== 'all') {
      list = list.filter((c) => c.tags.some((t: TagDTO) => t.id === tagId));
    }
    if (channelType && channelType !== 'all') {
      list = list.filter((c) => c.identities.some((i: ContactIdentityDTO) => i.channel_type === channelType));
    }
    if (q && q.trim()) {
      const needle = q.trim().toLowerCase();
      list = list.filter((c) => {
        const hay = [
          c.display_name,
          c.email,
          c.phone,
          c.company,
          c.notes,
          ...c.identities.map((i: ContactIdentityDTO) => i.handle),
          ...c.tags.map((t: TagDTO) => t.name),
          ...Object.values((c.custom_fields as Record<string, string>) || {})
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(needle);
      });
    }

    return { contacts: list };
  });

  app.get<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/contacts/export.csv',
    async (req, reply) => {
      const { wsId } = req.params;
      const { data: contacts, error } = await req.supabase!
        .from('contacts')
        .select('*')
        .eq('workspace_id', wsId)
        .order('created_at', { ascending: false })
        .limit(2000);
      if (error) return reply.code(500).send({ error: error.message });

      const ids = (contacts || []).map((c) => String(c.id));
      const [{ data: identities }, { data: cTags }] =
        ids.length > 0
          ? await Promise.all([
              req.supabase!.from('contact_identities').select('contact_id, channel_type, handle').in('contact_id', ids),
              req.supabase!.from('contact_tags').select('contact_id, tag:tags(name)').in('contact_id', ids)
            ])
          : [{ data: [] }, { data: [] }];

      const idMap = new Map<string, string[]>();
      for (const i of identities || []) {
        const arr = idMap.get(String(i.contact_id)) || [];
        arr.push(`${i.channel_type}:${i.handle}`);
        idMap.set(String(i.contact_id), arr);
      }
      const tagMap = new Map<string, string[]>();
      for (const r of cTags || []) {
        const t = Array.isArray(r.tag) ? r.tag[0] : r.tag;
        if (!t?.name) continue;
        const arr = tagMap.get(String(r.contact_id)) || [];
        arr.push(String(t.name));
        tagMap.set(String(r.contact_id), arr);
      }

      const headers = ['Contact ID', 'Name', 'Email', 'Phone', 'Company', 'Channels', 'Tags', 'Custom Fields', 'Notes', 'Created At'];
      const rows = (contacts || []).map((c) =>
        [
          c.id,
          c.display_name,
          c.email || '',
          c.phone || '',
          c.company || '',
          (idMap.get(String(c.id)) || []).join('; '),
          (tagMap.get(String(c.id)) || []).join('; '),
          JSON.stringify(c.custom_fields || {}),
          c.notes || '',
          c.created_at
        ]
          .map(csvEscape)
          .join(',')
      );

      const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="unibox-contacts.csv"')
        .send(csv);
    }
  );

  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/contacts',
    async (req, reply) => {
      const parsed = createContactSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const d = parsed.data;
      const { data, error } = await req.supabase!
        .from('contacts')
        .insert({
          workspace_id: req.params.wsId,
          display_name: d.display_name,
          email: d.email ? d.email.toLowerCase() : null,
          phone: d.phone || null,
          company: d.company,
          notes: d.notes,
          custom_fields: d.custom_fields
        })
        .select('*')
        .single();

      if (error || !data) return reply.code(400).send({ error: error?.message || '创建联系人失败' });
      return reply.code(201).send({ contact: { ...data, identities: [], tags: [], conversation_count: 0 } });
    }
  );

  app.patch<{ Params: { wsId: string; contactId: string } }>(
    '/api/workspaces/:wsId/contacts/:contactId',
    async (req, reply) => {
      const parsed = patchContactSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: parsed.error.issues[0]?.message || '参数无效' });
      }
      const updateBody: Record<string, unknown> = { updated_at: new Date().toISOString() };
      const d = parsed.data;
      if (d.display_name !== undefined) updateBody.display_name = d.display_name;
      if (d.email !== undefined) updateBody.email = d.email ? d.email.toLowerCase() : null;
      if (d.phone !== undefined) updateBody.phone = d.phone;
      if (d.company !== undefined) updateBody.company = d.company;
      if (d.notes !== undefined) updateBody.notes = d.notes;
      if (d.custom_fields !== undefined) updateBody.custom_fields = d.custom_fields;

      const { data, error } = await req.supabase!
        .from('contacts')
        .update(updateBody)
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.contactId)
        .select('*')
        .single();

      if (error || !data) return reply.code(400).send({ error: error?.message || '保存联系人失败' });
      return { contact: data };
    }
  );

  app.delete<{ Params: { wsId: string; contactId: string } }>(
    '/api/workspaces/:wsId/contacts/:contactId',
    async (req, reply) => {
      const { error } = await req.supabase!
        .from('contacts')
        .delete()
        .eq('workspace_id', req.params.wsId)
        .eq('id', req.params.contactId);
      if (error) return reply.code(403).send({ error: error.message });
      return { ok: true };
    }
  );

  app.post<{ Params: { wsId: string; contactId: string } }>(
    '/api/workspaces/:wsId/contacts/:contactId/tags',
    async (req, reply) => {
      const schema = z.object({ tagId: z.string().uuid() });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: '请选择标签' });

      const { error } = await req.supabase!.from('contact_tags').upsert(
        {
          workspace_id: req.params.wsId,
          contact_id: req.params.contactId,
          tag_id: parsed.data.tagId
        },
        { ignoreDuplicates: true }
      );
      if (error) return reply.code(400).send({ error: error.message });
      return { ok: true };
    }
  );

  app.delete<{ Params: { wsId: string; contactId: string; tagId: string } }>(
    '/api/workspaces/:wsId/contacts/:contactId/tags/:tagId',
    async (req, reply) => {
      const { error } = await req.supabase!
        .from('contact_tags')
        .delete()
        .eq('workspace_id', req.params.wsId)
        .eq('contact_id', req.params.contactId)
        .eq('tag_id', req.params.tagId);
      if (error) return reply.code(400).send({ error: error.message });
      return { ok: true };
    }
  );

  // Cross-channel Contact Merge: moves all identities, conversations, tasks, and tags from source -> target
  app.post<{ Params: { wsId: string } }>(
    '/api/workspaces/:wsId/contacts/merge',
    async (req, reply) => {
      const parsed = mergeSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: '请选择要合并的两个联系人' });
      const { sourceContactId, targetContactId } = parsed.data;
      if (sourceContactId === targetContactId) {
        return reply.code(400).send({ error: '不能将联系人与自身合并' });
      }
      const { wsId } = req.params;

      const [{ data: source }, { data: target }] = await Promise.all([
        req.supabase!.from('contacts').select('*').eq('workspace_id', wsId).eq('id', sourceContactId).single(),
        req.supabase!.from('contacts').select('*').eq('workspace_id', wsId).eq('id', targetContactId).single()
      ]);

      if (!source || !target) {
        return reply.code(404).send({ error: '联系人不存在' });
      }

      // 1. Move channel identities
      await req.supabase!
        .from('contact_identities')
        .update({ contact_id: targetContactId })
        .eq('workspace_id', wsId)
        .eq('contact_id', sourceContactId);

      // 2. Move conversations
      await req.supabase!
        .from('conversations')
        .update({ contact_id: targetContactId, updated_at: new Date().toISOString() })
        .eq('workspace_id', wsId)
        .eq('contact_id', sourceContactId);

      // 3. Move tasks
      await req.supabase!
        .from('tasks')
        .update({ contact_id: targetContactId, updated_at: new Date().toISOString() })
        .eq('workspace_id', wsId)
        .eq('contact_id', sourceContactId);

      // 4. Union tags
      const { data: srcTags } = await req.supabase!
        .from('contact_tags')
        .select('tag_id')
        .eq('workspace_id', wsId)
        .eq('contact_id', sourceContactId);
      for (const st of srcTags || []) {
        await req.supabase!
          .from('contact_tags')
          .upsert(
            { workspace_id: wsId, contact_id: targetContactId, tag_id: st.tag_id },
            { ignoreDuplicates: true }
          );
      }

      // 5. Merge contact profile fields
      const mergedNotes = [target.notes, source.notes]
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .join('\n---\n');
      const mergedCustom = {
        ...((source.custom_fields as Record<string, string>) || {}),
        ...((target.custom_fields as Record<string, string>) || {})
      };

      const { data: updatedTarget } = await req.supabase!
        .from('contacts')
        .update({
          email: target.email || source.email || null,
          phone: target.phone || source.phone || null,
          company: target.company || source.company || '',
          notes: mergedNotes,
          custom_fields: mergedCustom,
          updated_at: new Date().toISOString()
        })
        .eq('id', targetContactId)
        .select('*')
        .single();

      // 6. Delete merged source contact
      const { error: delErr } = await req.supabase!
        .from('contacts')
        .delete()
        .eq('workspace_id', wsId)
        .eq('id', sourceContactId);

      if (delErr) {
        return reply.code(403).send({ error: `仅管理员可删除被合并的原联系人：${delErr.message}` });
      }

      return { ok: true, contact: updatedTarget };
    }
  );
}
