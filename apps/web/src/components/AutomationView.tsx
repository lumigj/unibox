import { useCallback, useEffect, useState } from 'react';
import {
  BellRing,
  Clock,
  Play,
  Plus,
  Send,
  Slash,
  Trash2,
  Workflow
} from 'lucide-react';
import type {
  ChannelAccountDTO,
  NotificationWebhookDTO,
  NotificationWebhookEvent,
  NotificationWebhookProvider,
  QuickReplyDTO,
  RoutingAction,
  RoutingActionType,
  RoutingCondition,
  RoutingConditionField,
  RoutingRuleDTO,
  WeekdayKey,
  WorkspaceMemberDTO,
  WorkspaceSettingsDTO
} from '@unibox/shared';
import { api } from '../lib/api.ts';

interface Props {
  workspaceId: string;
  channels: ChannelAccountDTO[];
  members: WorkspaceMemberDTO[];
  quickReplies: QuickReplyDTO[];
  onRefreshQuickReplies: () => void;
  onToast: (msg: string) => void;
}

type AutoTab = 'hours' | 'rules' | 'snippets' | 'webhooks';

const WEEKDAYS: Array<{ key: WeekdayKey; label: string }> = [
  { key: 'mon', label: '周一' },
  { key: 'tue', label: '周二' },
  { key: 'wed', label: '周三' },
  { key: 'thu', label: '周四' },
  { key: 'fri', label: '周五' },
  { key: 'sat', label: '周六' },
  { key: 'sun', label: '周日' }
];

const EVENT_OPTIONS: Array<{ id: NotificationWebhookEvent; label: string }> = [
  { id: 'new_conversation', label: '新会话进线' },
  { id: 'new_message', label: '收到新消息' },
  { id: 'sla_breach', label: 'SLA 首次响应超时' },
  { id: 'task_assigned', label: '新建待办任务' }
];

