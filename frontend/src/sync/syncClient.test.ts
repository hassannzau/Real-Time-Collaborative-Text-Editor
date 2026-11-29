// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Replica, opToJson, type Op, type TextChange } from '../crdt'
import { BATCH_DELAY_MS, MAX_OPS_PER_MESSAGE, SyncClient, type Status } from './syncClient'
import type { Transport } from './transport'

const DOC = 'doc-1'

/** A pretend network: records what is published and lets the test deliver messages. */
class FakeTransport implements Transport {
  published: { destination: string; body: unknown }[] = []
  private subscriptions = new Map<string, (body: string) => void>()
  private handlers: { onConnect: () => void; onDisconnect: () => void } | null = null
  stopped = false

  start(handlers: { onConnect: () => void; onDisconnect: () => void }): void {
    this.handlers = handlers
  }
  stop(): void {
    this.stopped = true
  }
  subscribe(destination: string, onMessage: (body: string) => void): void {
    this.subscriptions.set(destination, onMessage)
  }
  publish(destination: string, body: string): void {
    this.published.push({ destination, body: JSON.parse(body) })
  }

  // --- test controls
  connect(): void {
    this.handlers!.onConnect()
  }
  drop(): void {
    this.subscriptions.clear() // like a real broker: subscriptions die with the connection
    this.handlers!.onDisconnect()
  }
  deliver(destination: string, message: unknown): void {
    this.subscriptions.get(destination)!(JSON.stringify(message))
  }
  subscribedTo(): string[] {
    return [...this.subscriptions.keys()]
  }
  sentOps(): Op[] {
    return this.published
      .filter((p) => p.destination === `/app/doc/${DOC}/ops`)
      .flatMap((p) => (p.body as { ops: Op[] }).ops)
  }
  joins(): number[] {
    return this.published
      .filter((p) => p.destination === `/app/doc/${DOC}/join`)
      .map((p) => (p.body as { lastSeq: number }).lastSeq)
  }
}

function setup(lastSeq = 0) {
  const replica = new Replica('me')
  const transport = new FakeTransport()
  const statuses: Status[] = []
  const remoteChanges: TextChange[][] = []
  const client = new SyncClient(DOC, replica, lastSeq, transport, {
    onRemoteChanges: (c) => remoteChanges.push(c),
    onStatus: (s) => statuses.push(s),
  })
  client.start()
  return { replica, transport, client, statuses, remoteChanges }
}

