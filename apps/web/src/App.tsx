import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type {
  ChannelAccountDTO,
  ConversationDTO,
  MessageDTO,
  RealtimeEvent,
  WorkspaceDTO
} from '@workai/shared';
import { supabase } from './lib/supabase.ts';
import { api, connectWorkspaceWs } from './lib/api.ts';
import { AuthScreen } from './components/AuthScreen.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { InboxView } from './components/InboxView.tsx';
import { ChannelsView } from './components/ChannelsView.tsx';
import { WorkspaceModal } from './components/WorkspaceModal.tsx';
import { WidgetDemoPage } from './components/WidgetDemoPage.tsx';

export default function App() {
  const widgetDemoAccountId = new URLSearchParams(window.location.search).get('widgetDemo');
  if (widgetDemoAccountId) {
    return <WidgetDemoPage accountId={widgetDemoAccountId} />;
  }

  return <AuthenticatedApp />;
}

function AuthenticatedApp() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [workspaces, setWorkspaces] = useState<WorkspaceDTO[]>([]);
  const [activeWsId, setActiveWsId] = useState<string>('');
  const [wsLoaded, setWsLoaded] = useState(false);
  const [newWsModalOpen, setNewWsModalOpen] = useState(false);

  const [activeView, setActiveView] = useState<'inbox' | 'channels'>('inbox');
  const [navCollapsed, setNavCollapsed] = useState(false);

  const [channels, setChannels] = useState<ChannelAccountDTO[]>([]);
  const [conversations, setConversations] = useState<ConversationDTO[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [activeMessages, setActiveMessages] = useState<MessageDTO[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [channelTypeFilter, setChannelTypeFilter] = useState<string>('all');
  const [accountFilter, setAccountFilter] = useState<string>('all');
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
    toastTimer.current = setTimeout(() => setToastMsg(''), 3400);
  }, []);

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

  useEffect(() => {
    if (session) void loadWorkspaces();
  }, [session, loadWorkspaces]);

  const loadWorkspaceData = useCallback(
    async (wsId: string) => {
      if (!wsId) return;
      try {
        const [{ channels: chList }, { conversations: convList }] = await Promise.all([
          api.listChannels(wsId),
          api.listConversations(wsId, {
            accountId: accountFilter,
            channelType: channelTypeFilter,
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
    [accountFilter, channelTypeFilter, searchQuery, showToast]
  );

  useEffect(() => {
    if (activeWsId) void loadWorkspaceData(activeWsId);
  }, [activeWsId, channelTypeFilter, accountFilter, searchQuery, loadWorkspaceData]);

  useEffect(() => {
    if (!activeWsId || !activeConvId) {
      setActiveMessages([]);
      return;
    }
    let cancelled = false;
    setLoadingMessages(true);
    void api
      .getConversationMessages(activeWsId, activeConvId)
      .then(({ conversation, messages }) => {
        if (cancelled) return;
        setActiveMessages(messages);
        setConversations((prev) =>
          prev.map((c) => (c.id === conversation.id ? { ...c, unread_count: 0 } : c))
        );
      })
      .catch((err) => {
        if (!cancelled) showToast(err instanceof Error ? err.message : '加载消息失败');
      })
      .finally(() => {
        if (!cancelled) setLoadingMessages(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeWsId, activeConvId, showToast]);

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
        void loadWorkspaceData(activeWsId);
      } else if (ev.type === 'conversation:updated') {
        void loadWorkspaceData(activeWsId);
      }
    });
    return disconnect;
  }, [session, activeWsId, loadWorkspaceData, loadWorkspaces]);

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
        正在加载 WorkAI Nexus...
      </div>
    );
  }

  if (!session) {
    return <AuthScreen />;
  }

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
        channelCount={channels.length}
        onSelectWorkspace={(wsId) => {
          setActiveWsId(wsId);
          setChannelTypeFilter('all');
          setAccountFilter('all');
          setSearchQuery('');
          setActiveConvId(null);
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
              channels={channels}
              conversations={conversations}
              activeConvId={activeConvId}
              activeMessages={activeMessages}
              loadingMessages={loadingMessages}
              syncingAll={syncingAll || syncingIds.size > 0}
              channelTypeFilter={channelTypeFilter}
              accountFilter={accountFilter}
              searchQuery={searchQuery}
              onSelectConversation={setActiveConvId}
              onChangeChannelTypeFilter={setChannelTypeFilter}
              onChangeAccountFilter={setAccountFilter}
              onChangeSearch={setSearchQuery}
              onSyncAll={handleSyncAll}
              onMessageSent={(convId, msg) => {
                setActiveMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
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
              }}
              onConversationUpdated={(updated) => {
                setConversations((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
              }}
              onGoChannels={() => setActiveView('channels')}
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
