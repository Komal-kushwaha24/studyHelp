import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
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
  Trash2,
} from 'lucide-react'
import {
  createTutorConversation,
  deleteTutorConversation,
  getTutorMessages,
  listTutorConversations,
  sendTutorMessage,
} from '@/lib/tutor-api'
import { useAppState } from './app-state'
import { useAuth } from './auth-context'
import { MarkdownMessage } from './markdown-message'

const INITIAL_STATEMENTS = [
  'Summarize key concepts from this PDF',
  'Explain the main topic in simple terms',
  'List important definitions & formulas',
  'Create 5 quick revision questions',
]

// Lightweight in-memory caches keyed by userId so switching tabs/routes does
// not flash "Loading conversation..." while still isolating accounts strictly.
const conversationListCache = new Map()
const conversationMessagesCache = new Map()

function formatPageRange(src) {
  const start = Number.isInteger(src?.pageStart)
    ? src.pageStart
    : Number.isInteger(src?.pageNumber)
      ? src.pageNumber
      : null
  const end = Number.isInteger(src?.pageEnd) ? src.pageEnd : start
  if (!start) return ''
  if (end && end > start) return `p. ${start}-${end}`
  return `p. ${start}`
}

function getCitationSortOrder(src, fallbackIdx) {
  const match = /^C(\d+)$/i.exec(String(src?.citationId ?? '').trim())
  return match ? Number(match[1]) : 10000 + fallbackIdx
}

/**
 * Reusable citation display component for MissT Tutor.
 * Renders verified backend sources sorted numerically (`C1, C2, ...`) with a
 * fixed `flex-shrink: 0` page badge so long filenames never clip the page number.
 */
export function SourceCitations({ sources = [], onViewSource }) {
  const [open, setOpen] = useState(true)
  const [expandedIdx, setExpandedIdx] = useState(null)

  const sortedSources = useMemo(() => {
    if (!Array.isArray(sources)) return []
    return sources
      .map((src, idx) => ({ src, order: getCitationSortOrder(src, idx) }))
      .sort((a, b) => a.order - b.order)
      .map((item) => item.src)
  }, [sources])

  if (sortedSources.length === 0) return null

  return (
    <div className="source-cite-card">
      <button
        type="button"
        className="source-cite-head"
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="row" style={{ gap: 6 }}>
          <FileText size={13} style={{ color: 'var(--primary)' }} />
          <strong>Sources ({sortedSources.length})</strong>
        </span>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>

      {open && (
        <div className="source-cite-list">
          {sortedSources.map((src, idx) => {
            const pageLabel = formatPageRange(src)
            return (
              <div
                key={`${src.chunkId || src.documentId}-${src.pageNumber ?? idx}-${idx}`}
                className="source-cite-row"
              >
                <div className="source-cite-main">
                  <div className="source-cite-meta">
                    <div className="source-cite-title-row tiny">
                      {src.citationId && (
                        <span className="source-cite-id">[{src.citationId}]</span>
                      )}
                      <span className="source-cite-name" title={src.documentName}>
                        {src.documentName}
                      </span>
                      {pageLabel && (
                        <span className="source-cite-page">{pageLabel}</span>
                      )}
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
            )
          })}
        </div>
      )}
    </div>
  )
}

/**
 * Persistent right-side MissT Tutor panel (document-grounded RAG assistant).
 *
 * - When `documentId` is a real uploaded PDF UUID, connects to `/api/tutor/*`
 *   for persistent conversations, verified citations, and honest refusals.
 * - Falls back to local placeholder mode only for non-uploaded text entries.
 */
