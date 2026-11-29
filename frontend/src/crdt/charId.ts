/**
 * Unique identity of one character: (counter, siteId).
 * Same as CharId.java.
 *
 * - counter: the Lamport clock value of the replica when it created the character.
 * - siteId:  the name of the replica (user/browser tab) that created it.
 *
 * Ordering: compare counter first; if equal, compare siteId as a string.
 * JavaScript's `<` on strings compares UTF-16 code units, exactly like Java's String.compareTo,
 * so both languages put ids in the same order.
 */
export interface CharId {
  readonly counter: number
  readonly siteId: string
}

/** The virtual start of the document. "Insert after HEAD" means "insert at the very beginning". */
export const HEAD: CharId = Object.freeze({ counter: 0, siteId: '' })

export function charId(counter: number, siteId: string): CharId {
  return { counter, siteId }
}

/** Negative if a < b, 0 if equal, positive if a > b. */
export function compareIds(a: CharId, b: CharId): number {
  if (a.counter !== b.counter) {
    return a.counter < b.counter ? -1 : 1
  }
  if (a.siteId === b.siteId) {
    return 0
  }
  return a.siteId < b.siteId ? -1 : 1
}

export function isHead(id: CharId): boolean {
  return id.counter === HEAD.counter && id.siteId === HEAD.siteId
}

/**
 * A string version of the id, used as a Map key.
 * (JavaScript Maps compare objects by reference, so we can't use the object itself as a key.)
 * The counter is a number without ':', so "counter:siteId" is never ambiguous.
 */
export function idKey(id: CharId): string {
  return `${id.counter}:${id.siteId}`
}

export function idToString(id: CharId): string {
  return isHead(id) ? 'HEAD' : `(${id.counter},${id.siteId})`
}
