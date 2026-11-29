import { compareIds, HEAD, idKey, type CharId } from './charId'
import { opToJson } from './opJson'
import type { Delete, Insert, Op } from './ops'

/**
 * A change of the VISIBLE text caused by applying an op. The editor uses it to update the screen.
 * `index` is the position in the text as it was just before this change.
 */
export type TextChange =
  | { readonly type: 'insert'; readonly index: number; readonly ch: string }
  | { readonly type: 'delete'; readonly index: number }

/** One character in the linked list. */
interface Node {
  readonly id: CharId
  readonly ch: string
  deleted: boolean
  next: Node | null
}

/**
 * One copy of the shared text, using the RGA (Replicated Growable Array) algorithm.
 * This is a line-by-line port of Replica.java and must behave exactly the same.
 *
 * Data structure:
 * - A singly linked list of nodes, starting at a fixed HEAD node. Every character ever inserted
 *   stays in the list; deleted ones are only marked as tombstones.
 * - A Map from id (as a string key) to its node, so "the node with id X" is found quickly.
 * - A Lamport clock, used to give new characters an id.
 * - A pending buffer for ops that arrived before the character they refer to.
 *
 * Lamport clock: before creating a character the replica does clock = clock + 1 and uses
 * (clock, siteId) as the id. When it sees a remote character with id (c, s) it does
 * clock = max(clock, c). So a new character always has a bigger counter than every character its
 * creator had already seen, in particular the one it was inserted after.
 */
export class Replica {
  readonly siteId: string
  private readonly head: Node = { id: HEAD, ch: '', deleted: false, next: null }
  private readonly nodes = new Map<string, Node>()
  /** Keyed by the op's JSON so the same op is only buffered once (like List.contains in Java). */
  private readonly pending = new Map<string, Op>()
  private _clock = 0

  constructor(siteId: string) {
    if (!siteId) {
      throw new Error('siteId must be a non-empty string')
    }
    this.siteId = siteId
    this.nodes.set(idKey(HEAD), this.head)
  }

  /** Current Lamport clock value (the counter of the last id this replica created or saw). */
  get clock(): number {
    return this._clock
  }

  /** Number of ops waiting for a missing character. */
  get pendingCount(): number {
    return this.pending.size
  }

  // ---------------------------------------------------------------- local edits

  /**
   * The local user typed `ch` at visible position `index` (0 = before the first character).
   * Applies the change here and returns the op to send to the other replicas.
   */
  localInsert(index: number, ch: string): Insert {
    if (ch.length !== 1) {
      throw new Error(`ch must be exactly one character, got "${ch}"`)
    }
    if (index < 0 || index > this.length()) {
      throw new RangeError(`insert index ${index}, length ${this.length()}`)
    }
    // The new character goes right after the visible character at index-1 (or after HEAD).
    const afterId = index === 0 ? HEAD : this.visibleNodeAt(index - 1).id
    this._clock++
    const op: Insert = { type: 'insert', id: { counter: this._clock, siteId: this.siteId }, afterId, ch }
    this.apply(op)
    return op
  }

  /**
   * The local user deleted the visible character at `index`.
   * Applies the change here and returns the op to send to the other replicas.
   */
  localDelete(index: number): Delete {
    if (index < 0 || index >= this.length()) {
      throw new RangeError(`delete index ${index}, length ${this.length()}`)
    }
    const op: Delete = { type: 'delete', targetId: this.visibleNodeAt(index).id }
    this.apply(op)
    return op
  }

  // ---------------------------------------------------------------- remote ops

  /**
   * Applies an op (from any replica, in any order, possibly more than once).
   * - Idempotent: an op that was already applied changes nothing.
   * - If the op refers to a character we don't have yet, it is stored in the pending buffer and
   *   retried each time another op is applied.
   *
   * Returns the changes of the visible text, in the order they happened (empty if nothing visible
   * changed). There can be more than one: this op may unblock ops from the pending buffer.
   * (Extra information for the editor only; Replica.java behaves the same but returns nothing.)
   */
  apply(op: Op): TextChange[] {
    const changes: TextChange[] = []
    if (!this.tryApply(op, changes)) {
      const key = opToJson(op)
      if (!this.pending.has(key)) {
        this.pending.set(key, op)
      }
      return changes
    }
    this.retryPending(changes)
    return changes
  }

