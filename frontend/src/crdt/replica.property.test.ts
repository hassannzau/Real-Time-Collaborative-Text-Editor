// @vitest-environment node
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { HEAD, idKey } from './charId'
import type { Op } from './ops'
import { Replica, type TextChange } from './replica'

/** Applies text changes to a plain string, one after the other. */
function applyTextChanges(text: string, changes: TextChange[]): string {
  for (const c of changes) {
    text = c.type === 'insert'
      ? text.slice(0, c.index) + c.ch + text.slice(c.index)
      : text.slice(0, c.index) + text.slice(c.index + 1)
  }
  return text
}

/**
 * Property test, the same as ReplicaPropertiesTest.java (jqwik):
 * 3 replicas edit at random, ops are delivered in random order with duplicates, and at the end
 * every replica must show the same text. fast-check generates hundreds of random scenarios and
 * shrinks a failing one to a small example.
 */

const REPLICAS = 3

/**
 * One step of a scenario.
 * kind 0-4 = local insert, 5-6 = local delete, 7-9 = deliver one message to this replica.
 * pos is a random number used to choose the index / which message to deliver.
 */
interface Action {
  replica: number
  kind: number
  pos: number
  ch: string
}

const actionArb: fc.Arbitrary<Action> = fc.record({
  replica: fc.integer({ min: 0, max: REPLICAS - 1 }),
  kind: fc.integer({ min: 0, max: 9 }),
  pos: fc.integer({ min: 0, max: 1000 }),
  ch: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'),
})
const scenarioArb = fc.array(actionArb, { minLength: 1, maxLength: 80 })

/** Small seeded random number generator (mulberry32), so a failing run can be repeated. */
function seededRandom(seed: number): (max: number) => number {
  let a = seed >>> 0
  return (max) => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    const r = ((t ^ (t >>> 14)) >>> 0) / 4294967296
    return Math.floor(r * max)
  }
}

/** A message waiting in a replica's inbox; copies is 2 when it will arrive twice. */
interface Message {
  op: Op
  copies: number
}

/** Fake network: every op sent by one replica lands in the inbox of the other replicas. */
class Network {
  readonly replicas: Replica[] = []
  private readonly inboxes: Message[][] = []
  /** Ids of characters each replica has (used to decide what a causal delivery may send). */
  private readonly known: Set<string>[] = []
  private readonly random: (max: number) => number
  private readonly causal: boolean

  constructor(seed: number, causal: boolean) {
    this.random = seededRandom(seed)
    this.causal = causal
    for (let i = 0; i < REPLICAS; i++) {
      this.replicas.push(new Replica(`site${i}`))
      this.inboxes.push([])
      this.known.push(new Set([idKey(HEAD)]))
    }
  }

  send(from: number, op: Op): void {
    this.remember(from, op)
    for (let to = 0; to < REPLICAS; to++) {
      if (to !== from) {
        const copies = this.random(4) === 0 ? 2 : 1 // ~25% of messages are duplicated
        this.inboxes[to].push({ op, copies })
      }
    }
  }

  /** Delivers one randomly chosen message to replica `to`. Returns false if none could be. */
  deliverOne(to: number, pick: number): boolean {
    const inbox = this.inboxes[to]
    const candidates = inbox.filter((m) => !this.causal || this.dependencyKnown(to, m.op))
    if (candidates.length === 0) {
      return false
    }
    const m = candidates[pick % candidates.length]
    const replica = this.replicas[to]
    const before = replica.text()
    const changes = replica.apply(m.op)
    // Replaying the reported changes on the old text must give exactly the new text.
    // (This is what the editor does with remote ops.)
    expect(applyTextChanges(before, changes)).toBe(replica.text())
    this.remember(to, m.op)
    m.copies--
    if (m.copies === 0) {
      inbox.splice(inbox.indexOf(m), 1)
    }
    return true
  }

  /** Delivers everything that is left, in random order. */
  deliverAll(): void {
    for (let to = 0; to < REPLICAS; to++) {
      while (this.inboxes[to].length > 0) {
        const ok = this.deliverOne(to, this.random(1_000_000))
        expect(ok, 'causal delivery got stuck').toBe(true)
      }
    }
  }

  private dependencyKnown(replica: number, op: Op): boolean {
    const dependency = op.type === 'insert' ? op.afterId : op.targetId
    return this.known[replica].has(idKey(dependency))
  }

  private remember(replica: number, op: Op): void {
    if (op.type === 'insert') {
      this.known[replica].add(idKey(op.id))
    }
  }
}

function checkConvergence(actions: Action[], seed: number, causal: boolean): void {
  const net = new Network(seed, causal)

  for (const a of actions) {
    const r = net.replicas[a.replica]
    const before = r.text()
    if (a.kind <= 4) {
      const index = a.pos % (r.length() + 1)
      net.send(a.replica, r.localInsert(index, a.ch))
      // The user's edit must land exactly where they typed it.
      expect(r.text()).toBe(before.slice(0, index) + a.ch + before.slice(index))
    } else if (a.kind <= 6) {
      if (r.length() > 0) {
        const index = a.pos % r.length()
        net.send(a.replica, r.localDelete(index))
        expect(r.text()).toBe(before.slice(0, index) + before.slice(index + 1))
      }
    } else {
      net.deliverOne(a.replica, a.pos)
    }
  }
  net.deliverAll()

  const expected = net.replicas[0].text()
  for (const r of net.replicas) {
    expect(r.text(), `text of ${r.siteId}`).toBe(expected)
    expect(r.pendingCount, `pending of ${r.siteId}`).toBe(0)
  }

  // A new replica loaded from a snapshot must be identical (this is how clients load a document).
  const fromSnapshot = new Replica('loader')
  net.replicas[0].snapshot().forEach((op) => fromSnapshot.apply(op))
  expect(fromSnapshot.snapshot()).toEqual(net.replicas[0].snapshot())
}

describe('Replica properties', () => {
  it('replicas converge with causal delivery and duplicates', () => {
    fc.assert(
      fc.property(scenarioArb, fc.integer(), (actions, seed) => checkConvergence(actions, seed, true)),
      { numRuns: 500 },
    )
  })

  it('replicas converge with any delivery order and duplicates', () => {
    fc.assert(
      fc.property(scenarioArb, fc.integer(), (actions, seed) => checkConvergence(actions, seed, false)),
      { numRuns: 500 },
    )
  })
})
