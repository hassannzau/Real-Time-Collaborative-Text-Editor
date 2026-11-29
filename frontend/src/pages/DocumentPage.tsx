import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { CollabEditor } from '../components/CollabEditor'
import { ShareLink } from '../components/ShareLink'
import { StatusBadge } from '../components/StatusBadge'
import { Replica } from '../crdt'
import { DocumentNotFoundError, getDocument, newSiteId } from '../sync/api'
import type { Status } from '../sync/syncClient'

type Loaded = { title: string; replica: Replica; lastSeq: number }
type PageState = { kind: 'loading' } | { kind: 'not-found' } | { kind: 'error'; message: string } | ({ kind: 'ready' } & Loaded)

/** /doc/{id}: loads the document by REST, then shows the live editor. */
export function DocumentPage() {
  const { id = '' } = useParams()
  const [page, setPage] = useState<PageState>({ kind: 'loading' })
  const [status, setStatus] = useState<Status>('connecting')

  useEffect(() => {
    let cancelled = false
    setPage({ kind: 'loading' })
    getDocument(id)
      .then((doc) => {
        // Rebuild the server's replica in this tab, with a fresh siteId for this tab.
        const replica = new Replica(newSiteId())
        doc.state.forEach((op) => replica.apply(op))
        if (!cancelled) {
          setPage({ kind: 'ready', title: doc.title, replica, lastSeq: doc.lastSeq })
        }
      })
      .catch((e) => {
        if (cancelled) return
        if (e instanceof DocumentNotFoundError) {
          setPage({ kind: 'not-found' })
        } else {
          setPage({ kind: 'error', message: e instanceof Error ? e.message : String(e) })
        }
      })
    return () => {
      cancelled = true
    }
  }, [id])

  if (page.kind === 'loading') {
    return <main className="message">Loading…</main>
  }
  if (page.kind === 'not-found') {
    return (
      <main className="message">
        <p>This document does not exist.</p>
        <Link to="/">Back to start</Link>
      </main>
    )
  }
  if (page.kind === 'error') {
    return (
      <main className="message">
        <p className="error">{page.message}</p>
        <Link to="/">Back to start</Link>
      </main>
    )
  }

  return (
    <main className="document">
      <header className="toolbar">
        <Link to="/" className="home-link">
          ← Home
        </Link>
        <h1>{page.title}</h1>
        <StatusBadge status={status} />
      </header>
      <ShareLink url={window.location.href} />
      <CollabEditor documentId={id} replica={page.replica} lastSeq={page.lastSeq} onStatus={setStatus} />
    </main>
  )
}
