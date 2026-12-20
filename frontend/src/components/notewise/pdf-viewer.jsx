import { useState } from 'react'
import { FileText, List, Type } from 'lucide-react'
import { EmptyState } from '@/components/ui'

/**
 * Pure Frontend UI — Document / Content Viewer for the `Original Content` tab.
 *
 * - If item is pasted text: displays the user's actual pasted text & character count.
 * - If item is a PDF: displays honest metadata & viewing placeholder (NO PDF extraction,
 *   NO Blob preview URLs, NO fake chapters or fake processing).
 * - TODO(backend): Replace PDF placeholder with real PDF viewer once
 *   `GET /api/documents/:id/file` and chapter extraction are implemented.
 */
export function PdfViewer({ doc }) {
  const [showChapters, setShowChapters] = useState(false)

  if (!doc) {
    return (
      <EmptyState
        icon={<FileText size={24} />}
        title="No study material selected"
        description="Select a PDF metadata entry or pasted text item from this session to view it here."
      />
    )
  }

  const isText = doc.sourceType === 'text'
  const chapters = Array.isArray(doc.chapters) ? doc.chapters : []

  return (
    <div className="card viewer-card">
      <div className="viewer-toolbar">
        <div className="row" style={{ gap: 8 }}>
          <button
            type="button"
            className="button secondary small-button"
            aria-pressed={showChapters}
            onClick={() => setShowChapters((prev) => !prev)}
            style={
              showChapters
                ? { background: 'var(--lavender)', color: 'var(--primary)' }
                : undefined
            }
          >
            <List size={14} /> Sections
          </button>
          <span className="pill">
            {isText ? 'Pasted text' : 'Pending upload (UI only)'}
          </span>
        </div>

        <span className="tiny muted truncate" style={{ maxWidth: 260, fontWeight: 600 }}>
          {doc.name}
        </span>

        <span className="tiny muted">{doc.size}</span>
      </div>

      <div className={`viewer-body ${showChapters ? 'with-chapters' : ''}`}>
        {showChapters && (
          <aside className="chapter-rail" aria-label="Document chapters and sections">
            <div
              className="tiny muted"
              style={{
                fontWeight: 700,
                padding: '0 8px 8px',
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
              }}
            >
              Chapters / Sections
            </div>
            {chapters.length > 0 ? (
              chapters.map((chapter) => (
                <div key={chapter.id} className="chapter-item">
                  <span className="truncate">{chapter.title}</span>
                  {chapter.startPage ? (
                    <span className="tiny muted">p. {chapter.startPage}</span>
                  ) : null}
                </div>
              ))
            ) : (
              <p className="tiny muted" style={{ padding: '4px 8px' }}>
                No chapters available yet. Backend chapter detection connects later.
              </p>
            )}
          </aside>
        )}

        <div className="viewer-canvas">
          {isText ? (
            <article className="viewer-text-page stack" style={{ gap: 10 }}>
              <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div className="row" style={{ gap: 8 }}>
                  <Type size={16} style={{ color: 'var(--primary)' }} />
                  <h3 style={{ fontSize: 16 }}>{doc.name}</h3>
                </div>
                <span className="pill">{(doc.rawText ?? '').length} characters</span>
              </div>
              <pre className="viewer-pre">{doc.rawText || 'Empty text entry.'}</pre>
            </article>
          ) : (
            <div className="empty stack" style={{ alignItems: 'center', margin: 'auto', maxWidth: 440 }}>
              <FileText size={32} style={{ color: 'var(--primary)' }} />
              <strong>{doc.name}</strong>
              <span className="pill">Not uploaded · {doc.size}</span>
              <p className="small muted">
                PDF viewing and text extraction are not connected in this frontend-only build. Once
                the backend team integrates <code>GET /api/documents/:id/file</code> and PDF
                processing, the real PDF renders here.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
