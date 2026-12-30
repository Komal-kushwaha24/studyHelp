import { useCallback, useEffect, useRef, useState } from 'react'
import { Download, ExternalLink, FileText, List, Loader2, RefreshCw, RotateCcw, Sparkles, Type } from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui'
import { formatDocumentSize } from '@/lib/documents-api'
import { useAuth } from './auth-context'
import { useDocuments } from './documents-context'

/**
 * Append `#page=N` safely for browser PDF viewers without corrupting existing
 * signed URL query parameters.
 */
function buildPdfIframeUrl(signedUrl, targetPage) {
  if (!signedUrl) return ''
  if (!Number.isInteger(targetPage) || targetPage < 1) return signedUrl
  const base = signedUrl.split('#')[0]
  return `${base}#page=${targetPage}`
}

function getStatusPillClass(status, isReprocessing) {
  if (isReprocessing || status === 'processing') return 'pill yellow'
  if (status === 'ready') return 'pill green'
  return 'pill'
}

// Refresh signed URLs if within 60s of expiry so iframe page jumps never hit InvalidJWT.
const SIGNED_URL_REFRESH_SKEW_MS = 60_000
const DEFAULT_SIGNED_URL_TTL_SECONDS = 900

// Module-level cache keyed by `${userId}:${docId}` so switching sidebar tabs
// does not flash "Generating secure view link..." while isolating accounts.
const signedUrlMemoryCache = new Map()

function computeExpiresAt(expiresInSeconds) {
  const ttl =
    typeof expiresInSeconds === 'number' && Number.isFinite(expiresInSeconds) && expiresInSeconds > 0
      ? expiresInSeconds
      : DEFAULT_SIGNED_URL_TTL_SECONDS
  return Date.now() + ttl * 1000
}

/**
 * Document / PDF Content Viewer for both /documents/:docId and Study Session
 * Original Content tabs.
 *
 * - Pasted text items render inline with character counts.
 * - Real uploaded PDFs request a short-lived signed URL from
 *   GET /api/documents/:id/file, render via an iframe with `#page=N` jumps,
 *   show real backend RAG processing state (`uploaded | processing | ready | failed`),
 *   and expose `/process`, `/retry`, and `/reprocess` triggers.
 */
