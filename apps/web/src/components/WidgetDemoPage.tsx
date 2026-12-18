import { useEffect, useRef, useState } from 'react';
import { Download, FileText, Globe, Paperclip, Send, X } from 'lucide-react';
import type { AttachmentMeta } from '@unibox/shared';
import { API_BASE } from '../lib/api.ts';

interface WidgetMsg {
  id: string;
  direction: 'inbound' | 'outbound' | 'system';
  sender_name: string;
  body_text: string;
  attachments?: AttachmentMeta[];
  sent_at: string;
}

interface Props {
  accountId: string;
}

export function WidgetDemoPage({ accountId }: Props) {
  const [visitorId] = useState(() => {
    const key = `unibox_widget_vid_${accountId}`;
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const next = `vis_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(key, next);
    return next;
  });

  const [config, setConfig] = useState<{
    displayName: string;
    welcomeMessage: string;
    accentColor: string;
    isWithinBusinessHours?: boolean;
    awayMessage?: string;
  } | null>(null);
  const [err, setErr] = useState('');
  const [visitorName, setVisitorName] = useState('Daniel Lim');
  const [visitorEmail, setVisitorEmail] = useState('daniel@example-client.sg');
  const [messages, setMessages] = useState<WidgetMsg[]>([]);
  const [input, setInput] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<AttachmentMeta[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch(`${API_BASE}/api/widget/${encodeURIComponent(accountId)}/config`)
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || '无法加载挂件配置');
        setConfig(d);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : '加载失败'));
  }, [accountId]);

  useEffect(() => {
    if (!config) return;
    const pull = async () => {
      try {
        const r = await fetch(
          `${API_BASE}/api/widget/${encodeURIComponent(accountId)}/messages?visitorId=${encodeURIComponent(visitorId)}`
        );
        if (r.ok) {
          const d = await r.json();
          setMessages(d.messages || []);
        }
      } catch {
        // ignore
      }
    };
    void pull();
    const t = setInterval(pull, 2000);
    return () => clearInterval(t);
  }, [accountId, visitorId, config]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const handleUpload = async (file: File) => {
    setUploading(true);
    setErr('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await fetch(`${API_BASE}/api/widget/${encodeURIComponent(accountId)}/uploads`, {
        method: 'POST',
        body: fd
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || '上传失败');
      setPendingAttachments((prev) => [...prev, d.attachment]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '上传失败');
    } finally {
      setUploading(false);
    }
  };

  const sendMsg = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!input.trim() && pendingAttachments.length === 0) || sending || uploading) return;
    setSending(true);
    setErr('');
    try {
      const r = await fetch(`${API_BASE}/api/widget/${encodeURIComponent(accountId)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          visitorId,
          visitorName: visitorName.trim() || '官网访客',
          visitorEmail: visitorEmail.trim(),
          bodyText: input.trim(),
          attachments: pendingAttachments
        })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || '发送失败');
      setInput('');
      setPendingAttachments([]);
      setMessages((prev) => [...prev, d.message]);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : '发送失败');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-full bg-[#FAF9F6] flex items-center justify-center p-6">
      <div className="w-full max-w-[440px] h-[640px] bg-white border border-[#D3CEC6] rounded-[12px] flex flex-col overflow-hidden">
        <div
          className="px-4 py-3.5 text-white flex items-center gap-2.5 flex-none"
          style={{ background: config?.accentColor || '#111111' }}
        >
          <Globe size={16} />
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold truncate">
              {config?.displayName || '官网在线客服实测页'}
            </div>
            <div className="text-[11px] opacity-80">
              {config?.isWithinBusinessHours === false
                ? '非工作时间 · 请留言，我们将在营业时间回复'
                : '实时连通 Unibox 统一收件箱'}
            </div>
          </div>
        </div>

        <div className="px-4 py-2.5 bg-[#FAF9F6] border-b border-[#E7E3DB] grid grid-cols-2 gap-2 flex-none">
          <input
            type="text"
            value={visitorName}
            onChange={(e) => setVisitorName(e.target.value)}
            placeholder="访客姓名"
            className="h-7 px-2 rounded-[5px] border border-[#D3CEC6] bg-white text-[12px] outline-none"
          />
          <input
            type="email"
            value={visitorEmail}
            onChange={(e) => setVisitorEmail(e.target.value)}
            placeholder="访客邮箱（选填）"
            className="h-7 px-2 rounded-[5px] border border-[#D3CEC6] bg-white text-[12px] outline-none"
          />
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 min-h-0">
          {err && (
            <div className="p-2.5 rounded-[6px] bg-[#FDF0F0] border border-[#E8C2C2] text-[#C41C1C] text-[12px]">
              {err}
            </div>
          )}

          {config && (
            <div className="flex flex-col items-start">
              <div className="max-w-[82%] rounded-[14px] px-3.5 py-2.5 bg-[#F5F4F0] text-[#111111] text-[13px]">
                {config.isWithinBusinessHours === false && config.awayMessage
                  ? config.awayMessage
                  : config.welcomeMessage}
              </div>
            </div>
          )}

          {messages.map((m) => {
            const fromVisitor = m.direction === 'inbound';
            return (
              <div
                key={m.id}
                className={`flex flex-col ${fromVisitor ? 'items-end' : 'items-start'}`}
              >
                <div className="text-[10.5px] text-[#999999] mb-0.5 px-1">
                  {fromVisitor ? visitorName || '我' : m.sender_name || '客服'}
                </div>
                <div
                  className={`max-w-[82%] rounded-[14px] px-3.5 py-2.5 text-[13px] whitespace-pre-wrap ${
                    fromVisitor ? 'bg-[#111111] text-white' : 'bg-[#F5F4F0] text-[#111111]'
                  }`}
                >
                  <div>{m.body_text}</div>
                  {m.attachments && m.attachments.length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      {m.attachments.map((att, idx) =>
                        att.contentType?.startsWith('image/') && att.url ? (
                          <img
                            key={idx}
                            src={att.url}
                            alt={att.filename}
                            className="max-w-[200px] max-h-[160px] rounded-[6px] object-cover"
                          />
                        ) : (
                          <a
                            key={idx}
                            href={att.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 text-[12px] underline"
                          >
                            <FileText size={12} />
                            <span>{att.filename}</span>
                            {att.url && <Download size={11} />}
                          </a>
                        )
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>

        <div className="p-3 border-t border-[#E7E3DB] flex-none space-y-2">
          {pendingAttachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {pendingAttachments.map((att, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] bg-[#FAF9F6] border border-[#D3CEC6] text-[11.5px]"
                >
                  <Paperclip size={11} />
                  <span className="max-w-[140px] truncate">{att.filename}</span>
                  <button
                    type="button"
                    onClick={() => setPendingAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    className="cursor-pointer"
                  >
                    <X size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}

          <form onSubmit={sendMsg} className="flex items-center gap-2">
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
              className="w-9 h-9 rounded-[6px] border border-[#D3CEC6] grid place-items-center text-[#666666] hover:text-[#111111] cursor-pointer"
              title="上传图片或文件"
            >
              <Paperclip size={14} />
            </button>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="发一条访客消息测试收件箱实时同步..."
              className="flex-1 h-9 px-3 rounded-[6px] border border-[#D3CEC6] text-[13px] outline-none focus:border-[#111111]"
            />
            <button
              type="submit"
              disabled={sending || uploading || (!input.trim() && pendingAttachments.length === 0) || !config}
              className="btn-primary h-9 px-3.5 text-[12.5px] inline-flex items-center gap-1 cursor-pointer"
            >
              <Send size={13} />
              <span>发送</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
