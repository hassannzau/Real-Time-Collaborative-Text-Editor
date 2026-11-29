// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { HEAD, charId, compareIds } from './charId'
import type { Op } from './ops'
import { Replica } from './replica'

/** Types `text` at the end of the replica, one char at a time, and returns the ops. */
function type(r: Replica, text: string): Op[] {
  return [...text].map((c) => r.localInsert(r.length(), c))
}

function applyAll(r: Replica, ops: Op[]): void {
  ops.forEach((op) => r.apply(op))
}

// Same cases as ReplicaTest.java.

describe('Replica: local editing', () => {
  it('empty replica has empty text', () => {
    expect(new Replica('A').text()).toBe('')
  })

  it('local inserts build text', () => {
    const a = new Replica('A')
    a.localInsert(0, 'b')
    a.localInsert(0, 'a') // at the start
    a.localInsert(2, 'd') // at the end
    a.localInsert(2, 'c') // in the middle
    expect(a.text()).toBe('abcd')
  })

  it('local insert returns op with next id and left neighbour', () => {
    const a = new Replica('A')
    const first = a.localInsert(0, 'x')
    const second = a.localInsert(1, 'y')
    expect(first).toEqual({ type: 'insert', id: charId(1, 'A'), afterId: HEAD, ch: 'x' })
    expect(second).toEqual({ type: 'insert', id: charId(2, 'A'), afterId: charId(1, 'A'), ch: 'y' })
  })

  it('local delete removes visible char and returns op', () => {
    const a = new Replica('A')
    type(a, 'abc')
    const op = a.localDelete(1)
    expect(op).toEqual({ type: 'delete', targetId: charId(2, 'A') })
    expect(a.text()).toBe('ac')
    expect(a.length()).toBe(2)
  })

  it('indexes skip tombstones', () => {
    const a = new Replica('A')
    type(a, 'abc')
    a.localDelete(0) // "bc"
    a.localInsert(1, 'X') // between b and c
    expect(a.text()).toBe('bXc')
    a.localDelete(0) // delete b, not the tombstone a
    expect(a.text()).toBe('Xc')
  })

  it('bad indexes throw', () => {
    const a = new Replica('A')
    type(a, 'ab')
    expect(() => a.localInsert(3, 'x')).toThrow(RangeError)
    expect(() => a.localInsert(-1, 'x')).toThrow(RangeError)
    expect(() => a.localDelete(2)).toThrow(RangeError)
  })

  it('inserting more than one character at once throws', () => {
    expect(() => new Replica('A').localInsert(0, 'ab')).toThrow()
    expect(() => new Replica('A').localInsert(0, '')).toThrow()
  })
})

describe('Replica: Lamport clock', () => {
  it('clock grows with local inserts', () => {
    const a = new Replica('A')
    type(a, 'abc')
    expect(a.clock).toBe(3)
  })

  it('clock jumps to max of remote counter', () => {
    const a = new Replica('A')
    a.apply({ type: 'insert', id: charId(5, 'B'), afterId: HEAD, ch: 'x' })
    expect(a.clock).toBe(5)
    const mine = a.localInsert(1, 'y')
    expect(mine.id).toEqual(charId(6, 'A'))
  })
})

describe('Replica: remote ops and the insert rule', () => {
  it('remote ops reproduce the same text', () => {
    const a = new Replica('A')
    const ops = type(a, 'hello')
    ops.push(a.localDelete(0))
    const b = new Replica('B')
    applyAll(b, ops)
    expect(b.text()).toBe(a.text())
    expect(b.text()).toBe('ello')
  })

  it('concurrent inserts at the same position get the same order everywhere', () => {
    const a = new Replica('A')
    const b = new Replica('B')
    const fromA = a.localInsert(0, 'a') // (1,A)
    const fromB = b.localInsert(0, 'b') // (1,B)
    a.apply(fromB)
    b.apply(fromA)
    // (1,B) > (1,A), so 'b' comes first on both replicas.
    expect(a.text()).toBe('ba')
    expect(b.text()).toBe('ba')
  })

  it('concurrent inserts in the middle are ordered by id, biggest first', () => {
    const a = new Replica('A')
    const base = type(a, 'ac')
    const b = new Replica('B')
    applyAll(b, base)
    const x = a.localInsert(1, 'x') // (3,A) after 'a'
    const y = b.localInsert(1, 'y') // (3,B) after 'a'
    a.apply(y)
    b.apply(x)
    expect(a.text()).toBe('ayxc')
    expect(b.text()).toBe('ayxc')
  })

  it('concurrently typed words are not interleaved', () => {
    const a = new Replica('A')
    const b = new Replica('B')
    const fromA = type(a, 'ab')
    const fromB = type(b, 'xy')
    applyAll(a, fromB)
    applyAll(b, fromA)
    expect(a.text()).toBe('xyab')
    expect(b.text()).toBe('xyab')
  })

  it('bigger counter beats bigger siteId', () => {
    const a = new Replica('A')
    a.localInsert(0, 'p') // (1,A)
    a.localDelete(0)
    const q = a.localInsert(0, 'q') // (2,A) after HEAD
    const b = new Replica('B')
    const r = b.localInsert(0, 'r') // (1,B) after HEAD
    a.apply(r)
    expect(a.text()).toBe('qr')
    expect(compareIds(q.id, r.id)).toBeGreaterThan(0)
  })
})

