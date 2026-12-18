# WorkAI Nexus

多租户全渠道客服与统一收件箱 SaaS（支持用户登录、多租户空间隔离、Email IMAP/SMTP、Telegram Bot、WhatsApp Cloud API、Facebook Messenger、Instagram DM 与 Website Live Chat）。

## 架构与自动部署流水线（GitHub → Vercel + Railway + Supabase）

```
git push origin main
  ├──► Vercel（自动构建 apps/web，托管网页版 SaaS 与自定义域名）
  ├──► Railway（自动通过 apps/api/Dockerfile 构建并启动常驻后端与 WebSocket / 轮询 / Webhook）
  └──► GitHub Actions（执行全栈 TypeScript 校验 + 自动推送 supabase/migrations 至云端 Supabase）
```

## 生产环境变量清单

### 1. Railway（后端 `apps/api`）
| 变量名 | 说明 |
|---|---|
| `SUPABASE_URL` | `https://duzpikwgylgoofzlqppw.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | Supabase Publishable Key (`sb_publishable_...`) |
| `SUPABASE_SECRET_KEY` | Supabase Service Role / Secret Key（用于 24/7 后台邮件/Telegram 轮询及公网 Webhook 写入） |
| `APP_ENCRYPTION_KEY` | 64 位十六进制密钥（32 字节），用于 AES-256-GCM 加密渠道凭证 |
| `WEB_ORIGIN` | 前端线上域名，如 `https://app.workainexus.com` |
| `SYNC_POLL_INTERVAL_MS` | 邮件轮询间隔，默认 `30000` |

### 2. Vercel（前端 `apps/web`）
| 变量名 | 说明 |
|---|---|
| `VITE_SUPABASE_URL` | `https://duzpikwgylgoofzlqppw.supabase.co` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase Publishable Key (`sb_publishable_...`) |
| `VITE_API_URL` | Railway 后端公网域名，如 `https://workai-nexus-api.up.railway.app` |

### 3. GitHub Repository Secrets（自动同步 Supabase 迁移）
| Secret 名 | 说明 |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | Supabase Personal Access Token（scoped） |
| `SUPABASE_PROJECT_REF` | `duzpikwgylgoofzlqppw` |
| `SUPABASE_DB_PASSWORD` | 云端 Supabase 数据库密码 |

## 本地开发
```bash
npm install
npm run build -w @workai/shared
npm run dev
```
- 前端：`http://localhost:5173`
- 后端 API & WebSocket：`http://localhost:4000`
