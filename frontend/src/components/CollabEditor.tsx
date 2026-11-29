import { EditorState } from '@codemirror/state'
import { EditorView, basicSetup } from 'codemirror'
import { useEffect, useRef } from 'react'
import type { Replica } from '../crdt'
import { collabExtension, remoteTransaction } from '../editor/adapter'
import { SyncClient, type Status } from '../sync/syncClient'
import { StompTransport } from '../sync/transport'

interface Props {
  documentId: string
  /** Already loaded with the document's state (from GET /api/documents/{id}). */
  replica: Replica
  lastSeq: number
  onStatus: (status: Status) => void
}

/**
 * The CodeMirror editor, wired to the replica and the server:
 * - my edits: CodeMirror -> collabExtension -> ops -> sync.sendLocal
 * - remote ops: sync -> replica.apply -> changes -> remoteTransaction -> CodeMirror
 */
export function CollabEditor({ documentId, replica, lastSeq, onStatus }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // Created below; only used when the user types, which can only happen after that.
    let sync: SyncClient | null = null

    const view = new EditorView({
      parent: containerRef.current!,
      state: EditorState.create({
        doc: replica.text(),
        extensions: [
          basicSetup,
          EditorView.lineWrapping,
          collabExtension(replica, (ops) => sync?.sendLocal(ops)),
        ],
      }),
    })

    const client = new SyncClient(documentId, replica, lastSeq, new StompTransport(), {
      onRemoteChanges: (changes) => view.dispatch(remoteTransaction(view.state, changes)),
      onStatus,
    })
    sync = client
    client.start()
    view.focus()

    return () => {
      client.stop()
      view.destroy()
    }
  }, [documentId, replica, lastSeq, onStatus])

  return <div className="editor" ref={containerRef} data-testid="editor" />
}