  /**
   * Returns false if the op must wait because a character it needs is missing.
   * Visible changes are added to `changes`.
   */
  private tryApply(op: Op, changes: TextChange[]): boolean {
    if (op.type === 'insert') {
      if (this.nodes.has(idKey(op.id))) {
        return true // already applied: duplicate, ignore
      }
      if (!this.nodes.has(idKey(op.afterId))) {
        return false // the character we must go after hasn't arrived yet
      }
      const node = this.integrateInsert(op)
      changes.push({ type: 'insert', index: this.visibleIndexOf(node), ch: op.ch })
      return true
    }
    const target = this.nodes.get(idKey(op.targetId))
    if (target === undefined) {
      return false // can't delete what hasn't arrived yet
    }
    if (target !== this.head && !target.deleted) {
      changes.push({ type: 'delete', index: this.visibleIndexOf(target) })
      target.deleted = true // tombstone; deleting it again later changes nothing
    }
    return true
  }

  /** Keeps applying pending ops until none of them can make progress. */
  private retryPending(changes: TextChange[]): void {
    let progress = true
    while (progress && this.pending.size > 0) {
      progress = false
      for (const [key, op] of [...this.pending]) {
        if (this.tryApply(op, changes)) {
          this.pending.delete(key)
          progress = true
        }
      }
    }
  }

  /**
   * THE INSERT RULE (same as Replica.java, see the longer explanation there).
   *
   * Start at the parent P (the node with afterId). Skip every following node whose id is BIGGER
   * than the new id; stop at the first smaller one and insert there.
   *
   * - Siblings (inserted after the same P) end up sorted by id, biggest first, on every replica.
   * - Characters typed after a bigger sibling S have even bigger counters, so S's whole block is
   *   skipped together: words don't get mixed.
   * - Characters that already existed when the new one was created have smaller counters, so we
   *   stop there: the new character lands where the user typed it.
   */
  private integrateInsert(op: Insert): Node {
    let prev = this.nodes.get(idKey(op.afterId))!
    while (prev.next !== null && compareIds(prev.next.id, op.id) > 0) {
      prev = prev.next
    }
    const node: Node = { id: op.id, ch: op.ch, deleted: false, next: prev.next }
    prev.next = node
    this.nodes.set(idKey(op.id), node)

    this._clock = Math.max(this._clock, op.id.counter) // Lamport: we have now seen this counter
    return node
  }

  // ---------------------------------------------------------------- reading

  /** The visible text (all characters that are not tombstones). */
  text(): string {
    let s = ''
    for (let n = this.head.next; n !== null; n = n.next) {
      if (!n.deleted) {
        s += n.ch
      }
    }
    return s
  }

  /** Number of visible characters. */
  length(): number {
    let count = 0
    for (let n = this.head.next; n !== null; n = n.next) {
      if (!n.deleted) {
        count++
      }
    }
    return count
  }

  /** How many visible characters come before `node` (= its index if it is visible). */
  private visibleIndexOf(node: Node): number {
    let index = 0
    for (let n = this.head.next; n !== null && n !== node; n = n.next) {
      if (!n.deleted) {
        index++
      }
    }
    return index
  }

  /** The node of the visible character at `index` (tombstones are not counted). */
  private visibleNodeAt(index: number): Node {
    let i = 0
    for (let n = this.head.next; n !== null; n = n.next) {
      if (!n.deleted) {
        if (i === index) {
          return n
        }
        i++
      }
    }
    throw new RangeError(`index ${index}`)
  }

  // ---------------------------------------------------------------- helpers (same as Java)

  /**
   * True if applying `op` would change nothing, because it was already applied (or is already
   * waiting in the pending buffer). A delete of a character that is already a tombstone also
   * counts as known.
   */
  knows(op: Op): boolean {
    if (this.pending.has(opToJson(op))) {
      return true
    }
    if (op.type === 'insert') {
      return this.nodes.has(idKey(op.id))
    }
    const target = this.nodes.get(idKey(op.targetId))
    return target !== undefined && (target.deleted || target === this.head)
  }

  /**
   * The whole state as a list of ops. Applying them, in order, to a new empty replica rebuilds
   * exactly the same linked list (same order, same tombstones). Each node becomes "insert it
   * after the node before it", plus a delete if it is a tombstone; pending ops go at the end.
   */
  snapshot(): Op[] {
    const ops: Op[] = []
    let prev = this.head
    for (let n = this.head.next; n !== null; n = n.next) {
      ops.push({ type: 'insert', id: n.id, afterId: prev.id, ch: n.ch })
      if (n.deleted) {
        ops.push({ type: 'delete', targetId: n.id })
      }
      prev = n
    }
    ops.push(...this.pending.values())
    return ops
  }
}
