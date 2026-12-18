import { useState } from 'react';
import { Copy, Plus, Trash2, UserPlus } from 'lucide-react';
import type { WorkspaceInviteDTO, WorkspaceMemberDTO } from '@unibox/shared';
import { api } from '../lib/api.ts';

interface Props {
  workspaceId: string;
  workspaceName: string;
  currentUserId: string;
  currentRole: 'owner' | 'admin' | 'agent' | 'member';
  members: WorkspaceMemberDTO[];
  invites: WorkspaceInviteDTO[];
  onRefresh: () => void;
  onToast: (msg: string) => void;
}

const ROLE_LABELS: Record<string, string> = {
  owner: '所有者',
  admin: '管理员',
  agent: '客服专员',
  member: '普通成员'
};

export function TeamView({
  workspaceId,
  workspaceName,
  currentUserId,
  currentRole,
  members,
  invites,
  onRefresh,
  onToast
}: Props) {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'admin' | 'agent' | 'member'>('agent');
  const [creating, setCreating] = useState(false);

  const isAdmin = currentRole === 'owner' || currentRole === 'admin';

  const makeInviteUrl = (token: string) => `${window.location.origin}/?invite=${token}`;

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast('已复制邀请链接');
    } catch {
      onToast('复制失败，请手动复制');
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setCreating(true);
    try {
      const { invite } = await api.createInvite(workspaceId, { email: email.trim(), role });
      setEmail('');
      onRefresh();
      await handleCopy(makeInviteUrl(invite.token));
      onToast('已生成邀请链接并复制到剪贴板');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '生成邀请失败');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
      <div className="px-6 py-4 border-b border-[#E7E3DB] flex-none">
        <h1 className="text-[16px] font-semibold text-[#111111] tracking-tight">团队与权限</h1>
        <p className="text-[12px] text-[#666666] mt-0.5">
          管理「{workspaceName}」成员角色、会话分配池与邀请链接
        </p>
      </div>

      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {/* Invite Bar */}
        {isAdmin && (
          <div className="p-4 rounded-[8px] bg-[#FAF9F6] border border-[#E7E3DB]">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-[#111111] mb-2.5">
              <UserPlus size={14} />
              <span>邀请新成员加入当前租户空间</span>
            </div>
            <form onSubmit={handleInvite} className="flex flex-wrap gap-2">
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="同事邮箱（如 teammate@company.com）"
                className="flex-1 min-w-[220px] h-9 px-3 rounded-[6px] border border-[#D3CEC6] bg-white text-[13px]"
              />
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as 'admin' | 'agent' | 'member')}
                className="h-9 px-3 rounded-[6px] border border-[#D3CEC6] bg-white text-[13px]"
              >
                <option value="agent">客服专员 (Agent)</option>
                <option value="admin">管理员 (Admin)</option>
                <option value="member">普通成员 (Member)</option>
              </select>
              <button
                type="submit"
                disabled={creating}
                className="h-9 px-4 rounded-[6px] bg-[#000000] hover:bg-[#FF5600] text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Plus size={14} />
                {creating ? '生成中...' : '生成邀请链接'}
              </button>
            </form>
            <p className="text-[11.5px] text-[#666666] mt-2">
              同事打开邀请链接并登录/注册后，将自动加入「{workspaceName}」并按所选角色获得权限（有效期 7 天）。
            </p>
          </div>
        )}

        {/* Members Table */}
        <div>
          <div className="text-[11.5px] font-mono uppercase text-[#666666] mb-2">
            空间成员 ({members.length})
          </div>
          <div className="border border-[#E7E3DB] rounded-[8px] divide-y divide-[#F1EEE9] overflow-hidden">
            {members.map((m) => (
              <div key={m.id} className="px-4 py-3 flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-[#F1EEE9] text-[#111111] text-[12px] font-semibold grid place-items-center flex-none">
                  {(m.full_name || m.email).slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-[#111111]">
                    {m.full_name}
                    {m.user_id === currentUserId && (
                      <span className="ml-1.5 text-[11px] text-[#999999]">(我)</span>
                    )}
                  </div>
                  <div className="text-[11.5px] text-[#666666]">{m.email}</div>
                </div>

                {isAdmin && m.role !== 'owner' ? (
                  <select
                    value={m.role}
                    onChange={async (e) => {
                      try {
                        await api.updateMemberRole(
                          workspaceId,
                          m.id,
                          e.target.value as 'admin' | 'agent' | 'member'
                        );
                        onToast('角色已更新');
                        onRefresh();
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : '更新失败');
                      }
                    }}
                    className="h-7 px-2 rounded-[5px] border border-[#D3CEC6] text-[12px] bg-white"
                  >
                    <option value="admin">管理员</option>
                    <option value="agent">客服专员</option>
                    <option value="member">普通成员</option>
                  </select>
                ) : (
                  <span className="px-2 py-0.5 rounded-[5px] bg-[#FAF9F6] border border-[#E7E3DB] text-[11.5px] text-[#333333]">
                    {ROLE_LABELS[m.role] || m.role}
                  </span>
                )}

                {isAdmin && m.role !== 'owner' && m.user_id !== currentUserId && (
                  <button
                    type="button"
                    onClick={async () => {
                      if (!confirm(`确认移出成员 ${m.full_name}？`)) return;
                      try {
                        await api.removeMember(workspaceId, m.id);
                        onToast('已移出成员');
                        onRefresh();
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : '操作失败');
                      }
                    }}
                    className="w-7 h-7 rounded-[5px] grid place-items-center text-[#999999] hover:text-[#C41C1C] hover:bg-[#FDF0F0] cursor-pointer"
                    title="移出成员"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Pending Invites */}
        {isAdmin && (
          <div>
            <div className="text-[11.5px] font-mono uppercase text-[#666666] mb-2">
              待接受邀请 ({invites.length})
            </div>
            {invites.length === 0 ? (
              <div className="text-[12.5px] text-[#999999] py-4">暂无待接受的邀请</div>
            ) : (
              <div className="border border-[#E7E3DB] rounded-[8px] divide-y divide-[#F1EEE9]">
                {invites.map((inv) => (
                  <div key={inv.id} className="px-4 py-3 flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-[#111111]">
                        {inv.email}
                        <span className="ml-2 text-[11px] font-mono text-[#666666]">
                          {ROLE_LABELS[inv.role] || inv.role}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-[#999999] truncate mt-0.5">
                        {makeInviteUrl(inv.token)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopy(makeInviteUrl(inv.token))}
                      className="h-7 px-2.5 rounded-[5px] border border-[#D3CEC6] hover:bg-[#F1EEE9] text-[12px] text-[#111111] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Copy size={12} />
                      复制链接
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await api.deleteInvite(workspaceId, inv.id);
                          onToast('已撤销邀请');
                          onRefresh();
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : '撤销失败');
                        }
                      }}
                      className="w-7 h-7 rounded-[5px] grid place-items-center text-[#999999] hover:text-[#C41C1C] cursor-pointer"
                      title="撤销邀请"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
