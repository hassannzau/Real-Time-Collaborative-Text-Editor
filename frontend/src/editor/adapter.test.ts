// @vitest-environment node
import { history, undo } from '@codemirror/commands'
import { EditorSelection, EditorState, type TransactionSpec } from '@codemirror/state'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { Replica, type Op } from '../crdt'
import { opsForTransaction, remoteChange, remoteTransaction } from './adapter'

/**
 * A fake "client": a CodeMirror state (no view needed) plus its replica.
 * edit() simulates the user typing; receive() simulates remote ops arriving.
 */
class FakeEditor {
  state: EditorState
  readonly replica: Replica

  constructor(siteId: string, initialOps: Op[] = []) {
    this.replica = new Replica(siteId)
    initialOps.forEach((op) => this.replica.apply(op))
    this.state = EditorState.create({ doc: this.replica.text() })
  }

  /** A local edit: returns the ops the adapter produced. */
  edit(spec: TransactionSpec): Op[] {
    const tr = this.state.update(spec)
    this.state = tr.state
    return opsForTransaction(this.replica, tr)
  }

  /** Remote ops arrive: apply to the replica, then show the changes in the editor. */
  receive(ops: Op[]): Op[] {
    const echoed: Op[] = []
    for (const op of ops) {
      const changes = this.replica.apply(op)
      const tr = this.state.update(remoteTransaction(this.state, changes))
      this.state = tr.state
      echoed.push(...opsForTransaction(this.replica, tr)) // must stay empty
    }
    return echoed
  }

  get doc(): string {
    return this.state.doc.toString()
  }

  /** Main cursor position. */
  get cursor(): number {
    return this.state.selection.main.head
  }
}

describe('local edits -> ops', () => {
  it('typing one character gives one insert op', () => {
    const ed = new FakeEditor('A')
    const ops = ed.edit({ changes: { from: 0, insert: 'x' } })
    expect(ops).toHaveLength(1)
    expect(ops[0]).toMatchObject({ type: 'insert', ch: 'x' })
    expect(ed.replica.text()).toBe('x')
  })

  it('pasting text gives one insert per character, in order', () => {
    const ed = new FakeEditor('A')
    const ops = ed.edit({ changes: { from: 0, insert: 'hello' } })
    expect(ops).toHaveLength(5)
    expect(ed.replica.text()).toBe('hello')
  })

  it('line breaks are characters too', () => {
    const ed = new FakeEditor('A')
    ed.edit({ changes: { from: 0, insert: 'one\ntwo' } })
    expect(ed.replica.text()).toBe('one\ntwo')
    expect(ed.state.doc.lines).toBe(2)
  })

  it('deleting a range gives one delete per character', () => {
    const ed = new FakeEditor('A')
    ed.edit({ changes: { from: 0, insert: 'abcdef' } })
    const ops = ed.edit({ changes: { from: 1, to: 4 } })
    expect(ops.map((o) => o.type)).toEqual(['delete', 'delete', 'delete'])
    expect(ed.replica.text()).toBe('aef')
  })

  it('replacing a selection deletes then inserts', () => {
    const ed = new FakeEditor('A')
    ed.edit({ changes: { from: 0, insert: 'cat' } })
    ed.edit({ changes: { from: 0, to: 3, insert: 'dog' } })
    expect(ed.replica.text()).toBe('dog')
  })

  it('several changes in one transaction (e.g. multiple cursors) use the right positions', () => {
    const ed = new FakeEditor('A')
    ed.edit({ changes: { from: 0, insert: 'abc' } })
    // Insert X at 0, delete 'b' (1-2), insert Y at 3 — all positions in the OLD document.
    ed.edit({ changes: [{ from: 0, insert: 'X' }, { from: 1, to: 2 }, { from: 3, insert: 'YY' }] })
    expect(ed.doc).toBe('XacYY')
    expect(ed.replica.text()).toBe('XacYY')
  })

  it('moving the cursor gives no ops', () => {
    const ed = new FakeEditor('A')
    ed.edit({ changes: { from: 0, insert: 'abc' } })
    expect(ed.edit({ selection: { anchor: 1 } })).toEqual([])
  })
})

