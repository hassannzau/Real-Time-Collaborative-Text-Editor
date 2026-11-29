// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { HEAD, charId } from './charId'
import { opFromJson, opToJson } from './opJson'
import type { Op } from './ops'

describe('opJson (same format as OpJsonTest.java)', () => {
  it('insert has the expected JSON format', () => {
    const op: Op = { type: 'insert', id: charId(2, 'A'), afterId: charId(1, 'A'), ch: 'b' }
    expect(opToJson(op)).toBe(
      '{"type":"insert","id":{"counter":2,"siteId":"A"},' +
        '"afterId":{"counter":1,"siteId":"A"},"ch":"b"}',
    )
  })

  it('delete has the expected JSON format', () => {
    const op: Op = { type: 'delete', targetId: charId(2, 'A') }
    expect(opToJson(op)).toBe('{"type":"delete","targetId":{"counter":2,"siteId":"A"}}')
  })

  it('HEAD is counter 0 and empty siteId', () => {
    const op: Op = { type: 'insert', id: charId(1, 'A'), afterId: HEAD, ch: 'x' }
    expect(opToJson(op)).toContain('"afterId":{"counter":0,"siteId":""}')
  })

  it('round trip', () => {
    const insert: Op = { type: 'insert', id: charId(7, 'site-1'), afterId: HEAD, ch: 'é' }
    const del: Op = { type: 'delete', targetId: charId(7, 'site-1') }
    expect(opFromJson(opToJson(insert))).toEqual(insert)
    expect(opFromJson(opToJson(del))).toEqual(del)
  })

  it('field order in the input does not matter', () => {
    const op = opFromJson(
      '{"ch":"z","afterId":{"siteId":"","counter":0},"id":{"siteId":"B","counter":4},"type":"insert"}',
    )
    expect(op).toEqual({ type: 'insert', id: charId(4, 'B'), afterId: HEAD, ch: 'z' })
  })

  it('output field order is fixed even if the input object was built in another order', () => {
    const messy = { ch: 'q', afterId: { siteId: '', counter: 0 }, id: { siteId: 'A', counter: 1 }, type: 'insert' }
    expect(opToJson(messy as Op)).toBe(
      '{"type":"insert","id":{"counter":1,"siteId":"A"},"afterId":{"counter":0,"siteId":""},"ch":"q"}',
    )
  })

  it('invalid JSON is rejected', () => {
    expect(() => opFromJson('{"type":"rename"}')).toThrow()
    expect(() => opFromJson('not json')).toThrow()
    expect(() => opFromJson('{"type":"insert","id":{"counter":1,"siteId":"A"},"afterId":{"counter":0,"siteId":""},"ch":"ab"}')).toThrow()
    expect(() => opFromJson('{"type":"delete","targetId":{"counter":"1","siteId":"A"}}')).toThrow()
  })
})