export function AutomationView({
  workspaceId,
  channels,
  members,
  quickReplies,
  onRefreshQuickReplies,
  onToast
}: Props) {
  const [tab, setTab] = useState<AutoTab>('hours');

  // 1. Settings (Business Hours / Welcome / Away / SLA / Signature)
  const [settings, setSettings] = useState<WorkspaceSettingsDTO | null>(null);
  const [isOnlineNow, setIsOnlineNow] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);

  // 2. Routing Rules + Simulator
  const [rules, setRules] = useState<RoutingRuleDTO[]>([]);
  const [ruleName, setRuleName] = useState('');
  const [rulePriority, setRulePriority] = useState(10);
  const [matchMode, setMatchMode] = useState<'all' | 'any'>('all');
  const [conditions, setConditions] = useState<RoutingCondition[]>([
    { field: 'keyword_contains', operator: 'contains', value: '' }
  ]);
  const [actions, setActions] = useState<RoutingAction[]>([
    { type: 'assign_round_robin', value: '' }
  ]);
  const [creatingRule, setCreatingRule] = useState(false);

  const [simChannel, setSimChannel] = useState('telegram');
  const [simSender, setSimSender] = useState('');
  const [simText, setSimText] = useState('');
  const [simOOH, setSimOOH] = useState(false);
  const [simResult, setSimResult] = useState<string | null>(null);

  // 3. Quick Replies
  const [qrShortcut, setQrShortcut] = useState('');
  const [qrTitle, setQrTitle] = useState('');
  const [qrCategory, setQrCategory] = useState('通用');
  const [qrBody, setQrBody] = useState('');
  const [creatingQr, setCreatingQr] = useState(false);

  // 4. Outbound Notification Webhooks
  const [webhooks, setWebhooks] = useState<NotificationWebhookDTO[]>([]);
  const [whName, setWhName] = useState('');
  const [whProvider, setWhProvider] = useState<NotificationWebhookProvider>('feishu');
  const [whUrl, setWhUrl] = useState('');
  const [whEvents, setWhEvents] = useState<NotificationWebhookEvent[]>(['new_message', 'sla_breach']);
  const [creatingWh, setCreatingWh] = useState(false);
  const [testingWhId, setTestingWhId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [sRes, rRes, wRes] = await Promise.all([
        api.getSettings(workspaceId),
        api.listRules(workspaceId),
        api.listNotificationWebhooks(workspaceId)
      ]);
      setSettings(sRes.settings);
      setIsOnlineNow(sRes.isWithinBusinessHours);
      setRules(rRes.rules);
      setWebhooks(wRes.webhooks);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载自动化配置失败');
    }
  }, [workspaceId, onToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    try {
      const res = await api.updateSettings(workspaceId, {
        timezone: settings.timezone,
        business_hours: settings.business_hours,
        welcome_enabled: settings.welcome_enabled,
        welcome_message: settings.welcome_message,
        away_enabled: settings.away_enabled,
        away_message: settings.away_message,
        auto_reply_cooldown_minutes: settings.auto_reply_cooldown_minutes,
        sla_first_response_minutes: settings.sla_first_response_minutes,
        email_signature: settings.email_signature
      });
      setSettings(res.settings);
      setIsOnlineNow(res.isWithinBusinessHours);
      onToast('营业时间与自动回复设置已保存');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleName.trim()) return;
    setCreatingRule(true);
    try {
      await api.createRule(workspaceId, {
        name: ruleName.trim(),
        priority: rulePriority,
        match_mode: matchMode,
        conditions,
        actions
      });
      setRuleName('');
      setConditions([{ field: 'keyword_contains', operator: 'contains', value: '' }]);
      setActions([{ type: 'assign_round_robin', value: '' }]);
      onToast('自动化规则已创建');
      void loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '创建规则失败');
    } finally {
      setCreatingRule(false);
    }
  };

  const handleSimulate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!simText.trim()) return;
    try {
      const res = await api.simulateRules(workspaceId, {
        channelType: simChannel,
        sender: simSender,
        text: simText,
        outOfHours: simOOH
      });
      if (res.matchedCount === 0) {
        setSimResult('未命中任何已启用规则（将按默认营业时间欢迎语/离线回复逻辑处理）。');
      } else {
        setSimResult(
          `命中 ${res.matchedCount} 条规则：` +
            res.matchedRules
              .map(
                (r) =>
                  `「${r.name}」→ ${r.actions.map((a) => `${a.type}${a.value ? `(${a.value})` : ''}`).join(', ')}`
              )
              .join('；')
        );
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '模拟失败');
    }
  };

  const handleCreateQr = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingQr(true);
    try {
      await api.createQuickReply(workspaceId, {
        shortcut: qrShortcut,
        title: qrTitle,
        category: qrCategory || '通用',
        body: qrBody
      });
      setQrShortcut('');
      setQrTitle('');
      setQrBody('');
      onRefreshQuickReplies();
      onToast('快捷回复模板已保存');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setCreatingQr(false);
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingWh(true);
    try {
      await api.createNotificationWebhook(workspaceId, {
        name: whName.trim(),
        provider: whProvider,
        url: whUrl.trim(),
        events: whEvents
      });
      setWhName('');
      setWhUrl('');
      onToast('外部通知 Webhook 已添加');
      void loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '添加失败');
    } finally {
      setCreatingWh(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
      <div className="px-6 pt-4 pb-0 border-b border-[#E7E3DB] flex-none">
        <h1 className="text-[16px] font-semibold text-[#111111] tracking-tight">自动化与回复设置</h1>
        <p className="text-[12px] text-[#666666] mt-0.5 mb-3">
          零 AI 依赖的确定性规则引擎、营业时间自动回复、SLA 阈值、快捷短语与外部群提醒
        </p>
        <div className="flex items-center gap-5 text-[13px]">
          {(
            [
              { id: 'hours', label: '营业时间与自动回复', icon: Clock },
              { id: 'rules', label: `规则分单 (${rules.length})`, icon: Workflow },
              { id: 'snippets', label: `快捷回复 / (${quickReplies.length})`, icon: Slash },
              { id: 'webhooks', label: `群通知 Webhook (${webhooks.length})`, icon: BellRing }
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`pb-2.5 inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-[#111111] text-[#111111] font-semibold'
                    : 'border-transparent text-[#666666] hover:text-[#111111]'
                }`}
              >
                <Icon size={14} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-6">
        {/* TAB 1: BUSINESS HOURS, AUTO-REPLY, SLA & EMAIL SIGNATURE */}
        {tab === 'hours' && settings && (
          <form onSubmit={handleSaveSettings} className="max-w-[760px] space-y-6">
            <div className="p-4 rounded-[8px] border border-[#E7E3DB] bg-[#FAF9F6] space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[13.5px] font-semibold text-[#111111]">营业时间设置</div>
                  <div className="text-[11.5px] text-[#666666]">
                    当前时区状态：
                    <span className={isOnlineNow ? 'text-[#2F6A5E] font-medium' : 'text-[#FF5600] font-medium'}>
                      {isOnlineNow ? '营业中' : '非工作时间'}
                    </span>
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 text-[12.5px] text-[#111111] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.business_hours.enabled}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        business_hours: { ...settings.business_hours, enabled: e.target.checked }
                      })
                    }
                  />
                  启用营业时间排班
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] text-[#666666] mb-1">时区</label>
                  <select
                    value={settings.timezone}
                    onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
                    className="w-full h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px]"
                  >
                    <option value="Asia/Singapore">Asia/Singapore (UTC+8)</option>
                    <option value="Asia/Shanghai">Asia/Shanghai (UTC+8)</option>
                    <option value="Asia/Tokyo">Asia/Tokyo (UTC+9)</option>
                    <option value="Europe/London">Europe/London (UTC+0/+1)</option>
                    <option value="America/New_York">America/New_York (UTC-5/-4)</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11.5px] text-[#666666] mb-1">SLA 首次响应 (分钟)</label>
                    <input
                      type="number"
                      min={1}
                      max={10080}
                      value={settings.sla_first_response_minutes}
                      onChange={(e) =>
                        setSettings({ ...settings, sla_first_response_minutes: Number(e.target.value) || 15 })
                      }
                      className="w-full h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] text-[#666666] mb-1">自动回复冷却 (分钟)</label>
                    <input
                      type="number"
                      min={0}
                      max={10080}
                      value={settings.auto_reply_cooldown_minutes}
                      onChange={(e) =>
                        setSettings({ ...settings, auto_reply_cooldown_minutes: Number(e.target.value) || 0 })
                      }
                      className="w-full h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px]"
                    />
                  </div>
                </div>
              </div>

              {settings.business_hours.enabled && (
                <div className="space-y-1.5 pt-2 border-t border-[#E7E3DB]">
                  {WEEKDAYS.map((day) => {
                    const cfg = settings.business_hours.schedule[day.key];
                    return (
                      <div key={day.key} className="flex items-center gap-3 text-[12.5px]">
                        <label className="w-16 inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={cfg.enabled}
                            onChange={(e) =>
                              setSettings({
                                ...settings,
                                business_hours: {
                                  ...settings.business_hours,
                                  schedule: {
                                    ...settings.business_hours.schedule,
                                    [day.key]: { ...cfg, enabled: e.target.checked }
                                  }
                                }
                              })
                            }
                          />
                          <span>{day.label}</span>
                        </label>
                        {cfg.enabled ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="time"
                              value={cfg.start}
                              onChange={(e) =>
                                setSettings({
                                  ...settings,
                                  business_hours: {
                                    ...settings.business_hours,
                                    schedule: {
                                      ...settings.business_hours.schedule,
                                      [day.key]: { ...cfg, start: e.target.value }
                                    }
                                  }
                                })
                              }
                              className="h-7 px-2 rounded-[5px] border border-[#D3CEC6] bg-white text-[12px]"
                            />
                            <span className="text-[#999999]">至</span>
                            <input
                              type="time"
                              value={cfg.end}
                              onChange={(e) =>
                                setSettings({
                                  ...settings,
                                  business_hours: {
                                    ...settings.business_hours,
                                    schedule: {
                                      ...settings.business_hours.schedule,
                                      [day.key]: { ...cfg, end: e.target.value }
                                    }
                                  }
                                })
                              }
                              className="h-7 px-2 rounded-[5px] border border-[#D3CEC6] bg-white text-[12px]"
                            />
                          </div>
                        ) : (
                          <span className="text-[12px] text-[#999999]">休息日</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Welcome & Away Messages */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-[8px] border border-[#E7E3DB] space-y-2">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-[13px] font-semibold text-[#111111]">新会话自动欢迎语</span>
                  <input
                    type="checkbox"
                    checked={settings.welcome_enabled}
                    onChange={(e) => setSettings({ ...settings, welcome_enabled: e.target.checked })}
                  />
                </label>
                <p className="text-[11.5px] text-[#666666]">
                  客户首次发消息时自动通过原渠道（Telegram / Email / WebChat 等）发回欢迎语
                </p>
                <textarea
                  rows={3}
                  value={settings.welcome_message}
                  onChange={(e) => setSettings({ ...settings, welcome_message: e.target.value })}
                  className="w-full px-3 py-2 rounded-[6px] border border-[#D3CEC6] text-[12.5px] resize-none"
                />
              </div>

              <div className="p-4 rounded-[8px] border border-[#E7E3DB] space-y-2">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-[13px] font-semibold text-[#111111]">非工作时间离线回复</span>
                  <input
                    type="checkbox"
                    checked={settings.away_enabled}
                    onChange={(e) => setSettings({ ...settings, away_enabled: e.target.checked })}
                  />
                </label>
                <p className="text-[11.5px] text-[#666666]">
                  超出上方营业时间排班时自动触发离线回复（受冷却时间限制防止刷屏）
                </p>
                <textarea
                  rows={3}
                  value={settings.away_message}
                  onChange={(e) => setSettings({ ...settings, away_message: e.target.value })}
                  className="w-full px-3 py-2 rounded-[6px] border border-[#D3CEC6] text-[12.5px] resize-none"
                />
              </div>
            </div>

            {/* Global Email Signature */}
            <div className="p-4 rounded-[8px] border border-[#E7E3DB] space-y-2">
              <div className="text-[13px] font-semibold text-[#111111]">租户统一邮件签名</div>
              <p className="text-[11.5px] text-[#666666]">
                从收件箱发新邮件或回复邮件时自动附加在正文底部（各邮箱渠道也可单独覆盖）
              </p>
              <textarea
                rows={3}
                value={settings.email_signature}
                onChange={(e) => setSettings({ ...settings, email_signature: e.target.value })}
                placeholder={'Best regards,\nCustomer Support Team'}
                className="w-full px-3 py-2 rounded-[6px] border border-[#D3CEC6] text-[12.5px] resize-none"
              />
            </div>

            <button
              type="submit"
              disabled={savingSettings}
              className="h-9 px-5 rounded-[6px] bg-[#000000] hover:bg-[#FF5600] text-white text-[13px] font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              {savingSettings ? '保存中...' : '保存设置'}
            </button>
          </form>
        )}

        {/* TAB 2: DETERMINISTIC ROUTING RULES + SIMULATOR */}
        {tab === 'rules' && (
          <div className="max-w-[900px] space-y-6">
            {/* Create Rule Form */}
            <form
              onSubmit={handleCreateRule}
              className="p-4 rounded-[8px] border border-[#E7E3DB] bg-[#FAF9F6] space-y-3"
            >
              <div className="text-[13.5px] font-semibold text-[#111111]">新建确定性分单 / 自动化规则</div>
              <div className="flex flex-wrap gap-2">
                <input
                  required
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  placeholder="规则名称（如：Telegram 报价咨询自动打标并轮询分配）"
                  className="flex-1 min-w-[240px] h-8 px-3 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px]"
                />
                <select
                  value={matchMode}
                  onChange={(e) => setMatchMode(e.target.value as 'all' | 'any')}
                  className="h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px]"
                >
                  <option value="all">满足全部条件 (AND)</option>
                  <option value="any">满足任一条件 (OR)</option>
                </select>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={rulePriority}
                  onChange={(e) => setRulePriority(Number(e.target.value) || 10)}
                  title="优先级（数字越小越先执行）"
                  className="w-20 h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px]"
                />
              </div>

              {/* Conditions */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono uppercase text-[#666666]">触发条件 IF</span>
                  <button
                    type="button"
                    onClick={() =>
                      setConditions((prev) => [
                        ...prev,
                        { field: 'keyword_contains', operator: 'contains', value: '' }
                      ])
                    }
                    className="text-[11.5px] text-[#111111] hover:underline cursor-pointer"
                  >
                    + 添加条件
                  </button>
                </div>
                {conditions.map((c, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <select
                      value={c.field}
                      onChange={(e) => {
                        const field = e.target.value as RoutingConditionField;
                        setConditions((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? {
                                  field,
                                  operator:
                                    field === 'out_of_hours'
                                      ? 'is_true'
                                      : field === 'channel_type' || field === 'channel_account_id'
                                        ? 'equals'
                                        : 'contains',
                                  value: field === 'channel_type' ? 'telegram' : ''
                                }
                              : item
                          )
                        );
                      }}
                      className="h-8 px-2 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px]"
                    >
                      <option value="keyword_contains">消息包含关键词</option>
                      <option value="channel_type">来源渠道类型</option>
                      <option value="channel_account_id">具体渠道账号</option>
                      <option value="sender_contains">发件人/客户包含</option>
                      <option value="out_of_hours">处于非工作时间</option>
                    </select>

                    {c.field === 'channel_type' ? (
                      <select
                        value={c.value}
                        onChange={(e) =>
                          setConditions((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                          )
                        }
                        className="flex-1 h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px]"
                      >
                        <option value="telegram">Telegram</option>
                        <option value="email">Email</option>
                        <option value="webchat">WebChat</option>
                        <option value="whatsapp">WhatsApp</option>
                        <option value="messenger">Messenger</option>
                        <option value="instagram">Instagram</option>
                        <option value="line">LINE</option>
                      </select>
                    ) : c.field === 'channel_account_id' ? (
                      <select
                        value={c.value}
                        onChange={(e) =>
                          setConditions((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                          )
                        }
                        className="flex-1 h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px]"
                      >
                        <option value="">选择渠道账号...</option>
                        {channels.map((ch) => (
                          <option key={ch.id} value={ch.id}>
                            {ch.display_name} ({ch.channel_type})
                          </option>
                        ))}
                      </select>
                    ) : c.field === 'out_of_hours' ? (
                      <span className="flex-1 text-[12px] text-[#666666]">
                        当客户进线时间不在营业排班内时触发
                      </span>
                    ) : (
                      <input
                        value={c.value}
                        onChange={(e) =>
                          setConditions((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                          )
                        }
                        placeholder={
                          c.field === 'keyword_contains'
                            ? '多个关键词用逗号分隔（如：报价,价格,price,VIP）'
                            : '邮箱后缀或用户名关键字'
                        }
                        className="flex-1 h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px]"
                      />
                    )}

                    {conditions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setConditions((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-[#999999] hover:text-[#C41C1C] cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              {/* Actions */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono uppercase text-[#666666]">执行动作 THEN</span>
                  <button
                    type="button"
                    onClick={() =>
                      setActions((prev) => [...prev, { type: 'add_tag', value: '' }])
                    }
                    className="text-[11.5px] text-[#111111] hover:underline cursor-pointer"
                  >
                    + 添加动作
                  </button>
                </div>
                {actions.map((a, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <select
                      value={a.type}
                      onChange={(e) => {
                        const type = e.target.value as RoutingActionType;
                        setActions((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? {
                                  type,
                                  value:
                                    type === 'set_priority'
                                      ? 'high'
                                      : type === 'assign_user'
                                        ? members[0]?.user_id || ''
                                        : ''
                                }
                              : item
                          )
                        );
                      }}
                      className="h-8 px-2 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px]"
                    >
                      <option value="assign_round_robin">轮询均分给团队成员</option>
                      <option value="assign_user">分配给指定成员</option>
                      <option value="add_tag">自动打标签</option>
                      <option value="set_priority">设置会话优先级</option>
                      <option value="send_auto_reply">发送固定自动回复</option>
                      <option value="create_task">自动创建跟进待办</option>
                    </select>

                    {a.type === 'assign_round_robin' ? (
                      <span className="flex-1 text-[12px] text-[#666666]">
                        按成员顺序自动轮询指派，均衡客服负载
                      </span>
                    ) : a.type === 'assign_user' ? (
                      <select
                        value={a.value}
                        onChange={(e) =>
                          setActions((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                          )
                        }
                        className="flex-1 h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px]"
                      >
                        <option value="">选择成员...</option>
                        {members.map((m) => (
                          <option key={m.user_id} value={m.user_id}>
                            {m.full_name} ({m.email})
                          </option>
                        ))}
                      </select>
                    ) : a.type === 'set_priority' ? (
                      <select
                        value={a.value}
                        onChange={(e) =>
                          setActions((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                          )
                        }
                        className="flex-1 h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px]"
                      >
                        <option value="urgent">紧急</option>
                        <option value="high">高</option>
                        <option value="normal">普通</option>
                        <option value="low">低</option>
                      </select>
                    ) : (
                      <input
                        value={a.value}
                        onChange={(e) =>
                          setActions((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                          )
                        }
                        placeholder={
                          a.type === 'add_tag'
                            ? '标签名（不存在会自动新建，如：高意向报价）'
                            : a.type === 'create_task'
                              ? '待办标题（支持 {{contact.name}}）'
                              : '自动回复给客户的文本（支持 {{contact.name}}）'
                        }
                        className="flex-1 h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px]"
                      />
                    )}

                    {actions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setActions((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-[#999999] hover:text-[#C41C1C] cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <button
                type="submit"
                disabled={creatingRule}
                className="h-8 px-4 rounded-[6px] bg-[#000000] hover:bg-[#FF5600] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Plus size={13} />
                创建规则
              </button>
            </form>

            {/* Existing Rules List */}
            <div className="border border-[#E7E3DB] rounded-[8px] divide-y divide-[#F1EEE9]">
              {rules.length === 0 ? (
                <div className="p-6 text-center text-[12.5px] text-[#999999]">暂未配置自动化规则</div>
              ) : (
                rules.map((r) => (
                  <div key={r.id} className="px-4 py-3 flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      onChange={async (e) => {
                        try {
                          await api.updateRule(workspaceId, r.id, { enabled: e.target.checked });
                          void loadAll();
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : '切换失败');
                        }
                      }}
                      className="mt-1 cursor-pointer"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-[#111111]">{r.name}</span>
                        <span className="font-mono text-[10.5px] text-[#999999]">
                          P{r.priority} · 命中 {r.hit_count} 次
                        </span>
                      </div>
                      <div className="text-[11.5px] text-[#666666] mt-0.5">
                        IF ({r.match_mode === 'all' ? '全部' : '任一'}):{' '}
                        {r.conditions.map((c) => `${c.field}=${c.value || 'true'}`).join(' & ')}
                      </div>
                      <div className="text-[11.5px] text-[#333333] mt-0.5">
                        THEN:{' '}
                        {r.actions.map((a) => `${a.type}${a.value ? `(${a.value})` : ''}`).join(' → ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteRule(workspaceId, r.id);
                        onToast('已删除规则');
                        void loadAll();
                      }}
                      className="text-[#999999] hover:text-[#C41C1C] cursor-pointer"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))
              )}
            </div>

            {/* Live Dry-Run Simulator */}
            <form
              onSubmit={handleSimulate}
              className="p-4 rounded-[8px] border border-[#E7E3DB] space-y-2.5"
            >
              <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#111111]">
                <Play size={13} />
                <span>规则试跑测试（不写库）</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  value={simChannel}
                  onChange={(e) => setSimChannel(e.target.value)}
                  className="h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] text-[12px] bg-white"
                >
                  <option value="telegram">Telegram</option>
                  <option value="email">Email</option>
                  <option value="webchat">WebChat</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="line">LINE</option>
                </select>
                <input
                  value={simSender}
                  onChange={(e) => setSimSender(e.target.value)}
                  placeholder="模拟发件人（可选）"
                  className="w-[170px] h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] text-[12px]"
                />
                <input
                  required
                  value={simText}
                  onChange={(e) => setSimText(e.target.value)}
                  placeholder="输入客户测试消息（如：请问新加坡公司注册报价多少？）"
                  className="flex-1 min-w-[220px] h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] text-[12px]"
                />
                <label className="inline-flex items-center gap-1.5 text-[12px] text-[#333333] cursor-pointer">
                  <input type="checkbox" checked={simOOH} onChange={(e) => setSimOOH(e.target.checked)} />
                  非工作时间
                </label>
                <button
                  type="submit"
                  className="h-8 px-3.5 rounded-[6px] border border-[#111111] text-[12px] font-medium text-[#111111] hover:bg-[#111111] hover:text-white transition-colors cursor-pointer"
                >
                  模拟测试
                </button>
              </div>
              {simResult && (
                <div className="p-2.5 rounded-[6px] bg-[#FAF9F6] border border-[#E7E3DB] text-[12px] text-[#111111]">
                  {simResult}
                </div>
              )}
            </form>
          </div>
        )}

        {/* TAB 3: QUICK REPLIES (/ SNIPPETS) */}
        {tab === 'snippets' && (
          <div className="max-w-[820px] space-y-5">
            <form
              onSubmit={handleCreateQr}
              className="p-4 rounded-[8px] border border-[#E7E3DB] bg-[#FAF9F6] space-y-3"
            >
              <div className="text-[13.5px] font-semibold text-[#111111]">新增快捷回复模板</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  required
                  value={qrShortcut}
                  onChange={(e) => setQrShortcut(e.target.value)}
                  placeholder="指令（如：pricing）"
                  className="h-8 px-3 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px] font-mono"
                />
                <input
                  required
                  value={qrTitle}
                  onChange={(e) => setQrTitle(e.target.value)}
                  placeholder="标题（如：标准服务报价）"
                  className="h-8 px-3 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px]"
                />
                <input
                  value={qrCategory}
                  onChange={(e) => setQrCategory(e.target.value)}
                  placeholder="分组（如：售前 / 售后）"
                  className="h-8 px-3 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px]"
                />
              </div>
              <textarea
                required
                rows={3}
                value={qrBody}
                onChange={(e) => setQrBody(e.target.value)}
                placeholder="模板正文，支持变量：{{contact.name}}、{{contact.company}}、{{workspace.name}}、{{agent.name}}"
                className="w-full px-3 py-2 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px] resize-none"
              />
              <button
                type="submit"
                disabled={creatingQr}
                className="h-8 px-4 rounded-[6px] bg-[#000000] hover:bg-[#FF5600] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus size={13} />
                保存模板
              </button>
            </form>

            <div className="border border-[#E7E3DB] rounded-[8px] divide-y divide-[#F1EEE9]">
              {quickReplies.length === 0 ? (
                <div className="p-6 text-center text-[12.5px] text-[#999999]">
                  暂无快捷回复模板。添加后在收件箱输入框输入 / 即可秒速调出。
                </div>
              ) : (
                quickReplies.map((qr) => (
                  <div key={qr.id} className="px-4 py-3 flex items-start gap-3">
                    <span className="px-2 py-0.5 rounded-[5px] bg-[#F1EEE9] font-mono text-[12px] font-semibold text-[#111111] flex-none">
                      /{qr.shortcut}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium text-[#111111]">{qr.title}</span>
                        <span className="text-[11px] text-[#999999]">{qr.category}</span>
                      </div>
                      <p className="text-[12px] text-[#666666] whitespace-pre-wrap mt-1">{qr.body}</p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteQuickReply(workspaceId, qr.id);
                        onRefreshQuickReplies();
                        onToast('已删除模板');
                      }}
                      className="text-[#999999] hover:text-[#C41C1C] cursor-pointer"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* TAB 4: OUTBOUND NOTIFICATION WEBHOOKS */}
        {tab === 'webhooks' && (
          <div className="max-w-[820px] space-y-5">
            <form
              onSubmit={handleCreateWebhook}
              className="p-4 rounded-[8px] border border-[#E7E3DB] bg-[#FAF9F6] space-y-3"
            >
              <div className="text-[13.5px] font-semibold text-[#111111]">添加外部群通知 Webhook</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  required
                  value={whName}
                  onChange={(e) => setWhName(e.target.value)}
                  placeholder="名称（如：客服飞书大群）"
                  className="h-8 px-3 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px]"
                />
                <select
                  value={whProvider}
                  onChange={(e) => setWhProvider(e.target.value as NotificationWebhookProvider)}
                  className="h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px]"
                >
                  <option value="feishu">飞书机器人</option>
                  <option value="dingtalk">钉钉机器人</option>
                  <option value="slack">Slack Incoming Webhook</option>
                  <option value="telegram">Telegram 群通知 (Token|ChatID)</option>
                  <option value="generic">通用 JSON Webhook</option>
                </select>
                <input
                  required
                  value={whUrl}
                  onChange={(e) => setWhUrl(e.target.value)}
                  placeholder={
                    whProvider === 'telegram'
                      ? '格式：BotToken|ChatID'
                      : 'https://open.feishu.cn/open-apis/bot/v2/hook/...'
                  }
                  className="h-8 px-3 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[12px] text-[#333333]">
                <span className="text-[#666666]">监听事件：</span>
                {EVENT_OPTIONS.map((ev) => (
                  <label key={ev.id} className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={whEvents.includes(ev.id)}
                      onChange={(e) => {
                        setWhEvents((prev) =>
                          e.target.checked ? [...prev, ev.id] : prev.filter((x) => x !== ev.id)
                        );
                      }}
                    />
                    <span>{ev.label}</span>
                  </label>
                ))}
              </div>

              <button
                type="submit"
                disabled={creatingWh || whEvents.length === 0}
                className="h-8 px-4 rounded-[6px] bg-[#000000] hover:bg-[#FF5600] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Plus size={13} />
                保存通知渠道
              </button>
            </form>

            <div className="border border-[#E7E3DB] rounded-[8px] divide-y divide-[#F1EEE9]">
              {webhooks.length === 0 ? (
                <div className="p-6 text-center text-[12.5px] text-[#999999]">暂未配置外部通知渠道</div>
              ) : (
                webhooks.map((w) => (
                  <div key={w.id} className="px-4 py-3 flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={w.enabled}
                      onChange={async (e) => {
                        await api.updateNotificationWebhook(workspaceId, w.id, { enabled: e.target.checked });
                        void loadAll();
                      }}
                      className="cursor-pointer"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-[#111111]">{w.name}</span>
                        <span className="px-1.5 py-0.5 rounded-[4px] bg-[#F1EEE9] font-mono text-[10.5px] uppercase text-[#333333]">
                          {w.provider}
                        </span>
                        {w.last_status && (
                          <span className="text-[11px] font-mono text-[#666666]">{w.last_status}</span>
                        )}
                      </div>
                      <div className="text-[11.5px] font-mono text-[#999999] truncate">
                        {w.url_preview} · 事件：{w.events.join(', ')}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={testingWhId === w.id}
                      onClick={async () => {
                        setTestingWhId(w.id);
                        try {
                          const res = await api.testNotificationWebhook(workspaceId, w.id);
                          onToast(`测试推送成功 (${res.status})`);
                          void loadAll();
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : '测试失败');
                        } finally {
                          setTestingWhId(null);
                        }
                      }}
                      className="h-7 px-2.5 rounded-[5px] border border-[#D3CEC6] hover:bg-[#F1EEE9] text-[12px] text-[#111111] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Send size={11} />
                      {testingWhId === w.id ? '发送中...' : '发送测试'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteNotificationWebhook(workspaceId, w.id);
                        onToast('已删除通知渠道');
                        void loadAll();
                      }}
                      className="text-[#999999] hover:text-[#C41C1C] cursor-pointer"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
