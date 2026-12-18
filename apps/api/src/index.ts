import Fastify from 'fastify';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from './env.js';
import { createUserClient, verifyAccessToken, type AuthUser } from './supabase.js';
import { wsHub } from './wsHub.js';
import { startBackgroundSyncLoop } from './services/syncService.js';
import { registerWorkspaceRoutes } from './routes/workspaces.js';
import { registerChannelRoutes } from './routes/channels.js';
import { registerConversationRoutes } from './routes/conversations.js';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
    authToken?: string;
    supabase?: SupabaseClient;
  }
}

const app = Fastify({
  logger: {
    level: 'info'
  }
});

await app.register(cors, {
  origin: [env.WEB_ORIGIN, 'http://localhost:5173', 'http://127.0.0.1:5173'],
  credentials: true
});

await app.register(websocket);

app.get('/api/health', async () => ({
  ok: true,
  service: 'workai-nexus-api',
  time: new Date().toISOString()
}));

// Authenticate every /api/* route except /api/health
app.addHook('preHandler', async (req, reply) => {
  if (!req.url.startsWith('/api/') || req.url.startsWith('/api/health')) {
    return;
  }
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return reply.code(401).send({ error: '请先登录' });
  }
  const user = await verifyAccessToken(token);
  if (!user) {
    return reply.code(401).send({ error: '登录已过期，请重新登录' });
  }
  req.authUser = user;
  req.authToken = token;
  req.supabase = createUserClient(token);
});

app.get('/api/me', async (req) => ({
  user: req.authUser
}));

await registerWorkspaceRoutes(app);
await registerChannelRoutes(app);
await registerConversationRoutes(app);

// Authenticated WebSocket stream scoped per workspaceId
app.get<{ Querystring: { token?: string; workspaceId?: string } }>(
  '/ws',
  { websocket: true },
  async (socket, req) => {
    const token = req.query.token || '';
    const workspaceId = req.query.workspaceId || '';
    const user = await verifyAccessToken(token);

    if (!user || !workspaceId) {
      socket.close(4001, 'Unauthorized');
      return;
    }

    const client = createUserClient(token);
    const { data: membership } = await client
      .from('workspace_members')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('user_id', user.id)
      .maybeSingle();

    if (!membership) {
      socket.close(4003, 'Forbidden');
      return;
    }

    const remove = wsHub.add({
      socket,
      userId: user.id,
      workspaceId,
      jwt: token
    });

    socket.on('close', remove);
    socket.on('error', remove);
  }
);

const stopPoller = startBackgroundSyncLoop(app.log);

const shutdown = async () => {
  stopPoller();
  await app.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: env.PORT, host: env.HOST });