describe('Replica: tombstones', () => {
  it('delete leaves a tombstone that can still be inserted after', () => {
    const a = new Replica('A')
    const ops = type(a, 'abc')
    const b = new Replica('B')
    applyAll(b, ops)
    const delB = a.localDelete(1) // A deletes 'b'
    const afterB = b.localInsert(2, 'X') // B concurrently types X after 'b'
    a.apply(afterB)
    b.apply(delB)
    expect(a.text()).toBe('aXc')
    expect(b.text()).toBe('aXc')
  })

  it('concurrent deletes of the same char are fine', () => {
    const a = new Replica('A')
    const ops = type(a, 'abc')
    const b = new Replica('B')
    applyAll(b, ops)
    const d1 = a.localDelete(1)
    const d2 = b.localDelete(1)
    a.apply(d2)
    b.apply(d1)
    expect(a.text()).toBe('ac')
    expect(b.text()).toBe('ac')
  })
})

describe('Replica: idempotency', () => {
  it('applying inserts twice changes nothing', () => {
    const a = new Replica('A')
    const ops = type(a, 'abc')
    const b = new Replica('B')
    applyAll(b, ops)
    applyAll(b, ops)
    expect(b.text()).toBe('abc')
    expect(b.pendingCount).toBe(0)
  })

  it('applying a delete twice changes nothing', () => {
    const a = new Replica('A')
    type(a, 'abc')
    const del = a.localDelete(0)
    a.apply(del)
    expect(a.text()).toBe('bc')
  })

  it('applying own op again changes nothing', () => {
    const a = new Replica('A')
    const op = a.localInsert(0, 'x')
    a.apply(op)
    expect(a.text()).toBe('x')
  })

  it('an equal op that is a different object is still recognised as a duplicate', () => {
    const a = new Replica('A')
    a.apply({ type: 'insert', id: charId(1, 'B'), afterId: HEAD, ch: 'x' })
    a.apply({ type: 'insert', id: charId(1, 'B'), afterId: HEAD, ch: 'x' })
    expect(a.text()).toBe('x')
  })

  it('deleting HEAD is ignored', () => {
    const a = new Replica('A')
    type(a, 'ab')
    a.apply({ type: 'delete', targetId: HEAD })
    expect(a.text()).toBe('ab')
  })
})

describe('Replica: pending buffer', () => {
  it('insert with missing parent waits in the pending buffer', () => {
    const a = new Replica('A')
    const ops = type(a, 'abc')
    const b = new Replica('B')

    b.apply(ops[2]) // 'c' arrives first: its parent 'b' is missing
    expect(b.text()).toBe('')
    expect(b.pendingCount).toBe(1)

    b.apply(ops[1]) // 'b' arrives: its parent 'a' is still missing
    expect(b.pendingCount).toBe(2)

    b.apply(ops[0]) // 'a' arrives: now everything can be applied
    expect(b.text()).toBe('abc')
    expect(b.pendingCount).toBe(0)
  })

  it('delete before insert waits in the pending buffer', () => {
    const a = new Replica('A')
    const ins = a.localInsert(0, 'x')
    const del = a.localDelete(0)
    const b = new Replica('B')
    b.apply(del)
    expect(b.pendingCount).toBe(1)
    b.apply(ins)
    expect(b.text()).toBe('')
    expect(b.pendingCount).toBe(0)
  })

  it('the same missing op twice is buffered once', () => {
    const a = new Replica('A')
    const ops = type(a, 'ab')
    const b = new Replica('B')
    b.apply(ops[1])
    b.apply({ ...ops[1] }) // equal content, different object
    expect(b.pendingCount).toBe(1)
  })

  it('siteId must not be empty', () => {
    expect(() => new Replica('')).toThrow()
  })
})