/** Simulates my typing: apply locally, hand the ops to the client. */
function type(replica: Replica, client: SyncClient, text: string): Op[] {
  const ops = [...text].map((ch) => replica.localInsert(replica.length(), ch))
  client.sendLocal(ops)
  return ops
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('SyncClient: connecting and joining', () => {
  it('subscribes, then joins with lastSeq, and reports the status', () => {
    const { transport, statuses } = setup(7)
    expect(statuses).toEqual(['connecting'])
    transport.connect()
    expect(transport.subscribedTo()).toEqual([`/topic/doc/${DOC}`, '/user/queue/doc', '/user/queue/errors'])
    expect(transport.joins()).toEqual([7])
    expect(statuses).toEqual(['connecting', 'connected'])
  })

  it('shows "reconnecting" when the connection drops, and "connected" when it is back', () => {
    const { transport, statuses } = setup()
    transport.connect()
    transport.drop()
    transport.connect()
    expect(statuses).toEqual(['connecting', 'connected', 'reconnecting', 'connected'])
  })

  it('stop() closes the transport, and late messages are ignored', () => {
    const { replica, transport, client, remoteChanges } = setup()
    transport.connect()
    client.stop()
    expect(transport.stopped).toBe(true)
    transport.deliver(`/topic/doc/${DOC}`, { seq: 1, op: new Replica('other').localInsert(0, 'x') })
    expect(replica.text()).toBe('')
    expect(remoteChanges).toEqual([])
  })
})

describe('SyncClient: sending my ops', () => {
  it('collects ops for 50 ms and sends them in one message', () => {
    const { replica, transport, client } = setup()
    transport.connect()
    type(replica, client, 'ab')
    type(replica, client, 'c')
    expect(transport.sentOps()).toEqual([]) // not yet
    vi.advanceTimersByTime(BATCH_DELAY_MS)
    expect(transport.sentOps().map((o) => (o.type === 'insert' ? o.ch : ''))).toEqual(['a', 'b', 'c'])
    expect(transport.published.filter((p) => p.destination.endsWith('/ops'))).toHaveLength(1)
  })

  it('splits a big paste into several messages', () => {
    const { replica, transport, client } = setup()
    transport.connect()
    type(replica, client, 'x'.repeat(MAX_OPS_PER_MESSAGE * 2 + 5))
    vi.advanceTimersByTime(BATCH_DELAY_MS)
    const messages = transport.published.filter((p) => p.destination.endsWith('/ops'))
    expect(messages.map((m) => (m.body as { ops: Op[] }).ops.length)).toEqual([MAX_OPS_PER_MESSAGE, MAX_OPS_PER_MESSAGE, 5])
  })

  it('ops typed while offline are sent as soon as the connection is up', () => {
    const { replica, transport, client } = setup()
    type(replica, client, 'hi')
    vi.advanceTimersByTime(BATCH_DELAY_MS)
    expect(transport.sentOps()).toEqual([])
    transport.connect()
    expect(transport.sentOps()).toHaveLength(2)
  })

  it('my op coming back from the server confirms it', () => {
    const { replica, transport, client, remoteChanges } = setup()
    transport.connect()
    const [op] = type(replica, client, 'a')
    vi.advanceTimersByTime(BATCH_DELAY_MS)
    expect(client.unconfirmedCount).toBe(1)
    transport.deliver(`/topic/doc/${DOC}`, { seq: 1, op })
    expect(client.unconfirmedCount).toBe(0)
    expect(remoteChanges).toEqual([]) // my own op does not change my editor again
  })

  it('after a reconnect, only unconfirmed ops are sent again', () => {
    const { replica, transport, client } = setup()
    transport.connect()
    const ops = type(replica, client, 'abc')
    vi.advanceTimersByTime(BATCH_DELAY_MS)
    transport.deliver(`/topic/doc/${DOC}`, { seq: 1, op: ops[0] }) // only 'a' was confirmed
    transport.drop()
    transport.published = []
    transport.connect()
    expect(transport.sentOps()).toEqual([ops[1], ops[2]])
  })

  it('ops confirmed in the catch-up after a reconnect are not waited for any more', () => {
    const { replica, transport, client } = setup()
    transport.connect()
    const ops = type(replica, client, 'ab')
    vi.advanceTimersByTime(BATCH_DELAY_MS)
    transport.drop() // the server saved both, but the broadcast was lost with the connection
    transport.connect()
    transport.deliver('/user/queue/doc', {
      documentId: DOC,
      ops: [{ seq: 1, op: ops[0] }, { seq: 2, op: ops[1] }],
    })
    expect(client.unconfirmedCount).toBe(0)
  })
})

describe('SyncClient: receiving ops', () => {
  it('remote ops update the replica and are reported as text changes', () => {
    const { replica, transport, remoteChanges } = setup()
    transport.connect()
    const other = new Replica('other')
    const op = other.localInsert(0, 'z')
    transport.deliver(`/topic/doc/${DOC}`, { seq: 1, op: JSON.parse(opToJson(op)) })
    expect(replica.text()).toBe('z')
    expect(remoteChanges).toEqual([[{ type: 'insert', index: 0, ch: 'z' }]])
  })

  it('the catch-up is applied and moves lastSeq', () => {
    const { replica, transport, client } = setup()
    transport.connect()
    const other = new Replica('other')
    const ops = [other.localInsert(0, 'o'), other.localInsert(1, 'k')]
    transport.deliver('/user/queue/doc', { documentId: DOC, ops: ops.map((op, i) => ({ seq: i + 1, op })) })
    expect(replica.text()).toBe('ok')
    expect(client.lastKnownSeq).toBe(2)
  })

  it('a catch-up for another document is ignored', () => {
    const { replica, transport } = setup()
    transport.connect()
    const op = new Replica('other').localInsert(0, 'x')
    transport.deliver('/user/queue/doc', { documentId: 'another-doc', ops: [{ seq: 1, op }] })
    expect(replica.text()).toBe('')
  })

  it('lastSeq does not jump ahead before the catch-up arrived (no ops are skipped after a drop)', () => {
    const { transport, client } = setup(2)
    transport.connect()
    const other = new Replica('other')
    const late = other.localInsert(0, 'x')
    // seq 5 arrives on the topic, but seqs 3 and 4 (in the catch-up) have not arrived yet.
    transport.deliver(`/topic/doc/${DOC}`, { seq: 5, op: late })
    expect(client.lastKnownSeq).toBe(2)
    transport.drop()
    transport.connect()
    expect(transport.joins()).toEqual([2, 2]) // rejoin still asks for everything after 2
  })

  it('after the catch-up, topic ops move lastSeq forward', () => {
    const { transport, client } = setup()
    transport.connect()
    const other = new Replica('other')
    const a = other.localInsert(0, 'a')
    const b = other.localInsert(1, 'b')
    transport.deliver(`/topic/doc/${DOC}`, { seq: 2, op: b }) // arrives before the catch-up
    transport.deliver('/user/queue/doc', { documentId: DOC, ops: [{ seq: 1, op: a }] })
    expect(client.lastKnownSeq).toBe(2)
    const c = other.localInsert(2, 'c')
    transport.deliver(`/topic/doc/${DOC}`, { seq: 3, op: c })
    expect(client.lastKnownSeq).toBe(3)
  })
})
