import { Annotation, ChangeSet, Transaction, type ChangeSpec, type EditorState, type TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { Op, Replica, TextChange } from '../crdt'

/**
 * The glue between CodeMirror and our CRDT Replica. Two directions:
 *
 *   my typing  -> CodeMirror transaction -> localChangesToOps()  -> ops for the server
 *   remote ops -> replica.apply() -> TextChange[] -> remoteTransaction() -> CodeMirror
 *
 * Rule that keeps everything consistent: the CodeMirror document and replica.text() are always
 * equal. Every change goes through both, immediately, one after the other.
 */

/**
 * A label we put on transactions that come from other users. The listener below skips labelled
 * transactions, so remote changes are never turned into ops and sent back to the server.
 */
export const remoteChange = Annotation.define<boolean>()

/**
 * Turns the changes of one local CodeMirror transaction into CRDT ops (and applies them to the
 * replica).
 *
 * CodeMirror describes a transaction as a list of changes "replace old range [fromA, toA) with
 * `inserted`", sorted by position. We handle them one after the other. When we reach a change,
 * the earlier ones are already done, so its position in the replica's current text is `fromB`
 * (its position in the new document), not `fromA`.
 *
 * Each change becomes: delete (toA - fromA) characters at fromB, then insert the new text one
 * character at a time (one CRDT node = one UTF-16 unit = one CodeMirror position).
 */
export function localChangesToOps(replica: Replica, changes: ChangeSet): Op[] {
  const ops: Op[] = []
  changes.iterChanges((fromA, toA, fromB, _toB, inserted) => {
    for (let i = 0; i < toA - fromA; i++) {
      ops.push(replica.localDelete(fromB)) // the next char slides into position fromB
    }
    const text = inserted.toString() // line breaks become "\n", which CodeMirror counts as 1
    for (let k = 0; k < text.length; k++) {
      ops.push(replica.localInsert(fromB + k, text[k]))
    }
  })
  return ops
}

/**
 * Turns the text changes reported by replica.apply() into one CodeMirror change set.
 *
 * Each TextChange index is relative to the text after the previous change, but CodeMirror wants
 * all positions of one transaction relative to the starting document. ChangeSet.compose() does
 * that conversion for us: it chains the changes one after the other.
 */
export function textChangesToChangeSet(changes: readonly TextChange[], docLength: number): ChangeSet {
  let set = ChangeSet.empty(docLength)
  for (const c of changes) {
    const spec: ChangeSpec =
      c.type === 'insert' ? { from: c.index, insert: c.ch } : { from: c.index, to: c.index + 1 }
    set = set.compose(ChangeSet.of(spec, set.newLength))
  }
  return set
}

/**
 * The transaction that shows remote changes in the editor.
 * - Labelled as remote, so it is not sent back.
 * - Not added to the undo history: Ctrl+Z must only undo MY edits, not other people's.
 * - My cursor/selection is moved along with the text automatically by CodeMirror (it "maps" the
 *   selection through the changes), so text inserted before my cursor pushes it right, and text
 *   inserted after it leaves it where it is.
 */
export function remoteTransaction(state: EditorState, changes: readonly TextChange[]): TransactionSpec {
  return {
    changes: textChangesToChangeSet(changes, state.doc.length),
    annotations: [remoteChange.of(true), Transaction.addToHistory.of(false)],
  }
}

/**
 * For one transaction: if it is a local edit, turn it into ops. Remote transactions and
 * transactions that don't change the text (e.g. moving the cursor) give no ops.
 */
export function opsForTransaction(replica: Replica, tr: Transaction): Op[] {
  if (!tr.docChanged || tr.annotation(remoteChange)) {
    return []
  }
  return localChangesToOps(replica, tr.changes)
}

/**
 * CodeMirror extension: after every update, turn local edits into ops and hand them to `send`.
 */
export function collabExtension(replica: Replica, send: (ops: Op[]) => void) {
  return EditorView.updateListener.of((update) => {
    for (const tr of update.transactions) {
      const ops = opsForTransaction(replica, tr)
      if (ops.length > 0) {
        send(ops)
      }
    }
  })
}
