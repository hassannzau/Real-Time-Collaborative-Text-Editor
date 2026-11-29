import { useState } from 'react'

/** The page URL is the share link: anyone who opens it edits the same document. */
export function ShareLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard blocked (e.g. not https): the user can still select the text and copy it.
      setCopied(false)
    }
  }

  return (
    <div className="share">
      <label htmlFor="share-link">Share link</label>
      <input id="share-link" readOnly value={url} onFocus={(e) => e.target.select()} />
      <button type="button" onClick={copy}>
        {copied ? 'Copied!' : 'Copy'}
      </button>
    </div>
  )
}
