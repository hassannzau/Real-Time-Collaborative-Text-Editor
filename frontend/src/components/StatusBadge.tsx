import type { Status } from '../sync/syncClient'

const LABELS: Record<Status, string> = {
  connecting: 'Connecting…',
  connected: 'Connected',
  reconnecting: 'Reconnecting…',
}

/** Shows whether the live connection to the server is up. */
export function StatusBadge({ status }: { status: Status }) {
  return (
    <span className={`badge badge-${status}`} role="status">
      <span className="badge-dot" aria-hidden="true" />
      {LABELS[status]}
    </span>
  )
}
