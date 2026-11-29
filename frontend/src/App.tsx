import { Link, Route, Routes } from 'react-router-dom'
import { DocumentPage } from './pages/DocumentPage'
import { HomePage } from './pages/HomePage'

/** The two pages: "/" (start) and "/doc/{id}" (a document; this URL is the share link). */
function App() {
  return (
    <Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/doc/:id" element={<DocumentPage />} />
      <Route
        path="*"
        element={
          <main className="message">
            <p>Page not found.</p>
            <Link to="/">Back to start</Link>
          </main>
        }
      />
    </Routes>
  )
}

export default App
