// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { HEAD, charId, opFromJson, opToJson, type Op } from '../crdt'
import { Outbox } from './outbox'

const insA: Op = { type: 'insert', id: charId(1, 'A'), afterId: HEAD, ch: 'a' }
const insB: Op = { type: 'insert', id: charId(2, 'A'), afterId: charId(1, 'A'), ch: 'b' }
const delA: Op = { type: 'delete', targetId: charId(1, 'A') }

describe('Outbox', () => {
  it('gives each new op once, oldest first', () => {
    const box = new Outbox()
    box.add([insA, insB])
    expect(box.takeUnsent()).toEqual([insA, insB])
    expect(box.takeUnsent()).toEqual([])
    box.add([delA])
    expect(box.takeUnsent()).toEqual([delA])
    expect(box.size).toBe(3)
  })

  it('adding the same op twice keeps one copy', () => {
    const box = new Outbox()
    box.add([insA, insA])
    expect(box.size).toBe(1)
  })

  it('an acknowledged op is forgotten, even if the server sends an equal copy', () => {
    const box = new Outbox()
    box.add([insA, insB])
    box.acknowledge(opFromJson(opToJson(insA))) // a different object with the same content
    expect(box.size).toBe(1)
  })

  it('after a reconnect, unconfirmed ops are sent again', () => {
    const box = new Outbox()
    box.add([insA, insB])
    box.takeUnsent()
    box.acknowledge(insA)
    box.markAllUnsent()
    expect(box.takeUnsent()).toEqual([insB])
  })

  it("someone else's identical delete confirms mine", () => {
    const box = new Outbox()
    box.add([delA])
    box.acknowledge({ type: 'delete', targetId: charId(1, 'A') })
    expect(box.size).toBe(0)
  })
})
