export type ChannelType =
  | 'email'
  | 'telegram'
  | 'whatsapp'
  | 'messenger'
  | 'instagram'
  | 'webchat';

export interface ChannelTypeMeta {
  type: ChannelType;
  label: string;
  shortLabel: string;
  description: string;
  mode: 'polling' | 'webhook' | 'widget';
}

export const CHANNEL_CATALOG: Record<ChannelType, ChannelTypeMeta> = {
  email: {
    type: 'email',
    label: 'Email (IMAP / SMTP)',
    shortLabel: 'Email',
    description: '支持 Gmail、Outlook、腾讯/阿里企业邮与自定义邮箱双向同步回信',
    mode: 'polling'
  },
  telegram: {
    type: 'telegram',
    label: 'Telegram Bot',
    shortLabel: 'Telegram',
    description: '通过 @BotFather Token 接入，支持本地实时 Long Polling 双向收发',
    mode: 'polling'
  },
  whatsapp: {
    type: 'whatsapp',
    label: 'WhatsApp Cloud API (WABA)',
    shortLabel: 'WhatsApp',
    description: 'Meta 官方 WABA Webhook 接入，支持签名校验与 24h 会话回复',
    mode: 'webhook'
  },
  messenger: {
    type: 'messenger',
    label: 'Facebook Messenger',
    shortLabel: 'Messenger',
    description: '接入 Facebook 主页私信，Webhook 接收并经 Graph API 直接回复',
    mode: 'webhook'
  },
  instagram: {
    type: 'instagram',
    label: 'Instagram DM',
    shortLabel: 'Instagram',
    description: '接入 Instagram 专业账号私信，实时同步并支持收件箱统一回复',
    mode: 'webhook'
  },
  webchat: {
    type: 'webchat',
    label: 'Website Live Chat',
    shortLabel: 'WebChat',
    description: '自有网页在线客服挂件，一行脚本嵌入官网并自带访客实测页',
    mode: 'widget'
  }
};

export type EmailProviderPreset =
  | 'gmail'
  | 'outlook'
  | 'qq_exmail'
  | 'aliyun'
  | 'zoho'
  | 'custom';

export interface EmailPresetConfig {
  id: EmailProviderPreset;
  label: string;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  hint: string;
}

export const EMAIL_PRESETS: Record<EmailProviderPreset, EmailPresetConfig> = {
  gmail: {
    id: 'gmail',
    label: 'Gmail / Google Workspace',
    imapHost: 'imap.gmail.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.gmail.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '需在 Google 账号安全设置中开启两步验证，并生成 16 位「应用专用密码」填入密码框。'
  },
  outlook: {
    id: 'outlook',
    label: 'Outlook / Microsoft 365',
    imapHost: 'outlook.office365.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.office365.com',
    smtpPort: 587,
    smtpSecure: false,
    hint: '确保邮箱已在 Microsoft 365 管理后台启用 IMAP 与 Authenticated SMTP。'
  },
  qq_exmail: {
    id: 'qq_exmail',
    label: '腾讯企业邮 / QQ 邮箱',
    imapHost: 'imap.exmail.qq.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.exmail.qq.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '请使用邮箱设置中的「客户端专用密码 / 授权码」，个人 QQ 邮箱将主机改为 imap.qq.com / smtp.qq.com。'
  },
  aliyun: {
    id: 'aliyun',
    label: '阿里企业邮箱',
    imapHost: 'imap.qiye.aliyun.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.qiye.aliyun.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '使用企业邮箱账号与安全密码（如开启三方客户端安全密码请填专用密码）。'
  },
  zoho: {
    id: 'zoho',
    label: 'Zoho Mail',
    imapHost: 'imap.zoho.com',
    imapPort: 993,
    imapSecure: true,
    smtpHost: 'smtp.zoho.com',
    smtpPort: 465,
    smtpSecure: true,
    hint: '需在 Zoho Mail 设置中开启 IMAP 访问，如开启 MFA 请使用 App Password。'
  },
  custom: {
    id: 'custom',
    label: '自定义 IMAP / SMTP',
    imapHost: '',
    imapPort: 993,
    imapSecure: true,
    smtpHost: '',
    smtpPort: 465,
    smtpSecure: true,
    hint: '填写邮件服务商提供的 IMAP 收信与 SMTP 发信服务器地址和端口。'
  }
};

