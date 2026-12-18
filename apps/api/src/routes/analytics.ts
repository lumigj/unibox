import type { FastifyInstance } from 'fastify';
import type { AnalyticsResponseDTO, ChannelType } from '@unibox/shared';

function rangeToDays(range?: string): { label: '7d' | '30d' | '90d'; days: number } {
  if (range === '30d') return { label: '30d', days: 30 };
  if (range === '90d') return { label: '90d', days: 90 };
  return { label: '7d', days: 7 };
}

function toDayKey(iso: string): string {
  return iso.slice(0, 10);
}

export async function registerAnalyticsRoutes(app: FastifyInstance) {
  app.get<{ Params: { wsId: string }; Querystring: { range?: string } }>(
    '/api/workspaces/:wsId/analytics',
    async (req, reply) => {
      const { wsId } = req.params;
      const { label, days } = rangeToDays(req.query.range);
      const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

      const [
        { data: convs, error: cErr },
        { data: msgs, error: mErr },
        { data: contacts },
        { data: tasks },
        { data: members }
      ] = await Promise.all([
        req.supabase!
          .from('conversations')
          .select(
            'id, channel_type, status, assignee_id, first_inbound_at, first_response_at, sla_breached_at, created_at'
          )
          .eq('workspace_id', wsId),
        req.supabase!
          .from('messages')
          .select('id, conversation_id, direction, is_internal, sender_user_id, sent_at')
          .eq('workspace_id', wsId)
          .gte('sent_at', sinceIso)
          .limit(5000),
        req.supabase!
          .from('contacts')
          .select('id, created_at')
          .eq('workspace_id', wsId)
          .gte('created_at', sinceIso),
        req.supabase!
          .from('tasks')
          .select('id, assignee_id, status, completed_at')
          .eq('workspace_id', wsId),
        req.supabase!
          .from('workspace_members')
          .select('user_id')
          .eq('workspace_id', wsId)
      ]);

      if (cErr) return reply.code(500).send({ error: cErr.message });
      if (mErr) return reply.code(500).send({ error: mErr.message });

      const userIds = (members || []).map((m) => String(m.user_id));
      const { data: profiles } =
        userIds.length > 0
          ? await req.supabase!.from('profiles').select('id, full_name, email').in('id', userIds)
          : { data: [] };

      const allConvs = convs || [];
      const rangeConvs = allConvs.filter((c) => String(c.created_at) >= sinceIso);
      const allMsgs = (msgs || []).filter((m) => !m.is_internal);

      const openConversations = allConvs.filter((c) => c.status === 'open').length;
      const snoozedConversations = allConvs.filter((c) => c.status === 'snoozed').length;
      const closedConversations = allConvs.filter((c) => c.status === 'closed').length;
      const slaBreachedCount = allConvs.filter((c) => Boolean(c.sla_breached_at)).length;

      // Average first response time (in minutes) across conversations with both timestamps
      const frtMinutesList: number[] = [];
      let slaEligible = 0;
      let slaMet = 0;
      for (const c of allConvs) {
        if (c.first_inbound_at) {
          slaEligible += 1;
          if (!c.sla_breached_at) slaMet += 1;
        }
        if (c.first_inbound_at && c.first_response_at) {
          const diffMin =
            (new Date(String(c.first_response_at)).getTime() -
              new Date(String(c.first_inbound_at)).getTime()) /
            60000;
          if (diffMin >= 0 && diffMin < 60 * 24 * 30) {
            frtMinutesList.push(diffMin);
          }
        }
      }

      const avgFirstResponseMinutes =
        frtMinutesList.length > 0
          ? Number((frtMinutesList.reduce((a, b) => a + b, 0) / frtMinutesList.length).toFixed(1))
          : null;

      const slaComplianceRate =
        slaEligible > 0 ? Number(((slaMet / slaEligible) * 100).toFixed(1)) : null;

      // Daily trend buckets
      const dailyMap = new Map<string, { date: string; conversations: number; inbound: number; outbound: number }>();
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(Date.now() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        dailyMap.set(d, { date: d, conversations: 0, inbound: 0, outbound: 0 });
      }
      for (const c of rangeConvs) {
        const k = toDayKey(String(c.created_at));
        const bucket = dailyMap.get(k);
        if (bucket) bucket.conversations += 1;
      }
      for (const m of allMsgs) {
        const k = toDayKey(String(m.sent_at));
        const bucket = dailyMap.get(k);
        if (!bucket) continue;
        if (m.direction === 'inbound') bucket.inbound += 1;
        else if (m.direction === 'outbound') bucket.outbound += 1;
      }

      // Channel breakdown
      const convChannelById = new Map<string, ChannelType>();
      const chMap = new Map<ChannelType, { channel_type: ChannelType; conversations: number; messages: number }>();
      for (const c of allConvs) {
        const ch = c.channel_type as ChannelType;
        convChannelById.set(String(c.id), ch);
        const cur = chMap.get(ch) || { channel_type: ch, conversations: 0, messages: 0 };
        cur.conversations += 1;
        chMap.set(ch, cur);
      }
      for (const m of allMsgs) {
        const ch = convChannelById.get(String(m.conversation_id));
        if (!ch) continue;
        const cur = chMap.get(ch) || { channel_type: ch, conversations: 0, messages: 0 };
        cur.messages += 1;
        chMap.set(ch, cur);
      }

      // Agent performance
      const agentPerformance = (profiles || []).map((p) => {
        const uid = String(p.id);
        const assigned = allConvs.filter((c) => c.assignee_id === uid);
        const closed = assigned.filter((c) => c.status === 'closed').length;
        const outboundCount = allMsgs.filter(
          (m) => m.direction === 'outbound' && m.sender_user_id === uid
        ).length;
        const completedTasks = (tasks || []).filter(
          (t) => t.assignee_id === uid && t.status === 'done'
        ).length;

        const agentFrts: number[] = [];
        for (const c of assigned) {
          if (c.first_inbound_at && c.first_response_at) {
            const diff =
              (new Date(String(c.first_response_at)).getTime() -
                new Date(String(c.first_inbound_at)).getTime()) /
              60000;
            if (diff >= 0 && diff < 60 * 24 * 30) agentFrts.push(diff);
          }
        }
        return {
          user_id: uid,
          full_name: String(p.full_name || String(p.email || '').split('@')[0]),
          email: String(p.email || ''),
          assignedConversations: assigned.length,
          closedConversations: closed,
          outboundMessages: outboundCount,
          avgFirstResponseMinutes:
            agentFrts.length > 0
              ? Number((agentFrts.reduce((a, b) => a + b, 0) / agentFrts.length).toFixed(1))
              : null,
          completedTasks
        };
      });

      const response: AnalyticsResponseDTO = {
        range: label,
        summary: {
          totalConversations: allConvs.length,
          openConversations,
          snoozedConversations,
          closedConversations,
          newContacts: (contacts || []).length,
          totalMessages: allMsgs.length,
          inboundMessages: allMsgs.filter((m) => m.direction === 'inbound').length,
          outboundMessages: allMsgs.filter((m) => m.direction === 'outbound').length,
          avgFirstResponseMinutes,
          slaComplianceRate,
          slaBreachedCount,
          openTasksCount: (tasks || []).filter((t) => t.status === 'open').length
        },
        dailyTrend: Array.from(dailyMap.values()),
        channelBreakdown: Array.from(chMap.values()).sort((a, b) => b.conversations - a.conversations),
        agentPerformance
      };

      return response;
    }
  );
}
