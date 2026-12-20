import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  ChevronDown,
  ChevronUp,
  FileText,
  History,
  Maximize2,
  Minimize2,
  PanelRightClose,
  Plus,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'

/**
 * Reusable citation display component for MissT AI.
 * Strictly renders ONLY verified sources returned by the backend RAG API
 * (`{ documentId, documentName, pageNumber, excerpt }`). Never invents citations.
 */
export function SourceCitations({ sources = [], onViewSource }) {
  const [open, setOpen] = useState(true)
  const [expandedIdx, setExpandedIdx] = useState(null)

  if (!Array.isArray(sources) || sources.length === 0) return null

  return (
    <div className="source-cite-card">
      <button
        type="button"
        className="source-cite-head"
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="row" style={{ gap: 6 }}>
          <FileText size={13} style={{ color: 'var(--primary)' }} />
          <strong>Sources ({sources.length})</strong>
        </span>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>

      {open && (
        <div className="source-cite-list">
          {sources.map((src, idx) => (
            <div key={`${src.documentId}-${src.pageNumber ?? idx}-${idx}`} className="source-cite-row">
              <div className="between" style={{ gap: 8, flexWrap: 'wrap' }}>
                <div style={{ minWidth: 0, flex: '1 1 130px' }}>
                  <div className="tiny truncate" style={{ fontWeight: 700 }}>
                    {src.documentName}
                    {src.pageNumber ? ` · p. ${src.pageNumber}` : ''}
                  </div>
                  {src.excerpt && (
                    <button
                      type="button"
                      className="source-excerpt-toggle"
                      onClick={() => setExpandedIdx(expandedIdx === idx ? null : idx)}
                    >
                      {expandedIdx === idx ? 'Hide excerpt' : 'Show excerpt'}
                    </button>
                  )}
                </div>
                {onViewSource && (
                  <button
                    type="button"
                    className="source-view-btn"
                    onClick={() => onViewSource(src)}
                  >
                    View →
                  </button>
                )}
              </div>
              {expandedIdx === idx && src.excerpt && (
                <p className="source-excerpt-box tiny muted">{src.excerpt}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * Persistent right-side MissT AI panel (document-grounded RAG assistant UI).
 *
 * Strictly FRONTEND ONLY:
 * - No Gemini / LLM calls.
 * - No RAG retrieval.
 * - No invented answers or fake source citations.
 * - Sending a message shows a loading indicator followed by an explicit UI placeholder.
 * - TODO(backend): Replace placeholder timer with POST /api/tutor/conversations/:id/messages.
 */
export function MissTAIPanel({
  courseName = '',
  selectedCount = 0,
  totalCount = 0,
  onViewSource,
  onCollapse,
  pendingPrompt,
  onConsumePendingPrompt,
}) {
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const endRef = useRef(null)
  const timerRef = useRef(null)

  const composerValue = input || pendingPrompt || ''

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, loading])

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [])

  function sendUiMessage(rawText) {
    const text = rawText.trim()
    if (!text || loading) return

    const userMsg = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
    }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    if (pendingPrompt) onConsumePendingPrompt?.()
    setLoading(true)

    // Brief UI loading state to demonstrate async chat UX; returns an explicit placeholder only.
    timerRef.current = window.setTimeout(() => {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          isPlaceholder: true,
          text: 'UI placeholder: MissT AI backend RAG is not connected yet, so no document-grounded answer or source citation is available.',
          sources: [],
        },
      ])
      setLoading(false)
    }, 450)
  }

  return (
    <aside
      className={`card misst-panel ${expanded ? 'misst-panel--expanded' : ''}`}
      aria-label="MissT AI document assistant"
    >
      <div className="misst-header">
        <div className="row" style={{ gap: 8, minWidth: 0 }}>
          <span className="stat-icon" style={{ width: 30, height: 30, borderRadius: 8 }}>
            <Sparkles size={15} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 14 }}>MissT AI</strong>
              <span className="pill green" style={{ fontSize: 10, padding: '2px 7px' }}>
                <ShieldCheck size={11} /> Document-grounded
              </span>
            </div>
            <div className="tiny muted truncate">
              {totalCount > 0
                ? `${selectedCount || totalCount} of ${totalCount} source${totalCount === 1 ? '' : 's'} selected${courseName ? ` · ${courseName}` : ''}`
                : 'Add study material to scope answers'}
            </div>
          </div>
        </div>

        <div className="row" style={{ gap: 4 }}>
          <button
            type="button"
            className="icon-button"
            style={{ width: 28, height: 28 }}
            aria-label="Conversation history"
            title="History"
            onClick={() => setShowHistory((prev) => !prev)}
          >
            <History size={14} />
          </button>
          <button
            type="button"
            className="icon-button"
            style={{ width: 28, height: 28 }}
            aria-label="New conversation"
            title="New conversation"
            onClick={() => {
              setMessages([])
              setShowHistory(false)
            }}
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            className="icon-button"
            style={{ width: 28, height: 28 }}
            aria-label={expanded ? 'Restore panel height' : 'Expand MissT AI panel'}
            title={expanded ? 'Restore' : 'Expand'}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          {onCollapse && (
            <button
              type="button"
              className="icon-button"
              style={{ width: 28, height: 28 }}
              aria-label="Collapse MissT AI panel"
              title="Collapse panel"
              onClick={onCollapse}
            >
              <PanelRightClose size={14} />
            </button>
          )}
        </div>
      </div>

      {showHistory && (
        <div className="misst-history">
          <div className="tiny muted" style={{ fontWeight: 700, marginBottom: 4 }}>
            Conversation history
          </div>
          <p className="tiny muted">
            Saved conversations load here once <code>GET /api/tutor/conversations</code> is
            connected.
          </p>
        </div>
      )}

      <div className="misst-messages">
        {messages.length === 0 ? (
          <div className="misst-empty">
            <Sparkles size={22} style={{ color: 'var(--primary)' }} />
            <strong className="small">Ask MissT AI about your study material</strong>
            <p className="tiny muted">
              MissT AI is a document-grounded assistant. Once backend RAG connects, answers and
              verified source citations appear here strictly from your selected materials.
            </p>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`misst-bubble ${msg.role === 'user' ? 'user' : msg.isPlaceholder ? 'refusal' : 'assistant'}`}
            >
              <p className="small" style={{ whiteSpace: 'pre-wrap' }}>
                {msg.text}
              </p>
              {msg.role === 'assistant' && msg.sources?.length > 0 && (
                <SourceCitations sources={msg.sources} onViewSource={onViewSource} />
              )}
            </div>
          ))
        )}

        {loading && (
          <div className="misst-bubble assistant row" role="status" aria-live="polite" style={{ gap: 8 }}>
            <span className="sh-typing-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <span className="tiny muted">Waiting for MissT AI backend...</span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form
        className="misst-composer"
        onSubmit={(e) => {
          e.preventDefault()
          sendUiMessage(composerValue)
        }}
      >
        <input
          className="misst-input"
          aria-label="Ask MissT AI about your selected study material"
          placeholder="Ask MissT AI about your selected material..."
          value={composerValue}
          onChange={(e) => {
            setInput(e.target.value)
            if (pendingPrompt) onConsumePendingPrompt?.()
          }}
        />
        <button
          type="submit"
          className="misst-send"
          aria-label="Send message"
          disabled={!composerValue.trim() || loading}
        >
          <ArrowUp size={16} />
        </button>
      </form>
      <div className="tiny muted" style={{ padding: '0 14px 10px', textAlign: 'center' }}>
        UI placeholder · Backend RAG not connected
      </div>
    </aside>
  )
}
