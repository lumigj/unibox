import { useState } from 'react';
import { supabase } from '../lib/supabase.ts';

export function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      if (mode === 'login') {
        const { error: err } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password
        });
        if (err) throw err;
      } else {
        const { data, error: err } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: {
              full_name: fullName.trim() || email.trim().split('@')[0]
            }
          }
        });
        if (err) throw err;
        if (data.user && !data.session) {
          setNotice(`验证邮件已发送至 ${email.trim()}，请在邮箱点击激活链接后返回登录。`);
          setMode('login');
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '操作失败，请重试';
      if (/Invalid login credentials/i.test(msg)) {
        setError('邮箱或密码不正确');
      } else if (/Email not confirmed/i.test(msg)) {
        setError('该账号尚未完成邮箱验证，请先查收验证邮件');
      } else if (/User already registered/i.test(msg)) {
        setError('该邮箱已注册，请直接登录');
      } else if (/rate limit/i.test(msg)) {
        setError('验证邮件发送频率已达 Supabase 免费额度上限，请在 Supabase 后台暂时关闭 Confirm email 后直接注册登录，或稍后再试');
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-full flex items-center justify-center p-6 bg-[#FAF9F6]">
      <div className="w-full max-w-[400px] bg-white border border-[#D3CEC6] rounded-[10px] p-7">
        <div className="mb-6">
          <div className="flex items-center gap-2 mb-3">
            <span className="w-2.5 h-2.5 rounded-full bg-[#111111]" />
            <span className="text-[14px] font-semibold tracking-tight text-[#111111]">
              WorkAI Nexus
            </span>
          </div>
          <h1 className="text-[20px] font-semibold tracking-tight text-[#111111] m-0">
            {mode === 'login' ? '登录工作台' : '创建 SaaS 账号'}
          </h1>
          <p className="text-[12.5px] text-[#666666] mt-1 mb-0">
            {mode === 'login'
              ? '登录后管理你的多个租户空间与邮箱收件箱'
              : '注册后可创建多个隔离的租户空间，分别配置不同邮箱账号'}
          </p>
        </div>

        <div className="grid grid-cols-2 p-0.5 rounded-[7px] bg-[#F1EEE9] mb-5">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError('');
            }}
            className={`h-8 rounded-[5px] text-[12.5px] font-medium transition-colors cursor-pointer ${
              mode === 'login' ? 'bg-white text-[#111111] font-semibold' : 'text-[#666666]'
            }`}
          >
            登录
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError('');
            }}
            className={`h-8 rounded-[5px] text-[12.5px] font-medium transition-colors cursor-pointer ${
              mode === 'signup' ? 'bg-white text-[#111111] font-semibold' : 'text-[#666666]'
            }`}
          >
            注册
          </button>
        </div>

        {notice && (
          <div className="mb-4 px-3 py-2.5 rounded-[6px] bg-[#EDF4F2] border border-[#C3D8D3] text-[#2F6A5E] text-[12.5px]">
            {notice}
          </div>
        )}

        {error && (
          <div className="mb-4 px-3 py-2.5 rounded-[6px] bg-[#FDF0F0] border border-[#E8C2C2] text-[#C41C1C] text-[12.5px]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === 'signup' && (
            <div>
              <label className="block text-[12px] font-medium text-[#333333] mb-1">姓名</label>
              <input
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="例如：Rachel Lim"
                className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] bg-white text-[13px] text-[#111111] outline-none focus:border-[#111111]"
              />
            </div>
          )}

          <div>
            <label className="block text-[12px] font-medium text-[#333333] mb-1">工作邮箱</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] bg-white text-[13px] text-[#111111] outline-none focus:border-[#111111]"
            />
          </div>

          <div>
            <label className="block text-[12px] font-medium text-[#333333] mb-1">密码</label>
            <input
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 6 位字符"
              className="w-full h-9 px-3 rounded-[6px] border border-[#D3CEC6] bg-white text-[13px] text-[#111111] outline-none focus:border-[#111111]"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="btn-primary w-full h-9 text-[13px] font-medium mt-2 cursor-pointer"
          >
            {loading ? '处理中...' : mode === 'login' ? '登录' : '注册并进入'}
          </button>
        </form>
      </div>
    </div>
  );
}
