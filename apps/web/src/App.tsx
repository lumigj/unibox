import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type {
  ChannelAccountDTO,
  ConversationDTO,
  MessageDTO,
  QuickReplyDTO,
  RealtimeEvent,
  TagDTO,
  TaskDTO,
  WorkspaceDTO,
  WorkspaceInviteDTO,
  WorkspaceMemberDTO
} from '@unibox/shared';
import { supabase } from './lib/supabase.ts';
import { api, connectWorkspaceWs } from './lib/api.ts';
import { notifyIncoming } from './lib/notifications.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { Sidebar, type NavView } from './components/Sidebar.tsx';
import { InboxView } from './components/InboxView.tsx';
import { ContactsView } from './components/ContactsView.tsx';
import { TasksView } from './components/TasksView.tsx';
import { AutomationView } from './components/AutomationView.tsx';
import { AnalyticsView } from './components/AnalyticsView.tsx';
import { TeamView } from './components/TeamView.tsx';
import { ChannelsView } from './components/ChannelsView.tsx';
import { WorkspaceModal } from './components/WorkspaceModal.tsx';
import { WidgetDemoPage } from './components/WidgetDemoPage.tsx';

export default function App() {
  const params = new URLSearchParams(window.location.search);
  const widgetDemoAccountId = params.get('widgetDemo');
  if (widgetDemoAccountId) {
    return <WidgetDemoPage accountId={widgetDemoAccountId} />;
  }

  return <AuthenticatedApp initialInviteToken={params.get('invite') || ''} />;
}

