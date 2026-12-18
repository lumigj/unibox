import { useCallback, useEffect, useState } from 'react';
import { Download, GitMerge, Plus, Search, Tag, Trash2, X } from 'lucide-react';
import type { ContactDTO, TagDTO } from '@unibox/shared';
import { api, downloadAuthenticatedCsv } from '../lib/api.ts';
import { ChannelIcon } from './ChannelIcon.tsx';

interface Props {
  workspaceId: string;
  tags: TagDTO[];
  onRefreshTags: () => void;
  onToast: (msg: string) => void;
}

export function ContactsView({ workspaceId, tags, onRefreshTags, onToast }: Props) {
  const [contacts, setContacts] = useState<ContactDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [tagFilter, setTagFilter] = useState('all');
  const [channelFilter, setChannelFilter] = useState('all');

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newNotes, setNewNotes] = useState('');

  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeSource, setMergeSource] = useState('');
  const [mergeTarget, setMergeTarget] = useState('');
  const [merging, setMerging] = useState(false);

  const [tagInput, setTagInput] = useState('');
  const [editing, setEditing] = useState<ContactDTO | null>(null);
  const [editCompany, setEditCompany] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editNotes, setEditNotes] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { contacts: list } = await api.listContacts(workspaceId, {
        q,
        tagId: tagFilter,
        channelType: channelFilter
      });
      setContacts(list);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载联系人失败');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, q, tagFilter, channelFilter, onToast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createContact(workspaceId, {
        display_name: newName.trim(),
        email: newEmail.trim() || null,
        phone: newPhone.trim() || null,
        company: newCompany.trim(),
        notes: newNotes
      });
      setCreateOpen(false);
      setNewName('');
      setNewEmail('');
      setNewPhone('');
      setNewCompany('');
      setNewNotes('');
      onToast('联系人已创建');
      void load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '创建失败');
    }
  };

  const handleMerge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mergeSource || !mergeTarget || mergeSource === mergeTarget) {
      onToast('请选择两个不同的联系人');
      return;
    }
    setMerging(true);
    try {
      await api.mergeContacts(workspaceId, mergeSource, mergeTarget);
      onToast('联系人合并完成，跨渠道身份与历史会话已统一');
      setMergeOpen(false);
      setMergeSource('');
      setMergeTarget('');
      void load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '合并失败');
    } finally {
      setMerging(false);
    }
  };

  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tagInput.trim()) return;
    try {
      await api.createTag(workspaceId, { name: tagInput.trim() });
      setTagInput('');
      onRefreshTags();
      onToast('标签已创建');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '创建标签失败');
    }
  };

  const handleToggleContactTag = async (contact: ContactDTO, tagId: string) => {
    const has = (contact.tags || []).some((t) => t.id === tagId);
    try {
      if (has) {
        await api.removeContactTag(workspaceId, contact.id, tagId);
      } else {
        await api.addContactTag(workspaceId, contact.id, tagId);
      }
      void load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作失败');
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    try {
      await api.updateContact(workspaceId, editing.id, {
        email: editEmail.trim() || null,
        phone: editPhone.trim() || null,
        company: editCompany.trim(),
        notes: editNotes
      });
      setEditing(null);
      onToast('联系人已更新');
      void load();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '更新失败');
    }
  };

  const handleExportCsv = async () => {
    try {
      await downloadAuthenticatedCsv(
        `/api/workspaces/${workspaceId}/contacts/export.csv`,
        'unibox-contacts.csv'
      );
      onToast('已导出联系人 CSV');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '导出失败');
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
      {/* Header */}
      <div className="px-6 py-4 border-b border-[#E7E3DB] flex flex-wrap items-center gap-3 flex-none">
        <div>
          <h1 className="text-[16px] font-semibold text-[#111111] tracking-tight">联系人 CRM</h1>
          <p className="text-[12px] text-[#666666] mt-0.5">
            管理跨渠道客户档案、标签分类、合并重复身份及 CSV 导出
          </p>
        </div>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => void handleExportCsv()}
          className="h-8 px-3 rounded-[6px] border border-[#D3CEC6] text-[12.5px] text-[#111111] hover:bg-[#F1EEE9] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Download size={13} />
          导出 CSV
        </button>
        <button
          type="button"
          onClick={() => setMergeOpen(true)}
          disabled={contacts.length < 2}
          className="h-8 px-3 rounded-[6px] border border-[#D3CEC6] text-[12.5px] text-[#111111] hover:bg-[#F1EEE9] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
        >
          <GitMerge size={13} />
          合并重复联系人
        </button>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="h-8 px-3.5 rounded-[6px] bg-[#000000] hover:bg-[#FF5600] text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Plus size={13} />
          新建联系人
        </button>
      </div>

      {/* Filters & Tag Manager Strip */}
      <div className="px-6 py-3 border-b border-[#E7E3DB] bg-[#FAF9F6] flex flex-wrap items-center gap-2.5 flex-none">
        <div className="relative w-[240px]">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#999999]" />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="搜索姓名、邮箱、公司、渠道 ID..."
            className="w-full h-8 pl-8 pr-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px] text-[#111111] focus:outline-none focus:border-[#111111]"
          />
        </div>

        <select
          value={channelFilter}
          onChange={(e) => setChannelFilter(e.target.value)}
          className="h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px] text-[#111111]"
        >
          <option value="all">全部渠道</option>
          <option value="telegram">Telegram</option>
          <option value="email">Email</option>
          <option value="webchat">WebChat</option>
          <option value="whatsapp">WhatsApp</option>
          <option value="messenger">Messenger</option>
          <option value="instagram">Instagram</option>
          <option value="line">LINE</option>
        </select>

        <select
          value={tagFilter}
          onChange={(e) => setTagFilter(e.target.value)}
          className="h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12.5px] text-[#111111]"
        >
          <option value="all">全部标签</option>
          {tags.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>

        <form onSubmit={handleCreateTag} className="ml-auto flex items-center gap-1.5">
          <Tag size={13} className="text-[#999999]" />
          <input
            type="text"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            placeholder="新建标签..."
            className="w-[130px] h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white text-[12px]"
          />
          <button
            type="submit"
            className="h-8 px-2.5 rounded-[6px] border border-[#D3CEC6] bg-white hover:bg-[#F1EEE9] text-[12px] text-[#111111] cursor-pointer"
          >
            添加
          </button>
        </form>
      </div>

      {/* Contacts Table */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="p-10 text-center text-[13px] text-[#999999]">正在加载联系人...</div>
        ) : contacts.length === 0 ? (
          <div className="p-10 text-center text-[13px] text-[#999999]">暂无联系人记录</div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E7E3DB] bg-[#FAF9F6] text-[11px] font-mono uppercase text-[#666666]">
                <th className="py-2.5 px-5 font-medium">联系人</th>
                <th className="py-2.5 px-3 font-medium">跨渠道身份</th>
                <th className="py-2.5 px-3 font-medium">公司 / 联系方式</th>
                <th className="py-2.5 px-3 font-medium">标签</th>
                <th className="py-2.5 px-3 font-medium">会话数</th>
                <th className="py-2.5 px-5 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1EEE9] text-[12.5px]">
              {contacts.map((c) => (
                <tr key={c.id} className="hover:bg-[#FAF9F6]/80">
                  <td className="py-3 px-5">
                    <div className="font-medium text-[#111111]">{c.display_name}</div>
                    {c.notes && (
                      <div className="text-[11px] text-[#666666] truncate max-w-[200px] mt-0.5">
                        {c.notes}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-3">
                    <div className="flex flex-wrap gap-1">
                      {(c.identities || []).length === 0 ? (
                        <span className="text-[#999999] text-[11.5px]">手动录入</span>
                      ) : (
                        (c.identities || []).map((idn) => (
                          <span
                            key={idn.id}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-[#FAF9F6] border border-[#E7E3DB] text-[11px] text-[#333333]"
                          >
                            <ChannelIcon type={idn.channel_type} size={11} />
                            <span className="max-w-[140px] truncate">{idn.handle}</span>
                          </span>
                        ))
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-[#333333]">
                    <div>{c.company || '—'}</div>
                    <div className="text-[11.5px] text-[#666666]">
                      {[c.email, c.phone].filter(Boolean).join(' · ') || '—'}
                    </div>
                  </td>
                  <td className="py-3 px-3">
                    <div className="flex flex-wrap gap-1 items-center">
                      {(c.tags || []).map((t) => (
                        <span
                          key={t.id}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] bg-[#F1EEE9] text-[11px] text-[#111111]"
                        >
                          {t.name}
                          <button
                            type="button"
                            onClick={() => void handleToggleContactTag(c, t.id)}
                            className="text-[#999999] hover:text-[#C41C1C] cursor-pointer"
                          >
                            <X size={10} />
                          </button>
                        </span>
                      ))}
                      {tags.length > 0 && (
                        <select
                          value=""
                          onChange={(e) => {
                            if (e.target.value) void handleToggleContactTag(c, e.target.value);
                          }}
                          className="h-5 px-1 rounded-[4px] border border-dashed border-[#D3CEC6] text-[10.5px] text-[#666666] bg-white"
                        >
                          <option value="">+ 标签</option>
                          {tags
                            .filter((t) => !(c.tags || []).some((ct) => ct.id === t.id))
                            .map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                        </select>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-3 font-mono text-[12px] text-[#333333] tabular-nums">
                    {c.conversation_count ?? 0}
                  </td>
                  <td className="py-3 px-5 text-right whitespace-nowrap space-x-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditing(c);
                        setEditEmail(c.email || '');
                        setEditPhone(c.phone || '');
                        setEditCompany(c.company || '');
                        setEditNotes(c.notes || '');
                      }}
                      className="text-[12px] text-[#333333] hover:text-[#111111] underline cursor-pointer"
                    >
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!confirm(`确认删除联系人「${c.display_name}」及其关联会话？`)) return;
                        try {
                          await api.deleteContact(workspaceId, c.id);
                          onToast('已删除联系人');
                          void load();
                        } catch (err) {
                          onToast(err instanceof Error ? err.message : '删除失败');
                        }
                      }}
                      className="text-[#999999] hover:text-[#C41C1C] inline-flex align-middle cursor-pointer"
                      title="删除联系人"
                    >
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Create Contact Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
          <div className="w-full max-w-[440px] bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E7E3DB] flex items-center justify-between">
              <span className="text-[14px] font-semibold text-[#111111]">新建联系人</span>
              <button type="button" onClick={() => setCreateOpen(false)} className="cursor-pointer">
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-3">
              <input
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="姓名 *"
                className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px]"
              />
              <input
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="邮箱"
                className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px]"
              />
              <input
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="电话 / WhatsApp"
                className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px]"
              />
              <input
                value={newCompany}
                onChange={(e) => setNewCompany(e.target.value)}
                placeholder="公司名称"
                className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px]"
              />
              <textarea
                rows={3}
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="备注"
                className="w-full px-3 py-2 rounded-[6px] border border-[#D3CEC6] text-[13px] resize-none"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="h-9 px-4 rounded-[6px] border border-[#D3CEC6] text-[13px] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-[6px] bg-[#000000] hover:bg-[#FF5600] text-white text-[13px] font-medium cursor-pointer"
                >
                  保存
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Merge Duplicate Contacts Modal */}
      {mergeOpen && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
          <div className="w-full max-w-[460px] bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E7E3DB] flex items-center justify-between">
              <span className="text-[14px] font-semibold text-[#111111]">跨渠道合并重复联系人</span>
              <button type="button" onClick={() => setMergeOpen(false)} className="cursor-pointer">
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleMerge} className="p-5 space-y-3.5">
              <p className="text-[12.5px] text-[#666666] leading-relaxed">
                将「被合并联系人」的所有渠道身份（Telegram / Email / WebChat 等）、历史会话、待办与标签统一迁入「保留的主联系人」，然后删除重复档案。
              </p>
              <div>
                <label className="block text-[11.5px] font-medium text-[#666666] mb-1">
                  被合并的联系人（合并后将被移除）
                </label>
                <select
                  required
                  value={mergeSource}
                  onChange={(e) => setMergeSource(e.target.value)}
                  className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] bg-white"
                >
                  <option value="">请选择...</option>
                  {contacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.display_name} ({c.email || c.identities?.[0]?.handle || c.id.slice(0, 6)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11.5px] font-medium text-[#666666] mb-1">
                  保留的主联系人
                </label>
                <select
                  required
                  value={mergeTarget}
                  onChange={(e) => setMergeTarget(e.target.value)}
                  className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] bg-white"
                >
                  <option value="">请选择...</option>
                  {contacts
                    .filter((c) => c.id !== mergeSource)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.display_name} ({c.email || c.identities?.[0]?.handle || c.id.slice(0, 6)})
                      </option>
                    ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMergeOpen(false)}
                  className="h-9 px-4 rounded-[6px] border border-[#D3CEC6] text-[13px] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={merging}
                  className="h-9 px-4 rounded-[6px] bg-[#000000] hover:bg-[#FF5600] text-white text-[13px] font-medium cursor-pointer disabled:opacity-50"
                >
                  {merging ? '合并中...' : '确认合并'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Contact Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
          <div className="w-full max-w-[440px] bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E7E3DB] flex items-center justify-between">
              <span className="text-[14px] font-semibold text-[#111111]">
                编辑 · {editing.display_name}
              </span>
              <button type="button" onClick={() => setEditing(null)} className="cursor-pointer">
                <X size={15} />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="p-5 space-y-3">
              <input
                type="email"
                value={editEmail}
                onChange={(e) => setEditEmail(e.target.value)}
                placeholder="邮箱"
                className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px]"
              />
              <input
                value={editPhone}
                onChange={(e) => setEditPhone(e.target.value)}
                placeholder="电话"
                className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px]"
              />
              <input
                value={editCompany}
                onChange={(e) => setEditCompany(e.target.value)}
                placeholder="公司"
                className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px]"
              />
              <textarea
                rows={3}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="备注"
                className="w-full px-3 py-2 rounded-[6px] border border-[#D3CEC6] text-[13px] resize-none"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="h-9 px-4 rounded-[6px] border border-[#D3CEC6] text-[13px] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-[6px] bg-[#000000] hover:bg-[#FF5600] text-white text-[13px] font-medium cursor-pointer"
                >
                  保存修改
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
