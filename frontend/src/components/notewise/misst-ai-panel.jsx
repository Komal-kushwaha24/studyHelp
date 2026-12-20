import { useEffect, useMemo, useRef, useState } from 'react'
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
import { useAppState } from './app-state'

const INITIAL_STATEMENTS = [
  'Summarize key concepts from this PDF',
  'Explain the main topic in simple terms',
  'List important definitions & formulas',
  'Create 5 quick revision questions',
]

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
 * Persistent right-side MissT Tutor panel (document-grounded RAG assistant UI).
 *
 * Strictly FRONTEND ONLY:
 * - Persists chat history per `sessionKey` (one session per PDF) in frontend state so
 *   switching PDFs in sidebar Recents restores everything done in each session.
 * - Shows initial welcome statements & clickable starter prompts when a session is fresh.
 */
export function MissTAIPanel({
  sessionKey = '',
  courseName = '',
  activeDocName = '',
  selectedCount = 0,
  totalCount = 0,
  onViewSource,
  onCollapse,
  pendingPrompt,
  onConsumePendingPrompt,
}) {
  const {
    documentSessions,
    appendDocumentSessionMessage,
    clearDocumentSessionMessages,
  } = useAppState()
  const [localMessages, setLocalMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const endRef = useRef(null)
  const timerRef = useRef(null)
  const msgCounterRef = useRef(0)

  const messages = useMemo(() => {
    if (sessionKey) {
      return documentSessions?.[sessionKey]?.messages ?? []
    }
    return localMessages
  }, [documentSessions, localMessages, sessionKey])

  const composerValue = input || pendingPrompt || ''
  const scopeLabel = activeDocName || courseName || 'this PDF'

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages.length, loading])

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [])

  function pushMessage(message) {
    if (sessionKey) {
      appendDocumentSessionMessage(sessionKey, message)
    } else {
      setLocalMessages((prev) => [...prev, message])
    }
  }

  function handleResetConversation() {
    if (timerRef.current) window.clearTimeout(timerRef.current)
    setLoading(false)
    if (sessionKey) {
      clearDocumentSessionMessages(sessionKey)
    } else {
      setLocalMessages([])
    }
    setShowHistory(false)
  }

  function sendUiMessage(rawText) {
    const text = rawText.trim()
    if (!text || loading) return

    msgCounterRef.current += 1
    pushMessage({
      id: `u-${sessionKey || 'local'}-${msgCounterRef.current}`,
      role: 'user',
      text,
    })
    setInput('')
    if (pendingPrompt) onConsumePendingPrompt?.()
    setLoading(true)

    // Brief UI loading state to demonstrate chat interaction; returns an explicit placeholder only.
    timerRef.current = window.setTimeout(() => {
      msgCounterRef.current += 1
      pushMessage({
        id: `a-${sessionKey || 'local'}-${msgCounterRef.current}`,
        role: 'assistant',
        isPlaceholder: true,
        text: `Frontend UI only: once the backend RAG pipeline is connected, MissT Tutor will answer "${text}" strictly from ${scopeLabel} with verified page citations.`,
        sources: [],
      })
      setLoading(false)
    }, 450)
  }

  return (
    <aside
      className={`card misst-panel ${expanded ? 'misst-panel--expanded' : ''}`}
      aria-label="MissT Tutor document assistant"
    >
      <div className="misst-header">
        <div className="row" style={{ gap: 8, minWidth: 0 }}>
          <span className="stat-icon" style={{ width: 30, height: 30, borderRadius: 8 }}>
            <Sparkles size={15} />
          </span>
          <div style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 14 }}>MissT Tutor</strong>
              <span className="pill green" style={{ fontSize: 10, padding: '2px 7px' }}>
                <ShieldCheck size={11} /> Document-grounded
              </span>
            </div>
            <div className="tiny muted truncate">
              {activeDocName
                ? `Session: ${activeDocName}`
                : totalCount > 0
                  ? `${selectedCount || totalCount} of ${totalCount} source${totalCount === 1 ? '' : 's'} selected${courseName ? ` · ${courseName}` : ''}`
                  : 'Select or upload a PDF to begin'}
            </div>
          </div>
        </div>

        <div className="row" style={{ gap: 4 }}>
          <button
            type="button"
            className="icon-button"
            style={{ width: 28, height: 28 }}
            aria-label="Conversation history"
            title="Session summary"
            onClick={() => setShowHistory((prev) => !prev)}
          >
            <History size={14} />
          </button>
          <button
            type="button"
            className="icon-button"
            style={{ width: 28, height: 28 }}
            aria-label="Clear session chat"
            title="Clear chat"
            onClick={handleResetConversation}
          >
            <Plus size={14} />
          </button>
          <button
            type="button"
            className="icon-button"
            style={{ width: 28, height: 28 }}
            aria-label={expanded ? 'Restore panel height' : 'Expand MissT Tutor panel'}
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
              aria-label="Collapse MissT Tutor panel"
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
            Active PDF session
          </div>
          <p className="tiny muted">
            Chat messages and generated notes for <strong>{scopeLabel}</strong> are saved in this
            session whenever you switch PDFs in Recents ({messages.length} message
            {messages.length === 1 ? '' : 's'}).
          </p>
        </div>
      )}

      <div className="misst-messages">
        {/* Initial greeting & starter prompts greet the user on fresh sessions */}
        {messages.length === 0 ? (
          <div className="stack" style={{ gap: 10 }}>
            <div className="misst-bubble assistant stack" style={{ gap: 6, maxWidth: '100%' }}>
              <strong className="small">Hi! I&apos;m MissT Tutor</strong>
              <p className="small muted">
                Ask any question about <strong>{scopeLabel}</strong> or choose an initial prompt
                below to get started.
              </p>
              <ul className="tiny muted" style={{ paddingLeft: 16, margin: 0, display: 'grid', gap: 4 }}>
                <li>Get concise topic explanations and step-by-step breakdowns.</li>
                <li>Review key definitions, concepts, and exam-style questions.</li>
              </ul>
            </div>

            <div className="stack" style={{ gap: 6 }}>
              <span className="tiny muted" style={{ fontWeight: 700, paddingLeft: 2 }}>
                Try asking:
              </span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {INITIAL_STATEMENTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="misst-chip"
                    onClick={() => sendUiMessage(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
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
            <span className="tiny muted">MissT Tutor is thinking...</span>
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
          aria-label="Ask MissT Tutor"
          placeholder="Ask AI assistant..."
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
        Session chat saved locally · Backend RAG connects next
      </div>
    </aside>
  )
}
