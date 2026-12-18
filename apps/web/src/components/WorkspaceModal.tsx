import { useState } from 'react';
import { X } from 'lucide-react';
import type { WorkspaceDTO } from '@unibox/shared';
import { api } from '../lib/api.ts';

const COLORS = ['#111111', '#2F6A5E', '#FF5600', '#1D4ED8', '#7C3AED', '#B45309'];

interface Props {
  open: boolean;
  mandatory?: boolean;
  onClose: () => void;
  onCreated: (ws: WorkspaceDTO) => void;
}

export function WorkspaceModal({ open, mandatory, onClose, onCreated }: Props) {
  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [accent, setAccent] = useState(COLORS[0]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError('');
    setLoading(true);
    try {
      const { workspace } = await api.createWorkspace({
        name: name.trim(),
        tagline: tagline.trim(),
        accent_color: accent
      });
      setName('');
      setTagline('');
      onCreated(workspace);
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建空间失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4">
      <div className="w-full max-w-[440px] bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E7E3DB]">
          <div>
            <h2 className="text-[15px] font-semibold text-[#111111] m-0">
              {mandatory ? '创建你的第一个租户空间' : '新建租户空间'}
            </h2>
            <p className="text-[12px] text-[#666666] mt-0.5 mb-0">
              每个租户空间拥有完全隔离的邮箱账号、联系人与聊天记录
            </p>
          </div>
          {!mandatory && (
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-[6px] grid place-items-center text-[#666666] hover:bg-[#F1EEE9] cursor-pointer"
            >
              <X size={15} />
            </button>
          )}
        </div>

        <form onSubmit={submit} className="p-5 space-y-4">
          {error && (
            <div className="px-3 py-2 rounded-[6px] bg-[#FDF0F0] border border-[#E8C2C2] text-[#C41C1C] text-[12px]">
              {error}
            </div>
          )}

          <div>
            <label className="block text-[12px] font-medium text-[#333333] mb-1">
              空间 / 品牌名称 *
            </label>
            <input
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：Straits Advisory SG 或 Orchard Health SG"
              className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
            />
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[#333333] mb-1">
              业务简介（选填）
            </label>
            <input
              type="text"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="例如：新加坡企业秘书与财税咨询"
              className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
            />
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[#333333] mb-1.5">空间标识色</label>
            <div className="flex items-center gap-2">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setAccent(c)}
                  className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                    accent === c ? 'ring-2 ring-offset-2 ring-[#111111] scale-105' : ''
                  }`}
                  style={{ background: c }}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            {!mandatory && (
              <button
                type="button"
                onClick={onClose}
                className="btn-secondary h-8 px-3.5 text-[12.5px] cursor-pointer"
              >
                取消
              </button>
            )}
            <button
              type="submit"
              disabled={loading || !name.trim()}
              className="btn-primary h-8 px-4 text-[12.5px] font-medium cursor-pointer"
            >
              {loading ? '创建中...' : '创建空间'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
