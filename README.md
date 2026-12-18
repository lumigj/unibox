# WorkAI Nexus

多租户全渠道 AI 客服与统一收件箱 SaaS（Phase 1：用户登录、多租户工作空间隔离、多账号 Email IMAP 收信同步 + SMTP 双向回信 + 实时统一收件箱）。

## 技术栈
- **Frontend (`apps/web`)**：React 19 + Vite + TypeScript + Tailwind CSS v4
- **Backend (`apps/api`)**：Node.js 24 + Fastify + WebSocket + ImapFlow + Mailparser + Nodemailer
- **Database & Auth**：Cloud Supabase（PostgreSQL + Supabase Auth + Strict RLS）
- **Shared (`packages/shared`)**：跨端统一渠道与消息模型

## 本地启动
```bash
npm install
npm run build -w @workai/shared
npm run dev
```
- 前端：`http://localhost:5173`
- 后端 API & WebSocket：`http://localhost:4000`
