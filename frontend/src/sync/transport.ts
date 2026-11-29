import { Client } from '@stomp/stompjs'

/**
 * The only network functions the SyncClient needs. The real version below uses STOMP over
 * WebSocket; tests use a fake one, so the sync logic can be tested without a server.
 */
export interface Transport {
  /** Starts connecting. Must call onConnect on every (re)connection and reconnect by itself. */
  start(handlers: { onConnect: () => void; onDisconnect: () => void }): void
  stop(): void
  /** Subscriptions are lost when the connection drops, so the SyncClient subscribes in onConnect. */
  subscribe(destination: string, onMessage: (body: string) => void): void
  publish(destination: string, body: string): void
}

/** WebSocket URL of the backend, on the same host as the page (Vite forwards /ws to port 8080). */
export function defaultWebSocketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${protocol}//${window.location.host}/ws`
}

/** The real transport: @stomp/stompjs. It reconnects automatically after `reconnectDelay` ms. */
export class StompTransport implements Transport {
  private readonly client: Client

  constructor(url: string = defaultWebSocketUrl()) {
    this.client = new Client({ brokerURL: url, reconnectDelay: 1000 })
  }

  start(handlers: { onConnect: () => void; onDisconnect: () => void }): void {
    this.client.onConnect = () => handlers.onConnect()
    this.client.onWebSocketClose = () => handlers.onDisconnect()
    this.client.activate()
  }

  stop(): void {
    void this.client.deactivate()
  }

  subscribe(destination: string, onMessage: (body: string) => void): void {
    this.client.subscribe(destination, (message) => onMessage(message.body))
  }

  publish(destination: string, body: string): void {
    this.client.publish({ destination, body, headers: { 'content-type': 'application/json' } })
  }
}
