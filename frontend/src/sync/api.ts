import { opFromObject, type Op } from '../crdt'

/** What GET /api/documents/{id} returns. `state` is a list of ops that rebuilds the server's replica. */
export interface DocumentData {
  id: string
  title: string
  text: string
  state: Op[]
  lastSeq: number
}

export class DocumentNotFoundError extends Error {
  constructor(id: string) {
    super(`Document not found: ${id}`)
  }
}

/** POST /api/documents. Returns the new document's id. */
export async function createDocument(title?: string): Promise<string> {
  const res = await fetch('/api/documents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  })
  if (!res.ok) {
    throw new Error(`Could not create a document (HTTP ${res.status})`)
  }
  const body = (await res.json()) as { id: string }
  return body.id
}

/** GET /api/documents/{id}. */
export async function getDocument(id: string): Promise<DocumentData> {
  const res = await fetch(`/api/documents/${encodeURIComponent(id)}`)
  if (res.status === 404) {
    throw new DocumentNotFoundError(id)
  }
  if (!res.ok) {
    throw new Error(`Could not load the document (HTTP ${res.status})`)
  }
  const body = (await res.json()) as Omit<DocumentData, 'state'> & { state: unknown[] }
  return { ...body, state: body.state.map(opFromObject) }
}

/**
 * A random id for this browser tab. Every tab gets its own, so ids (counter, siteId) never clash.
 * (crypto.getRandomValues also works on plain http, unlike crypto.randomUUID.)
 */
export function newSiteId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
