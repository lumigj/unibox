import { useCallback, useEffect, useState } from 'react';
import { ArrowUpRight, CheckCircle2, Circle, Plus, Trash2 } from 'lucide-react';
import type { ConversationPriority, TaskDTO, WorkspaceMemberDTO } from '@unibox/shared';
import { api } from '../lib/api.ts';

interface Props {
  workspaceId: string;
  currentUserId: string;
  members: WorkspaceMemberDTO[];
  onJumpConversation: (convId: string) => void;
  onToast: (msg: string) => void;
}

const PRIO_LABEL: Record<ConversationPriority, string> = {
  low: '低',
  normal: '普通',
  high: '高',
  urgent: '紧急'
};

export function TasksView({
  workspaceId,
  currentUserId,
  members,
  onJumpConversation,
  onToast
}: Props) {
  const [tasks, setTasks] = useState<TaskDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'open' | 'done' | 'all'>('open');
  const [assigneeFilter, setAssigneeFilter] = useState<'all' | 'me' | 'unassigned'>('all');

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState<ConversationPriority>('normal');
  const [assigneeId, setAssigneeId] = useState(currentUserId);
  const [dueAt, setDueAt] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { tasks: list } = await api.listTasks(workspaceId, {
        status: statusFilter,
        assignee: assigneeFilter
      });
      setTasks(list);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载待办失败');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, statusFilter, assigneeFilter, onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    try {
      await api.createTask(workspaceId, {
        title: title.trim(),
        description: description.trim(),
        priority,
        assignee_id: assigneeId || null,
        due_at: dueAt ? new Date(dueAt).toISOString() : null
      });
      setTitle('');
      setDescription('');
      setDueAt('');
      onToast('已创建待办任务');
      void load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '创建失败');
    } finally {
      setCreating(false);
    }
  };

  const handleToggle = async (t: TaskDTO) => {
    try {
      await api.updateTask(workspaceId, t.id, { status: t.status === 'done' ? 'open' : 'done' });
      void load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新失败');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteTask(workspaceId, id);
      onToast('已删除待办');
      void load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '删除失败');
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
      <div className="px-6 py-4 border-b border-[#E7E3DB] flex flex-wrap items-center gap-3 flex-none">
        <div>
          <h1 className="text-[16px] font-semibold text-[#111111] tracking-tight">跟进待办</h1>
          <p className="text-[12px] text-[#666666] mt-0.5">
            集中跟踪客户回访、报价跟进与自动化规则派发的任务
          </p>
        </div>
        <div className="flex-1" />
        <div className="inline-flex bg-[#FAF9F6] border border-[#E7E3DB] rounded-[6px] p-0.5 text-[12px]">
          {(
            [
              { id: 'all', label: '全部成员' },
              { id: 'me', label: '指派给我' },
              { id: 'unassigned', label: '未指派' }
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setAssigneeFilter(f.id)}
              className={`px-2.5 py-1 rounded-[4px] cursor-pointer ${
                assigneeFilter === f.id ? 'bg-[#111111] text-white font-medium' : 'text-[#666666]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'open' | 'done' | 'all')}
          className="h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px]"
        >
          <option value="open">待完成</option>
          <option value="done">已完成</option>
          <option value="all">全部状态</option>
        </select>
      </div>

      {/* Quick Create Bar */}
      <form
        onSubmit={handleCreate}
        className="px-6 py-3.5 border-b border-[#E7E3DB] bg-[#FAF9F6] flex flex-wrap items-center gap-2 flex-none"
      >
        <input
          type="text"
          required
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="输入待办事项标题（如：下午 4 点前回访报价）..."
          className="flex-1 min-w-[220px] h-8 px-3 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px] focus:outline-none focus:border-[#111111]"
        />
        <select
          value={assigneeId}
          onChange={(e) => setAssigneeId(e.target.value)}
          className="h-8 px-2 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px]"
        >
          <option value="">不指定负责人</option>
          {members.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {m.full_name}
            </option>
          ))}
        </select>
        <select
          value={priority}
          onChange={(e) => setPriority(e.target.value as ConversationPriority)}
          className="h-8 px-2 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px]"
        >
          <option value="low">低优</option>
          <option value="normal">普通</option>
          <option value="high">高优</option>
          <option value="urgent">紧急</option>
        </select>
        <input
          type="datetime-local"
          value={dueAt}
          onChange={(e) => setDueAt(e.target.value)}
          className="h-8 px-2 rounded-[6px] border border-[#D3CEC6] bg-white text-[11.5px] text-[#333333]"
        />
        <button
          type="submit"
          disabled={creating}
          className="h-8 px-3.5 rounded-[6px] bg-[#000000] hover:bg-[#FF5600] text-white text-[12.5px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
        >
          <Plus size={13} />
          新增待办
        </button>
      </form>

      {/* Task List */}
      <div className="flex-1 overflow-y-auto divide-y divide-[#F1EEE9]">
        {loading ? (
          <div className="p-10 text-center text-[13px] text-[#999999]">正在加载待办...</div>
        ) : tasks.length === 0 ? (
          <div className="p-10 text-center text-[13px] text-[#999999]">当前筛选下暂无待办</div>
        ) : (
          tasks.map((t) => {
            const overdue =
              t.status === 'open' && Boolean(t.due_at) && new Date(t.due_at!).getTime() < Date.now();
            return (
              <div key={t.id} className="px-6 py-3.5 flex items-start gap-3 hover:bg-[#FAF9F6]/70">
                <button
                  type="button"
                  onClick={() => void handleToggle(t)}
                  className="mt-0.5 text-[#666666] hover:text-[#111111] cursor-pointer flex-none"
                >
                  {t.status === 'done' ? (
                    <CheckCircle2 size={16} className="text-[#2F6A5E]" />
                  ) : (
                    <Circle size={16} />
                  )}
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={`text-[13.5px] font-medium ${
                        t.status === 'done' ? 'line-through text-[#999999]' : 'text-[#111111]'
                      }`}
                    >
                      {t.title}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-[4px] text-[10.5px] font-mono ${
                        t.priority === 'urgent'
                          ? 'bg-[#FDF0F0] text-[#C41C1C]'
                          : t.priority === 'high'
                            ? 'bg-[#FFF3EC] text-[#FF5600]'
                            : 'bg-[#F1EEE9] text-[#666666]'
                      }`}
                    >
                      {PRIO_LABEL[t.priority]}
                    </span>
                    {overdue && (
                      <span className="px-1.5 py-0.5 rounded-[4px] bg-[#FDF0F0] text-[#C41C1C] text-[10.5px] font-medium">
                        已逾期
                      </span>
                    )}
                  </div>
                  {t.description && (
                    <p className="text-[12px] text-[#666666] mt-0.5">{t.description}</p>
                  )}
                  <div className="flex items-center gap-3 mt-1 text-[11.5px] text-[#666666]">
                    <span>负责人：{t.assignee?.full_name || '未指派'}</span>
                    {t.contact && <span>客户：{t.contact.display_name}</span>}
                    {t.due_at && (
                      <span className={overdue ? 'text-[#C41C1C] font-mono' : 'font-mono'}>
                        截止：{new Date(t.due_at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-none">
                  {t.conversation_id && (
                    <button
                      type="button"
                      onClick={() => onJumpConversation(t.conversation_id!)}
                      className="h-7 px-2.5 rounded-[5px] border border-[#D3CEC6] text-[11.5px] text-[#111111] hover:bg-[#F1EEE9] inline-flex items-center gap-1 cursor-pointer"
                    >
                      <span>查看会话</span>
                      <ArrowUpRight size={12} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDelete(t.id)}
                    className="w-7 h-7 rounded-[5px] grid place-items-center text-[#999999] hover:text-[#C41C1C] hover:bg-[#FDF0F0] cursor-pointer"
                    title="删除待办"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
