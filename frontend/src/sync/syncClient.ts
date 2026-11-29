import { opFromObject, type Op, type Replica, type TextChange } from '../crdt'
import { Outbox } from './outbox'
import type { Transport } from './transport'

export type Status = 'connecting' | 'connected' | 'reconnecting'

export interface SyncCallbacks {
  /** Remote ops changed the visible text: show these changes in the editor. */
  onRemoteChanges: (changes: TextChange[]) => void
  onStatus: (status: Status) => void
}

/** How long local ops are collected before they are sent together. */
export const BATCH_DELAY_MS = 50
/** Max ops per message: keeps every message well below the server's 64 KB limit (~100 bytes/op). */
export const MAX_OPS_PER_MESSAGE = 100

/**
 * Keeps one document in sync with the server.
 *
 * On every (re)connection:
 *   1. subscribe to /topic/doc/{id} (everybody's new ops) and /user/queue/doc (my catch-up);
 *   2. send a join with lastSeq: "send me everything after this";
 *   3. resend every op still in the outbox.
 *
 * lastSeq = the highest seq I have for sure, used for the next join. While joining, an op can
 * arrive on the topic BEFORE the catch-up (which contains older ops). So lastSeq is only moved
 * forward once the catch-up has arrived; otherwise a disconnect at that moment would skip ops.
 */
export class SyncClient {
  private readonly documentId: string
  private readonly replica: Replica
  private readonly transport: Transport
  private readonly callbacks: SyncCallbacks
  private readonly outbox = new Outbox()

  private lastSeq: number
  private connected = false
  private joined = false // has the catch-up of the current connection arrived?
  private highestTopicSeq = 0 // highest seq seen on the topic while waiting for the catch-up
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private stopped = false

  constructor(documentId: string, replica: Replica, lastSeq: number, transport: Transport, callbacks: SyncCallbacks) {
    this.documentId = documentId
    this.replica = replica
    this.lastSeq = lastSeq
    this.transport = transport
    this.callbacks = callbacks
  }

  start(): void {
    this.callbacks.onStatus('connecting')
    this.transport.start({
      onConnect: () => this.handleConnect(),
      onDisconnect: () => this.handleDisconnect(),
    })
  }

  stop(): void {
    this.stopped = true
    this.cancelFlush()
    this.transport.stop()
  }

  /** My local edits (already applied to the replica). They are sent within BATCH_DELAY_MS. */
  sendLocal(ops: readonly Op[]): void {
    this.outbox.add(ops)
    if (this.flushTimer === null) {
      this.flushTimer = setTimeout(() => this.flush(), BATCH_DELAY_MS)
    }
  }

  /** Number of my ops not yet confirmed by the server (shown for debugging / tests). */
  get unconfirmedCount(): number {
    return this.outbox.size
  }

  /** The seq the next join will use. */
  get lastKnownSeq(): number {
    return this.lastSeq
  }

  // ---------------------------------------------------------------- connection events

  private handleConnect(): void {
    this.connected = true
    this.joined = false
    this.highestTopicSeq = 0

    this.transport.subscribe(`/topic/doc/${this.documentId}`, (body) => this.onTopicMessage(body))
    this.transport.subscribe('/user/queue/doc', (body) => this.onCatchUp(body))
    this.transport.subscribe('/user/queue/errors', (body) => console.warn('Server error:', body))
    this.transport.publish(`/app/doc/${this.documentId}/join`, JSON.stringify({ lastSeq: this.lastSeq }))

    this.outbox.markAllUnsent() // anything not confirmed may have been lost with the old connection
    this.flush()
    this.callbacks.onStatus('connected')
  }

  private handleDisconnect(): void {
    this.connected = false
    this.cancelFlush()
    if (!this.stopped) {
      this.callbacks.onStatus('reconnecting')
    }
  }

  // ---------------------------------------------------------------- sending

  private flush(): void {
    this.cancelFlush()
    if (!this.connected) {
      return // handleConnect() will flush when the connection is back
    }
    const ops = this.outbox.takeUnsent()
    for (let i = 0; i < ops.length; i += MAX_OPS_PER_MESSAGE) {
      const chunk = ops.slice(i, i + MAX_OPS_PER_MESSAGE)
      this.transport.publish(`/app/doc/${this.documentId}/ops`, JSON.stringify({ ops: chunk }))
    }
  }

  private cancelFlush(): void {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
  }

  // ---------------------------------------------------------------- receiving

  /** {"seq": 12, "op": {...}} from /topic/doc/{id}. */
  private onTopicMessage(body: string): void {
    const message = JSON.parse(body) as { seq: number; op: unknown }
    this.receive(opFromObject(message.op))
    if (this.joined) {
      this.lastSeq = Math.max(this.lastSeq, message.seq)
    } else {
      this.highestTopicSeq = Math.max(this.highestTopicSeq, message.seq)
    }
  }

  /** {"documentId": "...", "ops": [{"seq": 1, "op": {...}}, ...]} from /user/queue/doc. */
  private onCatchUp(body: string): void {
    const message = JSON.parse(body) as { documentId: string; ops: { seq: number; op: unknown }[] }
    if (message.documentId !== this.documentId) {
      return
    }
    for (const item of message.ops) {
      this.receive(opFromObject(item.op))
      this.lastSeq = Math.max(this.lastSeq, item.seq)
    }
    // Everything up to the join is now here, so topic ops seen meanwhile are safe to count too.
    this.lastSeq = Math.max(this.lastSeq, this.highestTopicSeq)
    this.joined = true
  }

  /** One op from the server: confirms it if it is mine, applies it, and updates the editor. */
  private receive(op: Op): void {
    if (this.stopped) {
      return // a late message after stop(): the editor is gone, don't touch the replica
    }
    this.outbox.acknowledge(op)
    const changes = this.replica.apply(op) // my own ops change nothing here: already applied
    if (changes.length > 0) {
      this.callbacks.onRemoteChanges(changes)
    }
  }
}
