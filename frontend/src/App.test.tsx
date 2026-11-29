import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useParams } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { ShareLink } from './components/ShareLink'
import { StatusBadge } from './components/StatusBadge'

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body }
}

/** Shows which document the app navigated to. */
function DocIdProbe() {
  return <p>opened {useParams().id}</p>
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Home page', () => {
  it('"New document" creates a document and opens /doc/{id}', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(201, { id: 'abc-123' }))
    vi.stubGlobal('fetch', fetchMock)
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<App />} />
          <Route path="/doc/:id" element={<DocIdProbe />} />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'New document' }))
    expect(await screen.findByText('opened abc-123')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/documents', expect.objectContaining({ method: 'POST' }))
  })

  it('shows an error when the server is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Failed to fetch')))
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'New document' }))
    expect(await screen.findByText('Failed to fetch')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'New document' })).toBeEnabled()
  })
})

describe('Document page', () => {
  it('shows a message for an unknown document', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(404, {})))
    render(
      <MemoryRouter initialEntries={['/doc/nope']}>
        <App />
      </MemoryRouter>,
    )
    expect(await screen.findByText('This document does not exist.')).toBeInTheDocument()
  })

  it('unknown pages show "Page not found"', () => {
    render(
      <MemoryRouter initialEntries={['/something/else']}>
        <App />
      </MemoryRouter>,
    )
    expect(screen.getByText('Page not found.')).toBeInTheDocument()
  })
})

describe('StatusBadge', () => {
  it.each([
    ['connecting', 'Connecting…'],
    ['connected', 'Connected'],
    ['reconnecting', 'Reconnecting…'],
  ] as const)('%s -> "%s"', (status, label) => {
    render(<StatusBadge status={status} />)
    expect(screen.getByRole('status')).toHaveTextContent(label)
  })
})

describe('ShareLink', () => {
  it('shows the link and copies it to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    render(<ShareLink url="http://localhost:5173/doc/abc" />)
    expect(screen.getByLabelText('Share link')).toHaveValue('http://localhost:5173/doc/abc')
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }))
    expect(await screen.findByRole('button', { name: 'Copied!' })).toBeInTheDocument()
    expect(writeText).toHaveBeenCalledWith('http://localhost:5173/doc/abc')
  })
})
