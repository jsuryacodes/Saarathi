import type { ExtensionMessage } from '@saarathi/protocol';

/** One connected website instance (a browser tab today; a mobile session over a relay later). */
export interface Client {
  readonly id: string;
  /** Browser tab of the website, when it has one (used to give focus back after a handoff). */
  readonly tabId?: number;
  send(msg: ExtensionMessage): void;
}

export interface TransportHandlers {
  onConnect(client: Client): void;
  /** Raw, unvalidated data: the caller validates it with zod. */
  onMessage(client: Client, data: unknown): void;
  onDisconnect(client: Client): void;
}

/** How the background reaches websites. bridgeTransport today; a WebSocket relay can implement this later. */
export interface Transport {
  start(handlers: TransportHandlers): void;
  broadcast(msg: ExtensionMessage): void;
}