describe('Replica: knows()', () => {
  it('knows applied inserts and deletes', () => {
    const a = new Replica('A')
    const ins = a.localInsert(0, 'x')
    expect(a.knows(ins)).toBe(true)
    expect(a.knows({ type: 'insert', id: charId(9, 'B'), afterId: HEAD, ch: 'y' })).toBe(false)

    const del: Op = { type: 'delete', targetId: ins.id }
    expect(a.knows(del)).toBe(false) // 'x' is still visible
    a.apply(del)
    expect(a.knows(del)).toBe(true)
  })

  it('knows pending ops', () => {
    const a = new Replica('A')
    const orphan: Op = { type: 'insert', id: charId(2, 'B'), afterId: charId(1, 'B'), ch: 'z' }
    expect(a.knows(orphan)).toBe(false)
    a.apply(orphan)
    expect(a.knows(orphan)).toBe(true)
  })

  it('knows delete of HEAD', () => {
    expect(new Replica('A').knows({ type: 'delete', targetId: HEAD })).toBe(true)
  })
})

describe('Replica: snapshot()', () => {
  it('snapshot of an empty replica is empty', () => {
    expect(new Replica('A').snapshot()).toEqual([])
  })

  it('snapshot rebuilds the same text and tombstones', () => {
    const a = new Replica('A')
    type(a, 'abc')
    a.localDelete(1) // 'b' becomes a tombstone: "ac"
    a.localInsert(1, 'X') // "aXc"

    const copy = new Replica('C')
    applyAll(copy, a.snapshot())
    expect(copy.text()).toBe('aXc')
    expect(copy.snapshot()).toEqual(a.snapshot())
    expect(copy.clock).toBe(a.clock)
  })

  it('a replica loaded from a snapshot keeps converging with later ops', () => {
    const a = new Replica('A')
    type(a, 'ac')
    const copy = new Replica('C')
    applyAll(copy, a.snapshot())

    const y: Op = { type: 'insert', id: charId(3, 'B'), afterId: charId(1, 'A'), ch: 'y' }
    const x = a.localInsert(1, 'x') // (3,A) after 'a'
    copy.apply(x)
    copy.apply(y)
    a.apply(y)
    expect(copy.text()).toBe('ayxc')
    expect(a.text()).toBe('ayxc')
  })

  it('snapshot keeps pending ops', () => {
    const a = new Replica('A')
    const orphan: Op = { type: 'insert', id: charId(2, 'B'), afterId: charId(1, 'B'), ch: 'z' }
    a.apply(orphan)
    expect(a.snapshot()).toEqual([orphan])
  })
})

describe('Replica: apply() returns the visible text changes', () => {
  it('a remote insert reports its index', () => {
    const a = new Replica('A')
    const ops = type(a, 'ac')
    const b = new Replica('B')
    applyAll(b, ops)
    const x = a.localInsert(1, 'x')
    expect(b.apply(x)).toEqual([{ type: 'insert', index: 1, ch: 'x' }])
  })

  it('a remote delete reports the index the char had before deletion', () => {
    const a = new Replica('A')
    const ops = type(a, 'abc')
    const b = new Replica('B')
    applyAll(b, ops)
    expect(b.apply(a.localDelete(2))).toEqual([{ type: 'delete', index: 2 }])
  })

  it('tombstones are not counted in indexes', () => {
    const a = new Replica('A')
    const ops = type(a, 'abc')
    ops.push(a.localDelete(0)) // "bc"
    const b = new Replica('B')
    applyAll(b, ops)
    expect(b.apply(a.localInsert(2, 'z'))).toEqual([{ type: 'insert', index: 2, ch: 'z' }])
  })

  it('duplicates and deletes of tombstones report nothing', () => {
    const a = new Replica('A')
    const ins = a.localInsert(0, 'x')
    const del = a.localDelete(0)
    const b = new Replica('B')
    b.apply(ins)
    expect(b.apply(ins)).toEqual([])
    b.apply(del)
    expect(b.apply(del)).toEqual([])
  })

  it('an op waiting in the pending buffer reports nothing, until it is unblocked', () => {
    const a = new Replica('A')
    const ops = type(a, 'abc')
    const b = new Replica('B')
    expect(b.apply(ops[2])).toEqual([])
    expect(b.apply(ops[1])).toEqual([])
    // 'a' unblocks 'b', which unblocks 'c': three changes, in the order they happened.
    expect(b.apply(ops[0])).toEqual([
      { type: 'insert', index: 0, ch: 'a' },
      { type: 'insert', index: 1, ch: 'b' },
      { type: 'insert', index: 2, ch: 'c' },
    ])
  })
})
