import { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  CheckSquare,
  ChevronDown,
  Contact,
  Inbox,
  LogOut,
  Mail,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Users,
  Workflow
} from 'lucide-react';
import type { WorkspaceDTO } from '@unibox/shared';

export type NavView =
  | 'inbox'
  | 'contacts'
  | 'tasks'
  | 'automation'
  | 'analytics'
  | 'team'
  | 'channels';

interface Props {
  workspaces: WorkspaceDTO[];
  activeWorkspace: WorkspaceDTO | null;
  activeView: NavView;
  collapsed: boolean;
  userEmail: string;
  userName: string;
  totalUnread: number;
  openTasksCount: number;
  channelCount: number;
  onSelectWorkspace: (wsId: string) => void;
  onOpenNewWorkspace: () => void;
  onSelectView: (view: NavView) => void;
  onToggleCollapse: () => void;
  onSignOut: () => void;
}

export function Sidebar({
  workspaces,
  activeWorkspace,
  activeView,
  collapsed,
  userEmail,
  userName,
  totalUnread,
  openTasksCount,
  channelCount,
  onSelectWorkspace,
  onOpenNewWorkspace,
  onSelectView,
  onToggleCollapse,
  onSignOut
}: Props) {
  const [wsOpen, setWsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setWsOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const initials = (userName || userEmail || 'U')
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() || '')
    .join('')
    .slice(0, 2);

  const navItems: Array<{
    id: NavView;
    label: string;
    icon: typeof Inbox;
    badge?: number;
  }> = [
    { id: 'inbox', label: '收件箱', icon: Inbox, badge: totalUnread || undefined },
    { id: 'contacts', label: '联系人', icon: Contact },
    { id: 'tasks', label: '跟进待办', icon: CheckSquare, badge: openTasksCount || undefined },
    { id: 'automation', label: '自动化', icon: Workflow },
    { id: 'analytics', label: '数据看板', icon: BarChart3 },
    { id: 'team', label: '团队', icon: Users },
    { id: 'channels', label: '渠道账号', icon: Mail, badge: channelCount || undefined }
  ];

  return (
    <aside
      className={`flex-none bg-[#FAF9F6] flex flex-col select-none transition-[width] duration-150 ${
        collapsed ? 'w-[58px] px-2 py-2.5' : 'w-[216px] px-2.5 py-2.5'
      }`}
    >
      {/* Workspace Switcher + Collapse Toggle */}
      <div
        className={`flex items-center gap-1 mb-3 relative ${collapsed ? 'flex-col gap-1.5' : ''}`}
        ref={menuRef}
      >
        <div className="relative flex-1 min-w-0">
          <button
            type="button"
            onClick={() => setWsOpen((v) => !v)}
            title={activeWorkspace?.name || '切换租户空间'}
            className={`w-full h-[34px] flex items-center gap-2 rounded-[7px] hover:bg-[#F1EEE9] text-[#111111] transition-colors cursor-pointer ${
              collapsed ? 'justify-center px-0 w-9' : 'px-2 text-left'
            }`}
          >
            <span
              className="w-2 h-2 rounded-full flex-none"
              style={{ background: activeWorkspace?.accent_color || '#111111' }}
            />
            {!collapsed && (
              <>
                <span className="flex-1 min-w-0 truncate text-[13px] font-semibold tracking-tight">
                  {activeWorkspace?.name || '选择空间'}
                </span>
                <ChevronDown size={13} className="text-[#666666] flex-none" />
              </>
            )}
          </button>

          {wsOpen && (
            <div className="absolute top-[40px] left-0 w-[264px] bg-white border border-[#D3CEC6] rounded-[8px] shadow-[0_8px_24px_rgba(17,17,17,0.08)] p-1.5 z-50">
              <div className="px-2.5 py-1 text-[11px] font-medium text-[#999999]">
                租户工作空间 ({workspaces.length})
              </div>
              <div className="max-h-[260px] overflow-y-auto space-y-0.5">
                {workspaces.map((w) => {
                  const active = w.id === activeWorkspace?.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => {
                        onSelectWorkspace(w.id);
                        setWsOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-[6px] text-left transition-colors cursor-pointer ${
                        active ? 'bg-[#F1EEE9] text-[#111111]' : 'text-[#333333] hover:bg-[#FAF9F6]'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full flex-none"
                        style={{ background: w.accent_color || '#111111' }}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="text-[12.5px] font-medium truncate">{w.name}</div>
                        <div className="text-[11px] text-[#666666] truncate">
                          {w.channel_count ?? 0} 个渠道账号
                          {w.tagline ? ` · ${w.tagline}` : ''}
                        </div>
                      </div>
                      {active && <Check size={13} className="text-[#111111] flex-none" />}
                    </button>
                  );
                })}
              </div>
              <div className="h-px bg-[#E7E3DB] my-1.5" />
              <button
                type="button"
                onClick={() => {
                  setWsOpen(false);
                  onOpenNewWorkspace();
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[6px] text-[12.5px] font-medium text-[#111111] hover:bg-[#F1EEE9] cursor-pointer"
              >
                <Plus size={14} />
                <span>新建租户空间</span>
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          title={collapsed ? '展开侧栏' : '收起侧栏'}
          className="w-7 h-7 rounded-[6px] grid place-items-center text-[#999999] hover:text-[#111111] hover:bg-[#F1EEE9] flex-none cursor-pointer"
        >
          {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </button>
      </div>

      {/* Primary Nav */}
      <nav className="flex-1 flex flex-col gap-0.5 min-h-0">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              title={item.label}
              className={`w-full h-[34px] flex items-center gap-2.5 rounded-[6px] text-[13px] transition-colors cursor-pointer ${
                collapsed ? 'justify-center px-0' : 'px-2.5'
              } ${
                active
                  ? 'bg-[#F1EEE9] text-[#111111] font-semibold'
                  : 'text-[#333333] hover:bg-[#F1EEE9] hover:text-[#111111]'
              }`}
            >
              <Icon size={15} className={active ? 'text-[#111111]' : 'text-[#666666]'} />
              {!collapsed && (
                <>
                  <span className="flex-1 text-left truncate">{item.label}</span>
                  {item.badge !== undefined && item.badge > 0 && (
                    <span className="font-mono text-[11px] text-[#666666] tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </>
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom User & Sign Out */}
      <div className="pt-2.5 mt-2 border-t border-[#E7E3DB] flex items-center gap-1.5">
        <div
          className={`flex items-center gap-2 flex-1 min-w-0 ${collapsed ? 'justify-center' : 'px-1'}`}
          title={`${userName} (${userEmail})`}
        >
          <span className="w-6 h-6 rounded-full bg-[#E7E3DB] text-[#111111] text-[10px] font-semibold grid place-items-center flex-none">
            {initials}
          </span>
          {!collapsed && (
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-medium text-[#111111] truncate">{userName}</div>
              <div className="text-[10.5px] text-[#666666] truncate">{userEmail}</div>
            </div>
          )}
        </div>
        {!collapsed && (
          <button
            type="button"
            onClick={onSignOut}
            title="退出登录"
            className="w-7 h-7 rounded-[6px] grid place-items-center text-[#666666] hover:text-[#C41C1C] hover:bg-[#FDF0F0] flex-none cursor-pointer"
          >
            <LogOut size={14} />
          </button>
        )}
      </div>
    </aside>
  );
}
