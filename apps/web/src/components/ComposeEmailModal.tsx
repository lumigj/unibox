import { useRef, useState } from 'react';
import { Paperclip, Send, X } from 'lucide-react';
import type { AttachmentMeta, ChannelAccountDTO } from '@unibox/shared';
import { api } from '../lib/api.ts';

interface Props {
  workspaceId: string;
  emailChannels: ChannelAccountDTO[];
  open: boolean;
  onClose: () => void;
  onSent: (conversationId: string) => void;
  onToast: (msg: string) => void;
}

function parseEmailList(raw: string): string[] {
  return raw
    .split(/[,，;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function ComposeEmailModal({
  workspaceId,
  emailChannels,
  open,
  onClose,
  onSent,
  onToast
}: Props) {
  const [accountId, setAccountId] = useState(emailChannels[0]?.id || '');
  const [to, setTo] = useState('');
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [cc, setCc] = useState('');
  const [bcc, setBcc] = useState('');
  const [subject, setSubject] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [attachments, setAttachments] = useState<AttachmentMeta[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  const selectedAccId = accountId || emailChannels[0]?.id || '';

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const { attachment } = await api.uploadAttachment(workspaceId, file);
      setAttachments((prev) => [...prev, attachment]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '附件上传失败');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAccId) {
      onToast('请先在渠道账号页接入至少一个邮箱');
      return;
    }
    setSending(true);
    try {
      const res = await api.composeEmail(workspaceId, {
        channelAccountId: selectedAccId,
        to: to.trim(),
        cc: parseEmailList(cc),
        bcc: parseEmailList(bcc),
        subject: subject.trim(),
        bodyText: bodyText.trim(),
        attachments
      });
      onToast('邮件已发出');
      setTo('');
      setCc('');
      setBcc('');
      setSubject('');
      setBodyText('');
      setAttachments([]);
      onSent(res.conversationId);
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : '发送失败');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
      <div className="w-full max-w-[600px] bg-white border border-[#D3CEC6] rounded-[10px] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E7E3DB] flex items-center justify-between">
          <span className="text-[14px] font-semibold text-[#111111]">写新邮件</span>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-[6px] grid place-items-center text-[#666666] hover:bg-[#F1EEE9] hover:text-[#111111] cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3">
          <div>
            <label className="block text-[11.5px] font-medium text-[#666666] mb-1">发件邮箱</label>
            <select
              value={selectedAccId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] bg-white text-[13px] text-[#111111] focus:outline-none focus:border-[#111111]"
            >
              {emailChannels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.display_name} ({ch.account_address})
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11.5px] font-medium text-[#666666]">收件人 (To)</label>
              <button
                type="button"
                onClick={() => setShowCcBcc((v) => !v)}
                className="text-[11.5px] text-[#666666] hover:text-[#111111] cursor-pointer"
              >
                {showCcBcc ? '隐藏 CC / BCC' : '+ CC / BCC'}
              </button>
            </div>
            <input
              type="email"
              required
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="client@company.com"
              className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] text-[#111111] focus:outline-none focus:border-[#111111]"
            />
          </div>

          {showCcBcc && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11.5px] font-medium text-[#666666] mb-1">抄送 (CC)</label>
                <input
                  type="text"
                  value={cc}
                  onChange={(e) => setCc(e.target.value)}
                  placeholder="多个邮箱用逗号分隔"
                  className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] text-[#111111] focus:outline-none focus:border-[#111111]"
                />
              </div>
              <div>
                <label className="block text-[11.5px] font-medium text-[#666666] mb-1">密送 (BCC)</label>
                <input
                  type="text"
                  value={bcc}
                  onChange={(e) => setBcc(e.target.value)}
                  placeholder="多个邮箱用逗号分隔"
                  className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] text-[#111111] focus:outline-none focus:border-[#111111]"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11.5px] font-medium text-[#666666] mb-1">主题</label>
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="邮件主题"
              className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] text-[#111111] focus:outline-none focus:border-[#111111]"
            />
          </div>

          <div>
            <label className="block text-[11.5px] font-medium text-[#666666] mb-1">正文</label>
            <textarea
              required
              rows={6}
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              placeholder="输入邮件正文（如已配置邮件签名将自动附带）"
              className="w-full px-3 py-2 rounded-[6px] border border-[#D3CEC6] text-[13px] text-[#111111] resize-none focus:outline-none focus:border-[#111111]"
            />
          </div>

          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {attachments.map((att, idx) => (
                <span
                  key={`${att.storagePath || att.filename}_${idx}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[6px] bg-[#FAF9F6] border border-[#E7E3DB] text-[12px] text-[#333333]"
                >
                  <Paperclip size={11} />
                  <span className="max-w-[180px] truncate">{att.filename}</span>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-[#999999] hover:text-[#C41C1C] cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="pt-2 border-t border-[#E7E3DB] flex items-center justify-between">
            <div>
              <input
                ref={fileRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUpload(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="h-8 px-3 rounded-[6px] border border-[#D3CEC6] text-[12.5px] text-[#333333] hover:bg-[#F1EEE9] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Paperclip size={13} />
                {uploading ? '上传中...' : '添加附件'}
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 rounded-[6px] border border-[#D3CEC6] text-[13px] text-[#333333] hover:bg-[#F1EEE9] cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={sending || uploading}
                className="h-9 px-4 rounded-[6px] bg-[#000000] hover:bg-[#FF5600] text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Send size={13} />
                {sending ? '发送中...' : '发送邮件'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
