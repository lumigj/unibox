import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { CHANNEL_CATALOG, type AnalyticsResponseDTO } from '@unibox/shared';
import { api, downloadAuthenticatedCsv } from '../lib/api.ts';
import { ChannelIcon } from './ChannelIcon.tsx';

interface Props {
  workspaceId: string;
  onToast: (msg: string) => void;
}

export function AnalyticsView({ workspaceId, onToast }: Props) {
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('7d');
  const [data, setData] = useState<AnalyticsResponseDTO | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAnalytics(workspaceId, range);
      setData(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载数据看板失败');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, range, onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleExportConvs = async () => {
    try {
      await downloadAuthenticatedCsv(
        `/api/workspaces/${workspaceId}/conversations/export.csv`,
        'unibox-conversations.csv'
      );
      onToast('已导出会话报表 CSV');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '导出失败');
    }
  };

  const s = data?.summary;
  const maxDayTotal = Math.max(
    1,
    ...(data?.dailyTrend || []).map((d) => d.inbound + d.outbound)
  );

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
      <div className="px-6 py-4 border-b border-[#E7E3DB] flex flex-wrap items-center gap-3 flex-none">
        <div>
          <h1 className="text-[16px] font-semibold text-[#111111] tracking-tight">运营数据看板</h1>
          <p className="text-[12px] text-[#666666] mt-0.5">
            基于实时数据库的会话量、首次响应时长（FRT）、SLA 达标率与团队工作量统计
          </p>
        </div>
        <div className="flex-1" />
        <div className="inline-flex bg-[#FAF9F6] border border-[#E7E3DB] rounded-[6px] p-0.5 text-[12px]">
          {(
            [
              { id: '7d', label: '近 7 天' },
              { id: '30d', label: '近 30 天' },
              { id: '90d', label: '近 90 天' }
            ] as const
          ).map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setRange(r.id)}
              className={`px-2.5 py-1 rounded-[4px] cursor-pointer ${
                range === r.id ? 'bg-[#111111] text-white font-medium' : 'text-[#666666]'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void handleExportConvs()}
          className="h-8 px-3 rounded-[6px] border border-[#D3CEC6] text-[12.5px] text-[#111111] hover:bg-[#F1EEE9] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Download size={13} />
          导出会话 CSV
        </button>
        <button
          type="button"
          onClick={() => void load()}
          className="w-8 h-8 rounded-[6px] border border-[#D3CEC6] grid place-items-center text-[#666666] hover:text-[#111111] cursor-pointer"
          title="刷新数据"
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {loading && !data ? (
          <div className="py-12 text-center text-[13px] text-[#999999]">正在统计数据...</div>
        ) : s ? (
          <>
            {/* KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <KpiCard
                label="总会话数"
                value={String(s.totalConversations)}
                sub={`待处理 ${s.openConversations} · 已关闭 ${s.closedConversations}`}
              />
              <KpiCard
                label="消息收发量"
                value={String(s.totalMessages)}
                sub={`收 ${s.inboundMessages} / 发 ${s.outboundMessages}`}
              />
              <KpiCard
                label="平均首次响应"
                value={s.avgFirstResponseMinutes !== null ? `${s.avgFirstResponseMinutes}m` : '—'}
                sub="首条进线到首次回复"
              />
              <KpiCard
                label="SLA 达标率"
                value={s.slaComplianceRate !== null ? `${s.slaComplianceRate}%` : '—'}
                sub={s.slaBreachedCount > 0 ? `超时 ${s.slaBreachedCount} 单` : '当前 0 超时'}
                highlight={s.slaBreachedCount > 0}
              />
              <KpiCard
                label="新增联系人 / 待办"
                value={`${s.newContacts} / ${s.openTasksCount}`}
                sub="周期新增客户 · 未完成待办"
              />
            </div>

            {/* Daily Trend Chart (Monochrome + Fin Orange) */}
            <div className="p-5 rounded-[8px] border border-[#E7E3DB] bg-[#FAF9F6]/60">
              <div className="flex items-center justify-between mb-4">
                <span className="text-[13px] font-semibold text-[#111111]">每日消息量趋势</span>
                <div className="flex items-center gap-4 text-[11px] text-[#666666]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-[#111111]" />
                    客户进线
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-[#FF5600]" />
                    客服回复
                  </span>
                </div>
              </div>
              <div className="h-[170px] flex items-end gap-1.5">
                {(data?.dailyTrend || []).map((d) => {
                  const inH = Math.round((d.inbound / maxDayTotal) * 140);
                  const outH = Math.round((d.outbound / maxDayTotal) * 140);
                  return (
                    <div
                      key={d.date}
                      title={`${d.date}: 收 ${d.inbound} / 发 ${d.outbound} / 新会话 ${d.conversations}`}
                      className="flex-1 min-w-0 flex flex-col items-center justify-end h-full group"
                    >
                      <div className="w-full max-w-[28px] flex flex-col justify-end items-stretch gap-0.5 flex-1">
                        {outH > 0 && (
                          <div
                            className="w-full rounded-t-[2px] bg-[#FF5600] transition-all"
                            style={{ height: `${Math.max(3, outH)}px` }}
                          />
                        )}
                        {inH > 0 && (
                          <div
                            className="w-full rounded-t-[2px] bg-[#111111] transition-all"
                            style={{ height: `${Math.max(3, inH)}px` }}
                          />
                        )}
                        {inH === 0 && outH === 0 && (
                          <div className="w-full h-[2px] bg-[#E7E3DB]" />
                        )}
                      </div>
                      <span className="text-[9.5px] font-mono text-[#999999] mt-1.5 truncate max-w-full">
                        {d.date.slice(5)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Channel Breakdown + Agent Performance */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="border border-[#E7E3DB] rounded-[8px] overflow-hidden">
                <div className="px-4 py-3 border-b border-[#E7E3DB] bg-[#FAF9F6] text-[12.5px] font-semibold text-[#111111]">
                  各渠道来源分布
                </div>
                {(data?.channelBreakdown || []).length === 0 ? (
                  <div className="p-6 text-center text-[12.5px] text-[#999999]">暂无渠道会话数据</div>
                ) : (
                  <div className="divide-y divide-[#F1EEE9]">
                    {data!.channelBreakdown.map((ch) => {
                      const pct =
                        s.totalConversations > 0
                          ? Math.round((ch.conversations / s.totalConversations) * 100)
                          : 0;
                      return (
                        <div key={ch.channel_type} className="px-4 py-3 flex items-center gap-3">
                          <ChannelIcon type={ch.channel_type} size={14} />
                          <span className="text-[12.5px] font-medium text-[#111111] w-[96px]">
                            {CHANNEL_CATALOG[ch.channel_type]?.shortLabel || ch.channel_type}
                          </span>
                          <div className="flex-1 h-2 bg-[#F1EEE9] rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#111111] rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[11.5px] font-mono text-[#333333] tabular-nums w-[88px] text-right">
                            {ch.conversations} 单 ({pct}%)
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="border border-[#E7E3DB] rounded-[8px] overflow-hidden">
                <div className="px-4 py-3 border-b border-[#E7E3DB] bg-[#FAF9F6] text-[12.5px] font-semibold text-[#111111]">
                  成员处理绩效
                </div>
                <table className="w-full text-left border-collapse text-[12px]">
                  <thead>
                    <tr className="border-b border-[#E7E3DB] text-[10.5px] font-mono uppercase text-[#666666]">
                      <th className="py-2 px-4 font-medium">成员</th>
                      <th className="py-2 px-2 font-medium text-right">负责</th>
                      <th className="py-2 px-2 font-medium text-right">回复数</th>
                      <th className="py-2 px-2 font-medium text-right">FRT</th>
                      <th className="py-2 px-4 font-medium text-right">完成待办</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1EEE9]">
                    {(data?.agentPerformance || []).map((a) => (
                      <tr key={a.user_id}>
                        <td className="py-2.5 px-4 font-medium text-[#111111]">{a.full_name}</td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {a.assignedConversations}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                          {a.outboundMessages}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#666666]">
                          {a.avgFirstResponseMinutes !== null ? `${a.avgFirstResponseMinutes}m` : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {a.completedTasks}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  highlight
}: {
  label: string;
  value: string;
  sub: string;
  highlight?: boolean;
}) {
  return (
    <div className="p-4 rounded-[8px] border border-[#E7E3DB] bg-[#FAF9F6]/60">
      <div className="text-[11px] font-mono uppercase text-[#666666]">{label}</div>
      <div
        className={`text-[26px] font-light tracking-tight mt-1 tabular-nums ${
          highlight ? 'text-[#C41C1C]' : 'text-[#111111]'
        }`}
      >
        {value}
      </div>
      <div className="text-[11px] text-[#666666] mt-1">{sub}</div>
    </div>
  );
}
