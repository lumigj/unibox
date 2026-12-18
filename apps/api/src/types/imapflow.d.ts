declare module 'imapflow' {
  export interface ImapFlowOptions {
    host: string;
    port: number;
    secure?: boolean;
    auth?: {
      user: string;
      pass: string;
    };
    logger?: boolean;
    connectionTimeout?: number;
    greetingTimeout?: number;
    socketTimeout?: number;
  }

  export interface MailboxLockObject {
    release(): void;
  }

  export interface ListResponse {
    path: string;
    name: string;
    specialUse?: string;
    flags?: Set<string>;
  }

  export interface FetchMessageObject {
    uid: number;
    seq: number;
    envelope?: Record<string, unknown>;
    internalDate?: Date | string;
    source?: Buffer;
  }

  export class ImapFlow {
    mailbox: { exists: number; path: string } | false;
    constructor(options: ImapFlowOptions);
    connect(): Promise<void>;
    logout(): Promise<void>;
    close(): void;
    list(): Promise<ListResponse[]>;
    getMailboxLock(path: string): Promise<MailboxLockObject>;
    fetch(
      range: string,
      query: { uid?: boolean; envelope?: boolean; internalDate?: boolean; source?: boolean },
      options?: { uid?: boolean }
    ): AsyncGenerator<FetchMessageObject, void, unknown>;
  }
}