function AuthenticatedApp({ initialInviteToken }: { initialInviteToken: string }) {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [inviteToken, setInviteToken] = useState(initialInviteToken);
  const [inviteInfo, setInviteInfo] = useState<{
    workspaceName: string;
    role: string;
    email: string;
  } | null>(null);

  const [workspaces, setWorkspaces] = useState<WorkspaceDTO[]>([]);
  const [activeWsId, setActiveWsId] = useState<string>('');
  const [wsLoaded, setWsLoaded] = useState(false);
  const [newWsModalOpen, setNewWsModalOpen] = useState(false);

  const [activeView, setActiveView] = useState<NavView>('inbox');
  const [navCollapsed, setNavCollapsed] = useState(false);

  // Core workspace datasets
  const [channels, setChannels] = useState<ChannelAccountDTO[]>([]);
  const [members, setMembers] = useState<WorkspaceMemberDTO[]>([]);
  const [invites, setInvites] = useState<WorkspaceInviteDTO[]>([]);
  const [tags, setTags] = useState<TagDTO[]>([]);
  const [quickReplies, setQuickReplies] = useState<QuickReplyDTO[]>([]);
  const [openTasksCount, setOpenTasksCount] = useState(0);

  // Inbox datasets
  const [conversations, setConversations] = useState<ConversationDTO[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [activeConvDetail, setActiveConvDetail] = useState<ConversationDTO | null>(null);
  const [activeMessages, setActiveMessages] = useState<MessageDTO[]>([]);
  const [relatedConversations, setRelatedConversations] = useState<
    Array<{
      id: string;
      channel_type: string;
      subject: string;
      status: string;
      last_message_preview: string;
      last_message_at: string;
    }>
  >([]);
  const [contactTasks, setContactTasks] = useState<TaskDTO[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  // Inbox filters
  const [channelTypeFilter, setChannelTypeFilter] = useState<string>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('open');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [syncingIds, setSyncingIds] = useState<Set<string>>(new Set());
  const [syncingAll, setSyncingAll] = useState(false);

  const [toastMsg, setToastMsg] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeConvRef = useRef<string | null>(null);
  activeConvRef.current = activeConvId;

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(''), 3600);
  }, []);

  // Preview invite token before login
  useEffect(() => {
    if (!inviteToken) return;
    void api
      .previewInvite(inviteToken)
      .then((res) => setInviteInfo(res.invite))
      .catch(() => setInviteInfo(null));
  }, [inviteToken]);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (!nextSession) {
        setWorkspaces([]);
        setActiveWsId('');
        setWsLoaded(false);
        setChannels([]);
        setConversations([]);
        setActiveConvId(null);
        setActiveConvDetail(null);
        setActiveMessages([]);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const loadWorkspaces = useCallback(async () => {
    try {
      const { workspaces: list } = await api.listWorkspaces();
      setWorkspaces(list);
      setWsLoaded(true);
      setActiveWsId((prev) => {
        if (prev && list.some((w) => w.id === prev)) return prev;
        return list[0]?.id || '';
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '加载工作空间失败');
      setWsLoaded(true);
    }
  }, [showToast]);

  // Accept invite automatically after login
  useEffect(() => {
    if (!session || !inviteToken) return;
    const tok = inviteToken;
    setInviteToken('');
    window.history.replaceState({}, '', window.location.pathname);
    void api
      .acceptInvite(tok)
      .then(async (res) => {
        showToast('已接受邀请并加入工作空间');
        await loadWorkspaces();
        if (res.workspaceId) setActiveWsId(res.workspaceId);
      })
      .catch((err) => {
        showToast(err instanceof Error ? err.message : '接受邀请失败');
      });
  }, [session, inviteToken, loadWorkspaces, showToast]);

  useEffect(() => {
    if (session) void loadWorkspaces();
  }, [session, loadWorkspaces]);

  const loadAuxData = useCallback(async (wsId: string) => {
    if (!wsId) return;
    try {
      const [teamRes, tagsRes, qrRes, tasksRes] = await Promise.all([
        api.getTeam(wsId),
        api.listTags(wsId),
        api.listQuickReplies(wsId),
        api.listTasks(wsId, { status: 'open' })
      ]);
      setMembers(teamRes.members);
      setInvites(teamRes.invites);
      setTags(tagsRes.tags);
      setQuickReplies(qrRes.quickReplies);
      setOpenTasksCount(tasksRes.tasks.length);
    } catch {
      // non-fatal
    }
  }, []);

  const loadWorkspaceData = useCallback(
    async (wsId: string) => {
      if (!wsId) return;
      try {
        const [{ channels: chList }, { conversations: convList }] = await Promise.all([
          api.listChannels(wsId),
          api.listConversations(wsId, {
            accountId: accountFilter,
            channelType: channelTypeFilter,
            status: statusFilter,
            assignee: assigneeFilter,
            tagId: tagFilter,
            q: searchQuery
          })
        ]);
        setChannels(chList);
        setConversations(convList);
        setActiveConvId((prev) => {
          if (prev && convList.some((c) => c.id === prev)) return prev;
          return convList[0]?.id || null;
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '加载空间数据失败');
      }
    },
    [accountFilter, channelTypeFilter, statusFilter, assigneeFilter, tagFilter, searchQuery, showToast]
  );

  const loadConversationDetail = useCallback(
    async (wsId: string, convId: string) => {
      setLoadingMessages(true);
      try {
        const res = await api.getConversationMessages(wsId, convId);
        setActiveConvDetail(res.conversation);
        setActiveMessages(res.messages);
        setRelatedConversations(res.relatedConversations || []);
        setContactTasks(res.tasks || []);
        setConversations((prev) =>
          prev.map((c) => (c.id === res.conversation.id ? { ...c, unread_count: 0 } : c))
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : '加载消息失败');
      } finally {
        setLoadingMessages(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (activeWsId) {
      void loadAuxData(activeWsId);
    }
  }, [activeWsId, loadAuxData]);

  useEffect(() => {
    if (activeWsId) void loadWorkspaceData(activeWsId);
  }, [
    activeWsId,
    channelTypeFilter,
    accountFilter,
    statusFilter,
    assigneeFilter,
    tagFilter,
    searchQuery,
    loadWorkspaceData
  ]);

  useEffect(() => {
    if (!activeWsId || !activeConvId) {
      setActiveMessages([]);
      setActiveConvDetail(null);
      setRelatedConversations([]);
      setContactTasks([]);
      return;
    }
    void loadConversationDetail(activeWsId, activeConvId);
  }, [activeWsId, activeConvId, loadConversationDetail]);

  useEffect(() => {
    if (!session || !activeWsId) return;
    const disconnect = connectWorkspaceWs(activeWsId, (ev: RealtimeEvent) => {
      if (ev.workspaceId !== activeWsId) return;

      if (ev.type === 'sync:started') {
        setSyncingIds((prev) => new Set(prev).add(ev.accountId));
      } else if (ev.type === 'sync:completed' || ev.type === 'sync:error') {
        setSyncingIds((prev) => {
          const next = new Set(prev);
          next.delete(ev.accountId);
          return next;
        });
        void loadWorkspaceData(activeWsId);
        void loadWorkspaces();
      } else if (ev.type === 'message:created') {
        if (ev.conversationId === activeConvRef.current) {
          setActiveMessages((prev) =>
            prev.some((m) => m.id === ev.message.id) ? prev : [...prev, ev.message]
          );
        }
        if (ev.message.direction === 'inbound' && !ev.message.is_internal) {
          notifyIncoming(
            `新消息 · ${ev.message.sender_name || '客户'}`,
            ev.message.body_text
          );
        }
        void loadWorkspaceData(activeWsId);
      } else if (ev.type === 'conversation:updated') {
        void loadWorkspaceData(activeWsId);
        if (ev.conversationId === activeConvRef.current) {
          void loadConversationDetail(activeWsId, ev.conversationId);
        }
      } else if (ev.type === 'task:updated') {
        void loadAuxData(activeWsId);
        if (activeConvRef.current) {
          void loadConversationDetail(activeWsId, activeConvRef.current);
        }
      } else if (ev.type === 'sla:breached') {
        notifyIncoming('Unibox SLA 超时提醒', '有客户会话已超过首次响应时限，请尽快回复');
        showToast('有会话已超过 SLA 首次响应时限');
        void loadWorkspaceData(activeWsId);
      }
    });
    return disconnect;
  }, [session, activeWsId, loadWorkspaceData, loadWorkspaces, loadAuxData, loadConversationDetail, showToast]);

  const handleSyncAll = async () => {
    if (!activeWsId || channels.length === 0) return;
    setSyncingAll(true);
    try {
      let totalNew = 0;
      for (const ch of channels) {
        if (ch.status === 'paused') continue;
        if (ch.channel_type !== 'email' && ch.channel_type !== 'telegram') continue;
        const res = await api.syncChannel(activeWsId, ch.id);
        totalNew += res.newMessages;
      }
      await loadWorkspaceData(activeWsId);
      await loadWorkspaces();
      showToast(totalNew > 0 ? `同步完成，新增 ${totalNew} 条消息` : '全部渠道已是最新');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '同步失败');
    } finally {
      setSyncingAll(false);
    }
  };

  if (!authReady) {
    return (
      <div className="h-full flex items-center justify-center bg-[#FAF9F6] text-[13px] text-[#666666]">
        正在加载 Unibox...
      </div>
    );
  }

  if (!session) {
    return (
      <div className="h-full flex flex-col bg-[#FAF9F6]">
        {inviteInfo && (
          <div className="px-4 py-2.5 bg-[#111111] text-white text-[12.5px] text-center">
            你受邀以 <b>{inviteInfo.role}</b> 身份加入工作空间 <b>「{inviteInfo.workspaceName}」</b>，登录或注册后将自动加入。
          </div>
        )}
        <div className="flex-1 min-h-0">
          <AuthScreen />
        </div>
      </div>
    );
  }

  const userId = session.user.id;
  const userEmail = session.user.email || '';
  const userName =
    (typeof session.user.user_metadata?.full_name === 'string' &&
      session.user.user_metadata.full_name.trim()) ||
    userEmail.split('@')[0] ||
    'User';
  const activeWorkspace = workspaces.find((w) => w.id === activeWsId) || null;
  const totalUnread = conversations.reduce((acc, c) => acc + Number(c.unread_count || 0), 0);
  const needsFirstWorkspace = wsLoaded && workspaces.length === 0;

  return (
    <div className="h-full flex bg-[#FAF9F6] overflow-hidden relative">
      <Sidebar
        workspaces={workspaces}
        activeWorkspace={activeWorkspace}
        activeView={activeView}
        collapsed={navCollapsed}
        userEmail={userEmail}
        userName={userName}
        totalUnread={totalUnread}
        openTasksCount={openTasksCount}
        channelCount={channels.length}
        onSelectWorkspace={(wsId) => {
          setActiveWsId(wsId);
          setChannelTypeFilter('all');
          setAccountFilter('all');
          setStatusFilter('open');
          setAssigneeFilter('all');
          setTagFilter('all');
          setSearchQuery('');
          setActiveConvId(null);
          setActiveConvDetail(null);
          setActiveMessages([]);
        }}
        onOpenNewWorkspace={() => setNewWsModalOpen(true)}
        onSelectView={setActiveView}
        onToggleCollapse={() => setNavCollapsed((v) => !v)}
        onSignOut={() => void supabase.auth.signOut()}
      />

      <main className="flex-1 min-w-0 min-h-0 flex p-2 pl-0">
        {activeWorkspace ? (
          activeView === 'inbox' ? (
            <InboxView
              workspaceId={activeWorkspace.id}
              workspaceName={activeWorkspace.name}
              currentUserId={userId}
              currentUserName={userName}
              channels={channels}
              members={members}
              tags={tags}
              quickReplies={quickReplies}
              conversations={conversations}
              activeConvId={activeConvId}
              activeConvDetail={activeConvDetail}
              activeMessages={activeMessages}
              relatedConversations={relatedConversations}
              contactTasks={contactTasks}
              loadingMessages={loadingMessages}
              syncingAll={syncingAll || syncingIds.size > 0}
              channelTypeFilter={channelTypeFilter}
              accountFilter={accountFilter}
              statusFilter={statusFilter}
              assigneeFilter={assigneeFilter}
              tagFilter={tagFilter}
              searchQuery={searchQuery}
              onSelectConversation={setActiveConvId}
              onChangeChannelTypeFilter={setChannelTypeFilter}
              onChangeAccountFilter={setAccountFilter}
              onChangeStatusFilter={setStatusFilter}
              onChangeAssigneeFilter={setAssigneeFilter}
              onChangeTagFilter={setTagFilter}
              onChangeSearch={setSearchQuery}
              onSyncAll={handleSyncAll}
              onMessageSent={(convId, msg) => {
                setActiveMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
                if (!msg.is_internal) {
                  setConversations((prev) =>
                    prev
                      .map((c) =>
                        c.id === convId
                          ? {
                              ...c,
                              last_message_preview: msg.body_text.slice(0, 160),
                              last_message_at: msg.sent_at
                            }
                          : c
                      )
                      .sort(
                        (a, b) =>
                          new Date(b.last_message_at).getTime() - new Date(a.last_message_at).getTime()
                      )
                  );
                }
              }}
              onConversationUpdated={(updated) => {
                setActiveConvDetail(updated);
                setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
              }}
              onRefreshCurrent={() => {
                void loadWorkspaceData(activeWorkspace.id);
                if (activeConvId) void loadConversationDetail(activeWorkspace.id, activeConvId);
                void loadAuxData(activeWorkspace.id);
              }}
              onRefreshTags={() => void loadAuxData(activeWorkspace.id)}
              onGoChannels={() => setActiveView('channels')}
              onToast={showToast}
            />
          ) : activeView === 'contacts' ? (
            <ContactsView
              workspaceId={activeWorkspace.id}
              tags={tags}
              onRefreshTags={() => void loadAuxData(activeWorkspace.id)}
              onToast={showToast}
            />
          ) : activeView === 'tasks' ? (
            <TasksView
              workspaceId={activeWorkspace.id}
              currentUserId={userId}
              members={members}
              onJumpConversation={(convId) => {
                setStatusFilter('all');
                setActiveConvId(convId);
                setActiveView('inbox');
              }}
              onToast={showToast}
            />
          ) : activeView === 'automation' ? (
            <AutomationView
              workspaceId={activeWorkspace.id}
              channels={channels}
              members={members}
              quickReplies={quickReplies}
              onRefreshQuickReplies={() => void loadAuxData(activeWorkspace.id)}
              onToast={showToast}
            />
          ) : activeView === 'analytics' ? (
            <AnalyticsView workspaceId={activeWorkspace.id} onToast={showToast} />
          ) : activeView === 'team' ? (
            <TeamView
              workspaceId={activeWorkspace.id}
              workspaceName={activeWorkspace.name}
              currentUserId={userId}
              currentRole={activeWorkspace.role}
              members={members}
              invites={invites}
              onRefresh={() => void loadAuxData(activeWorkspace.id)}
              onToast={showToast}
            />
          ) : (
            <ChannelsView
              workspaceId={activeWorkspace.id}
              workspaceName={activeWorkspace.name}
              channels={channels}
              syncingIds={syncingIds}
              onRefresh={async () => {
                await loadWorkspaceData(activeWorkspace.id);
                await loadWorkspaces();
              }}
              onToast={showToast}
              onGoInbox={() => setActiveView('inbox')}
            />
          )
        ) : (
          <div className="flex-1 bg-white border border-[#D3CEC6] rounded-[10px] flex items-center justify-center text-[13px] text-[#666666]">
            {wsLoaded ? '请先创建一个租户工作空间' : '正在加载工作空间...'}
          </div>
        )}
      </main>

      <WorkspaceModal
        open={newWsModalOpen || needsFirstWorkspace}
        mandatory={needsFirstWorkspace}
        onClose={() => setNewWsModalOpen(false)}
        onCreated={(ws) => {
          setWorkspaces((prev) => [...prev, ws]);
          setActiveWsId(ws.id);
          setNewWsModalOpen(false);
          setActiveView('channels');
          showToast(`已创建租户空间：${ws.name}`);
        }}
      />

      {toastMsg && (
        <div className="fixed top-3.5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#111111] text-white text-[12.5px] font-medium shadow-md">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
