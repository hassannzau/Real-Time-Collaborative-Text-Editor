import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createDocument } from '../sync/api'

/** Start page: one button that creates a document and opens it. */
export function HomePage() {
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function create() {
    setCreating(true)
    setError(null)
    try {
      const id = await createDocument()
      navigate(`/doc/${id}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong')
      setCreating(false)
    }
  }

  return (
    <main className="home">
      <h1>Collaborative Text Editor</h1>
      <p>Create a document, then share its link. Everyone with the link edits the same text in real time.</p>
      <button type="button" className="primary" onClick={create} disabled={creating}>
        {creating ? 'Creating…' : 'New document'}
      </button>
      {error && <p className="error">{error}</p>}
    </main>
  )
}
