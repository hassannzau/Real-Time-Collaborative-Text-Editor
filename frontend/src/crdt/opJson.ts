import type { CharId } from './charId'
import type { Op } from './ops'

/**
 * Converts ops to and from JSON. Same format as OpJson.java (also the same field order):
 *
 *   {"type":"insert","id":{"counter":2,"siteId":"A"},"afterId":{"counter":1,"siteId":"A"},"ch":"b"}
 *   {"type":"delete","targetId":{"counter":2,"siteId":"A"}}
 *
 * HEAD is written as {"counter":0,"siteId":""}.
 */
export function opToJson(op: Op): string {
  return JSON.stringify(toPlain(op))
}

export function opFromJson(json: string): Op {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    throw new Error(`Invalid op JSON: ${json}`)
  }
  return opFromObject(value)
}

/**
 * Builds a clean Op from an already-parsed JSON value (for example one element of an array).
 * Throws if the value does not have the right shape.
 */
export function opFromObject(value: unknown): Op {
  const v = value as Record<string, unknown>
  if (v?.type === 'insert') {
    const ch = v.ch
    if (typeof ch !== 'string' || ch.length !== 1) {
      throw new Error(`Invalid op: ch must be one character: ${JSON.stringify(value)}`)
    }
    return { type: 'insert', id: readId(v.id), afterId: readId(v.afterId), ch }
  }
  if (v?.type === 'delete') {
    return { type: 'delete', targetId: readId(v.targetId) }
  }
  throw new Error(`Invalid op JSON: ${JSON.stringify(value)}`)
}

/** Copies the op into a new object with the fields in the same order Java writes them. */
function toPlain(op: Op): object {
  if (op.type === 'insert') {
    return { type: 'insert', id: plainId(op.id), afterId: plainId(op.afterId), ch: op.ch }
  }
  return { type: 'delete', targetId: plainId(op.targetId) }
}

function plainId(id: CharId): CharId {
  return { counter: id.counter, siteId: id.siteId }
}

function readId(value: unknown): CharId {
  const v = value as Record<string, unknown>
  if (!Number.isInteger(v?.counter) || typeof v?.siteId !== 'string') {
    throw new Error(`Invalid char id: ${JSON.stringify(value)}`)
  }
  return { counter: v.counter as number, siteId: v.siteId }
}
