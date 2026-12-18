import { useState } from 'react';
import {
  CheckCircle2,
  Mail,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  X
} from 'lucide-react';
import {
  EMAIL_PRESETS,
  type ChannelAccountDTO,
  type ConnectEmailPayload,
  type EmailProviderPreset
} from '@workai/shared';
import { api } from '../lib/api.ts';

interface Props {
  workspaceId: string;
  workspaceName: string;
  channels: ChannelAccountDTO[];
  syncingIds: Set<string>;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  onGoInbox: () => void;
}

const PRESET_LIST: EmailProviderPreset[] = [
  'gmail',
  'outlook',
  'qq_exmail',
  'aliyun',
  'zoho',
  'custom'
];

function formatRelTime(iso: string | null): string {
  if (!iso) return '尚未同步';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return new Date(iso).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function ChannelsView({
  workspaceId,
  workspaceName,
  channels,
  syncingIds,
  onRefresh,
  onToast,
  onGoInbox
}: Props) {
  const [modalOpen, setModalOpen] = useState(false);
  const [preset, setPreset] = useState<EmailProviderPreset>('gmail');
  const [displayName, setDisplayName] = useState('');
  const [emailAddr, setEmailAddr] = useState('');
  const [username, setUsername] = useState('');
  const [usernameEdited, setUsernameEdited] = useState(false);
  const [password, setPassword] = useState('');
  const [imapHost, setImapHost] = useState(EMAIL_PRESETS.gmail.imapHost);
  const [imapPort, setImapPort] = useState(EMAIL_PRESETS.gmail.imapPort);
  const [imapSecure, setImapSecure] = useState(EMAIL_PRESETS.gmail.imapSecure);
  const [smtpHost, setSmtpHost] = useState(EMAIL_PRESETS.gmail.smtpHost);
  const [smtpPort, setSmtpPort] = useState(EMAIL_PRESETS.gmail.smtpPort);
  const [smtpSecure, setSmtpSecure] = useState(EMAIL_PRESETS.gmail.smtpSecure);
  const [initialLimit, setInitialLimit] = useState(30);

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testOkMsg, setTestOkMsg] = useState('');
  const [formErr, setFormErr] = useState('');

  const applyPreset = (p: EmailProviderPreset) => {
    setPreset(p);
    const cfg = EMAIL_PRESETS[p];
    setImapHost(cfg.imapHost);
    setImapPort(cfg.imapPort);
    setImapSecure(cfg.imapSecure);
    setSmtpHost(cfg.smtpHost);
    setSmtpPort(cfg.smtpPort);
    setSmtpSecure(cfg.smtpSecure);
    setTestOkMsg('');
    setFormErr('');
  };

  const resetModal = () => {
    applyPreset('gmail');
    setDisplayName('');
    setEmailAddr('');
    setUsername('');
    setUsernameEdited(false);
    setPassword('');
    setInitialLimit(30);
    setTestOkMsg('');
    setFormErr('');
  };

  const buildPayload = (): ConnectEmailPayload => ({
    provider_preset: preset,
    display_name: displayName.trim() || emailAddr.trim().split('@')[0] || 'Support Email',
    account_address: emailAddr.trim(),
    username: (usernameEdited ? username : emailAddr).trim(),
    password,
    imapHost: imapHost.trim(),
    imapPort: Number(imapPort),
    imapSecure,
    smtpHost: smtpHost.trim(),
    smtpPort: Number(smtpPort),
    smtpSecure,
    initialSyncLimit: initialLimit
  });

  const handleTest = async () => {
    setFormErr('');
    setTestOkMsg('');
    setTesting(true);
    try {
      const res = await api.testEmailChannel(workspaceId, buildPayload());
      setTestOkMsg(res.message);
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : '连接测试失败');
    } finally {
      setTesting(false);
    }
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr('');
    setTestOkMsg('');
    setSaving(true);
    try {
      await api.connectEmailChannel(workspaceId, buildPayload());
      setModalOpen(false);
      resetModal();
      await onRefresh();
      onToast('邮箱已接入，正在同步历史邮件到收件箱');
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : '接入失败');
    } finally {
      setSaving(false);
    }
  };

  const handleSync = async (acc: ChannelAccountDTO) => {
    try {
      const res = await api.syncChannel(workspaceId, acc.id);
      await onRefresh();
      onToast(
        res.newMessages > 0
          ? `${acc.account_address} 同步完成，新增 ${res.newMessages} 条消息`
          : `${acc.account_address} 已是最新`
      );
    } catch (err) {
      await onRefresh();
      onToast(err instanceof Error ? err.message : '同步失败');
    }
  };

  const handleTogglePause = async (acc: ChannelAccountDTO) => {
    const next = acc.status === 'paused' ? 'connected' : 'paused';
    try {
      await api.updateChannel(workspaceId, acc.id, { status: next });
      await onRefresh();
      onToast(next === 'paused' ? `已暂停同步 ${acc.account_address}` : `已恢复同步 ${acc.account_address}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新状态失败');
    }
  };

  const handleDelete = async (acc: ChannelAccountDTO) => {
    if (!window.confirm(`确认解绑「${acc.account_address}」？该账号在此空间下的历史邮件记录也会同步清除。`)) {
      return;
    }
    try {
      await api.deleteChannel(workspaceId, acc.id);
      await onRefresh();
      onToast(`已解绑 ${acc.account_address}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '解绑失败');
    }
  };

  const emailChannels = channels.filter((c) => c.channel_type === 'email');

  return (
    <div className="flex-1 bg-white border border-[#D3CEC6] rounded-[10px] overflow-y-auto">
      <div className="max-w-[920px] mx-auto px-8 py-6">
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight text-[#111111] m-0">
              渠道账号
            </h1>
            <p className="text-[12.5px] text-[#666666] mt-1 mb-0">
              当前空间：<span className="text-[#111111] font-medium">{workspaceName}</span> ·
              支持接入多个邮箱账号，所有收发邮件自动聚合至统一收件箱
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              resetModal();
              setModalOpen(true);
            }}
            className="btn-primary h-[34px] px-3.5 text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer flex-none"
          >
            <Plus size={14} />
            <span>接入邮箱账号</span>
          </button>
        </div>

        {/* Connected Email Accounts */}
        <div className="mb-7">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-[12px] font-semibold text-[#666666] m-0">
              已接入邮箱 · {emailChannels.length}
            </h2>
            {emailChannels.length > 0 && (
              <button
                type="button"
                onClick={onGoInbox}
                className="text-[12px] text-[#333333] hover:text-[#FF5600] cursor-pointer"
              >
                前往统一收件箱 →
              </button>
            )}
          </div>

          <div className="border border-[#D3CEC6] rounded-[10px] bg-white overflow-hidden">
            {emailChannels.length === 0 ? (
              <div className="py-12 px-6 text-center">
                <div className="w-10 h-10 rounded-[8px] bg-[#F1EEE9] text-[#111111] grid place-items-center mx-auto mb-3">
                  <Mail size={18} />
                </div>
                <div className="text-[14px] font-medium text-[#111111]">
                  当前空间还没有接入邮箱账号
                </div>
                <p className="text-[12.5px] text-[#666666] mt-1 mb-4">
                  接入 Gmail、Outlook 或任意企业邮箱（IMAP/SMTP），立即在统一收件箱集中查看与回复客户邮件
                </p>
                <button
                  type="button"
                  onClick={() => {
                    resetModal();
                    setModalOpen(true);
                  }}
                  className="btn-primary h-8 px-4 text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus size={14} />
                  <span>接入第一个邮箱</span>
                </button>
              </div>
            ) : (
              emailChannels.map((acc) => {
                const isSyncing = syncingIds.has(acc.id) || acc.status === 'syncing';
                const presetLabel =
                  EMAIL_PRESETS[acc.provider_preset as EmailProviderPreset]?.label || 'IMAP / SMTP';
                return (
                  <div
                    key={acc.id}
                    className="flex items-center gap-3.5 px-4 py-3.5 border-b border-[#E7E3DB] last:border-b-0 hover:bg-[#FAF9F6] transition-colors"
                  >
                    <div className="w-8 h-8 rounded-[7px] bg-[#F1EEE9] text-[#111111] grid place-items-center flex-none">
                      <Mail size={15} />
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-medium text-[#111111] truncate">
                          {acc.display_name}
                        </span>
                        <span className="font-mono text-[11px] text-[#666666] bg-[#F1EEE9] px-1.5 py-0.5 rounded-[4px]">
                          {presetLabel}
                        </span>
                      </div>
                      <div className="text-[12px] text-[#666666] truncate mt-0.5">
                        {acc.account_address} · 上次同步：{formatRelTime(acc.last_synced_at)}
                      </div>
                      {acc.status === 'error' && acc.last_error && (
                        <div className="text-[11.5px] text-[#C41C1C] mt-1 truncate" title={acc.last_error}>
                          {acc.last_error}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 text-[12px] whitespace-nowrap mr-2">
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isSyncing
                            ? 'bg-[#FF5600] animate-pulse'
                            : acc.status === 'connected'
                              ? 'bg-[#2F6A5E]'
                              : acc.status === 'error'
                                ? 'bg-[#C41C1C]'
                                : 'bg-[#999999]'
                        }`}
                      />
                      <span
                        className={
                          isSyncing
                            ? 'text-[#111111]'
                            : acc.status === 'connected'
                              ? 'text-[#2F6A5E]'
                              : acc.status === 'error'
                                ? 'text-[#C41C1C]'
                                : 'text-[#666666]'
                        }
                      >
                        {isSyncing
                          ? '同步中'
                          : acc.status === 'connected'
                            ? '已连接'
                            : acc.status === 'error'
                              ? '同步异常'
                              : '已暂停'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-none">
                      <button
                        type="button"
                        disabled={isSyncing || acc.status === 'paused'}
                        onClick={() => handleSync(acc)}
                        className="btn-secondary h-7 px-2.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw size={12} className={isSyncing ? 'animate-spin' : ''} />
                        <span>立即同步</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTogglePause(acc)}
                        title={acc.status === 'paused' ? '恢复同步' : '暂停同步'}
                        className="btn-secondary w-7 h-7 grid place-items-center cursor-pointer"
                      >
                        {acc.status === 'paused' ? <Play size={12} /> : <Pause size={12} />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(acc)}
                        title="解绑账号"
                        className="w-7 h-7 rounded-[6px] border border-[#E7E3DB] grid place-items-center text-[#666666] hover:text-[#C41C1C] hover:border-[#E8C2C2] hover:bg-[#FDF0F0] cursor-pointer"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Extensible Adapters Preview */}
        <div>
          <h2 className="text-[12px] font-semibold text-[#666666] mb-2">
            扩展渠道（基于统一 ChannelAdapter 架构预留）
          </h2>
          <div className="border border-[#E7E3DB] rounded-[10px] bg-[#FAF9F6] overflow-hidden">
            {[
              { name: 'Telegram Bot', desc: 'BotFather Token 接入 · 本地免公网 Long Polling 双向收发' },
              { name: 'WhatsApp Cloud API (WABA)', desc: 'Meta 官方 Webhook 验签 + 模板消息与 24h 会话回复' },
              { name: 'Website Live Chat', desc: '一行嵌入脚本 · 访客实时对话直连统一收件箱' }
            ].map((item) => (
              <div
                key={item.name}
                className="flex items-center justify-between px-4 py-3 border-b border-[#E7E3DB] last:border-b-0"
              >
                <div>
                  <div className="text-[13px] font-medium text-[#333333]">{item.name}</div>
                  <div className="text-[12px] text-[#666666]">{item.desc}</div>
                </div>
                <span className="font-mono text-[11px] text-[#999999] bg-white border border-[#E7E3DB] px-2 py-0.5 rounded-[4px]">
                  下一阶段
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Connect Email Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
          <div className="w-full max-w-[540px] max-h-[90vh] bg-white border border-[#D3CEC6] rounded-[10px] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E7E3DB]">
              <div>
                <h2 className="text-[15px] font-semibold text-[#111111] m-0">接入邮箱账号（IMAP / SMTP）</h2>
                <p className="text-[12px] text-[#666666] mt-0.5 mb-0">
                  凭证经 AES-256-GCM 加密落库，仅属于当前空间「{workspaceName}」
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="w-7 h-7 rounded-[6px] grid place-items-center text-[#666666] hover:bg-[#F1EEE9] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <form onSubmit={handleConnect} className="p-5 overflow-y-auto space-y-4">
              {/* Preset Selector */}
              <div>
                <label className="block text-[12px] font-medium text-[#333333] mb-1.5">
                  邮件服务商预设
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {PRESET_LIST.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => applyPreset(p)}
                      className={`h-8 px-2 rounded-[6px] text-[12px] border text-center truncate cursor-pointer transition-colors ${
                        preset === p
                          ? 'bg-[#111111] text-white border-[#111111] font-medium'
                          : 'bg-white text-[#333333] border-[#D3CEC6] hover:bg-[#FAF9F6]'
                      }`}
                    >
                      {EMAIL_PRESETS[p].label.split(' / ')[0]}
                    </button>
                  ))}
                </div>
                <p className="text-[11.5px] text-[#666666] mt-1.5 mb-0">
                  {EMAIL_PRESETS[preset].hint}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-[#333333] mb-1">
                    发件 / 显示名称 *
                  </label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="例如：Sales Desk"
                    className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#333333] mb-1">
                    邮箱地址 *
                  </label>
                  <input
                    type="email"
                    required
                    value={emailAddr}
                    onChange={(e) => {
                      setEmailAddr(e.target.value);
                      if (!usernameEdited) setUsername(e.target.value);
                    }}
                    placeholder="sales@company.com"
                    className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[12px] font-medium text-[#333333] mb-1">
                    登录账号（默认同邮箱）*
                  </label>
                  <input
                    type="text"
                    required
                    value={usernameEdited ? username : emailAddr}
                    onChange={(e) => {
                      setUsernameEdited(true);
                      setUsername(e.target.value);
                    }}
                    placeholder="sales@company.com"
                    className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[#333333] mb-1">
                    密码 / 应用专用密码 *
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="填入 App Password 或授权码"
                    className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
                  />
                </div>
              </div>

              {/* IMAP / SMTP Config */}
              <div className="p-3.5 rounded-[8px] bg-[#FAF9F6] border border-[#E7E3DB] space-y-3">
                <div className="grid grid-cols-[1fr_84px_72px] gap-2 items-end">
                  <div>
                    <label className="block text-[11.5px] font-medium text-[#666666] mb-1">
                      IMAP 收信服务器
                    </label>
                    <input
                      type="text"
                      required
                      value={imapHost}
                      onChange={(e) => setImapHost(e.target.value)}
                      placeholder="imap.gmail.com"
                      className="w-full h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px] font-mono outline-none focus:border-[#111111]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-[#666666] mb-1">端口</label>
                    <input
                      type="number"
                      required
                      value={imapPort}
                      onChange={(e) => setImapPort(Number(e.target.value))}
                      className="w-full h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px] font-mono outline-none focus:border-[#111111]"
                    />
                  </div>
                  <label className="flex items-center gap-1.5 h-8 text-[12px] text-[#333333] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={imapSecure}
                      onChange={(e) => setImapSecure(e.target.checked)}
                      className="accent-[#111111]"
                    />
                    <span>SSL/TLS</span>
                  </label>
                </div>

                <div className="grid grid-cols-[1fr_84px_72px] gap-2 items-end">
                  <div>
                    <label className="block text-[11.5px] font-medium text-[#666666] mb-1">
                      SMTP 发信服务器
                    </label>
                    <input
                      type="text"
                      required
                      value={smtpHost}
                      onChange={(e) => setSmtpHost(e.target.value)}
                      placeholder="smtp.gmail.com"
                      className="w-full h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px] font-mono outline-none focus:border-[#111111]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-medium text-[#666666] mb-1">端口</label>
                    <input
                      type="number"
                      required
                      value={smtpPort}
                      onChange={(e) => setSmtpPort(Number(e.target.value))}
                      className="w-full h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px] font-mono outline-none focus:border-[#111111]"
                    />
                  </div>
                  <label className="flex items-center gap-1.5 h-8 text-[12px] text-[#333333] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={smtpSecure}
                      onChange={(e) => setSmtpSecure(e.target.checked)}
                      className="accent-[#111111]"
                    />
                    <span>SSL/TLS</span>
                  </label>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11.5px] text-[#666666]">首次同步拉取最近邮件数</span>
                  <select
                    value={initialLimit}
                    onChange={(e) => setInitialLimit(Number(e.target.value))}
                    className="h-7 px-2 rounded-[5px] border border-[#D3CEC6] bg-white text-[12px] outline-none"
                  >
                    <option value={15}>最近 15 封</option>
                    <option value={30}>最近 30 封</option>
                    <option value={50}>最近 50 封</option>
                  </select>
                </div>
              </div>

              {testOkMsg && (
                <div className="flex items-center gap-2 px-3 py-2 rounded-[6px] bg-[#EDF4F2] border border-[#C3D8D3] text-[#2F6A5E] text-[12.5px]">
                  <CheckCircle2 size={14} className="flex-none" />
                  <span>{testOkMsg}</span>
                </div>
              )}

              {formErr && (
                <div className="px-3 py-2 rounded-[6px] bg-[#FDF0F0] border border-[#E8C2C2] text-[#C41C1C] text-[12.5px] break-words">
                  {formErr}
                </div>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-[#E7E3DB]">
                <button
                  type="button"
                  disabled={testing || saving || !emailAddr || !password}
                  onClick={handleTest}
                  className="btn-secondary h-8 px-3.5 text-[12.5px] cursor-pointer"
                >
                  {testing ? '正在检测连通性...' : '测试连接'}
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="btn-secondary h-8 px-3.5 text-[12.5px] cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={saving || testing}
                    className="btn-primary h-8 px-4 text-[12.5px] font-medium cursor-pointer"
                  >
                    {saving ? '验证并保存中...' : '保存并同步'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
