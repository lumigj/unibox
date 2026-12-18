import { useEffect, useRef, useState } from 'react';
import {
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send
} from 'lucide-react';
import {
  CHANNEL_CATALOG,
  type ChannelAccountDTO,
  type ChannelType,
  type ConversationDTO,
  type MessageDTO
} from '@workai/shared';
import { api } from '../lib/api.ts';
import { ChannelIcon } from './ChannelIcon.tsx';

interface Props {
  workspaceId: string;
  channels: ChannelAccountDTO[];
  conversations: ConversationDTO[];
  activeConvId: string | null;
  activeMessages: MessageDTO[];
  loadingMessages: boolean;
  syncingAll: boolean;
  channelTypeFilter: string;
  accountFilter: string;
  searchQuery: string;
  onSelectConversation: (convId: string) => void;
  onChangeChannelTypeFilter: (ch: string) => void;
  onChangeAccountFilter: (accountId: string) => void;
  onChangeSearch: (q: string) => void;
  onSyncAll: () => void;
  onMessageSent: (convId: string, msg: MessageDTO) => void;
  onConversationUpdated: (conv: ConversationDTO) => void;
  onGoChannels: () => void;
  onToast: (msg: string) => void;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  return d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

function initialsOf(name: string): string {
  const clean = (name || '?').trim();
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

export function InboxView({
  workspaceId,
  channels,
  conversations,
  activeConvId,
  activeMessages,
  loadingMessages,
  syncingAll,
  channelTypeFilter,
  accountFilter,
  searchQuery,
  onSelectConversation,
  onChangeChannelTypeFilter,
  onChangeAccountFilter,
  onChangeSearch,
  onSyncAll,
  onMessageSent,
  onConversationUpdated,
  onGoChannels,
  onToast
}: Props) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);

