import { useState } from 'react';
import {
  CheckCircle2,
  Code2,
  Copy,
  ExternalLink,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Webhook,
  X
} from 'lucide-react';
import {
  CHANNEL_CATALOG,
  EMAIL_PRESETS,
  type ChannelAccountDTO,
  type ChannelType,
  type ConnectEmailPayload,
  type EmailProviderPreset
} from '@unibox/shared';
import { api, API_BASE } from '../lib/api.ts';
import { ChannelIcon } from './ChannelIcon.tsx';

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

const ADDABLE_CHANNELS: ChannelType[] = [
  'telegram',
  'email',
  'webchat',
  'whatsapp',
  'messenger',
  'instagram',
  'line'
];

function formatRelTime(iso: string | null): string {
  if (!iso) return '尚未同步';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return new Date(iso).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function randomVerifyToken(): string {
  return `ub_verify_${Math.random().toString(36).slice(2, 12)}`;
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
  const [modalChannel, setModalChannel] = useState<ChannelType | null>(null);
  const [webhookModalAcc, setWebhookModalAcc] = useState<ChannelAccountDTO | null>(null);
  const [embedModalAcc, setEmbedModalAcc] = useState<ChannelAccountDTO | null>(null);

  // Email fields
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

  // Telegram fields
  const [tgToken, setTgToken] = useState('');
  const [tgName, setTgName] = useState('');

  // WhatsApp & Meta Social fields
  const [waPhoneId, setWaPhoneId] = useState('');
  const [waPhoneNum, setWaPhoneNum] = useState('');
  const [waWabaId, setWaWabaId] = useState('');
  const [metaPageId, setMetaPageId] = useState('');
  const [metaHandle, setMetaHandle] = useState('');
  const [metaToken, setMetaToken] = useState('');
  const [metaVerifyToken, setMetaVerifyToken] = useState(randomVerifyToken);
  const [metaAppSecret, setMetaAppSecret] = useState('');
  const [skipVerify, setSkipVerify] = useState(false);

  // WebChat fields
  const [wcDomain, setWcDomain] = useState('*');
  const [wcWelcome, setWcWelcome] = useState('您好，有什么可以帮您？');
  const [wcColor, setWcColor] = useState('#111111');
  const [wcPosition, setWcPosition] = useState<'right' | 'left'>('right');

  // LINE fields
  const [lineToken, setLineToken] = useState('');
  const [lineSecret, setLineSecret] = useState('');
  const [lineBasicId, setLineBasicId] = useState('');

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

  const openConnectModal = (ch: ChannelType) => {
    setFormErr('');
    setTestOkMsg('');
    setDisplayName('');
    setSkipVerify(false);
    setMetaVerifyToken(randomVerifyToken());
    if (ch === 'email') {
      applyPreset('gmail');
      setEmailAddr('');
      setUsername('');
      setUsernameEdited(false);
      setPassword('');
      setInitialLimit(30);
    } else if (ch === 'telegram') {
      setTgToken('');
      setTgName('');
    } else if (ch === 'whatsapp') {
      setWaPhoneId('');
      setWaPhoneNum('');
      setWaWabaId('');
      setMetaToken('');
      setMetaAppSecret('');
      setSkipVerify(true);
    } else if (ch === 'messenger' || ch === 'instagram') {
      setMetaPageId('');
      setMetaHandle('');
      setMetaToken('');
      setMetaAppSecret('');
      setSkipVerify(true);
    } else if (ch === 'webchat') {
      setDisplayName(`${workspaceName} 官网客服`);
      setWcDomain('*');
      setWcWelcome('您好，有什么可以帮您？');
      setWcColor('#111111');
    }
    setModalChannel(ch);
  };

  const buildEmailPayload = (): ConnectEmailPayload => ({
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
      if (modalChannel === 'email') {
        const res = await api.testEmailChannel(workspaceId, buildEmailPayload());
        setTestOkMsg(res.message);
      } else if (modalChannel === 'telegram') {
        const res = await api.testTelegramChannel(workspaceId, {
          display_name: tgName.trim(),
          botToken: tgToken.trim()
        });
        if (res.bot && !tgName.trim()) setTgName(res.bot.firstName);
        setTestOkMsg(res.message);
      } else if (modalChannel === 'whatsapp') {
        const res = await api.testWhatsAppChannel(workspaceId, {
          display_name: displayName.trim() || 'WhatsApp Business',
          phoneNumberId: waPhoneId.trim(),
          displayPhoneNumber: waPhoneNum.trim(),
          wabaId: waWabaId.trim(),
          accessToken: metaToken.trim(),
          verifyToken: metaVerifyToken.trim(),
          appSecret: metaAppSecret.trim()
        });
        setTestOkMsg(res.message);
      } else if (modalChannel === 'messenger' || modalChannel === 'instagram') {
        const res = await api.testMetaSocialChannel(workspaceId, {
          channel_type: modalChannel,
          display_name: displayName.trim() || CHANNEL_CATALOG[modalChannel].shortLabel,
          pageId: metaPageId.trim(),
          pageHandle: metaHandle.trim(),
          accessToken: metaToken.trim(),
          verifyToken: metaVerifyToken.trim(),
          appSecret: metaAppSecret.trim()
        });
        setTestOkMsg(res.message);
      } else if (modalChannel === 'line') {
        const res = await api.testLineChannel(workspaceId, {
          display_name: displayName.trim() || 'LINE Official Account',
          channelAccessToken: lineToken.trim(),
          channelSecret: lineSecret.trim(),
          basicId: lineBasicId.trim()
        });
        setTestOkMsg(res.message);
      }
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : '连接测试失败');
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr('');
    setTestOkMsg('');
    setSaving(true);
    try {
      if (modalChannel === 'email') {
        await api.connectEmailChannel(workspaceId, buildEmailPayload());
        onToast('邮箱已接入，正在同步历史邮件');
      } else if (modalChannel === 'telegram') {
        await api.connectTelegramChannel(workspaceId, {
          display_name: tgName.trim(),
          botToken: tgToken.trim()
        });
        onToast('Telegram Bot 已接入，实时轮询已开启，发消息给 Bot 即可在收件箱查看');
      } else if (modalChannel === 'whatsapp') {
        const { channel } = await api.connectWhatsAppChannel(workspaceId, {
          display_name: displayName.trim() || 'WhatsApp Business',
          phoneNumberId: waPhoneId.trim(),
          displayPhoneNumber: waPhoneNum.trim(),
          wabaId: waWabaId.trim(),
          accessToken: metaToken.trim(),
          verifyToken: metaVerifyToken.trim(),
          appSecret: metaAppSecret.trim(),
          skipVerify
        });
        setWebhookModalAcc(channel);
        onToast(skipVerify ? 'WhatsApp 配置已保存（待接通 WABA）' : 'WhatsApp Cloud API 已接入');
      } else if (modalChannel === 'messenger' || modalChannel === 'instagram') {
        const { channel } = await api.connectMetaSocialChannel(workspaceId, {
          channel_type: modalChannel,
          display_name: displayName.trim() || CHANNEL_CATALOG[modalChannel].shortLabel,
          pageId: metaPageId.trim(),
          pageHandle: metaHandle.trim(),
          accessToken: metaToken.trim(),
          verifyToken: metaVerifyToken.trim(),
          appSecret: metaAppSecret.trim(),
          skipVerify
        });
        setWebhookModalAcc(channel);
        onToast(`${CHANNEL_CATALOG[modalChannel].label} 配置已保存`);
      } else if (modalChannel === 'line') {
        const { channel } = await api.connectLineChannel(workspaceId, {
          display_name: displayName.trim() || 'LINE Official Account',
          channelAccessToken: lineToken.trim(),
          channelSecret: lineSecret.trim(),
          basicId: lineBasicId.trim(),
          skipVerify
        });
        setWebhookModalAcc(channel);
        onToast(skipVerify ? 'LINE 配置已保存' : 'LINE Official Account 已接入');
      } else if (modalChannel === 'webchat') {
        const { channel } = await api.connectWebchatChannel(workspaceId, {
          display_name: displayName.trim() || '官网在线客服',
          allowedDomain: wcDomain.trim() || '*',
          welcomeMessage: wcWelcome.trim(),
          accentColor: wcColor,
          position: wcPosition
        });
        setEmbedModalAcc(channel);
        onToast('官网在线客服已创建，可复制嵌入代码或直接打开测试页');
      }
      setModalChannel(null);
      await onRefresh();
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
        res.note ||
          (res.newMessages > 0
            ? `${acc.display_name} 同步完成，新增 ${res.newMessages} 条消息`
            : `${acc.display_name} 已是最新`)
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
      onToast(next === 'paused' ? `已暂停 ${acc.display_name}` : `已启用 ${acc.display_name}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新状态失败');
    }
  };

  const handleDelete = async (acc: ChannelAccountDTO) => {
    if (!window.confirm(`确认解绑「${acc.display_name} (${acc.account_address})」？关联的聊天记录也会一并清除。`)) {
      return;
    }
    try {
      await api.deleteChannel(workspaceId, acc.id);
      await onRefresh();
      onToast(`已解绑 ${acc.display_name}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '解绑失败');
    }
  };

  const copyText = async (txt: string, label: string) => {
    await navigator.clipboard.writeText(txt);
    onToast(`已复制${label}`);
  };

  const apiOrigin = API_BASE || window.location.origin;

  const getWebhookUrl = (acc: ChannelAccountDTO) => {
    if (acc.channel_type === 'whatsapp') {
      return `${apiOrigin}/api/webhooks/whatsapp/${acc.id}`;
    }
    if (acc.channel_type === 'line') {
      return `${apiOrigin}/api/webhooks/line/${acc.id}`;
    }
    return `${apiOrigin}/api/webhooks/meta/${acc.channel_type}/${acc.id}`;
  };

  const getWidgetEmbedSnippet = (acc: ChannelAccountDTO) =>
    `<script src="${window.location.origin}/widget.js" data-account="${acc.id}" data-api="${apiOrigin}" async></script>`;

  return (
    <div className="flex-1 bg-white border border-[#D3CEC6] rounded-[10px] overflow-y-auto">
      <div className="max-w-[940px] mx-auto px-8 py-6">
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight text-[#111111] m-0">
              渠道账号
            </h1>
            <p className="text-[12.5px] text-[#666666] mt-1 mb-0">
              当前空间：<span className="text-[#111111] font-medium">{workspaceName}</span> ·
              每个租户独立配置多平台账号，消息统一聚合到收件箱
            </p>
          </div>
          {channels.length > 0 && (
            <button
              type="button"
              onClick={onGoInbox}
              className="btn-secondary h-[34px] px-3.5 text-[12.5px] font-medium cursor-pointer flex-none"
            >
              前往收件箱 →
            </button>
          )}
        </div>

        {/* Connected Accounts Section */}
        <div className="mb-7">
          <h2 className="text-[12px] font-semibold text-[#666666] mb-2">
            已接入账号 · {channels.length}
          </h2>
          <div className="border border-[#D3CEC6] rounded-[10px] bg-white overflow-hidden">
            {channels.length === 0 ? (
              <div className="py-9 px-6 text-center text-[13px] text-[#666666]">
                当前空间暂未接入任何渠道账号，请从下方选择 <b>Telegram Bot</b>、<b>Email</b> 或 <b>Website Live Chat</b> 快速接入测试。
              </div>
            ) : (
              channels.map((acc) => {
                const isSyncing = syncingIds.has(acc.id) || acc.status === 'syncing';
                const meta = CHANNEL_CATALOG[acc.channel_type];
                const canSync = acc.channel_type === 'email' || acc.channel_type === 'telegram';
                const isWebhook =
                  acc.channel_type === 'whatsapp' ||
                  acc.channel_type === 'messenger' ||
                  acc.channel_type === 'instagram' ||
                  acc.channel_type === 'line';

                return (
                  <div
                    key={acc.id}
                    className="flex items-center gap-3.5 px-4 py-3.5 border-b border-[#E7E3DB] last:border-b-0 hover:bg-[#FAF9F6] transition-colors"
                  >
                    <ChannelIcon type={acc.channel_type} boxed />

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[13.5px] font-medium text-[#111111] truncate">
                          {acc.display_name}
                        </span>
                        <span className="font-mono text-[10.5px] text-[#666666] bg-[#F1EEE9] px-1.5 py-0.5 rounded-[4px]">
                          {meta.shortLabel}
                        </span>
                      </div>
                      <div className="text-[12px] text-[#666666] truncate mt-0.5">
                        {acc.account_address}
                        {canSync ? ` · 上次同步：${formatRelTime(acc.last_synced_at)}` : ''}
                      </div>
                      {acc.status === 'error' && acc.last_error && (
                        <div
                          className="text-[11.5px] text-[#C41C1C] mt-1 truncate"
                          title={acc.last_error}
                        >
                          {acc.last_error}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 text-[12px] whitespace-nowrap mr-1">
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
                              ? '异常'
                              : '已暂停'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 flex-none">
                      {canSync && (
                        <button
                          type="button"
                          disabled={isSyncing || acc.status === 'paused'}
                          onClick={() => handleSync(acc)}
                          className="btn-secondary h-7 px-2.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <RefreshCw size={12} className={isSyncing ? 'animate-spin' : ''} />
                          <span>立即同步</span>
                        </button>
                      )}
                      {isWebhook && (
                        <button
                          type="button"
                          onClick={() => setWebhookModalAcc(acc)}
                          className="btn-secondary h-7 px-2.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Webhook size={12} />
                          <span>Webhook</span>
                        </button>
                      )}
                      {acc.channel_type === 'webchat' && (
                        <>
                          <button
                            type="button"
                            onClick={() => setEmbedModalAcc(acc)}
                            className="btn-secondary h-7 px-2.5 text-[12px] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Code2 size={12} />
                            <span>嵌入代码</span>
                          </button>
                          <a
                            href={`/?widgetDemo=${encodeURIComponent(acc.id)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="btn-secondary h-7 px-2.5 text-[12px] inline-flex items-center gap-1 no-underline"
                          >
                            <ExternalLink size={12} />
                            <span>访客测试页</span>
                          </a>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => handleTogglePause(acc)}
                        title={acc.status === 'paused' ? '恢复' : '暂停'}
                        className="btn-secondary w-7 h-7 grid place-items-center cursor-pointer"
                      >
                        {acc.status === 'paused' ? <Play size={12} /> : <Pause size={12} />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(acc)}
                        title="解绑"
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

        {/* Add New Integration Catalog */}
        <div>
          <h2 className="text-[12px] font-semibold text-[#666666] mb-2">
            添加渠道账号 · {ADDABLE_CHANNELS.length}
          </h2>
          <div className="border border-[#D3CEC6] rounded-[10px] bg-white overflow-hidden">
            {ADDABLE_CHANNELS.map((ch) => {
              const meta = CHANNEL_CATALOG[ch];
              const count = channels.filter((c) => c.channel_type === ch).length;
              const localReady = ch === 'telegram' || ch === 'email' || ch === 'webchat';
              return (
                <div
                  key={ch}
                  className="flex items-center gap-3.5 px-4 py-3.5 border-b border-[#E7E3DB] last:border-b-0 hover:bg-[#FAF9F6] transition-colors"
                >
                  <ChannelIcon type={ch} boxed />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[13.5px] font-medium text-[#111111]">{meta.label}</span>
                      {localReady && (
                        <span className="text-[10.5px] font-medium text-[#2F6A5E] bg-[#EDF4F2] border border-[#C3D8D3] px-1.5 py-0.2 rounded-[4px]">
                          本地立即可测
                        </span>
                      )}
                      {count > 0 && (
                        <span className="font-mono text-[11px] text-[#666666]">已接 {count} 个</span>
                      )}
                    </div>
                    <div className="text-[12px] text-[#666666] mt-0.5 truncate">
                      {meta.description}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openConnectModal(ch)}
                    className={`${count > 0 ? 'btn-secondary' : 'btn-primary'} h-8 px-3.5 text-[12.5px] font-medium inline-flex items-center gap-1 cursor-pointer flex-none`}
                  >
                    <Plus size={13} />
                    <span>{count > 0 ? '再接一个' : '接入'}</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Connect Channel Modal */}
      {modalChannel && (
        <div className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
          <div className="w-full max-w-[540px] max-h-[90vh] bg-white border border-[#D3CEC6] rounded-[10px] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E7E3DB]">
              <div className="flex items-center gap-2.5">
                <ChannelIcon type={modalChannel} boxed />
                <div>
                  <h2 className="text-[15px] font-semibold text-[#111111] m-0">
                    接入 {CHANNEL_CATALOG[modalChannel].label}
                  </h2>
                  <p className="text-[12px] text-[#666666] mt-0.5 mb-0">
                    凭证经 AES-256-GCM 加密落库，仅归属空间「{workspaceName}」
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalChannel(null)}
                className="w-7 h-7 rounded-[6px] grid place-items-center text-[#666666] hover:bg-[#F1EEE9] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-5 overflow-y-auto space-y-4">
              {/* EMAIL FORM */}
              {modalChannel === 'email' && (
                <>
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
                          className={`h-8 px-2 rounded-[6px] text-[12px] border text-center truncate cursor-pointer ${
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
                        显示名称 *
                      </label>
                      <input
                        type="text"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Sales Desk"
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
                        登录账号 *
                      </label>
                      <input
                        type="text"
                        required
                        value={usernameEdited ? username : emailAddr}
                        onChange={(e) => {
                          setUsernameEdited(true);
                          setUsername(e.target.value);
                        }}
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
                        placeholder="App Password"
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
                      />
                    </div>
                  </div>

                  <div className="p-3.5 rounded-[8px] bg-[#FAF9F6] border border-[#E7E3DB] space-y-2.5">
                    <div className="grid grid-cols-[1fr_80px_70px] gap-2 items-end">
                      <div>
                        <label className="block text-[11.5px] text-[#666666] mb-1">IMAP 服务器</label>
                        <input
                          type="text"
                          required
                          value={imapHost}
                          onChange={(e) => setImapHost(e.target.value)}
                          className="w-full h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px] font-mono outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#666666] mb-1">端口</label>
                        <input
                          type="number"
                          required
                          value={imapPort}
                          onChange={(e) => setImapPort(Number(e.target.value))}
                          className="w-full h-8 px-2 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px] font-mono outline-none"
                        />
                      </div>
                      <label className="flex items-center gap-1 h-8 text-[12px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={imapSecure}
                          onChange={(e) => setImapSecure(e.target.checked)}
                          className="accent-[#111111]"
                        />
                        <span>TLS</span>
                      </label>
                    </div>

                    <div className="grid grid-cols-[1fr_80px_70px] gap-2 items-end">
                      <div>
                        <label className="block text-[11.5px] text-[#666666] mb-1">SMTP 服务器</label>
                        <input
                          type="text"
                          required
                          value={smtpHost}
                          onChange={(e) => setSmtpHost(e.target.value)}
                          className="w-full h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px] font-mono outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[11.5px] text-[#666666] mb-1">端口</label>
                        <input
                          type="number"
                          required
                          value={smtpPort}
                          onChange={(e) => setSmtpPort(Number(e.target.value))}
                          className="w-full h-8 px-2 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px] font-mono outline-none"
                        />
                      </div>
                      <label className="flex items-center gap-1 h-8 text-[12px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={smtpSecure}
                          onChange={(e) => setSmtpSecure(e.target.checked)}
                          className="accent-[#111111]"
                        />
                        <span>TLS</span>
                      </label>
                    </div>
                  </div>
                </>
              )}

              {/* TELEGRAM FORM */}
              {modalChannel === 'telegram' && (
                <>
                  <div className="p-3 rounded-[7px] bg-[#FAF9F6] border border-[#E7E3DB] text-[12px] text-[#333333] leading-relaxed">
                    <b>30 秒获取 Bot Token：</b> 在 Telegram 搜索 <code>@BotFather</code> → 发送{' '}
                    <code>/newbot</code> → 复制返回的 HTTP API Token 贴到下面。接入后本地免公网即可每 4 秒自动接收真消息并直接回复。
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-[#333333] mb-1">
                      Bot Token *
                    </label>
                    <input
                      type="password"
                      required
                      value={tgToken}
                      onChange={(e) => setTgToken(e.target.value)}
                      placeholder="123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                      className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] font-mono outline-none focus:border-[#111111]"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-[#333333] mb-1">
                      显示名称（选填，默认读取 Bot 名称）
                    </label>
                    <input
                      type="text"
                      value={tgName}
                      onChange={(e) => setTgName(e.target.value)}
                      placeholder="例如：Straits SG 客服机器人"
                      className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
                    />
                  </div>
                </>
              )}

              {/* WHATSAPP CLOUD API FORM */}
              {modalChannel === 'whatsapp' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        显示名称 *
                      </label>
                      <input
                        type="text"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="WhatsApp 官号"
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        展示手机号（选填）
                      </label>
                      <input
                        type="text"
                        value={waPhoneNum}
                        onChange={(e) => setWaPhoneNum(e.target.value)}
                        placeholder="+65 8820 4100"
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] font-mono outline-none focus:border-[#111111]"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        Phone Number ID *
                      </label>
                      <input
                        type="text"
                        required
                        value={waPhoneId}
                        onChange={(e) => setWaPhoneId(e.target.value)}
                        placeholder="Meta 开发者后台获取"
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[12.5px] font-mono outline-none focus:border-[#111111]"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        WABA ID（选填）
                      </label>
                      <input
                        type="text"
                        value={waWabaId}
                        onChange={(e) => setWaWabaId(e.target.value)}
                        placeholder="WhatsApp Business Account ID"
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[12.5px] font-mono outline-none focus:border-[#111111]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-[#333333] mb-1">
                      Permanent Access Token *
                    </label>
                    <input
                      type="password"
                      required
                      value={metaToken}
                      onChange={(e) => setMetaToken(e.target.value)}
                      placeholder="EAA..."
                      className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[12.5px] font-mono outline-none focus:border-[#111111]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        Webhook Verify Token *
                      </label>
                      <input
                        type="text"
                        required
                        value={metaVerifyToken}
                        onChange={(e) => setMetaVerifyToken(e.target.value)}
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[12px] font-mono outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        App Secret（选填，用于验签）
                      </label>
                      <input
                        type="password"
                        value={metaAppSecret}
                        onChange={(e) => setMetaAppSecret(e.target.value)}
                        placeholder="HMAC SHA-256"
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[12px] font-mono outline-none"
                      />
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-[12px] text-[#333333] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={skipVerify}
                      onChange={(e) => setSkipVerify(e.target.checked)}
                      className="accent-[#111111]"
                    />
                    <span>暂不校验 Meta 连通性（先保存配置与 Webhook，待 WABA 审核通过后启用）</span>
                  </label>
                </>
              )}

              {/* MESSENGER / INSTAGRAM FORM */}
              {(modalChannel === 'messenger' || modalChannel === 'instagram') && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        显示名称 *
                      </label>
                      <input
                        type="text"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder={modalChannel === 'instagram' ? 'IG 官方私信' : 'FB 主页私信'}
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        {modalChannel === 'instagram' ? 'IG 账号名（选填）' : '主页名称（选填）'}
                      </label>
                      <input
                        type="text"
                        value={metaHandle}
                        onChange={(e) => setMetaHandle(e.target.value)}
                        placeholder={modalChannel === 'instagram' ? '@orchardhealth.sg' : 'Straits Advisory SG'}
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-[#333333] mb-1">
                      {modalChannel === 'instagram' ? 'Instagram Business Account ID *' : 'Facebook Page ID *'}
                    </label>
                    <input
                      type="text"
                      required
                      value={metaPageId}
                      onChange={(e) => setMetaPageId(e.target.value)}
                      className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[12.5px] font-mono outline-none focus:border-[#111111]"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-[#333333] mb-1">
                      Page Access Token *
                    </label>
                    <input
                      type="password"
                      required
                      value={metaToken}
                      onChange={(e) => setMetaToken(e.target.value)}
                      placeholder="EAA..."
                      className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[12.5px] font-mono outline-none focus:border-[#111111]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        Webhook Verify Token *
                      </label>
                      <input
                        type="text"
                        required
                        value={metaVerifyToken}
                        onChange={(e) => setMetaVerifyToken(e.target.value)}
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[12px] font-mono outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        App Secret（选填）
                      </label>
                      <input
                        type="password"
                        value={metaAppSecret}
                        onChange={(e) => setMetaAppSecret(e.target.value)}
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[12px] font-mono outline-none"
                      />
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-[12px] text-[#333333] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={skipVerify}
                      onChange={(e) => setSkipVerify(e.target.checked)}
                      className="accent-[#111111]"
                    />
                    <span>暂不校验 Meta 连通性（仅保存配置待后续启用）</span>
                  </label>
                </>
              )}

              {/* LINE OFFICIAL ACCOUNT FORM */}
              {modalChannel === 'line' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        显示名称 *
                      </label>
                      <input
                        type="text"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="LINE 官方客服"
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        Basic ID（选填）
                      </label>
                      <input
                        type="text"
                        value={lineBasicId}
                        onChange={(e) => setLineBasicId(e.target.value)}
                        placeholder="@your-line-id"
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] font-mono outline-none focus:border-[#111111]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-[#333333] mb-1">
                      Channel Access Token (Long-lived) *
                    </label>
                    <input
                      type="password"
                      required
                      value={lineToken}
                      onChange={(e) => setLineToken(e.target.value)}
                      placeholder="从 LINE Developers Messaging API 获取"
                      className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[12.5px] font-mono outline-none focus:border-[#111111]"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-[#333333] mb-1">
                      Channel Secret *
                    </label>
                    <input
                      type="password"
                      required
                      value={lineSecret}
                      onChange={(e) => setLineSecret(e.target.value)}
                      placeholder="用于校验 X-Line-Signature 请求签名"
                      className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[12.5px] font-mono outline-none focus:border-[#111111]"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-[12px] text-[#333333] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={skipVerify}
                      onChange={(e) => setSkipVerify(e.target.checked)}
                      className="accent-[#111111]"
                    />
                    <span>暂不校验连通性（仅保存配置）</span>
                  </label>
                </>
              )}

              {/* WEBCHAT FORM */}
              {modalChannel === 'webchat' && (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        挂件名称 *
                      </label>
                      <input
                        type="text"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
                      />
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">
                        允许嵌入域名
                      </label>
                      <input
                        type="text"
                        value={wcDomain}
                        onChange={(e) => setWcDomain(e.target.value)}
                        placeholder="* 或 straitscorp.sg"
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] font-mono outline-none focus:border-[#111111]"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[12px] font-medium text-[#333333] mb-1">
                      访客欢迎语
                    </label>
                    <input
                      type="text"
                      value={wcWelcome}
                      onChange={(e) => setWcWelcome(e.target.value)}
                      className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">主题色</label>
                      <div className="flex items-center gap-2 pt-1">
                        {['#111111', '#2F6A5E', '#FF5600', '#1D4ED8'].map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setWcColor(c)}
                            className={`w-6 h-6 rounded-full cursor-pointer ${
                              wcColor === c ? 'ring-2 ring-offset-2 ring-[#111111]' : ''
                            }`}
                            style={{ background: c }}
                          />
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="block text-[12px] font-medium text-[#333333] mb-1">悬浮位置</label>
                      <select
                        value={wcPosition}
                        onChange={(e) => setWcPosition(e.target.value as 'right' | 'left')}
                        className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] bg-white"
                      >
                        <option value="right">右下角</option>
                        <option value="left">左下角</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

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
                {modalChannel !== 'webchat' ? (
                  <button
                    type="button"
                    disabled={testing || saving}
                    onClick={handleTest}
                    className="btn-secondary h-8 px-3.5 text-[12.5px] cursor-pointer"
                  >
                    {testing ? '检测中...' : '测试连接'}
                  </button>
                ) : (
                  <span className="text-[11.5px] text-[#666666]">创建后即可打开访客测试页实时对话</span>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalChannel(null)}
                    className="btn-secondary h-8 px-3.5 text-[12.5px] cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={saving || testing}
                    className="btn-primary h-8 px-4 text-[12.5px] font-medium cursor-pointer"
                  >
                    {saving ? '保存中...' : modalChannel === 'webchat' ? '创建挂件' : '保存并接入'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Webhook Info Modal for WABA / Messenger / Instagram */}
      {webhookModalAcc && (
        <div className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
          <div className="w-full max-w-[500px] bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E7E3DB]">
              <h2 className="text-[15px] font-semibold text-[#111111] m-0">
                Meta Webhook 回调配置 · {webhookModalAcc.display_name}
              </h2>
              <button
                type="button"
                onClick={() => setWebhookModalAcc(null)}
                className="w-7 h-7 rounded-[6px] grid place-items-center text-[#666666] hover:bg-[#F1EEE9] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-[12.5px] text-[#666666] m-0">
                部署到公网域名（或使用 Cloudflare Tunnel / ngrok）后，将以下两项填入 Meta 开发者后台的 Webhook 配置即可实时接收消息：
              </p>
              <div>
                <label className="block text-[11.5px] font-medium text-[#666666] mb-1">
                  Callback URL
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    readOnly
                    value={getWebhookUrl(webhookModalAcc)}
                    className="flex-1 h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-[#FAF9F6] text-[12px] font-mono outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => copyText(getWebhookUrl(webhookModalAcc), 'Callback URL')}
                    className="btn-secondary h-8 px-2.5 inline-flex items-center gap-1 text-[12px] cursor-pointer"
                  >
                    <Copy size={12} />
                    <span>复制</span>
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-[11.5px] font-medium text-[#666666] mb-1">
                  Verify Token
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    readOnly
                    value={String(webhookModalAcc.config_public?.verifyToken || '—')}
                    className="flex-1 h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-[#FAF9F6] text-[12px] font-mono outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      copyText(String(webhookModalAcc.config_public?.verifyToken || ''), 'Verify Token')
                    }
                    className="btn-secondary h-8 px-2.5 inline-flex items-center gap-1 text-[12px] cursor-pointer"
                  >
                    <Copy size={12} />
                    <span>复制</span>
                  </button>
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => setWebhookModalAcc(null)}
                  className="btn-primary h-8 px-4 text-[12.5px] cursor-pointer"
                >
                  知道了
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* WebChat Embed Script Modal */}
      {embedModalAcc && (
        <div className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
          <div className="w-full max-w-[540px] bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#E7E3DB]">
              <h2 className="text-[15px] font-semibold text-[#111111] m-0">
                官网嵌入代码 · {embedModalAcc.display_name}
              </h2>
              <button
                type="button"
                onClick={() => setEmbedModalAcc(null)}
                className="w-7 h-7 rounded-[6px] grid place-items-center text-[#666666] hover:bg-[#F1EEE9] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-[12.5px] text-[#666666] m-0">
                将以下一行脚本粘贴到客户官网 HTML 的 <code className="font-mono">&lt;/body&gt;</code> 标签之前，页面右下角即会出现实时在线客服气泡（采用 Shadow DOM 样式隔离，不污染宿主样式，支持离线留言和文件上传）：
              </p>
              <pre className="p-3 rounded-[6px] bg-[#FAF9F6] border border-[#D3CEC6] text-[12px] font-mono text-[#111111] overflow-x-auto whitespace-pre-wrap break-all">
                {getWidgetEmbedSnippet(embedModalAcc)}
              </pre>
              <div className="flex items-center justify-between pt-2">
                <a
                  href={`/?widgetDemo=${encodeURIComponent(embedModalAcc.id)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[12.5px] text-[#111111] underline inline-flex items-center gap-1"
                >
                  <ExternalLink size={12} />
                  打开独立访客测试页
                </a>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => copyText(getWidgetEmbedSnippet(embedModalAcc), '嵌入脚本')}
                    className="btn-primary h-8 px-4 text-[12.5px] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy size={12} />
                    <span>复制脚本</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
