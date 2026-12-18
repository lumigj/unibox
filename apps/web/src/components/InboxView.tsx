import { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  Circle,
  Clock,
  Download,
  FileText,
  Lock,
  MailPlus,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Slash,
  Tag,
  UserCheck,
  X
} from 'lucide-react';
import {
  CHANNEL_CATALOG,
  type AttachmentMeta,
  type ChannelAccountDTO,
  type ChannelType,
  type ConversationDTO,
  type ConversationPriority,
  type MessageDTO,
  type QuickReplyDTO,
  type TagDTO,
  type TaskDTO,
  type WorkspaceMemberDTO
} from '@unibox/shared';
import { api } from '../lib/api.ts';
import {
  isNotificationEnabled,
  requestDesktopPermission,
  setNotificationEnabled
} from '../lib/notifications.ts';
import { ChannelIcon } from './ChannelIcon.tsx';
import { ComposeEmailModal } from './ComposeEmailModal.tsx';

interface RelatedConvItem {
  id: string;
  channel_type: string;
  subject: string;
  status: string;
  last_message_preview: string;
  last_message_at: string;
}

interface Props {
  workspaceId: string;
  workspaceName: string;
  currentUserId: string;
  currentUserName: string;
  channels: ChannelAccountDTO[];
  members: WorkspaceMemberDTO[];
  tags: TagDTO[];
  quickReplies: QuickReplyDTO[];
  conversations: ConversationDTO[];
  activeConvId: string | null;
  activeConvDetail: ConversationDTO | null;
  activeMessages: MessageDTO[];
  relatedConversations: RelatedConvItem[];
  contactTasks: TaskDTO[];
  loadingMessages: boolean;
  syncingAll: boolean;
  channelTypeFilter: string;
  accountFilter: string;
  statusFilter: string;
  assigneeFilter: string;
  tagFilter: string;
  searchQuery: string;
  onSelectConversation: (convId: string) => void;
  onChangeChannelTypeFilter: (ch: string) => void;
  onChangeAccountFilter: (accountId: string) => void;
  onChangeStatusFilter: (status: string) => void;
  onChangeAssigneeFilter: (assignee: string) => void;
  onChangeTagFilter: (tagId: string) => void;
  onChangeSearch: (q: string) => void;
  onSyncAll: () => void;
  onMessageSent: (convId: string, msg: MessageDTO) => void;
  onConversationUpdated: (conv: ConversationDTO) => void;
  onRefreshCurrent: () => void;
  onRefreshTags: () => void;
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

function formatBytes(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function initialsOf(name: string): string {
  const clean = (name || '?').trim();
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

function parseEmailList(raw: string): string[] {
  return raw
    .split(/[,，;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const PRIORITY_META: Record<ConversationPriority, { label: string; dot: string }> = {
  low: { label: '低', dot: '#999999' },
  normal: { label: '普通', dot: '#666666' },
  high: { label: '高', dot: '#FF5600' },
  urgent: { label: '紧急', dot: '#C41C1C' }
};

export function InboxView({
  workspaceId,
  workspaceName,
  currentUserId,
  currentUserName,
  channels,
  members,
  tags,
  quickReplies,
  conversations,
  activeConvId,
  activeConvDetail,
  activeMessages,
  relatedConversations,
  contactTasks,
  loadingMessages,
  syncingAll,
  channelTypeFilter,
  accountFilter,
  statusFilter,
  assigneeFilter,
  tagFilter,
  searchQuery,
  onSelectConversation,
  onChangeChannelTypeFilter,
  onChangeAccountFilter,
  onChangeStatusFilter,
  onChangeAssigneeFilter,
  onChangeTagFilter,
  onChangeSearch,
  onSyncAll,
  onMessageSent,
  onConversationUpdated,
  onRefreshCurrent,
  onRefreshTags,
  onGoChannels,
  onToast
}: Props) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [composeOpen, setComposeOpen] = useState(false);
  const [notifEnabled, setNotifEnabled] = useState(isNotificationEnabled);

  // Composer state
  const [composerMode, setComposerMode] = useState<'reply' | 'internal'>('reply');
  const [replyText, setReplyText] = useState('');
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [ccText, setCcText] = useState('');
  const [bccText, setBccText] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<AttachmentMeta[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  // Slash Quick Replies & @Mention state
  const [slashOpen, setSlashOpen] = useState(false);
  const [slashQuery, setSlashQuery] = useState('');
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionedIds, setMentionedIds] = useState<string[]>([]);

  // Snooze menu & HTML view toggles & Lightbox
  const [snoozeOpen, setSnoozeOpen] = useState(false);
  const [htmlModeByMsg, setHtmlModeByMsg] = useState<Record<string, boolean>>({});
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  // Right pane Contact + Tags + Custom Fields + Tasks
  const activeConv =
    (activeConvDetail && activeConvDetail.id === activeConvId ? activeConvDetail : null) ||
    conversations.find((c) => c.id === activeConvId) ||
    null;

  const [emailDraft, setEmailDraft] = useState('');
  const [companyDraft, setCompanyDraft] = useState('');
  const [phoneDraft, setPhoneDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [customFieldsDraft, setCustomFieldsDraft] = useState<Array<{ key: string; value: string }>>([]);
  const [savingContact, setSavingContact] = useState(false);

  const [newTagName, setNewTagName] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDue, setNewTaskDue] = useState('');
  const [addingTask, setAddingTask] = useState(false);

  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const c = activeConv?.contact;
    setEmailDraft(c?.email || '');
    setCompanyDraft(c?.company || '');
    setPhoneDraft(c?.phone || '');
    setNotesDraft(c?.notes || '');
    const cf = c?.custom_fields || {};
    setCustomFieldsDraft(Object.entries(cf).map(([key, value]) => ({ key, value: String(value) })));
  }, [activeConv?.id, activeConv?.contact?.id, activeConvDetail]);

  useEffect(() => {
    setPendingAttachments([]);
    setCcText('');
    setBccText('');
    setShowCcBcc(false);
    setMentionedIds([]);
    setSnoozeOpen(false);
  }, [activeConvId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConvId, activeMessages.length]);

  const emailChannels = useMemo(
    () => channels.filter((c) => c.channel_type === 'email' && c.status !== 'paused'),
    [channels]
  );

  const filteredQuickReplies = useMemo(() => {
    const q = slashQuery.trim().toLowerCase();
    if (!q) return quickReplies.slice(0, 12);
    return quickReplies
      .filter(
        (r) =>
          r.shortcut.toLowerCase().includes(q) ||
          r.title.toLowerCase().includes(q) ||
          r.body.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [quickReplies, slashQuery]);

  const filteredMembers = useMemo(() => {
    const q = mentionQuery.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) => m.full_name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)
    );
  }, [members, mentionQuery]);

  const renderTemplateVars = (tpl: string): string => {
    return tpl
      .replace(/\{\{contact\.name\}\}/g, activeConv?.contact?.display_name || '客户')
      .replace(/\{\{contact\.company\}\}/g, activeConv?.contact?.company || '')
      .replace(/\{\{contact\.email\}\}/g, activeConv?.contact?.email || '')
      .replace(/\{\{workspace\.name\}\}/g, workspaceName)
      .replace(/\{\{agent\.name\}\}/g, currentUserName);
  };

  const handleComposerChange = (val: string) => {
    setReplyText(val);
    if (val.startsWith('/')) {
      setSlashOpen(true);
      setSlashQuery(val.slice(1));
    } else {
      setSlashOpen(false);
    }

    if (composerMode === 'internal') {
      const m = val.match(/@([^\s@]*)$/);
      if (m) {
        setMentionOpen(true);
        setMentionQuery(m[1]);
      } else {
        setMentionOpen(false);
      }
    } else {
      setMentionOpen(false);
    }
  };

  const applyQuickReply = (qr: QuickReplyDTO) => {
    const expanded = renderTemplateVars(qr.body);
    setReplyText(expanded);
    setSlashOpen(false);
    textareaRef.current?.focus();
  };

  const applyMention = (member: WorkspaceMemberDTO) => {
    const next = replyText.replace(/@([^\s@]*)$/, `@${member.full_name} `);
    setReplyText(next);
    setMentionedIds((prev) => (prev.includes(member.user_id) ? prev : [...prev, member.user_id]));
    setMentionOpen(false);
    textareaRef.current?.focus();
  };

  const handleUploadFile = async (file: File) => {
    setUploading(true);
    try {
      const { attachment } = await api.uploadAttachment(workspaceId, file);
      setPendingAttachments((prev) => [...prev, attachment]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '附件上传失败');
    } finally {
      setUploading(false);
    }
  };

  const handleSendReply = async () => {
    if (!activeConv || sending || uploading) return;
    if (!replyText.trim() && pendingAttachments.length === 0) return;

    setSending(true);
    try {
      const { message } = await api.replyConversation(workspaceId, activeConv.id, {
        bodyText: replyText.trim(),
        isInternal: composerMode === 'internal',
        mentionedUserIds: composerMode === 'internal' ? mentionedIds : [],
        cc: composerMode === 'reply' && activeConv.channel_type === 'email' ? parseEmailList(ccText) : [],
        bcc: composerMode === 'reply' && activeConv.channel_type === 'email' ? parseEmailList(bccText) : [],
        attachments: pendingAttachments
      });
      setReplyText('');
      setPendingAttachments([]);
      setMentionedIds([]);
      setCcText('');
      setBccText('');
      setShowCcBcc(false);
      setSlashOpen(false);
      setMentionOpen(false);
      onMessageSent(activeConv.id, message);
      onToast(
        composerMode === 'internal'
          ? '已添加内部备注'
          : activeConv.channel_type === 'email'
            ? '邮件已发出'
            : '消息已发送'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : '发送失败');
    } finally {
      setSending(false);
    }
  };

  const handlePatchConv = async (
    patch: Parameters<typeof api.updateConversation>[2],
    toastLabel: string
  ) => {
    if (!activeConv) return;
    try {
      const { conversation } = await api.updateConversation(workspaceId, activeConv.id, patch);
      onConversationUpdated({
        ...activeConv,
        ...conversation,
        tags: activeConv.tags,
        contact: activeConv.contact
      });
      onToast(toastLabel);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新失败');
    }
  };

  const handleSnooze = async (hours: number | 'tomorrow') => {
    let target: Date;
    if (hours === 'tomorrow') {
      target = new Date();
      target.setDate(target.getDate() + 1);
      target.setHours(9, 0, 0, 0);
    } else {
      target = new Date(Date.now() + hours * 3600 * 1000);
    }
    setSnoozeOpen(false);
    await handlePatchConv(
      { status: 'snoozed', snoozed_until: target.toISOString() },
      `已延后至 ${target.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}`
    );
  };

  const handleSaveContact = async () => {
    if (!activeConv?.contact) return;
    setSavingContact(true);
    try {
      const cfObj: Record<string, string> = {};
      for (const row of customFieldsDraft) {
        if (row.key.trim()) cfObj[row.key.trim()] = row.value.trim();
      }
      const { contact } = await api.updateContact(workspaceId, activeConv.contact.id, {
        email: emailDraft.trim() || null,
        company: companyDraft.trim(),
        phone: phoneDraft.trim() || null,
        notes: notesDraft,
        custom_fields: cfObj
      });
      onConversationUpdated({
        ...activeConv,
        contact: {
          ...activeConv.contact,
          ...contact
        }
      });
      onToast('联系人资料已保存');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingContact(false);
    }
  };

  const handleToggleConvTag = async (tagId: string) => {
    if (!activeConv) return;
    const has = (activeConv.tags || []).some((t) => t.id === tagId);
    try {
      if (has) {
        await api.removeConversationTag(workspaceId, activeConv.id, tagId);
      } else {
        await api.addConversationTag(workspaceId, activeConv.id, tagId);
        if (activeConv.contact?.id) {
          await api.addContactTag(workspaceId, activeConv.contact.id, tagId);
        }
      }
      onRefreshCurrent();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作标签失败');
    }
  };

  const handleQuickCreateTag = async () => {
    const name = newTagName.trim();
    if (!name || !activeConv) return;
    try {
      const { tag } = await api.createTag(workspaceId, { name });
      await api.addConversationTag(workspaceId, activeConv.id, tag.id);
      if (activeConv.contact?.id) {
        await api.addContactTag(workspaceId, activeConv.contact.id, tag.id);
      }
      setNewTagName('');
      onRefreshTags();
      onRefreshCurrent();
      onToast(`已打标签：${tag.name}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '创建标签失败');
    }
  };

  const handleAddInlineTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConv || !newTaskTitle.trim()) return;
    setAddingTask(true);
    try {
      await api.createTask(workspaceId, {
        title: newTaskTitle.trim(),
        conversation_id: activeConv.id,
        contact_id: activeConv.contact_id,
        assignee_id: activeConv.assignee_id || currentUserId,
        due_at: newTaskDue ? new Date(newTaskDue).toISOString() : null
      });
      setNewTaskTitle('');
      setNewTaskDue('');
      onRefreshCurrent();
      onToast('已创建跟进待办');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '创建待办失败');
    } finally {
      setAddingTask(false);
    }
  };

  const handleToggleTaskDone = async (task: TaskDTO) => {
    try {
      await api.updateTask(workspaceId, task.id, {
        status: task.status === 'done' ? 'open' : 'done'
      });
      onRefreshCurrent();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新待办失败');
    }
  };

  const handleToggleNotif = async () => {
    const next = !notifEnabled;
    if (next) {
      await requestDesktopPermission();
    }
    setNotifEnabled(next);
    setNotificationEnabled(next);
    onToast(next ? '已开启新消息桌面与提示音提醒' : '已静音新消息提醒');
  };

  const activeChannelTypes = Array.from(new Set(channels.map((c) => c.channel_type)));
  const hasSyncable = channels.some(
    (c) => (c.channel_type === 'email' || c.channel_type === 'telegram') && c.status !== 'paused'
  );

  return (
    <div className="flex-1 flex min-w-0 min-h-0 bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
      {/* LEFT PANE: Omnichannel Conversation Queue */}
      <div className="w-[310px] flex-none border-r border-[#E7E3DB] flex flex-col min-h-0 bg-white">
        <div className="border-b border-[#E7E3DB] flex-none">
          <div className="h-[48px] px-3.5 flex items-center gap-1">
            <span className="text-[14.5px] font-semibold tracking-tight text-[#111111]">收件箱</span>
            <span className="text-[11.5px] font-mono text-[#999999] ml-0.5 tabular-nums">
              {conversations.length}
            </span>
            <div className="flex-1" />
            {emailChannels.length > 0 && (
              <button
                type="button"
                onClick={() => setComposeOpen(true)}
                title="写新邮件"
                className="h-7 px-2 rounded-[6px] text-[11.5px] font-medium text-[#111111] hover:bg-[#F1EEE9] inline-flex items-center gap-1 cursor-pointer"
              >
                <MailPlus size={13} />
                <span>写邮件</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              title="搜索会话"
              className={`w-7 h-7 rounded-[6px] grid place-items-center cursor-pointer ${
                searchOpen || searchQuery
                  ? 'bg-[#F1EEE9] text-[#111111]'
                  : 'text-[#666666] hover:bg-[#F1EEE9] hover:text-[#111111]'
              }`}
            >
              <Search size={14} />
            </button>
            <button
              type="button"
              onClick={() => void handleToggleNotif()}
              title={notifEnabled ? '新消息声音/桌面提醒已开启' : '新消息提醒已关闭'}
              className="w-7 h-7 rounded-[6px] grid place-items-center text-[#666666] hover:bg-[#F1EEE9] hover:text-[#111111] cursor-pointer"
            >
              {notifEnabled ? <Bell size={14} /> : <BellOff size={14} className="text-[#999999]" />}
            </button>
            <button
              type="button"
              onClick={onSyncAll}
              disabled={syncingAll || !hasSyncable}
              title="立即同步邮箱与 Telegram"
              className="w-7 h-7 rounded-[6px] grid place-items-center text-[#666666] hover:bg-[#F1EEE9] hover:text-[#111111] disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw size={14} className={syncingAll ? 'animate-spin' : ''} />
            </button>
          </div>

          {searchOpen && (
            <div className="px-3 pb-2">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onChangeSearch(e.target.value)}
                placeholder="搜索客户、内容、主题、标签..."
                autoFocus
                className="w-full h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] text-[12.5px] text-[#111111] placeholder:text-[#999999] focus:outline-none focus:border-[#111111]"
              />
            </div>
          )}

          {/* Assignment & Status Scope Rows */}
          <div className="px-3 pb-2 flex items-center justify-between gap-1.5">
            <div className="inline-flex bg-[#FAF9F6] border border-[#E7E3DB] rounded-[6px] p-0.5 text-[11px]">
              {(
                [
                  { id: 'all', label: '全部' },
                  { id: 'me', label: '我的' },
                  { id: 'unassigned', label: '未分配' }
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeAssigneeFilter(item.id)}
                  className={`px-2 py-0.5 rounded-[4px] cursor-pointer transition-colors ${
                    assigneeFilter === item.id
                      ? 'bg-[#111111] text-white font-medium'
                      : 'text-[#666666] hover:text-[#111111]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <select
              value={statusFilter}
              onChange={(e) => onChangeStatusFilter(e.target.value)}
              className="h-6 px-1.5 rounded-[5px] border border-[#E7E3DB] bg-[#FAF9F6] text-[11px] text-[#333333] focus:outline-none"
            >
              <option value="open">待处理</option>
              <option value="snoozed">已延后</option>
              <option value="closed">已关闭</option>
              <option value="all">全部状态</option>
            </select>
          </div>

          {/* Channel / Account / Tag Filters */}
          {(activeChannelTypes.length > 0 || tags.length > 0) && (
            <div className="px-3 pb-2.5 flex items-center gap-1.5">
              <select
                value={channelTypeFilter}
                onChange={(e) => {
                  onChangeChannelTypeFilter(e.target.value);
                  onChangeAccountFilter('all');
                }}
                className="flex-1 min-w-0 h-7 px-2 rounded-[5px] border border-[#E7E3DB] bg-white text-[11.5px] text-[#333333] focus:outline-none"
              >
                <option value="all">全部渠道</option>
                {activeChannelTypes.map((t) => (
                  <option key={t} value={t}>
                    {CHANNEL_CATALOG[t]?.shortLabel || t}
                  </option>
                ))}
              </select>

              {channels.length > 1 && (
                <select
                  value={accountFilter}
                  onChange={(e) => onChangeAccountFilter(e.target.value)}
                  className="flex-1 min-w-0 h-7 px-2 rounded-[5px] border border-[#E7E3DB] bg-white text-[11.5px] text-[#333333] focus:outline-none"
                >
                  <option value="all">全部账号</option>
                  {channels
                    .filter((ch) => channelTypeFilter === 'all' || ch.channel_type === channelTypeFilter)
                    .map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.display_name}
                      </option>
                    ))}
                </select>
              )}

              {tags.length > 0 && (
                <select
                  value={tagFilter}
                  onChange={(e) => onChangeTagFilter(e.target.value)}
                  className="w-[82px] flex-none h-7 px-1.5 rounded-[5px] border border-[#E7E3DB] bg-white text-[11.5px] text-[#333333] focus:outline-none"
                >
                  <option value="all">标签</option>
                  {tags.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>

        {/* Conversation List */}
        <div className="flex-1 overflow-y-auto divide-y divide-[#F1EEE9]">
          {channels.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              <p className="text-[12.5px] text-[#666666] leading-relaxed">
                当前工作空间尚未接入任何渠道账号。
              </p>
              <button
                type="button"
                onClick={onGoChannels}
                className="h-8 px-3.5 rounded-[6px] bg-[#000000] hover:bg-[#FF5600] text-white text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus size={13} />
                去接入渠道
              </button>
            </div>
          ) : conversations.length === 0 ? (
            <div className="p-6 text-center text-[12.5px] text-[#999999]">当前筛选下暂无会话</div>
          ) : (
            conversations.map((conv) => {
              const active = conv.id === activeConvId;
              const name = conv.contact?.display_name || conv.contact?.email || '未知联系人';
              const unread = Number(conv.unread_count || 0) > 0;
              const slaOverdue = Boolean(conv.sla_breached_at) && !conv.first_response_at && conv.status === 'open';
              const prio = PRIORITY_META[conv.priority || 'normal'];

              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => onSelectConversation(conv.id)}
                  className={`w-full px-3.5 py-2.5 text-left transition-colors cursor-pointer block ${
                    active ? 'bg-[#F1EEE9]' : 'hover:bg-[#FAF9F6]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <ChannelIcon type={conv.channel_type as ChannelType} size={13} />
                    <span
                      className={`flex-1 min-w-0 truncate text-[13px] ${
                        unread ? 'font-semibold text-[#111111]' : 'font-medium text-[#111111]'
                      }`}
                    >
                      {name}
                    </span>
                    {slaOverdue && (
                      <span
                        title="首次响应 SLA 已超时"
                        className="px-1 py-0.5 rounded-[3px] bg-[#FDF0F0] text-[#C41C1C] font-mono text-[9.5px] font-semibold flex-none"
                      >
                        SLA
                      </span>
                    )}
                    {conv.status === 'snoozed' && (
                      <Clock size={11} className="text-[#999999] flex-none" />
                    )}
                    <span className="text-[11px] font-mono text-[#999999] flex-none tabular-nums">
                      {formatTime(conv.last_message_at)}
                    </span>
                  </div>

                  {conv.subject && (
                    <div className="text-[12px] text-[#333333] font-medium truncate mb-0.5">
                      {conv.subject}
                    </div>
                  )}

                  <div className="flex items-center gap-1.5">
                    {(conv.priority === 'urgent' || conv.priority === 'high') && (
                      <span
                        className="w-1.5 h-1.5 rounded-full flex-none"
                        style={{ background: prio.dot }}
                        title={`优先级：${prio.label}`}
                      />
                    )}
                    <p className="flex-1 min-w-0 truncate text-[12px] text-[#666666]">
                      {conv.last_message_preview || '（无正文预览）'}
                    </p>
                    {conv.assignee && (
                      <span
                        title={`负责人：${conv.assignee.full_name || conv.assignee.email}`}
                        className="w-4 h-4 rounded-full bg-[#E7E3DB] text-[#333333] text-[9px] font-semibold grid place-items-center flex-none"
                      >
                        {initialsOf(conv.assignee.full_name || conv.assignee.email)}
                      </span>
                    )}
                    {unread && (
                      <span className="w-2 h-2 rounded-full bg-[#FF5600] flex-none" />
                    )}
                  </div>

                  {conv.tags && conv.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1">
                      {conv.tags.slice(0, 3).map((t) => (
                        <span
                          key={t.id}
                          className="px-1.5 py-0.5 rounded-[4px] bg-[#FAF9F6] border border-[#E7E3DB] text-[10px] text-[#666666]"
                        >
                          {t.name}
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* CENTER PANE: Active Conversation Thread & Composer */}
      <div className="flex-1 min-w-0 flex flex-col min-h-0 bg-white">
        {!activeConv ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
            <p className="text-[14px] font-medium text-[#111111] mb-1">选择左侧任意会话开始处理</p>
            <p className="text-[12.5px] text-[#666666]">
              支持全渠道收发附件、快捷回复 `/`、内部备注 `@成员`、分配与延后提醒
            </p>
          </div>
        ) : (
          <>
            {/* Compact 1-line Header */}
            <header className="h-[52px] px-4 border-b border-[#E7E3DB] flex items-center gap-2.5 flex-none">
              <ChannelIcon type={activeConv.channel_type as ChannelType} size={15} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-[14px] font-semibold text-[#111111] truncate">
                    {activeConv.contact?.display_name || activeConv.contact?.email || '未知联系人'}
                  </h2>
                  {activeConv.sla_breached_at && !activeConv.first_response_at && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[#FDF0F0] text-[#C41C1C] text-[10.5px] font-medium flex-none">
                      <AlertTriangle size={10} />
                      SLA 超时
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-[#666666] truncate">
                  {activeConv.subject ? `${activeConv.subject} · ` : ''}
                  {activeConv.channel_account?.display_name || activeConv.channel_type}
                </div>
              </div>

              {/* Assignee Select */}
              <div className="flex items-center gap-1 flex-none">
                <UserCheck size={13} className="text-[#999999]" />
                <select
                  value={activeConv.assignee_id || ''}
                  onChange={(e) =>
                    void handlePatchConv(
                      { assignee_id: e.target.value || null },
                      e.target.value ? '已更新会话负责人' : '已取消指派'
                    )
                  }
                  className="h-7 px-2 rounded-[6px] border border-[#E7E3DB] bg-[#FAF9F6] text-[12px] text-[#111111] focus:outline-none max-w-[120px]"
                >
                  <option value="">未分配</option>
                  {members.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.full_name}
                    </option>
                  ))}
                </select>
              </div>

              {/* Priority Select */}
              <select
                value={activeConv.priority || 'normal'}
                onChange={(e) =>
                  void handlePatchConv(
                    { priority: e.target.value as ConversationPriority },
                    '已更新优先级'
                  )
                }
                className="h-7 px-2 rounded-[6px] border border-[#E7E3DB] bg-white text-[12px] text-[#333333] focus:outline-none flex-none"
              >
                <option value="low">低优</option>
                <option value="normal">普通</option>
                <option value="high">高优</option>
                <option value="urgent">紧急</option>
              </select>

              {/* Snooze Popover */}
              <div className="relative flex-none">
                <button
                  type="button"
                  onClick={() => setSnoozeOpen((v) => !v)}
                  title="延后提醒 (Snooze)"
                  className={`h-7 px-2.5 rounded-[6px] border text-[12px] inline-flex items-center gap-1 cursor-pointer ${
                    activeConv.status === 'snoozed'
                      ? 'border-[#111111] bg-[#F1EEE9] text-[#111111] font-medium'
                      : 'border-[#E7E3DB] bg-white text-[#333333] hover:bg-[#FAF9F6]'
                  }`}
                >
                  <Clock size={12} />
                  <span>{activeConv.status === 'snoozed' ? '已延后' : '延后'}</span>
                </button>
                {snoozeOpen && (
                  <div className="absolute right-0 top-[34px] w-[160px] bg-white border border-[#D3CEC6] rounded-[8px] p-1 z-30 shadow-[0_8px_20px_rgba(17,17,17,0.08)]">
                    <button
                      type="button"
                      onClick={() => void handleSnooze(1)}
                      className="w-full px-2.5 py-1.5 text-left text-[12px] text-[#111111] hover:bg-[#F1EEE9] rounded-[5px] cursor-pointer"
                    >
                      1 小时后提醒
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSnooze(3)}
                      className="w-full px-2.5 py-1.5 text-left text-[12px] text-[#111111] hover:bg-[#F1EEE9] rounded-[5px] cursor-pointer"
                    >
                      3 小时后提醒
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSnooze('tomorrow')}
                      className="w-full px-2.5 py-1.5 text-left text-[12px] text-[#111111] hover:bg-[#F1EEE9] rounded-[5px] cursor-pointer"
                    >
                      明天 09:00
                    </button>
                    {activeConv.status === 'snoozed' && (
                      <>
                        <div className="h-px bg-[#E7E3DB] my-1" />
                        <button
                          type="button"
                          onClick={() => {
                            setSnoozeOpen(false);
                            void handlePatchConv({ status: 'open', snoozed_until: null }, '已取消延后');
                          }}
                          className="w-full px-2.5 py-1.5 text-left text-[12px] text-[#C41C1C] hover:bg-[#FDF0F0] rounded-[5px] cursor-pointer"
                        >
                          立即恢复待处理
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Close / Reopen */}
              {activeConv.status === 'closed' ? (
                <button
                  type="button"
                  onClick={() => void handlePatchConv({ status: 'open' }, '已重新打开会话')}
                  className="h-7 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white hover:bg-[#F1EEE9] text-[12px] font-medium text-[#111111] inline-flex items-center gap-1 cursor-pointer flex-none"
                >
                  <RotateCcw size={12} />
                  重开
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handlePatchConv({ status: 'closed' }, '已关闭会话')}
                  className="h-7 px-2.5 rounded-[6px] bg-[#111111] hover:bg-[#FF5600] text-white text-[12px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer flex-none"
                >
                  <CheckCircle2 size={12} />
                  关闭
                </button>
              )}
            </header>

            {/* Message Timeline */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5 bg-[#FAF9F6]/50">
              {loadingMessages ? (
                <div className="text-center text-[12.5px] text-[#999999] py-8">正在加载消息...</div>
              ) : activeMessages.length === 0 ? (
                <div className="text-center text-[12.5px] text-[#999999] py-8">暂无消息记录</div>
              ) : (
                activeMessages.map((msg) => {
                  const isNote = Boolean(msg.is_internal);
                  const isOut = msg.direction === 'outbound' && !isNote;
                  const isSys = msg.direction === 'system';
                  const hasHtml = Boolean(msg.body_html && msg.body_html.trim());
                  const showHtml = hasHtml && htmlModeByMsg[msg.id] !== false;

                  if (isNote) {
                    return (
                      <div key={msg.id} className="flex justify-center">
                        <div className="w-full max-w-[84%] rounded-[8px] px-3.5 py-2.5 bg-[#FFFBEB] border border-[#E5D3A3] text-[#333333]">
                          <div className="flex items-center gap-1.5 text-[11px] text-[#8A6D1D] mb-1">
                            <Lock size={11} />
                            <span className="font-medium">内部备注 · {msg.sender_name || '成员'}</span>
                            <span className="font-mono ml-auto">{formatTime(msg.sent_at)}</span>
                          </div>
                          <div className="text-[13px] whitespace-pre-wrap break-words leading-relaxed">
                            {msg.body_text}
                          </div>
                          {msg.attachments && msg.attachments.length > 0 && (
                            <AttachmentList attachments={msg.attachments} onPreviewImage={setLightboxUrl} />
                          )}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <div key={msg.id} className={`flex flex-col ${isOut ? 'items-end' : 'items-start'}`}>
                      <div className="flex items-center gap-2 text-[11px] text-[#999999] mb-1 px-1">
                        <span className="font-medium text-[#666666]">
                          {isSys ? '自动回复' : msg.sender_name || msg.sender_address}
                        </span>
                        <span className="font-mono tabular-nums">{formatTime(msg.sent_at)}</span>
                        {hasHtml && (
                          <button
                            type="button"
                            onClick={() =>
                              setHtmlModeByMsg((prev) => ({ ...prev, [msg.id]: !showHtml }))
                            }
                            className="text-[10.5px] underline text-[#666666] hover:text-[#111111] cursor-pointer"
                          >
                            {showHtml ? '纯文本' : 'HTML 原文'}
                          </button>
                        )}
                      </div>

                      <div
                        className={`max-w-[78%] rounded-[9px] px-3.5 py-2.5 text-[13.5px] leading-relaxed ${
                          isOut
                            ? 'bg-[#111111] text-white'
                            : isSys
                              ? 'bg-[#F1EEE9] text-[#333333] border border-[#E7E3DB]'
                              : 'bg-white text-[#111111] border border-[#E7E3DB]'
                        }`}
                      >
                        {msg.cc_addresses && msg.cc_addresses.length > 0 && (
                          <div
                            className={`text-[11px] mb-1.5 pb-1 border-b ${
                              isOut
                                ? 'border-white/15 text-white/70'
                                : 'border-[#E7E3DB] text-[#666666]'
                            }`}
                          >
                            CC: {msg.cc_addresses.join(', ')}
                          </div>
                        )}

                        {showHtml && msg.body_html ? (
                          <div
                            className="prose prose-sm max-w-none break-words [&_a]:underline [&_img]:max-w-full [&_img]:rounded-[6px] [&_table]:max-w-full overflow-x-auto bg-white text-[#111111] rounded-[6px] p-2"
                            dangerouslySetInnerHTML={{
                              __html: DOMPurify.sanitize(msg.body_html, {
                                USE_PROFILES: { html: true }
                              })
                            }}
                          />
                        ) : (
                          <div className="whitespace-pre-wrap break-words">{msg.body_text}</div>
                        )}

                        {msg.attachments && msg.attachments.length > 0 && (
                          <AttachmentList
                            attachments={msg.attachments}
                            dark={isOut}
                            onPreviewImage={setLightboxUrl}
                          />
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={bottomRef} />
            </div>

            {/* Composer */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const f = e.dataTransfer.files?.[0];
                if (f) void handleUploadFile(f);
              }}
              className={`border-t border-[#E7E3DB] px-4 py-3 flex-none relative transition-colors ${
                composerMode === 'internal'
                  ? 'bg-[#FFFDF5]'
                  : dragOver
                    ? 'bg-[#F1EEE9]'
                    : 'bg-white'
              }`}
            >
              {/* Slash Quick Replies Popover */}
              {slashOpen && (
                <div className="absolute bottom-full left-4 mb-1.5 w-[380px] max-h-[240px] overflow-y-auto bg-white border border-[#D3CEC6] rounded-[8px] shadow-[0_8px_24px_rgba(17,17,17,0.1)] p-1.5 z-30">
                  <div className="px-2 py-1 text-[10.5px] font-mono uppercase text-[#999999]">
                    快捷回复模板 {slashQuery ? `· 匹配 "${slashQuery}"` : ''}
                  </div>
                  {filteredQuickReplies.length === 0 ? (
                    <div className="px-2.5 py-3 text-[12px] text-[#999999]">
                      无匹配模板（可在「自动化 → 快捷回复」中添加）
                    </div>
                  ) : (
                    filteredQuickReplies.map((qr) => (
                      <button
                        key={qr.id}
                        type="button"
                        onClick={() => applyQuickReply(qr)}
                        className="w-full px-2.5 py-2 text-left rounded-[6px] hover:bg-[#F1EEE9] cursor-pointer block"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11.5px] font-semibold text-[#111111]">
                            /{qr.shortcut}
                          </span>
                          <span className="text-[12px] text-[#333333] truncate">{qr.title}</span>
                          <span className="ml-auto text-[10.5px] text-[#999999]">{qr.category}</span>
                        </div>
                        <p className="text-[11.5px] text-[#666666] truncate mt-0.5">{qr.body}</p>
                      </button>
                    ))
                  )}
                </div>
              )}

              {/* @Mention Popover (Internal Notes) */}
              {mentionOpen && composerMode === 'internal' && (
                <div className="absolute bottom-full left-4 mb-1.5 w-[260px] max-h-[200px] overflow-y-auto bg-white border border-[#D3CEC6] rounded-[8px] shadow-[0_8px_24px_rgba(17,17,17,0.1)] p-1.5 z-30">
                  <div className="px-2 py-1 text-[10.5px] font-mono uppercase text-[#999999]">
                    @ 提及团队成员
                  </div>
                  {filteredMembers.map((m) => (
                    <button
                      key={m.user_id}
                      type="button"
                      onClick={() => applyMention(m)}
                      className="w-full px-2.5 py-1.5 text-left rounded-[5px] hover:bg-[#F1EEE9] flex items-center gap-2 cursor-pointer"
                    >
                      <span className="w-5 h-5 rounded-full bg-[#E7E3DB] text-[10px] font-semibold grid place-items-center">
                        {initialsOf(m.full_name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[12px] font-medium text-[#111111] truncate">{m.full_name}</div>
                        <div className="text-[10.5px] text-[#999999] truncate">{m.email}</div>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {/* Mode Tabs + CC/BCC Toggle */}
              <div className="flex items-center gap-2 mb-2">
                <div className="inline-flex rounded-[6px] border border-[#E7E3DB] bg-[#FAF9F6] p-0.5 text-[11.5px]">
                  <button
                    type="button"
                    onClick={() => setComposerMode('reply')}
                    className={`px-2.5 py-0.5 rounded-[4px] cursor-pointer ${
                      composerMode === 'reply'
                        ? 'bg-[#111111] text-white font-medium'
                        : 'text-[#666666] hover:text-[#111111]'
                    }`}
                  >
                    回复客户
                  </button>
                  <button
                    type="button"
                    onClick={() => setComposerMode('internal')}
                    className={`px-2.5 py-0.5 rounded-[4px] inline-flex items-center gap-1 cursor-pointer ${
                      composerMode === 'internal'
                        ? 'bg-[#8A6D1D] text-white font-medium'
                        : 'text-[#666666] hover:text-[#111111]'
                    }`}
                  >
                    <Lock size={10} />
                    内部备注
                  </button>
                </div>

                {composerMode === 'reply' && activeConv.channel_type === 'email' && (
                  <button
                    type="button"
                    onClick={() => setShowCcBcc((v) => !v)}
                    className="text-[11.5px] text-[#666666] hover:text-[#111111] cursor-pointer"
                  >
                    {showCcBcc ? '隐藏 CC/BCC' : '+ CC/BCC'}
                  </button>
                )}

                <span className="ml-auto text-[11px] text-[#999999]">
                  {composerMode === 'internal'
                    ? '仅团队内部可见 · 输入 @ 提及成员'
                    : '输入 / 调出快捷回复 · 支持拖拽上传附件'}
                </span>
              </div>

              {showCcBcc && composerMode === 'reply' && activeConv.channel_type === 'email' && (
                <div className="grid grid-cols-2 gap-2 mb-2">
                  <input
                    type="text"
                    value={ccText}
                    onChange={(e) => setCcText(e.target.value)}
                    placeholder="CC（逗号分隔）"
                    className="h-7 px-2.5 rounded-[5px] border border-[#D3CEC6] text-[12px] text-[#111111] focus:outline-none focus:border-[#111111]"
                  />
                  <input
                    type="text"
                    value={bccText}
                    onChange={(e) => setBccText(e.target.value)}
                    placeholder="BCC（逗号分隔）"
                    className="h-7 px-2.5 rounded-[5px] border border-[#D3CEC6] text-[12px] text-[#111111] focus:outline-none focus:border-[#111111]"
                  />
                </div>
              )}

              {pendingAttachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {pendingAttachments.map((att, idx) => (
                    <span
                      key={`${att.storagePath || att.filename}_${idx}`}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[5px] bg-[#FAF9F6] border border-[#D3CEC6] text-[11.5px] text-[#111111]"
                    >
                      <Paperclip size={11} />
                      <span className="max-w-[160px] truncate">{att.filename}</span>
                      <span className="text-[#999999]">{formatBytes(att.size)}</span>
                      <button
                        type="button"
                        onClick={() => setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-[#999999] hover:text-[#C41C1C] cursor-pointer"
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <textarea
                ref={textareaRef}
                rows={3}
                value={replyText}
                onChange={(e) => handleComposerChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSlashOpen(false);
                    setMentionOpen(false);
                  }
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void handleSendReply();
                  }
                }}
                placeholder={
                  composerMode === 'internal'
                    ? '写一条内部协作备注（不会发给客户）...'
                    : `回复 ${activeConv.contact?.display_name || '客户'}（Ctrl+Enter 发送，输入 / 插入快捷模板）...`
                }
                className="w-full px-3 py-2 rounded-[7px] border border-[#D3CEC6] bg-white text-[13px] text-[#111111] placeholder:text-[#999999] resize-none focus:outline-none focus:border-[#111111]"
              />

              <div className="flex items-center justify-between mt-2">
                <div className="flex items-center gap-1">
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleUploadFile(f);
                      e.target.value = '';
                    }}
                  />
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    title="上传图片或文件附件"
                    className="h-7 px-2.5 rounded-[5px] border border-[#E7E3DB] hover:bg-[#F1EEE9] text-[12px] text-[#333333] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Paperclip size={13} />
                    <span>{uploading ? '上传中...' : '附件'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSlashOpen((v) => !v);
                      setSlashQuery('');
                    }}
                    title="快捷回复模板"
                    className="h-7 px-2.5 rounded-[5px] border border-[#E7E3DB] hover:bg-[#F1EEE9] text-[12px] text-[#333333] inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Slash size={12} />
                    <span>模板</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={sending || uploading || (!replyText.trim() && pendingAttachments.length === 0)}
                  onClick={() => void handleSendReply()}
                  className={`h-8 px-4 rounded-[6px] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 ${
                    composerMode === 'internal'
                      ? 'bg-[#8A6D1D] hover:bg-[#6E5614]'
                      : 'bg-[#000000] hover:bg-[#FF5600]'
                  }`}
                >
                  {composerMode === 'internal' ? <Lock size={12} /> : <Send size={12} />}
                  <span>
                    {sending ? '发送中...' : composerMode === 'internal' ? '保存备注' : '发送'}
                  </span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* RIGHT PANE: Borderless Contact CRM, Tags, Tasks & Cross-Channel History */}
      {activeConv && (
        <aside className="w-[276px] flex-none border-l border-[#E7E3DB] bg-[#FAF9F6]/60 overflow-y-auto p-4 space-y-5">
          {/* Contact Identity Header */}
          <div>
            <div className="flex items-center gap-2.5 mb-2.5">
              <div className="w-9 h-9 rounded-full bg-[#E7E3DB] text-[#111111] text-[12px] font-semibold grid place-items-center flex-none">
                {initialsOf(activeConv.contact?.display_name || '?')}
              </div>
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-[#111111] truncate">
                  {activeConv.contact?.display_name || '未知联系人'}
                </div>
                <div className="text-[11px] text-[#666666] truncate">
                  {activeConv.contact?.email || activeConv.contact?.phone || '无邮箱/电话'}
                </div>
              </div>
            </div>

            {/* Linked Channel Identities */}
            {activeConv.contact?.identities && activeConv.contact.identities.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {activeConv.contact.identities.map((idn) => (
                  <span
                    key={idn.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-white border border-[#E7E3DB] text-[11px] text-[#333333] max-w-full"
                  >
                    <ChannelIcon type={idn.channel_type} size={11} />
                    <span className="truncate">{idn.handle}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Tags */}
          <div className="pt-3 border-t border-[#E7E3DB]">
            <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-[#666666] mb-2">
              <Tag size={11} />
              <span>标签</span>
            </div>
            <div className="flex flex-wrap gap-1 mb-2">
              {(activeConv.tags || []).map((t) => (
                <span
                  key={t.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-white border border-[#D3CEC6] text-[11.5px] text-[#111111]"
                >
                  <span>{t.name}</span>
                  <button
                    type="button"
                    onClick={() => void handleToggleConvTag(t.id)}
                    className="text-[#999999] hover:text-[#C41C1C] cursor-pointer"
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}
              {tags
                .filter((t) => !(activeConv.tags || []).some((ct) => ct.id === t.id))
                .map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => void handleToggleConvTag(t.id)}
                    className="px-2 py-0.5 rounded-[5px] border border-dashed border-[#D3CEC6] text-[11px] text-[#666666] hover:border-[#111111] hover:text-[#111111] cursor-pointer"
                  >
                    + {t.name}
                  </button>
                ))}
            </div>
            <div className="flex gap-1">
              <input
                type="text"
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleQuickCreateTag();
                  }
                }}
                placeholder="新建标签回车..."
                className="flex-1 h-7 px-2 rounded-[5px] border border-[#E7E3DB] bg-white text-[11.5px] text-[#111111] focus:outline-none focus:border-[#111111]"
              />
              <button
                type="button"
                onClick={() => void handleQuickCreateTag()}
                className="h-7 px-2 rounded-[5px] border border-[#D3CEC6] bg-white text-[11px] text-[#111111] hover:bg-[#F1EEE9] cursor-pointer"
              >
                添加
              </button>
            </div>
          </div>

          {/* Contact Profile & Custom Fields */}
          <div className="pt-3 border-t border-[#E7E3DB] space-y-2">
            <div className="text-[11px] font-mono uppercase text-[#666666]">客户资料</div>
            <input
              type="email"
              value={emailDraft}
              onChange={(e) => setEmailDraft(e.target.value)}
              placeholder="邮箱"
              className="w-full h-7 px-2.5 rounded-[5px] border border-[#E7E3DB] bg-white text-[12px] text-[#111111] focus:outline-none focus:border-[#111111]"
            />
            <input
              type="text"
              value={companyDraft}
              onChange={(e) => setCompanyDraft(e.target.value)}
              placeholder="公司名称"
              className="w-full h-7 px-2.5 rounded-[5px] border border-[#E7E3DB] bg-white text-[12px] text-[#111111] focus:outline-none focus:border-[#111111]"
            />
            <input
              type="text"
              value={phoneDraft}
              onChange={(e) => setPhoneDraft(e.target.value)}
              placeholder="手机号 / WhatsApp"
              className="w-full h-7 px-2.5 rounded-[5px] border border-[#E7E3DB] bg-white text-[12px] text-[#111111] focus:outline-none focus:border-[#111111]"
            />
            <textarea
              rows={2}
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              placeholder="客户备注..."
              className="w-full px-2.5 py-1.5 rounded-[5px] border border-[#E7E3DB] bg-white text-[12px] text-[#111111] resize-none focus:outline-none focus:border-[#111111]"
            />

            {/* Custom Fields */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[10.5px] text-[#999999]">自定义字段</span>
                <button
                  type="button"
                  onClick={() => setCustomFieldsDraft((prev) => [...prev, { key: '', value: '' }])}
                  className="text-[10.5px] text-[#666666] hover:text-[#111111] cursor-pointer"
                >
                  + 新增字段
                </button>
              </div>
              {customFieldsDraft.map((row, idx) => (
                <div key={idx} className="flex items-center gap-1">
                  <input
                    type="text"
                    value={row.key}
                    onChange={(e) =>
                      setCustomFieldsDraft((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, key: e.target.value } : r))
                      )
                    }
                    placeholder="字段名"
                    className="w-[42%] h-6 px-1.5 rounded-[4px] border border-[#E7E3DB] bg-white text-[11px]"
                  />
                  <input
                    type="text"
                    value={row.value}
                    onChange={(e) =>
                      setCustomFieldsDraft((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, value: e.target.value } : r))
                      )
                    }
                    placeholder="值"
                    className="flex-1 h-6 px-1.5 rounded-[4px] border border-[#E7E3DB] bg-white text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => setCustomFieldsDraft((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-[#999999] hover:text-[#C41C1C] cursor-pointer"
                  >
                    <X size={11} />
                  </button>
                </div>
              ))}
            </div>

            <button
              type="button"
              disabled={savingContact}
              onClick={() => void handleSaveContact()}
              className="w-full h-7 rounded-[5px] bg-[#111111] hover:bg-[#FF5600] text-white text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              {savingContact ? '保存中...' : '保存资料'}
            </button>
          </div>

          {/* Inline Follow-up Tasks */}
          <div className="pt-3 border-t border-[#E7E3DB] space-y-2">
            <div className="text-[11px] font-mono uppercase text-[#666666]">
              跟进待办 ({contactTasks.filter((t) => t.status === 'open').length})
            </div>
            <div className="space-y-1.5">
              {contactTasks.slice(0, 6).map((task) => (
                <div
                  key={task.id}
                  className="flex items-start gap-2 px-2 py-1.5 rounded-[6px] bg-white border border-[#E7E3DB]"
                >
                  <button
                    type="button"
                    onClick={() => void handleToggleTaskDone(task)}
                    className="mt-0.5 text-[#666666] hover:text-[#111111] cursor-pointer flex-none"
                  >
                    {task.status === 'done' ? (
                      <CheckCircle2 size={13} className="text-[#2F6A5E]" />
                    ) : (
                      <Circle size={13} />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-[12px] leading-snug ${
                        task.status === 'done' ? 'line-through text-[#999999]' : 'text-[#111111]'
                      }`}
                    >
                      {task.title}
                    </div>
                    {task.due_at && (
                      <div className="text-[10px] font-mono text-[#999999] mt-0.5">
                        截止 {formatTime(task.due_at)}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
            <form onSubmit={handleAddInlineTask} className="space-y-1.5">
              <input
                type="text"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="新增跟进待办..."
                className="w-full h-7 px-2 rounded-[5px] border border-[#E7E3DB] bg-white text-[11.5px] focus:outline-none focus:border-[#111111]"
              />
              <div className="flex gap-1">
                <input
                  type="datetime-local"
                  value={newTaskDue}
                  onChange={(e) => setNewTaskDue(e.target.value)}
                  className="flex-1 min-w-0 h-7 px-1.5 rounded-[5px] border border-[#E7E3DB] bg-white text-[10.5px] text-[#666666]"
                />
                <button
                  type="submit"
                  disabled={addingTask || !newTaskTitle.trim()}
                  className="h-7 px-2.5 rounded-[5px] border border-[#D3CEC6] bg-white hover:bg-[#F1EEE9] text-[11px] font-medium text-[#111111] cursor-pointer disabled:opacity-40"
                >
                  建待办
                </button>
              </div>
            </form>
          </div>

          {/* Cross-Channel History */}
          {relatedConversations.length > 0 && (
            <div className="pt-3 border-t border-[#E7E3DB] space-y-1.5">
              <div className="text-[11px] font-mono uppercase text-[#666666]">
                该客户跨渠道会话 ({relatedConversations.length})
              </div>
              {relatedConversations.map((rc) => (
                <button
                  key={rc.id}
                  type="button"
                  onClick={() => onSelectConversation(rc.id)}
                  className="w-full p-2 rounded-[6px] bg-white border border-[#E7E3DB] hover:border-[#111111] text-left cursor-pointer block"
                >
                  <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#111111]">
                    <ChannelIcon type={rc.channel_type as ChannelType} size={11} />
                    <span className="truncate flex-1">{rc.subject || rc.channel_type}</span>
                    <span className="font-mono text-[10px] text-[#999999]">
                      {formatTime(rc.last_message_at)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#666666] truncate mt-0.5">
                    {rc.last_message_preview}
                  </p>
                </button>
              ))}
            </div>
          )}
        </aside>
      )}

      {/* Compose New Email Modal */}
      <ComposeEmailModal
        workspaceId={workspaceId}
        emailChannels={emailChannels}
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        onSent={(convId) => {
          onSelectConversation(convId);
          onRefreshCurrent();
        }}
        onToast={onToast}
      />

      {/* Image Lightbox */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-6 cursor-pointer"
        >
          <img
            src={lightboxUrl}
            alt="预览"
            className="max-w-[90vw] max-h-[88vh] rounded-[8px] object-contain"
          />
        </div>
      )}
    </div>
  );
}

function AttachmentList({
  attachments,
  dark,
  onPreviewImage
}: {
  attachments: AttachmentMeta[];
  dark?: boolean;
  onPreviewImage: (url: string) => void;
}) {
  return (
    <div className="mt-2 space-y-1.5">
      {attachments.map((att, idx) => {
        const isImg = att.contentType?.startsWith('image/') && Boolean(att.url);
        const isAudio = att.contentType?.startsWith('audio/') && Boolean(att.url);
        if (isImg && att.url) {
          return (
            <div key={`${att.filename}_${idx}`} className="space-y-1">
              <img
                src={att.url}
                alt={att.filename}
                onClick={() => onPreviewImage(att.url!)}
                className="max-w-[260px] max-h-[220px] rounded-[6px] border border-black/10 object-cover cursor-zoom-in"
              />
            </div>
          );
        }

        if (isAudio && att.url) {
          return (
            <div key={`${att.filename}_${idx}`} className="space-y-1">
              <audio controls src={att.url} className="max-w-[260px] h-9" />
            </div>
          );
        }

        return (
          <div
            key={`${att.filename}_${idx}`}
            className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-[6px] text-[12px] border mr-1.5 ${
              dark
                ? 'bg-white/10 border-white/20 text-white'
                : 'bg-[#FAF9F6] border-[#E7E3DB] text-[#111111]'
            }`}
          >
            <FileText size={13} className="flex-none" />
            <span className="max-w-[180px] truncate">{att.filename}</span>
            {att.size > 0 && (
              <span className={`text-[10.5px] font-mono ${dark ? 'text-white/60' : 'text-[#999999]'}`}>
                {formatBytes(att.size)}
              </span>
            )}
            {att.url && (
              <a
                href={att.url}
                target="_blank"
                rel="noopener noreferrer"
                download={att.filename}
                className={`ml-1 hover:opacity-80 ${dark ? 'text-white' : 'text-[#111111]'}`}
                title="打开 / 下载"
              >
                <Download size={13} />
              </a>
            )}
          </div>
        );
      })}
    </div>
  );
}
