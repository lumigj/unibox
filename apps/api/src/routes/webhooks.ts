import type { FastifyInstance } from 'fastify';
import { verifyMetaSignature, whatsappAdapter } from '../channels/whatsappAdapter.js';
import { metaSocialAdapter } from '../channels/metaSocialAdapter.js';
import { lineAdapter, verifyLineSignature } from '../channels/lineAdapter.js';
import {
  getDecryptedSecret,
  ingestChannelMessages,
  resolvePublicAccountContext
} from '../services/syncService.js';

interface VerifyQuery {
  'hub.mode'?: string;
  'hub.verify_token'?: string;
  'hub.challenge'?: string;
}

export async function registerWebhookRoutes(app: FastifyInstance) {
  // WhatsApp Cloud API Webhook Verification (GET)
  app.get<{ Params: { accountId: string }; Querystring: VerifyQuery }>(
    '/api/webhooks/whatsapp/:accountId',
    async (req, reply) => {
      const ctx = await resolvePublicAccountContext(req.params.accountId);
      if (!ctx || ctx.account.channel_type !== 'whatsapp') {
        return reply.code(404).send('Account not found');
      }
      const secret = getDecryptedSecret<{ verifyToken?: string }>(ctx.account);
      const expected = secret.verifyToken || String(ctx.account.config_public?.verifyToken || '');
      if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === expected) {
        return reply.code(200).type('text/plain').send(req.query['hub.challenge'] || '');
      }
      return reply.code(403).send('Verify token mismatch');
    }
  );

  // WhatsApp Cloud API Inbound Webhook (POST)
  app.post<{ Params: { accountId: string } }>(
    '/api/webhooks/whatsapp/:accountId',
    async (req, reply) => {
      const ctx = await resolvePublicAccountContext(req.params.accountId);
      if (!ctx || ctx.account.channel_type !== 'whatsapp') {
        return reply.code(404).send({ error: 'Account not found' });
      }
      const secret = getDecryptedSecret<{ appSecret?: string }>(ctx.account);
      const raw = JSON.stringify(req.body || {});
      const sig = req.headers['x-hub-signature-256'] as string | undefined;
      if (secret.appSecret && !verifyMetaSignature(raw, sig, secret.appSecret)) {
        return reply.code(401).send({ error: 'Invalid X-Hub-Signature-256' });
      }

      const items = whatsappAdapter.parseWebhook(req.body);
      if (items.length > 0) {
        await ingestChannelMessages({
          supabase: ctx.supabase,
          account: ctx.account,
          items,
          broadcastRealtime: true
        });
        await ctx.supabase
          .from('channel_accounts')
          .update({ last_synced_at: new Date().toISOString(), status: 'connected' })
          .eq('id', ctx.account.id);
      }

      return reply.code(200).send({ ok: true, ingested: items.length });
    }
  );

  // Facebook Messenger & Instagram DM Webhook Verification (GET)
  app.get<{ Params: { channelType: string; accountId: string }; Querystring: VerifyQuery }>(
    '/api/webhooks/meta/:channelType/:accountId',
    async (req, reply) => {
      const ctx = await resolvePublicAccountContext(req.params.accountId);
      if (!ctx || ctx.account.channel_type !== req.params.channelType) {
        return reply.code(404).send('Account not found');
      }
      const secret = getDecryptedSecret<{ verifyToken?: string }>(ctx.account);
      const expected = secret.verifyToken || String(ctx.account.config_public?.verifyToken || '');
      if (req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === expected) {
        return reply.code(200).type('text/plain').send(req.query['hub.challenge'] || '');
      }
      return reply.code(403).send('Verify token mismatch');
    }
  );

  // Facebook Messenger & Instagram DM Inbound Webhook (POST)
  app.post<{ Params: { channelType: string; accountId: string } }>(
    '/api/webhooks/meta/:channelType/:accountId',
    async (req, reply) => {
      const ch = req.params.channelType;
      if (ch !== 'messenger' && ch !== 'instagram') {
        return reply.code(400).send({ error: 'Unsupported Meta channel' });
      }
      const ctx = await resolvePublicAccountContext(req.params.accountId);
      if (!ctx || ctx.account.channel_type !== ch) {
        return reply.code(404).send({ error: 'Account not found' });
      }

      const secret = getDecryptedSecret<{ appSecret?: string }>(ctx.account);
      const raw = JSON.stringify(req.body || {});
      const sig = req.headers['x-hub-signature-256'] as string | undefined;
      if (secret.appSecret && !verifyMetaSignature(raw, sig, secret.appSecret)) {
        return reply.code(401).send({ error: 'Invalid X-Hub-Signature-256' });
      }

      const items = metaSocialAdapter.parseWebhook(req.body, ch);
      if (items.length > 0) {
        await ingestChannelMessages({
          supabase: ctx.supabase,
          account: ctx.account,
          items,
          broadcastRealtime: true
        });
        await ctx.supabase
          .from('channel_accounts')
          .update({ last_synced_at: new Date().toISOString(), status: 'connected' })
          .eq('id', ctx.account.id);
      }

      return reply.code(200).send({ ok: true, ingested: items.length });
    }
  );

  // LINE Official Account Inbound Webhook (POST)
  app.post<{ Params: { accountId: string } }>(
    '/api/webhooks/line/:accountId',
    async (req, reply) => {
      const ctx = await resolvePublicAccountContext(req.params.accountId);
      if (!ctx || ctx.account.channel_type !== 'line') {
        return reply.code(404).send({ error: 'LINE account not found' });
      }

      const secret = getDecryptedSecret<{ channelAccessToken: string; channelSecret?: string }>(ctx.account);
      const raw = JSON.stringify(req.body || {});
      const sig = req.headers['x-line-signature'] as string | undefined;
      if (secret.channelSecret && sig && !verifyLineSignature(raw, sig, secret.channelSecret)) {
        return reply.code(401).send({ error: 'Invalid X-Line-Signature' });
      }

      const items = await lineAdapter.parseWebhook(req.body, secret.channelAccessToken);
      if (items.length > 0) {
        await ingestChannelMessages({
          supabase: ctx.supabase,
          account: ctx.account,
          items,
          broadcastRealtime: true
        });
        await ctx.supabase
          .from('channel_accounts')
          .update({ last_synced_at: new Date().toISOString(), status: 'connected' })
          .eq('id', ctx.account.id);
      }

      return reply.code(200).send({ ok: true, ingested: items.length });
    }
  );
}