export function MissTAIPanel({
  sessionKey = '',
  documentId = null,
  documentStatus = '',
  isReprocessing = false,
  courseName = '',
  activeDocName = '',
  selectedCount = 0,
  totalCount = 0,
  onViewSource,
  onCollapse,
  pendingPrompt,
  onConsumePendingPrompt,
}) {
  const { authFetch, user } = useAuth()
  const {
    documentSessions,
    appendDocumentSessionMessage,
    clearDocumentSessionMessages,
  } = useAppState()

  const userId = user?.id || 'anon'
  const hasBackendDoc = Boolean(documentId)
  const isDocReady = !hasBackendDoc || documentStatus === 'ready'
  const isBrandNewUploaded = hasBackendDoc && documentStatus === 'uploaded'
  const convCacheKey = hasBackendDoc ? `${userId}:${documentId}` : ''

  // Initialize from per-user cache to avoid flashing a spinner when switching tabs.
  const [convState, setConvState] = useState(() => {
    if (!convCacheKey || !conversationListCache.has(convCacheKey)) {
      return {
        docId: null,
        items: [],
        activeId: null,
        draftNew: false,
        loading: false,
        error: '',
      }
    }
    const cached = conversationListCache.get(convCacheKey)
    return {
      docId: documentId,
      items: cached,
      activeId: cached[0]?.id ?? null,
      draftNew: false,
      loading: false,
      error: '',
    }
  })

  const [msgState, setMsgState] = useState(() => {
    const initialConvId =
      convCacheKey && conversationListCache.has(convCacheKey)
        ? conversationListCache.get(convCacheKey)?.[0]?.id ?? null
        : null
    const initialMsgKey = initialConvId ? `${userId}:${initialConvId}` : ''
    if (!initialMsgKey || !conversationMessagesCache.has(initialMsgKey)) {
      return { convId: null, items: [], loading: false, error: '' }
    }
    return {
      convId: initialConvId,
      items: conversationMessagesCache.get(initialMsgKey),
      loading: false,
      error: '',
    }
  })

  // Holds the user's very first message immediately while createTutorConversation() runs.
  const [pendingDraft, setPendingDraft] = useState({ docId: null, message: null })
  const [localMessages, setLocalMessages] = useState([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [busyDeleteId, setBusyDeleteId] = useState(null)
  const endRef = useRef(null)
  const latestAssistantRef = useRef(null)
  const composerInputRef = useRef(null)
  const timerRef = useRef(null)
  const msgCounterRef = useRef(0)
  const prevMsgCountRef = useRef(0)

  const currentConversations = useMemo(
    () => (hasBackendDoc && convState.docId === documentId ? convState.items : []),
    [convState.docId, convState.items, documentId, hasBackendDoc],
  )
  const activeConversationId =
    hasBackendDoc && convState.docId === documentId && !convState.draftNew
      ? convState.activeId
      : null
  const isLoadingConversations =
    hasBackendDoc &&
    !isBrandNewUploaded &&
    (convState.docId !== documentId || convState.loading)
  const isLoadingMessages =
    hasBackendDoc &&
    Boolean(activeConversationId) &&
    (msgState.convId !== activeConversationId || msgState.loading)

  const messages = useMemo(() => {
    if (hasBackendDoc) {
      const activeItems =
        activeConversationId && msgState.convId === activeConversationId
          ? msgState.items
          : []
      if (pendingDraft.docId === documentId && pendingDraft.message) {
        return [...activeItems, pendingDraft.message]
      }
      return activeItems
    }
    if (sessionKey) {
      return documentSessions?.[sessionKey]?.messages ?? []
    }
    return localMessages
  }, [
    activeConversationId,
    documentId,
    documentSessions,
    hasBackendDoc,
    localMessages,
    msgState.convId,
    msgState.items,
    pendingDraft.docId,
    pendingDraft.message,
    sessionKey,
  ])

  const composerValue = input || pendingPrompt || ''
  const scopeLabel = activeDocName || courseName || 'this PDF'
  const visibleError =
    sendError ||
    (hasBackendDoc && convState.docId === documentId ? convState.error : '') ||
    (hasBackendDoc && activeConversationId && msgState.convId === activeConversationId
      ? msgState.error
      : '')

  // Focus and scroll the composer into view when Notes hands off a prompt.
  useEffect(() => {
    if (!pendingPrompt || !composerInputRef.current) return
    composerInputRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    composerInputRef.current.focus()
  }, [pendingPrompt])

  // Load persisted conversations (skip unnecessary call for brand-new `uploaded` PDFs).
  useEffect(() => {
    if (!hasBackendDoc || isBrandNewUploaded) return undefined
    let active = true

    listTutorConversations(authFetch, documentId)
      .then((items) => {
        if (!active) return
        conversationListCache.set(`${userId}:${documentId}`, items)
        setConvState((prev) => {
          const keepDraft = prev.docId === documentId && prev.draftNew
          const keepActive =
            prev.docId === documentId &&
            prev.activeId &&
            items.some((c) => c.id === prev.activeId)
          return {
            docId: documentId,
            items,
            activeId: keepDraft ? null : keepActive ? prev.activeId : items[0]?.id ?? null,
            draftNew: keepDraft,
            loading: false,
            error: '',
          }
        })
      })
      .catch((err) => {
        if (!active) return
        setConvState({
          docId: documentId,
          items: [],
          activeId: null,
          draftNew: false,
          loading: false,
          error: err?.message || 'Unable to load conversation history.',
        })
      })

    return () => {
      active = false
    }
  }, [authFetch, documentId, hasBackendDoc, isBrandNewUploaded, userId])

  // Load persisted messages whenever the selected backend conversation changes.
  useEffect(() => {
    if (!hasBackendDoc || !activeConversationId) return undefined
    let active = true

    getTutorMessages(authFetch, activeConversationId)
      .then(({ messages: loadedMessages }) => {
        if (!active) return
        conversationMessagesCache.set(`${userId}:${activeConversationId}`, loadedMessages)
        setMsgState({
          convId: activeConversationId,
          items: loadedMessages,
          loading: false,
          error: '',
        })
      })
      .catch((err) => {
        if (!active) return
        setMsgState({
          convId: activeConversationId,
          items: [],
          loading: false,
          error: err?.message || 'Unable to load messages for this conversation.',
        })
      })

    return () => {
      active = false
    }
  }, [activeConversationId, authFetch, hasBackendDoc, userId])

  // Smart scrolling: scroll to the TOP of a newly arrived assistant reply so
  // students read from line 1 instead of landing at the bottom of Sources.
  useEffect(() => {
    const prevCount = prevMsgCountRef.current
    prevMsgCountRef.current = messages.length
    const last = messages[messages.length - 1]

    if (sending) {
      endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
      return
    }
    if (messages.length > prevCount && last?.role === 'assistant' && latestAssistantRef.current) {
      latestAssistantRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [messages, sending])

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [])

  function pushLocalMessage(message) {
    if (sessionKey) {
      appendDocumentSessionMessage(sessionKey, message)
    } else {
      setLocalMessages((prev) => [...prev, message])
    }
  }

  function handleNewConversation() {
    if (timerRef.current) window.clearTimeout(timerRef.current)
    setSending(false)
    setSendError('')
    setPendingDraft({ docId: null, message: null })
    if (hasBackendDoc) {
      setConvState((prev) => ({
        docId: documentId,
        items: prev.docId === documentId ? prev.items : [],
        activeId: null,
        draftNew: true,
        loading: false,
        error: '',
      }))
    } else if (sessionKey) {
      clearDocumentSessionMessages(sessionKey)
    } else {
      setLocalMessages([])
    }
    setShowHistory(false)
  }

  function handleSelectConversation(convId) {
    setSendError('')
    setPendingDraft({ docId: null, message: null })
    const cachedMsgs = conversationMessagesCache.get(`${userId}:${convId}`)
    if (cachedMsgs) {
      setMsgState({ convId, items: cachedMsgs, loading: false, error: '' })
    }
    setConvState((prev) => ({
      ...prev,
      activeId: convId,
      draftNew: false,
    }))
    setShowHistory(false)
  }

  async function handleDeleteConversation(convId) {
    if (!convId || busyDeleteId) return
    setBusyDeleteId(convId)
    setSendError('')
    try {
      await deleteTutorConversation(authFetch, convId)
      conversationMessagesCache.delete(`${userId}:${convId}`)
      setConvState((prev) => {
        if (prev.docId !== documentId) return prev
        const remaining = prev.items.filter((item) => item.id !== convId)
        conversationListCache.set(`${userId}:${documentId}`, remaining)
        const nextActiveId =
          prev.activeId === convId ? remaining[0]?.id ?? null : prev.activeId
        return {
          ...prev,
          items: remaining,
          activeId: nextActiveId,
          draftNew: false,
        }
      })
    } catch (err) {
      setSendError(err?.message || 'Unable to delete conversation.')
    } finally {
      setBusyDeleteId(null)
    }
  }

  async function sendBackendMessage(text) {
    if (!isDocReady || sending) return
    setSending(true)
    setSendError('')
    setInput('')
    if (pendingPrompt) onConsumePendingPrompt?.()

    msgCounterRef.current += 1
    const tempUserId = `temp-u-${msgCounterRef.current}`
    const tempUserMsg = {
      id: tempUserId,
      conversationId: activeConversationId,
      role: 'user',
      text,
      sources: [],
    }

    const initialConvId = activeConversationId
    let resolvedConvId = initialConvId

    // Show user's message immediately — even before createTutorConversation() resolves!
    if (!initialConvId) {
      setPendingDraft({ docId: documentId, message: tempUserMsg })
    } else {
      setMsgState((prev) => ({
        convId: initialConvId,
        items: [...(prev.convId === initialConvId ? prev.items : []), tempUserMsg],
        loading: false,
        error: '',
      }))
    }

    try {
      if (!resolvedConvId) {
        const created = await createTutorConversation(authFetch, { documentId })
        if (!created?.id) {
          throw new Error('Could not start a new MissT Tutor conversation.')
        }
        resolvedConvId = created.id
        const nextConvItems = [
          created,
          ...(convState.docId === documentId
            ? convState.items.filter((c) => c.id !== created.id)
            : []),
        ]
        conversationListCache.set(`${userId}:${documentId}`, nextConvItems)
        setConvState({
          docId: documentId,
          items: nextConvItems,
          activeId: created.id,
          draftNew: false,
          loading: false,
          error: '',
        })
        setMsgState({
          convId: resolvedConvId,
          items: [{ ...tempUserMsg, conversationId: resolvedConvId }],
          loading: false,
          error: '',
        })
        setPendingDraft({ docId: null, message: null })
      }

      const activeId = resolvedConvId
      const data = await sendTutorMessage(authFetch, activeId, text)
      const persistedUser = data?.userMessage ?? tempUserMsg
      const persistedAssistant = data?.assistantMessage ?? null

      setMsgState((prev) => {
        if (prev.convId !== activeId) return prev
        const withoutTemp = prev.items.filter((m) => m.id !== tempUserId)
        const nextItems = persistedAssistant
          ? [...withoutTemp, persistedUser, persistedAssistant]
          : [...withoutTemp, persistedUser]
        conversationMessagesCache.set(`${userId}:${activeId}`, nextItems)
        return {
          convId: activeId,
          items: nextItems,
          loading: false,
          error: '',
        }
      })

      if (data?.conversation?.id) {
        setConvState((prev) => {
          if (prev.docId !== documentId) return prev
          const existing = prev.items.find((c) => c.id === data.conversation.id)
          const updatedItem = {
            ...(existing || {}),
            ...data.conversation,
            messageCount:
              typeof existing?.messageCount === 'number'
                ? existing.messageCount + 2
                : 2,
          }
          const nextItems = [
            updatedItem,
            ...prev.items.filter((c) => c.id !== data.conversation.id),
          ]
          conversationListCache.set(`${userId}:${documentId}`, nextItems)
          return {
            ...prev,
            items: nextItems,
          }
        })
      }
    } catch (err) {
      setPendingDraft({ docId: null, message: null })
      const rollbackConvId = resolvedConvId
      if (rollbackConvId) {
        setMsgState((prev) =>
          prev.convId === rollbackConvId
            ? { ...prev, items: prev.items.filter((m) => m.id !== tempUserId) }
            : prev,
        )
      }
      setInput(text)
      setSendError(err?.message || 'MissT Tutor could not answer right now. Please try again.')
    } finally {
      setSending(false)
    }
  }

  function sendLocalPlaceholder(text) {
    msgCounterRef.current += 1
    pushLocalMessage({
      id: `u-${sessionKey || 'local'}-${msgCounterRef.current}`,
      role: 'user',
      text,
    })
    setInput('')
    if (pendingPrompt) onConsumePendingPrompt?.()
    setSending(true)

    timerRef.current = window.setTimeout(() => {
      msgCounterRef.current += 1
      pushLocalMessage({
        id: `a-${sessionKey || 'local'}-${msgCounterRef.current}`,
        role: 'assistant',
        isPlaceholder: true,
        text: `Upload a PDF and process it so MissT Tutor can answer "${text}" strictly from verified document pages.`,
        sources: [],
      })
      setSending(false)
    }, 350)
  }

  function handleSend(rawText) {
    const text = rawText.trim()
    if (!text || sending) return
    if (hasBackendDoc) {
      sendBackendMessage(text)
    } else {
      sendLocalPlaceholder(text)
    }
  }

  const notReadyNotice =
    hasBackendDoc && !isDocReady
      ? documentStatus === 'processing'
        ? 'Indexing this PDF automatically... MissT Tutor will unlock once ready.'
        : documentStatus === 'failed'
          ? 'Processing failed for this PDF. Click Retry in the PDF toolbar to index it.'
          : 'Click Process PDF in the PDF toolbar to index this document before asking questions.'
      : ''

  const lastAssistantIdx = (() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'assistant') return i
    }
    return -1
  })()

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
            title="Conversation history"
            onClick={() => setShowHistory((prev) => !prev)}
          >
            <History size={14} />
          </button>
          <button
            type="button"
            className="icon-button"
            style={{ width: 28, height: 28 }}
            aria-label={hasBackendDoc ? 'New conversation' : 'Clear session chat'}
            title={hasBackendDoc ? 'New conversation' : 'Clear chat'}
            onClick={handleNewConversation}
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
          <div className="tiny muted" style={{ fontWeight: 700, marginBottom: 6 }}>
            {hasBackendDoc ? 'Saved conversations' : 'Active PDF session'}
          </div>
          {hasBackendDoc ? (
            currentConversations.length === 0 ? (
              <p className="tiny muted">No saved conversations for this PDF yet.</p>
            ) : (
              <div className="stack" style={{ gap: 6 }}>
                {currentConversations.map((conv) => {
                  const isActive = conv.id === activeConversationId
                  return (
                    <div
                      key={conv.id}
                      className="between"
                      style={{
                        gap: 6,
                        padding: '6px 8px',
                        borderRadius: 8,
                        background: isActive ? 'var(--lavender)' : 'var(--card)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <button
                        type="button"
                        style={{
                          flex: 1,
                          minWidth: 0,
                          textAlign: 'left',
                          border: 0,
                          background: 'transparent',
                          color: 'inherit',
                          padding: 0,
                        }}
                        onClick={() => handleSelectConversation(conv.id)}
                      >
                        <div className="tiny truncate" style={{ fontWeight: 600 }}>
                          {conv.title}
                        </div>
                        {typeof conv.messageCount === 'number' && (
                          <div className="tiny muted">
                            {conv.messageCount} message{conv.messageCount === 1 ? '' : 's'}
                          </div>
                        )}
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        style={{ width: 24, height: 24 }}
                        aria-label={`Delete conversation ${conv.title}`}
                        disabled={busyDeleteId === conv.id}
                        onClick={() => handleDeleteConversation(conv.id)}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  )
                })}
              </div>
            )
          ) : (
            <p className="tiny muted">
              Local notes for <strong>{scopeLabel}</strong> stay in this session ({messages.length}{' '}
              message{messages.length === 1 ? '' : 's'}). Upload a PDF to save AI chats in PostgreSQL.
            </p>
          )}
        </div>
      )}

      {visibleError && (
        <div
          className="tiny"
          role="alert"
          style={{
            margin: '10px 14px 0',
            padding: '8px 10px',
            borderRadius: 8,
            background: 'var(--yellow-bg)',
            border: '1px solid color-mix(in srgb, var(--yellow) 45%, transparent)',
          }}
        >
          {visibleError}
        </div>
      )}

      {notReadyNotice && (
        <div
          className="tiny"
          style={{
            margin: '10px 14px 0',
            padding: '8px 10px',
            borderRadius: 8,
            background: 'var(--lavender)',
            color: 'var(--foreground)',
          }}
        >
          {notReadyNotice}
        </div>
      )}

      {isReprocessing && isDocReady && (
        <div className="tiny muted" style={{ padding: '6px 14px 0' }}>
          Reprocessing in background — answers currently use your last ready version.
        </div>
      )}

      <div className="misst-messages">
        {isLoadingConversations || isLoadingMessages ? (
          <div className="misst-bubble assistant row" role="status" style={{ gap: 8 }}>
            <span className="sh-typing-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <span className="tiny muted">Loading conversation...</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="stack" style={{ gap: 10 }}>
            <div className="misst-bubble assistant stack" style={{ gap: 6, maxWidth: '100%' }}>
              <strong className="small">Hi! I&apos;m MissT Tutor</strong>
              <p className="small muted">
                Ask any question about <strong>{scopeLabel}</strong> and I&apos;ll answer strictly
                from its pages with verified citations.
              </p>
              <ul className="tiny muted" style={{ paddingLeft: 16, margin: 0, display: 'grid', gap: 4 }}>
                <li>Get concise topic explanations and step-by-step breakdowns.</li>
                <li>Jump straight to cited PDF pages with one click.</li>
              </ul>
            </div>

            {isDocReady && (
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
                      disabled={sending}
                      onClick={() => handleSend(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isRefusal = Boolean(msg.insufficientContext || msg.isPlaceholder)
            const msgText = msg.text ?? msg.content ?? ''
            const showUngroundedNote =
              msg.role === 'assistant' &&
              Boolean(msg.ungroundedWarning) &&
              !isRefusal
            const isLatestAssistant = idx === lastAssistantIdx

            return (
              <div
                key={msg.id}
                ref={isLatestAssistant ? latestAssistantRef : undefined}
                className={`misst-bubble ${
                  msg.role === 'user' ? 'user' : isRefusal ? 'refusal' : 'assistant'
                }`}
              >
                {msg.role === 'assistant' ? (
                  <MarkdownMessage
                    text={msgText}
                    sources={msg.sources}
                    onViewSource={onViewSource}
                  />
                ) : (
                  <p className="small" style={{ whiteSpace: 'pre-wrap' }}>
                    {msgText}
                  </p>
                )}
                {msg.role === 'assistant' && msg.truncated && (
                  <p
                    className="tiny row"
                    role="alert"
                    style={{
                      gap: 5,
                      marginTop: 8,
                      padding: '6px 8px',
                      borderRadius: 6,
                      background: 'var(--yellow-bg)',
                      border: '1px solid color-mix(in srgb, var(--yellow) 45%, transparent)',
                    }}
                  >
                    <AlertTriangle size={12} />
                    <span>
                      Response reached the output limit and may be incomplete. Try asking about one
                      specific section or sub-point.
                    </span>
                  </p>
                )}
                {showUngroundedNote && (
                  <p className="tiny muted row" style={{ gap: 5, marginTop: 8 }}>
                    <AlertTriangle size={12} />
                    <span>No verified page citations matched — double-check against the PDF.</span>
                  </p>
                )}
                {msg.role === 'assistant' && msg.sources?.length > 0 && (
                  <SourceCitations sources={msg.sources} onViewSource={onViewSource} />
                )}
              </div>
            )
          })
        )}

        {sending && (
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
          handleSend(composerValue)
        }}
      >
        <input
          ref={composerInputRef}
          className="misst-input"
          aria-label="Ask MissT Tutor"
          placeholder={
            isDocReady
              ? 'Ask MissT Tutor...'
              : documentStatus === 'processing'
                ? 'Indexing PDF automatically...'
                : 'Process this PDF to ask questions'
          }
          disabled={!isDocReady || sending}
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
          disabled={!isDocReady || !composerValue.trim() || sending}
        >
          <ArrowUp size={16} />
        </button>
      </form>
      <div className="tiny muted" style={{ padding: '0 14px 10px', textAlign: 'center' }}>
        {hasBackendDoc
          ? 'Answers grounded in your PDF · History saved'
          : 'Local session only · Upload a PDF for AI Q&A'}
      </div>
    </aside>
  )
}
