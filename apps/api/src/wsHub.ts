import type { WebSocket } from 'ws';
import type { RealtimeEvent } from '@unibox/shared';

interface ConnectedClient {
  socket: WebSocket;
  userId: string;
  workspaceId: string;
  jwt: string;
}

class WsHub {
  private clients = new Set<ConnectedClient>();

  add(client: ConnectedClient): () => void {
    this.clients.add(client);
    return () => {
      this.clients.delete(client);
    };
  }

  broadcast(workspaceId: string, event: RealtimeEvent): void {
    const payload = JSON.stringify(event);
    for (const c of this.clients) {
      if (c.workspaceId === workspaceId && c.socket.readyState === 1) {
        c.socket.send(payload);
      }
    }
  }

  /**
   * Returns one active JWT per online workspace so the server can run
   * background incremental IMAP syncs even before a service-role key is set.
   */
  getActiveWorkspaceTokens(): Map<string, string> {
    const map = new Map<string, string>();
    for (const c of this.clients) {
      if (c.socket.readyState === 1 && !map.has(c.workspaceId)) {
        map.set(c.workspaceId, c.jwt);
      }
    }
    return map;
  }
}

export const wsHub = new WsHub();