  const activeConv = conversations.find((c) => c.id === activeConvId) || null;
  const [companyDraft, setCompanyDraft] = useState('');
  const [phoneDraft, setPhoneDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [savingContact, setSavingContact] = useState(false);

  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCompanyDraft(activeConv?.contact?.company || '');
    setPhoneDraft(activeConv?.contact?.phone || '');
    setNotesDraft(activeConv?.contact?.notes || '');
  }, [activeConv?.id, activeConv?.contact?.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConvId, activeMessages.length]);

  const handleSendReply = async () => {
    if (!activeConv || !replyText.trim() || sending) return;
    setSending(true);
    try {
      const { message } = await api.replyConversation(workspaceId, activeConv.id, replyText.trim());
      setReplyText('');
      onMessageSent(activeConv.id, message);
      onToast(activeConv.channel_type === 'email' ? '邮件已发出' : '消息已发送');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '发送失败');
    } finally {
      setSending(false);
    }
  };

  const handleToggleAI = async () => {
    if (!activeConv) return;
    const next = !activeConv.ai_enabled;
    try {
      await api.updateConversation(workspaceId, activeConv.id, { ai_enabled: next });
      onConversationUpdated({ ...activeConv, ai_enabled: next });
      onToast(next ? '已开启 AI 自动回复标记' : '已切为人工处理');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新失败');
    }
  };

  const handleSaveContact = async () => {
    if (!activeConv?.contact) return;
    setSavingContact(true);
    try {
      const { contact } = await api.updateContact(workspaceId, activeConv.contact.id, {
        company: companyDraft.trim(),
        phone: phoneDraft.trim() || null,
        notes: notesDraft
      });
      onConversationUpdated({ ...activeConv, contact });
      onToast('联系人资料已保存');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingContact(false);
    }
  };

  const activeChannelTypes = Array.from(new Set(channels.map((c) => c.channel_type)));
  const hasSyncable = channels.some(
    (c) => (c.channel_type === 'email' || c.channel_type === 'telegram') && c.status !== 'paused'
  );

  return (
    <div className="flex-1 flex min-w-0 min-h-0 bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
      {/* Left Pane: Omnichannel Conversation List */}
      <div className="w-[300px] flex-none border-r border-[#E7E3DB] flex flex-col min-h-0 bg-white">
        <div className="border-b border-[#E7E3DB] flex-none">
          <div className="h-[50px] px-4 flex items-center gap-1.5">
            <span className="text-[14.5px] font-semibold tracking-tight text-[#111111]">收件箱</span>
            <span className="font-mono text-[11.5px] text-[#666666] mr-auto tabular-nums">
              {conversations.length}
            </span>
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              title="搜索会话"
              className={`w-7 h-7 rounded-[6px] grid place-items-center cursor-pointer transition-colors ${
                searchOpen || searchQuery
                  ? 'bg-[#F1EEE9] text-[#111111]'
                  : 'text-[#666666] hover:bg-[#F1EEE9] hover:text-[#111111]'
              }`}
            >
              <Search size={14} />
            </button>
            <button
              type="button"
              disabled={syncingAll || !hasSyncable}
              onClick={onSyncAll}
              title="立即同步 Email & Telegram"
              className="w-7 h-7 rounded-[6px] grid place-items-center text-[#666666] hover:bg-[#F1EEE9] hover:text-[#111111] disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw size={14} className={syncingAll ? 'animate-spin text-[#FF5600]' : ''} />
            </button>
          </div>

          {searchOpen && (
            <div className="px-3 pb-2.5">
              <div className="flex items-center gap-2 h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-[#FAF9F6] focus-within:bg-white focus-within:border-[#111111]">
                <Search size={13} className="text-[#999999]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => onChangeSearch(e.target.value)}
                  placeholder="搜索联系人、主题或消息内容..."
                  className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[12.5px] text-[#111111]"
                />
              </div>
            </div>
          )}

          {/* Channel Type & Account Filter Pills */}
          {channels.length > 0 && (
            <div className="px-3 pb-2.5 flex items-center gap-1 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  onChangeChannelTypeFilter('all');
                  onChangeAccountFilter('all');
                }}
                className={`h-6 px-2 rounded-[5px] text-[11.5px] cursor-pointer transition-colors ${
                  channelTypeFilter === 'all' && accountFilter === 'all'
                    ? 'bg-[#111111] text-white font-medium'
                    : 'bg-[#F1EEE9] text-[#666666] hover:text-[#111111]'
                }`}
              >
                全部
              </button>
              {activeChannelTypes.length > 1
                ? activeChannelTypes.map((ct) => (
                    <button
                      key={ct}
                      type="button"
                      onClick={() => {
                        onChangeChannelTypeFilter(ct);
                        onChangeAccountFilter('all');
                      }}
                      className={`h-6 px-2 rounded-[5px] text-[11.5px] inline-flex items-center gap-1 cursor-pointer transition-colors ${
                        channelTypeFilter === ct
                          ? 'bg-[#111111] text-white font-medium'
                          : 'bg-[#F1EEE9] text-[#666666] hover:text-[#111111]'
                      }`}
                    >
                      <span>{CHANNEL_CATALOG[ct].shortLabel}</span>
                    </button>
                  ))
                : channels.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => onChangeAccountFilter(ch.id)}
                      title={ch.account_address}
                      className={`h-6 px-2 rounded-[5px] text-[11.5px] max-w-[140px] truncate cursor-pointer transition-colors ${
                        accountFilter === ch.id
                          ? 'bg-[#111111] text-white font-medium'
                          : 'bg-[#F1EEE9] text-[#666666] hover:text-[#111111]'
                      }`}
                    >
                      {ch.display_name}
                    </button>
                  ))}
            </div>
          )}
        </div>

        {/* Thread List */}
        <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
          {channels.length === 0 ? (
            <div className="p-6 text-center mt-8">
              <div className="text-[13px] font-medium text-[#111111]">尚未接入任何渠道</div>
              <p className="text-[12px] text-[#666666] mt-1 mb-3.5">
                接入 Telegram Bot、Email、WhatsApp 或官网客服后，所有聊天记录自动聚合在这里
              </p>
              <button
                type="button"
                onClick={onGoChannels}
                className="btn-primary h-8 px-3.5 text-[12px] font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus size={13} />
                <span>接入渠道账号</span>
              </button>
            </div>
          ) : conversations.length === 0 ? (
            <div className="p-6 text-center text-[12.5px] text-[#666666] mt-8">
              {syncingAll ? '正在拉取最新消息...' : '暂无聊天记录（向已接入的 Bot/邮箱发条消息即可实时出现）'}
            </div>
          ) : (
            conversations.map((c) => {
              const active = c.id === activeConvId;
              const name = c.contact?.display_name || c.contact?.email || c.contact?.phone || '未知联系人';
              const chType = (c.channel_type || 'email') as ChannelType;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectConversation(c.id)}
                  className={`w-full flex items-start gap-2.5 px-2.5 py-2.5 rounded-[7px] text-left transition-colors cursor-pointer ${
                    active ? 'bg-[#F1EEE9]' : 'hover:bg-[#FAF9F6]'
                  }`}
                >
                  <div className="relative flex-none mt-0.5">
                    <div className="w-8 h-8 rounded-full bg-[#E7E3DB] text-[#111111] text-[11px] font-semibold grid place-items-center">
                      {initialsOf(name)}
                    </div>
                    <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-white border border-[#E7E3DB] grid place-items-center">
                      <ChannelIcon type={chType} size={10} />
                    </span>
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[13px] font-medium text-[#111111] truncate flex-1">
                        {name}
                      </span>
                      <span className="text-[11px] text-[#999999] font-mono tabular-nums flex-none">
                        {formatTime(c.last_message_at)}
                      </span>
                    </div>
                    {chType === 'email' && c.subject && (
                      <div className="text-[12px] text-[#333333] truncate mt-0.5">{c.subject}</div>
                    )}
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="text-[11.5px] text-[#666666] truncate flex-1">
                        {c.last_message_preview}
                      </span>
                      {c.unread_count > 0 && (
                        <span className="min-w-[16px] h-4 px-1 rounded-full bg-[#111111] text-white text-[10px] font-mono font-semibold grid place-items-center flex-none">
                          {c.unread_count}
                        </span>
                      )}
                    </div>
                    {c.channel_account && (
                      <div className="mt-1 inline-flex items-center gap-1 text-[10.5px] text-[#666666] bg-white border border-[#E7E3DB] px-1.5 py-0.2 rounded-[4px] max-w-full truncate">
                        <span className="truncate">
                          {CHANNEL_CATALOG[chType].shortLabel} · {c.channel_account.display_name}
                        </span>
                      </div>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Middle Pane: Message Thread & Live Multi-Channel Reply */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white">
        {!activeConv ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
            <div className="text-[14px] font-medium text-[#111111]">选择一条会话查看完整记录</div>
            <p className="text-[12.5px] text-[#666666] mt-1">
              来自 Telegram、Email、WhatsApp、官网等渠道的对话都在这里统一回复
            </p>
          </div>
        ) : (
          <>
            <div className="h-[50px] px-5 border-b border-[#E7E3DB] flex items-center gap-3 flex-none">
              <div className="min-w-0 flex-1 flex items-center gap-2">
                <ChannelIcon type={activeConv.channel_type} size={15} />
                <h2 className="text-[14.5px] font-semibold text-[#111111] truncate m-0">
                  {activeConv.contact?.display_name ||
                    activeConv.contact?.email ||
                    activeConv.contact?.phone ||
                    '客户'}
                </h2>
                {activeConv.channel_account && (
                  <span className="font-mono text-[11px] text-[#666666] bg-[#FAF9F6] border border-[#E7E3DB] px-2 py-0.5 rounded-[4px] truncate max-w-[220px]">
                    {activeConv.channel_account.account_address}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleToggleAI}
                className="inline-flex items-center gap-2 h-8 px-3 rounded-full border border-[#D3CEC6] bg-white hover:bg-[#FAF9F6] text-[12px] font-medium text-[#111111] cursor-pointer flex-none"
              >
                <span>AI 自动回复</span>
                <span
                  className={`w-8 h-[18px] rounded-full relative transition-colors ${
                    activeConv.ai_enabled ? 'bg-[#111111]' : 'bg-[#D3CEC6]'
                  }`}
                >
                  <span
                    className={`absolute top-[2px] w-[14px] h-[14px] rounded-full bg-white transition-transform ${
                      activeConv.ai_enabled ? 'left-[16px]' : 'left-[2px]'
                    }`}
                  />
                </span>
              </button>
            </div>

            {activeConv.channel_type === 'email' && (
              <div className="px-5 py-2 bg-[#FAF9F6] border-b border-[#E7E3DB] text-[12px] text-[#666666] flex items-center justify-between gap-2 flex-none">
                <span className="truncate">
                  主题：<b className="font-medium text-[#111111]">{activeConv.subject || '(无主题)'}</b>
                </span>
                <span className="font-mono text-[11px] flex-none">{activeMessages.length} 条消息</span>
              </div>
            )}

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5 min-h-0">
              {loadingMessages ? (
                <div className="text-center text-[12.5px] text-[#999999] py-10">加载聊天记录中...</div>
              ) : (
                activeMessages.map((m) => {
                  const isOut = m.direction === 'outbound';
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isOut ? 'items-end' : 'items-start'}`}
                    >
                      <div className="text-[11px] text-[#999999] mb-1 px-1 flex items-center gap-1.5">
                        <span className="text-[#666666] font-medium">
                          {m.sender_name || m.sender_address}
                        </span>
                        <span className="font-mono">
                          {new Date(m.sent_at).toLocaleString('zh-CN', {
                            month: '2-digit',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </span>
                      </div>
                      <div
                        className={`max-w-[78%] rounded-[14px] px-4 py-2.5 text-[13.5px] leading-[1.6] whitespace-pre-wrap break-words ${
                          isOut ? 'bg-[#EDF2F8] text-[#111111]' : 'bg-[#F5F4F0] text-[#111111]'
                        }`}
                      >
                        {m.body_text}
                        {Array.isArray(m.attachments) && m.attachments.length > 0 && (
                          <div className="mt-2.5 pt-2 border-t border-black/10 flex flex-wrap gap-1.5">
                            {m.attachments.map((att, idx) => (
                              <span
                                key={idx}
                                className="inline-flex items-center gap-1 text-[11px] bg-white/80 border border-[#D3CEC6] rounded-[4px] px-2 py-0.5 text-[#333333]"
                              >
                                <Paperclip size={11} />
                                <span>{att.filename}</span>
                                {att.size > 0 && (
                                  <span className="text-[#999999] font-mono">
                                    {Math.max(1, Math.round(att.size / 1024))}KB
                                  </span>
                                )}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            <div className="px-5 py-3.5 border-t border-[#E7E3DB] bg-white flex-none">
              <div className="border border-[#D3CEC6] rounded-[10px] bg-white focus-within:border-[#111111] transition-colors overflow-hidden">
                <textarea
                  rows={3}
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleSendReply();
                    }
                  }}
                  placeholder={`回复 ${CHANNEL_CATALOG[activeConv.channel_type].shortLabel} 消息（Ctrl + Enter 发送）...`}
                  className="w-full px-3.5 pt-3 pb-1 border-0 outline-none resize-none text-[13.5px] text-[#111111] placeholder:text-[#999999]"
                />
                <div className="px-3.5 py-2 flex items-center justify-between gap-2">
                  <span className="text-[11.5px] text-[#999999] truncate">
                    通过 {CHANNEL_CATALOG[activeConv.channel_type].shortLabel} (
                    {activeConv.channel_account?.account_address || activeConv.channel_account?.display_name}
                    ) 发送
                  </span>
                  <button
                    type="button"
                    disabled={sending || !replyText.trim()}
                    onClick={handleSendReply}
                    className="btn-primary h-7 px-3.5 text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer flex-none"
                  >
                    <Send size={12} />
                    <span>{sending ? '发送中...' : '发送'}</span>
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Right Pane: Pure White Borderless Contact Details */}
      <div className="w-[292px] flex-none border-l border-[#E7E3DB] bg-white flex flex-col min-h-0">
        <div className="h-[50px] px-4 border-b border-[#E7E3DB] flex items-center">
          <span className="text-[13px] font-semibold text-[#111111]">客户信息</span>
        </div>

        {!activeConv ? (
          <div className="p-4 text-[12px] text-[#999999]">未选择会话</div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-[#F1EEE9] text-[#111111] text-[13px] font-semibold grid place-items-center flex-none">
                {initialsOf(activeConv.contact?.display_name || activeConv.contact?.email || '?')}
              </div>
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-[#111111] truncate">
                  {activeConv.contact?.display_name || '未命名'}
                </div>
                <div className="text-[12px] text-[#666666] truncate">
                  {activeConv.contact?.email || activeConv.contact?.phone || '—'}
                </div>
              </div>
            </div>

            <div className="divide-y divide-[#E7E3DB] text-[12.5px]">
              <div className="py-2 flex items-center justify-between gap-2">
                <span className="text-[#666666] flex-none">来源渠道</span>
                <span className="text-[#111111] font-medium">
                  {CHANNEL_CATALOG[activeConv.channel_type].label}
                </span>
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <span className="text-[#666666] flex-none">接入账号</span>
                <span className="text-[#111111] truncate font-mono text-[11.5px]">
                  {activeConv.channel_account?.account_address || '—'}
                </span>
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <span className="text-[#666666] flex-none">公司</span>
                <input
                  type="text"
                  value={companyDraft}
                  onChange={(e) => setCompanyDraft(e.target.value)}
                  placeholder="填写公司名称"
                  className="text-right bg-transparent border-0 outline-none text-[#111111] placeholder:text-[#BBBBBB] min-w-0 flex-1"
                />
              </div>
              <div className="py-2 flex items-center justify-between gap-2">
                <span className="text-[#666666] flex-none">电话</span>
                <input
                  type="text"
                  value={phoneDraft}
                  onChange={(e) => setPhoneDraft(e.target.value)}
                  placeholder="填写联系电话"
                  className="text-right bg-transparent border-0 outline-none text-[#111111] placeholder:text-[#BBBBBB] min-w-0 flex-1 font-mono text-[12px]"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-[12px] font-medium text-[#666666]">客户备注</label>
                <button
                  type="button"
                  disabled={savingContact}
                  onClick={handleSaveContact}
                  className="text-[11.5px] font-medium text-[#111111] hover:text-[#FF5600] cursor-pointer"
                >
                  {savingContact ? '保存中...' : '保存资料'}
                </button>
              </div>
              <textarea
                rows={4}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="记录客户需求或跟进要点..."
                className="w-full p-2.5 rounded-[7px] border border-[#E7E3DB] bg-[#FAF9F6] focus:bg-white focus:border-[#111111] text-[12.5px] text-[#111111] outline-none resize-none"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
