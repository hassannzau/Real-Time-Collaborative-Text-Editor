import { opToJson, type Op } from '../crdt'

/**
 * My ops that the server has not confirmed yet.
 *
 * - An op enters the outbox when I make an edit.
 * - It is "sent" once it has been published on the current connection.
 * - It leaves the outbox when the server sends it back (on the topic or in a catch-up): that is the
 *   acknowledgement, it is now saved in the op log.
 * - After a reconnect, everything still in the outbox is marked unsent and sent again. That is safe:
 *   the server skips ops it already has.
 *
 * Ops are compared by their JSON, so an op that comes back from the server (a different object
 * with the same content) is recognised. Two identical deletes (two users deleting the same char)
 * have the same JSON, so someone else's delete also acknowledges mine — correct, since the server
 * then already has that character deleted.
 */
export class Outbox {
  private readonly entries = new Map<string, { op: Op; sent: boolean }>()

  add(ops: readonly Op[]): void {
    for (const op of ops) {
      const key = opToJson(op)
      if (!this.entries.has(key)) {
        this.entries.set(key, { op, sent: false })
      }
    }
  }

  /** Returns the ops not yet sent on this connection (oldest first) and marks them as sent. */
  takeUnsent(): Op[] {
    const ops: Op[] = []
    for (const entry of this.entries.values()) {
      if (!entry.sent) {
        entry.sent = true
        ops.push(entry.op)
      }
    }
    return ops
  }

  /** The server confirmed this op: forget it. */
  acknowledge(op: Op): void {
    this.entries.delete(opToJson(op))
  }

  /** New connection: everything not confirmed must be sent again. */
  markAllUnsent(): void {
    for (const entry of this.entries.values()) {
      entry.sent = false
    }
  }

  get size(): number {
    return this.entries.size
  }
}
