import { useCallback, useEffect, useState } from 'react'
import { Download, ExternalLink, FileText, List, RefreshCw, Type } from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui'
import { formatDocumentSize } from '@/lib/documents-api'
import { useDocuments } from './documents-context'

/**
 * Document / PDF Content Viewer for both /documents/:docId and Study Session
 * Original Content tabs.
 *
 * - Pasted text items render inline with character counts.
 * - Real uploaded PDFs request a short-lived signed URL from
 *   GET /api/documents/:id/file and render via an iframe.
 */
export function PdfViewer({ doc }) {
  const { getSignedFileUrl } = useDocuments()
  const [showChapters, setShowChapters] = useState(false)
  const [signedState, setSignedState] = useState({
    docId: null,
    url: '',
    loading: false,
    error: '',
  })
  const [downloading, setDownloading] = useState(false)

  const docName = doc?.title || doc?.name || 'Untitled Document'
  const isText = doc?.sourceType === 'text'
  const isPendingLocalOnly = Boolean(doc?.uploadPending && !doc?.backendDocumentId)
  const backendDocId = !isText && !isPendingLocalOnly ? doc?.backendDocumentId || doc?.id : null
  const chapters = Array.isArray(doc?.chapters) ? doc.chapters : []

  const loadSignedUrl = useCallback(
    async (targetId) => {
      if (!targetId) return
      setSignedState({ docId: targetId, url: '', loading: true, error: '' })
      try {
        const result = await getSignedFileUrl(targetId)
        setSignedState({
          docId: targetId,
          url: result?.url || '',
          loading: false,
          error: result?.url ? '' : 'Signed PDF URL was missing from the server response.',
        })
      } catch (err) {
        setSignedState({
          docId: targetId,
          url: '',
          loading: false,
          error: err?.message || 'Unable to load PDF preview.',
        })
      }
    },
    [getSignedFileUrl],
  )

  useEffect(() => {
    if (!backendDocId) return undefined
    let active = true
    setSignedState({ docId: backendDocId, url: '', loading: true, error: '' })

    getSignedFileUrl(backendDocId)
      .then((result) => {
        if (!active) return
        setSignedState({
          docId: backendDocId,
          url: result?.url || '',
          loading: false,
          error: result?.url ? '' : 'Signed PDF URL was missing from the server response.',
        })
      })
      .catch((err) => {
        if (!active) return
        setSignedState({
          docId: backendDocId,
          url: '',
          loading: false,
          error: err?.message || 'Unable to load PDF preview.',
        })
      })

    return () => {
      active = false
    }
  }, [backendDocId, getSignedFileUrl])

  async function handleDownload() {
    if (!backendDocId || downloading) return
    setDownloading(true)
    try {
      const result = await getSignedFileUrl(backendDocId, { download: true })
      if (result?.url) {
        window.open(result.url, '_blank', 'noopener,noreferrer')
      }
    } catch (err) {
      setSignedState((prev) => ({
        ...prev,
        error: err?.message || 'Unable to generate download link.',
      }))
    } finally {
      setDownloading(false)
    }
  }

  if (!doc) {
    return (
      <EmptyState
        icon={<FileText size={24} />}
        title="No study material selected"
        description="Select an uploaded PDF or pasted text item to view it here."
      />
    )
  }

  const displaySize =
    doc.size ||
    (typeof doc.file_size === 'number' ? formatDocumentSize(doc.file_size) : 'PDF')
  const activeUrl = signedState.docId === backendDocId ? signedState.url : ''
  const isLoading = Boolean(backendDocId) && (signedState.docId !== backendDocId || signedState.loading)
  const loadError = signedState.docId === backendDocId ? signedState.error : ''

  return (
    <div className="card viewer-card">
      <div className="viewer-toolbar">
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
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
            {isText ? 'Pasted text' : isPendingLocalOnly ? 'Not uploaded' : doc.status || 'uploaded'}
          </span>
        </div>

        <span className="tiny muted truncate" style={{ maxWidth: 260, fontWeight: 600 }}>
          {docName}
        </span>

        <div className="row" style={{ gap: 6 }}>
          <span className="tiny muted">{displaySize}</span>
          {backendDocId && (
            <>
              <button
                type="button"
                className="icon-button"
                title="Refresh temporary view link"
                aria-label="Refresh temporary view link"
                onClick={() => loadSignedUrl(backendDocId)}
              >
                <RefreshCw size={14} />
              </button>
              {activeUrl && (
                <a
                  href={activeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="icon-button"
                  title="Open PDF in new tab"
                  aria-label="Open PDF in new tab"
                >
                  <ExternalLink size={14} />
                </a>
              )}
              <button
                type="button"
                className="button secondary small-button"
                disabled={downloading}
                onClick={handleDownload}
              >
                <Download size={14} /> {downloading ? 'Preparing...' : 'Download'}
              </button>
            </>
          )}
        </div>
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
                No sections extracted yet. PDF text extraction connects in the next step.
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
                  <h3 style={{ fontSize: 16 }}>{docName}</h3>
                </div>
                <span className="pill">{(doc.rawText ?? '').length} characters</span>
              </div>
              <pre className="viewer-pre">{doc.rawText || 'Empty text entry.'}</pre>
            </article>
          ) : isPendingLocalOnly ? (
            <div className="empty stack" style={{ alignItems: 'center', margin: 'auto', maxWidth: 440 }}>
              <FileText size={32} style={{ color: 'var(--primary)' }} />
              <strong>{docName}</strong>
              <span className="pill">Local metadata only · {displaySize}</span>
              <p className="small muted">
                This item was saved locally before backend upload was connected. Upload the PDF via{' '}
                <strong>Documents</strong> or <strong>Add Material</strong> to store and view it.
              </p>
            </div>
          ) : isLoading ? (
            <LoadingState label="Generating secure view link..." rows={4} />
          ) : loadError ? (
            <ErrorState
              title="Unable to load PDF"
              description={loadError}
              action={
                <button
                  type="button"
                  className="button small-button"
                  onClick={() => loadSignedUrl(backendDocId)}
                >
                  Retry
                </button>
              }
            />
          ) : (
            <iframe className="viewer-iframe" src={activeUrl} title={docName} />
          )}
        </div>
      </div>
    </div>
  )
}