describe('remote ops -> editor', () => {
  it('remote inserts and deletes appear in the editor', () => {
    const alice = new FakeEditor('alice')
    const bob = new FakeEditor('bob')
    bob.receive(alice.edit({ changes: { from: 0, insert: 'hello world' } }))
    expect(bob.doc).toBe('hello world')
    bob.receive(alice.edit({ changes: { from: 5, to: 11 } }))
    expect(bob.doc).toBe('hello')
  })

  it('remote changes are labelled and never turned into ops again', () => {
    const alice = new FakeEditor('alice')
    const bob = new FakeEditor('bob')
    const echoed = bob.receive(alice.edit({ changes: { from: 0, insert: 'abc' } }))
    expect(echoed).toEqual([])

    const tr = bob.state.update(remoteTransaction(bob.state, [{ type: 'insert', index: 0, ch: 'z' }]))
    expect(tr.annotation(remoteChange)).toBe(true)
  })

  it('my own ops coming back from the server change nothing', () => {
    const alice = new FakeEditor('alice')
    const ops = alice.edit({ changes: { from: 0, insert: 'abc' } })
    alice.receive(ops)
    expect(alice.doc).toBe('abc')
  })

  it('text inserted before my cursor pushes it right (it stays next to the same character)', () => {
    const alice = new FakeEditor('alice')
    const bob = new FakeEditor('bob')
    bob.receive(alice.edit({ changes: { from: 0, insert: 'hello world' } }))
    bob.edit({ selection: { anchor: 8 } }) // bob's cursor: "hello wo|rld"
    bob.receive(alice.edit({ changes: { from: 0, insert: '>> ' } }))
    expect(bob.doc).toBe('>> hello world')
    expect(bob.cursor).toBe(11) // still "hello wo|rld"
  })

  it('text inserted after my cursor does not move it', () => {
    const alice = new FakeEditor('alice')
    const bob = new FakeEditor('bob')
    bob.receive(alice.edit({ changes: { from: 0, insert: 'hello' } }))
    bob.edit({ selection: { anchor: 2 } })
    bob.receive(alice.edit({ changes: { from: 5, insert: '!!!' } }))
    expect(bob.cursor).toBe(2)
  })

  it('text deleted before my cursor pulls it left', () => {
    const alice = new FakeEditor('alice')
    const bob = new FakeEditor('bob')
    bob.receive(alice.edit({ changes: { from: 0, insert: 'abcdef' } }))
    bob.edit({ selection: { anchor: 5 } }) // "abcde|f"
    bob.receive(alice.edit({ changes: { from: 0, to: 2 } }))
    expect(bob.doc).toBe('cdef')
    expect(bob.cursor).toBe(3) // still "cde|f"
  })

  it('my selection keeps covering the same text', () => {
    const alice = new FakeEditor('alice')
    const bob = new FakeEditor('bob')
    bob.receive(alice.edit({ changes: { from: 0, insert: 'one two three' } }))
    bob.edit({ selection: EditorSelection.single(4, 7) }) // "two"
    bob.receive(alice.edit({ changes: { from: 0, insert: 'zero ' } }))
    const sel = bob.state.selection.main
    expect(bob.doc.slice(sel.from, sel.to)).toBe('two')
  })

  it('undo only undoes my own edits, not remote ones', () => {
    let state = EditorState.create({ doc: '', extensions: [history()] })
    state = state.update({ changes: { from: 0, insert: 'mine' } }).state // my edit
    state = state.update(remoteTransaction(state, [{ type: 'insert', index: 0, ch: 'R' }])).state
    expect(state.doc.toString()).toBe('Rmine')

    undo({ state, dispatch: (tr) => (state = tr.state) })
    expect(state.doc.toString()).toBe('R') // my "mine" is undone, the remote 'R' stays
  })
})

describe('two editors typing at the same time', () => {
  it('concurrent typing at the same position ends with the same text in both editors', () => {
    const alice = new FakeEditor('alice')
    const bob = new FakeEditor('bob')
    const base = alice.edit({ changes: { from: 0, insert: 'ac' } })
    bob.receive(base)

    // Both type at position 1 before seeing each other's change.
    const fromAlice = alice.edit({ changes: { from: 1, insert: 'xx' } })
    const fromBob = bob.edit({ changes: { from: 1, insert: 'yy' } })
    alice.receive(fromBob)
    bob.receive(fromAlice)

    expect(alice.doc).toBe(bob.doc)
    expect(alice.doc).toBe(alice.replica.text())
    expect(alice.doc).toMatch(/^a(xxyy|yyxx)c$/) // words are not mixed
  })

  it('property: random concurrent edits in two editors converge, and each editor always equals its replica', () => {
    // An edit: replace [from, from+deleteCount) with `insert`; positions are taken modulo the length.
    const editArb = fc.record({
      who: fc.constantFrom(0, 1),
      from: fc.nat(1000),
      deleteCount: fc.nat(3),
      insert: fc.string({ maxLength: 3, unit: fc.constantFrom('a', 'b', 'c', '\n', ' ') }),
      deliver: fc.boolean(),
    })
    fc.assert(
      fc.property(fc.array(editArb, { maxLength: 40 }), (edits) => {
        const editors = [new FakeEditor('alice'), new FakeEditor('bob')]
        const inbox: Op[][] = [[], []] // ops waiting to reach editor 0 / 1

        for (const e of edits) {
          const me = editors[e.who]
          const len = me.state.doc.length
          const from = e.from % (len + 1)
          const to = Math.min(len, from + e.deleteCount)
          const ops = me.edit({ changes: { from, to, insert: e.insert } })
          inbox[1 - e.who].push(...ops)
          expect(me.doc).toBe(me.replica.text())

          if (e.deliver) {
            // The other editor receives everything sent to it so far.
            const other = editors[1 - e.who]
            expect(other.receive(inbox[1 - e.who].splice(0))).toEqual([])
            expect(other.doc).toBe(other.replica.text())
          }
        }
        editors[0].receive(inbox[0].splice(0))
        editors[1].receive(inbox[1].splice(0))

        expect(editors[0].doc).toBe(editors[1].doc)
        expect(editors[0].doc).toBe(editors[0].replica.text())
      }),
      { numRuns: 300 },
    )
  })
})
