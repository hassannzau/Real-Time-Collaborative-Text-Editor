import type { CharId } from './charId'

/**
 * "Put character `ch`, with identity `id`, right after the character `afterId`."
 * `afterId` may be HEAD (insert at the beginning). Same as Insert.java.
 */
export interface Insert {
  readonly type: 'insert'
  readonly id: CharId
  readonly afterId: CharId
  /** Exactly one UTF-16 code unit (like a Java `char`). */
  readonly ch: string
}

/**
 * "Hide the character with id `targetId`." It becomes a tombstone. Same as Delete.java.
 */
export interface Delete {
  readonly type: 'delete'
  readonly targetId: CharId
}

/** An operation that replicas send to each other. */
export type Op = Insert | Delete
