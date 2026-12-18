import {
  Globe,
  Instagram,
  Mail,
  MessageCircle,
  MessageSquare,
  MessagesSquare,
  Send
} from 'lucide-react';
import type { ChannelType } from '@unibox/shared';

interface Props {
  type: ChannelType;
  size?: number;
  boxed?: boolean;
}

const DOT_COLORS: Record<ChannelType, string> = {
  email: '#111111',
  telegram: '#229ED9',
  whatsapp: '#25D366',
  messenger: '#0084FF',
  instagram: '#E1306C',
  line: '#06C755',
  webchat: '#2F6A5E'
};

export function channelColor(type: ChannelType): string {
  return DOT_COLORS[type] || '#111111';
}

export function ChannelIcon({ type, size = 15, boxed }: Props) {
  const icon =
    type === 'email' ? (
      <Mail size={size} />
    ) : type === 'telegram' ? (
      <Send size={size} />
    ) : type === 'whatsapp' ? (
      <MessageCircle size={size} />
    ) : type === 'messenger' ? (
      <MessagesSquare size={size} />
    ) : type === 'instagram' ? (
      <Instagram size={size} />
    ) : type === 'line' ? (
      <MessageSquare size={size} />
    ) : (
      <Globe size={size} />
    );

  if (!boxed) {
    return (
      <span className="inline-flex items-center" style={{ color: DOT_COLORS[type] }}>
        {icon}
      </span>
    );
  }

  return (
    <div
      className="w-8 h-8 rounded-[7px] bg-[#F1EEE9] grid place-items-center flex-none"
      style={{ color: DOT_COLORS[type] }}
    >
      {icon}
    </div>
  );
}