export interface WorkspaceDTO {
  id: string;
  name: string;
  slug: string;
  tagline: string;
  accent_color: string;
  role: 'owner' | 'admin' | 'agent' | 'member';
  created_at: string;
  channel_count?: number;
  unread_count?: number;
}

export interface ChannelAccountDTO {
  id: string;
  workspace_id: string;
  channel_type: ChannelType;
  provider_preset: string;
  display_name: string;
  account_address: string;
  config_public: Record<string, unknown>;
  status: 'connected' | 'syncing' | 'error' | 'paused';
  last_synced_at: string | null;
  last_error: string | null;
  created_at: string;
}

export interface ConnectEmailPayload {
  provider_preset: EmailProviderPreset;
  display_name: string;
  account_address: string;
  username: string;
  password: string;
  imapHost: string;
  imapPort: number;
  imapSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  initialSyncLimit?: number;
}

export interface ConnectTelegramPayload {
  display_name?: string;
  botToken: string;
}

export interface ConnectWhatsAppPayload {
  display_name: string;
  phoneNumberId: string;
  displayPhoneNumber?: string;
  wabaId?: string;
  accessToken: string;
  verifyToken: string;
  appSecret?: string;
  skipVerify?: boolean;
}

export interface ConnectMetaSocialPayload {
  channel_type: 'messenger' | 'instagram';
  display_name: string;
  pageId: string;
  pageHandle?: string;
  accessToken: string;
  verifyToken: string;
  appSecret?: string;
  skipVerify?: boolean;
}

export interface ConnectWebchatPayload {
  display_name: string;
  allowedDomain?: string;
  welcomeMessage?: string;
  accentColor?: string;
}

export interface ContactDTO {
  id: string;
  workspace_id: string;
  display_name: string;
  email: string | null;
  phone: string | null;
  company: string;
  notes: string;
  created_at: string;
}

export interface ConversationDTO {
  id: string;
  workspace_id: string;
  channel_account_id: string;
  contact_id: string;
  channel_type: ChannelType;
  subject: string;
  status: 'open' | 'snoozed' | 'closed';
  ai_enabled: boolean;
  unread_count: number;
  last_message_preview: string;
  last_message_at: string;
  contact?: ContactDTO;
  channel_account?: Pick<
    ChannelAccountDTO,
    'id' | 'display_name' | 'account_address' | 'channel_type' | 'provider_preset'
  >;
}

export interface AttachmentMeta {
  filename: string;
  contentType: string;
  size: number;
}

export interface MessageDTO {
  id: string;
  workspace_id: string;
  channel_account_id: string;
  conversation_id: string;
  direction: 'inbound' | 'outbound' | 'system';
  sender_name: string;
  sender_address: string;
  recipient_address: string;
  external_message_id: string;
  subject: string;
  body_text: string;
  body_html: string | null;
  attachments: AttachmentMeta[];
  delivery_status: 'queued' | 'sent' | 'delivered' | 'failed';
  sent_at: string;
  created_at: string;
}

export type RealtimeEvent =
  | { type: 'sync:started'; workspaceId: string; accountId: string }
  | { type: 'sync:completed'; workspaceId: string; accountId: string; newMessages: number }
  | { type: 'sync:error'; workspaceId: string; accountId: string; error: string }
  | { type: 'message:created'; workspaceId: string; conversationId: string; message: MessageDTO }
  | { type: 'conversation:updated'; workspaceId: string; conversationId: string };