export function PdfViewer({ doc, targetPage = null, pageJumpNonce = 0 }) {
  const { user } = useAuth()
  const {
    documents,
    getSignedFileUrl,
    refreshDocumentStatus,
    processUploadedDocument,
    retryUploadedDocument,
    reprocessUploadedDocument,
  } = useDocuments()
  const [showChapters, setShowChapters] = useState(false)
  const docName = doc?.title || doc?.name || 'Untitled Document'
  const isText = doc?.sourceType === 'text'
  const isPendingLocalOnly = Boolean(doc?.uploadPending && !doc?.backendDocumentId)
  const backendDocId = !isText && !isPendingLocalOnly ? doc?.backendDocumentId || doc?.id : null
  const chapters = Array.isArray(doc?.chapters) ? doc.chapters : []
  const userId = user?.id || 'anon'
  const signedCacheKey = backendDocId ? `${userId}:${backendDocId}` : ''

  const [signedState, setSignedState] = useState(() => {
    if (!signedCacheKey || !signedUrlMemoryCache.has(signedCacheKey)) {
      return { docId: null, url: '', expiresAt: 0, loading: false, error: '' }
    }
    const cached = signedUrlMemoryCache.get(signedCacheKey)
    return {
      docId: backendDocId,
      url: cached.url,
      expiresAt: cached.expiresAt,
      loading: false,
      error: '',
    }
  })
  const signedCacheRef = useRef({ docId: null, url: '', expiresAt: 0 })
  const [downloading, setDownloading] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)
  const [actionError, setActionError] = useState({ docId: null, message: '' })

  // Overlay latest live status from DocumentsContext so polling updates appear immediately.
  const liveDoc = backendDocId ? documents.find((d) => d.id === backendDocId) : null
  const docStatus = liveDoc?.status ?? doc?.status ?? 'uploaded'
  const isReprocessing = Boolean(
    liveDoc?.isReprocessing ?? (docStatus === 'ready' && liveDoc?.processing_attempt_id) ?? doc?.isReprocessing,
  )
  const isProcessingActive = docStatus === 'processing' || isReprocessing
  const persistedError =
    docStatus === 'failed'
      ? liveDoc?.error_message ?? doc?.error_message ?? ''
      : docStatus === 'ready'
        ? liveDoc?.last_processing_error ?? doc?.last_processing_error ?? ''
        : ''
  const visibleActionError = actionError.docId === backendDocId ? actionError.message : ''

  const loadSignedUrl = useCallback(
    async (targetId) => {
      if (!targetId) return ''
      const key = `${userId}:${targetId}`
      setSignedState({ docId: targetId, url: '', expiresAt: 0, loading: true, error: '' })
      try {
        const result = await getSignedFileUrl(targetId)
        const nextUrl = result?.url || ''
        const nextExpiresAt = nextUrl ? computeExpiresAt(result?.expiresIn) : 0
        signedCacheRef.current = { docId: targetId, url: nextUrl, expiresAt: nextExpiresAt }
        if (nextUrl) {
          signedUrlMemoryCache.set(key, { url: nextUrl, expiresAt: nextExpiresAt })
        } else {
          signedUrlMemoryCache.delete(key)
        }
        setSignedState({
          docId: targetId,
          url: nextUrl,
          expiresAt: nextExpiresAt,
          loading: false,
          error: nextUrl ? '' : 'Signed PDF URL was missing from the server response.',
        })
        return nextUrl
      } catch (err) {
        signedCacheRef.current = { docId: targetId, url: '', expiresAt: 0 }
        signedUrlMemoryCache.delete(key)
        setSignedState({
          docId: targetId,
          url: '',
          expiresAt: 0,
          loading: false,
          error: err?.message || 'Unable to load PDF preview.',
        })
        return ''
      }
    },
    [getSignedFileUrl, userId],
  )

  // Fetch a fresh signed URL on mount, document switch, or citation jump when expired/expiring.
  useEffect(() => {
    if (!backendDocId) return undefined
    const memCached = signedUrlMemoryCache.get(`${userId}:${backendDocId}`)
    if (
      memCached?.url &&
      Date.now() < memCached.expiresAt - SIGNED_URL_REFRESH_SKEW_MS
    ) {
      signedCacheRef.current = {
        docId: backendDocId,
        url: memCached.url,
        expiresAt: memCached.expiresAt,
      }
      return undefined
    }

    let active = true
    getSignedFileUrl(backendDocId)
      .then((result) => {
        if (!active) return
        const nextUrl = result?.url || ''
        const nextExpiresAt = nextUrl ? computeExpiresAt(result?.expiresIn) : 0
        signedCacheRef.current = { docId: backendDocId, url: nextUrl, expiresAt: nextExpiresAt }
        if (nextUrl) {
          signedUrlMemoryCache.set(`${userId}:${backendDocId}`, {
            url: nextUrl,
            expiresAt: nextExpiresAt,
          })
        }
        setSignedState({
          docId: backendDocId,
          url: nextUrl,
          expiresAt: nextExpiresAt,
          loading: false,
          error: nextUrl ? '' : 'Signed PDF URL was missing from the server response.',
        })
      })
      .catch((err) => {
        if (!active) return
        signedCacheRef.current = { docId: backendDocId, url: '', expiresAt: 0 }
        signedUrlMemoryCache.delete(`${userId}:${backendDocId}`)
        setSignedState({
          docId: backendDocId,
          url: '',
          expiresAt: 0,
          loading: false,
          error: err?.message || 'Unable to load PDF preview.',
        })
      })

    return () => {
      active = false
    }
  }, [backendDocId, pageJumpNonce, getSignedFileUrl, userId])

  // Poll backend status every 3s ONLY while ingestion/reprocessing is actively running.
  useEffect(() => {
    if (!backendDocId || !isProcessingActive) return undefined
    let active = true

    const timer = window.setInterval(() => {
      refreshDocumentStatus(backendDocId).catch((err) => {
        if (!active) return
        setActionError({
          docId: backendDocId,
          message: err?.message || 'Unable to refresh processing status.',
        })
      })
    }, 3000)

    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [backendDocId, isProcessingActive, refreshDocumentStatus])

  async function handleIngestionAction(mode) {
    if (!backendDocId || actionBusy || isProcessingActive) return
    setActionBusy(true)
    setActionError({ docId: backendDocId, message: '' })
    try {
      if (mode === 'process') {
        await processUploadedDocument(backendDocId)
      } else if (mode === 'retry') {
        await retryUploadedDocument(backendDocId)
      } else if (mode === 'reprocess') {
        await reprocessUploadedDocument(backendDocId)
      }
    } catch (err) {
      setActionError({
        docId: backendDocId,
        message: err?.message || 'Unable to start document processing.',
      })
      refreshDocumentStatus(backendDocId).catch(() => {})
    } finally {
      setActionBusy(false)
    }
  }

  async function handleOpenInNewTab() {
    if (!backendDocId) return
    const cached = signedCacheRef.current
    if (
      cached.docId === backendDocId &&
      cached.url &&
      Date.now() < cached.expiresAt - SIGNED_URL_REFRESH_SKEW_MS
    ) {
      window.open(buildPdfIframeUrl(cached.url, targetPage), '_blank', 'noopener,noreferrer')
      return
    }
    const freshUrl = await loadSignedUrl(backendDocId)
    if (freshUrl) {
      window.open(buildPdfIframeUrl(freshUrl, targetPage), '_blank', 'noopener,noreferrer')
    }
  }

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
    doc.size && doc.size !== '0 KB'
      ? doc.size
      : liveDoc?.file_size != null
        ? formatDocumentSize(liveDoc.file_size)
        : formatDocumentSize(doc.file_size)
  const activeUrl = signedState.docId === backendDocId ? signedState.url : ''
  const iframeUrl = buildPdfIframeUrl(activeUrl, targetPage)
  const isLoading = Boolean(backendDocId) && (signedState.docId !== backendDocId || signedState.loading)
  const loadError = signedState.docId === backendDocId ? signedState.error : ''
  const statusLabel = isText
    ? 'Pasted text'
    : isPendingLocalOnly
      ? 'Not uploaded'
      : isReprocessing
        ? 'reprocessing'
        : docStatus

  return (
    <div className="card viewer-card">
      <div className="viewer-toolbar">
        <div className="viewer-toolbar-left">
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
          <span className={getStatusPillClass(docStatus, isReprocessing)}>{statusLabel}</span>
          {backendDocId && docStatus === 'uploaded' && (
            <button
              type="button"
              className="button small-button"
              disabled={actionBusy}
              onClick={() => handleIngestionAction('process')}
            >
              {actionBusy ? <Loader2 size={13} /> : <Sparkles size={13} />}
              {actionBusy ? 'Starting...' : 'Process'}
            </button>
          )}
          {backendDocId && docStatus === 'failed' && (
            <button
              type="button"
              className="button small-button"
              disabled={actionBusy}
              onClick={() => handleIngestionAction('retry')}
            >
              {actionBusy ? <Loader2 size={13} /> : <RotateCcw size={13} />}
              {actionBusy ? 'Retrying...' : 'Retry'}
            </button>
          )}
          {backendDocId && docStatus === 'ready' && !isReprocessing && (
            <button
              type="button"
              className="icon-button"
              disabled={actionBusy}
              onClick={() => handleIngestionAction('reprocess')}
              title="Reprocess PDF (keeps current answers available)"
              aria-label="Reprocess PDF"
            >
              <RotateCcw size={14} />
            </button>
          )}
          {backendDocId && isProcessingActive && (
            <span className="tiny muted truncate">
              {isReprocessing ? 'Reprocessing...' : 'Indexing...'}
            </span>
          )}
        </div>

        <span className="tiny muted truncate viewer-toolbar-title" title={docName}>
          {docName}
        </span>

        <div className="viewer-toolbar-right">
          <span className="tiny muted" style={{ whiteSpace: 'nowrap' }}>{displaySize}</span>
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
                <button
                  type="button"
                  className="icon-button"
                  title="Open PDF in new tab"
                  aria-label="Open PDF in new tab"
                  onClick={handleOpenInNewTab}
                >
                  <ExternalLink size={14} />
                </button>
              )}
              <button
                type="button"
                className="icon-button"
                title={downloading ? 'Preparing download...' : 'Download PDF'}
                aria-label="Download PDF"
                disabled={downloading}
                onClick={handleDownload}
              >
                <Download size={14} />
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
                No chapter headings detected yet for this PDF.
              </p>
            )}
          </aside>
        )}

        <div className="viewer-canvas">
          {backendDocId && (visibleActionError || persistedError) && (
            <div className="viewer-highlight-banner tiny" role="alert">
              <strong>
                {docStatus === 'failed'
                  ? 'Processing failed: '
                  : docStatus === 'ready'
                    ? 'Last reprocess note: '
                    : 'Action error: '}
              </strong>
              <span>{visibleActionError || persistedError}</span>
            </div>
          )}
          {backendDocId && Number.isInteger(targetPage) && targetPage > 0 && (
            <div className="viewer-highlight-banner tiny">
              Jumped to cited page <strong>p. {targetPage}</strong>.
            </div>
          )}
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
            <iframe
              key={`${backendDocId}-${targetPage || 0}-${pageJumpNonce}`}
              className="viewer-iframe"
              src={iframeUrl}
              title={docName}
            />
          )}
        </div>
      </div>
    </div>
  )
}
