import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowRight,
  Check,
  Clock,
  FileText,
  History,
  Play,
  RotateCcw,
  Sparkles,
  Target,
} from 'lucide-react'
import { Badge, EmptyState, ErrorState, LoadingState } from '@/components/ui'
import {
  DEFAULT_QUIZ_DIFFICULTY,
  DEFAULT_QUIZ_QUESTION_COUNT,
  QUIZ_DIFFICULTY_OPTIONS,
  QUIZ_QUESTION_COUNTS,
  QUIZ_QUESTION_TYPES,
  formatDifficultyLabel,
  formatQuizApiError,
  formatQuizDate,
  generateQuiz,
  getDocumentQuizHistory,
} from '@/lib/quiz-api'
import { useAuth } from './auth-context'
import { useDocuments } from './documents-context'
import { QuizRunner } from './quiz-runner'
import { PageHeader } from './shared'
import { useStudySessions } from './study-sessions-context'

const FORMAT_OPTIONS = [
  { id: 'mcq', label: 'Multiple Choice' },
  { id: 'true_false', label: 'True / False' },
]

/**
 * Elegant two-column Quiz Studio (left: configure & generate; right: per-document
 * quiz history & retakes) wired to Phase 6 backend endpoints.
 */
function QuizzesHub({ lockedCourseId }) {
  const { authFetch } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const {
    documents: libraryDocuments,
    isLoading: docsLoading,
    error: docsError,
    refreshDocuments,
  } = useDocuments()
  const { studySessions } = useStudySessions()

  const candidateDocuments = useMemo(() => {
    const safeLib = Array.isArray(libraryDocuments) ? libraryDocuments.filter(Boolean) : []
    if (!lockedCourseId) return safeLib

    const session = (studySessions ?? []).find((s) => s?.id === lockedCourseId)
    if (!session || !Array.isArray(session.documents)) return safeLib
    const sessionDocIds = new Set(session.documents.map((d) => d?.id).filter(Boolean))
    return safeLib.filter((d) => sessionDocIds.has(d.id))
  }, [libraryDocuments, lockedCourseId, studySessions])

  const readyDocuments = useMemo(
    () => candidateDocuments.filter((d) => d.status === 'ready'),
    [candidateDocuments],
  )
  const nonReadyCount = candidateDocuments.length - readyDocuments.length

  const requestedDocParam = searchParams.get('documentId') || ''
  const [manualDocId, setManualDocId] = useState('')
  const [count, setCount] = useState(DEFAULT_QUIZ_QUESTION_COUNT)
  const [questionTypes, setQuestionTypes] = useState(QUIZ_QUESTION_TYPES)
  const [difficulty, setDifficulty] = useState(DEFAULT_QUIZ_DIFFICULTY)
  const [generating, setGenerating] = useState(false)
  const [generateError, setGenerateError] = useState('')
  const generateLockRef = useRef(false)

  const selectedReadyDocId = useMemo(() => {
    if (manualDocId && readyDocuments.some((d) => d.id === manualDocId)) {
      return manualDocId
    }
    if (requestedDocParam && readyDocuments.some((d) => d.id === requestedDocParam)) {
      return requestedDocParam
    }
    return readyDocuments[0]?.id ?? ''
  }, [manualDocId, requestedDocParam, readyDocuments])

  const [manualHistoryDocId, setManualHistoryDocId] = useState('')
  const historyDocId = useMemo(() => {
    if (manualHistoryDocId && candidateDocuments.some((d) => d.id === manualHistoryDocId)) {
      return manualHistoryDocId
    }
    if (selectedReadyDocId) return selectedReadyDocId
    return candidateDocuments[0]?.id ?? ''
  }, [manualHistoryDocId, candidateDocuments, selectedReadyDocId])

  const [historyReloadNonce, setHistoryReloadNonce] = useState(0)
  const [historyState, setHistoryState] = useState({
    docId: '',
    reloadNonce: 0,
    document: null,
    quizzes: [],
    error: '',
  })

  useEffect(() => {
    if (!historyDocId) return undefined

    let active = true
    const targetDocId = historyDocId
    const targetNonce = historyReloadNonce

    getDocumentQuizHistory(authFetch, targetDocId, lockedCourseId || undefined)
      .then((data) => {
        if (!active) return
        setHistoryState({
          docId: targetDocId,
          reloadNonce: targetNonce,
          document: data?.document ?? null,
          quizzes: Array.isArray(data?.quizzes) ? data.quizzes : [],
          error: '',
        })
      })
      .catch((err) => {
        if (!active) return
        setHistoryState({
          docId: targetDocId,
          reloadNonce: targetNonce,
          document: null,
          quizzes: [],
          error: formatQuizApiError(err, 'Unable to load quiz history for this document.'),
        })
      })

    return () => {
      active = false
    }
  }, [authFetch, historyDocId, historyReloadNonce, lockedCourseId])

  const isHistoryLoading =
    Boolean(historyDocId) &&
    (historyState.docId !== historyDocId || historyState.reloadNonce !== historyReloadNonce)
  const historyError =
    !isHistoryLoading && historyState.docId === historyDocId ? historyState.error : ''
  const historyQuizzes =
    !isHistoryLoading && historyState.docId === historyDocId ? historyState.quizzes : []

  const retryHistory = useCallback(() => {
    setHistoryReloadNonce((n) => n + 1)
  }, [])

  function handleTypeToggle(typeId) {
    setQuestionTypes((prev) => {
      if (prev.includes(typeId)) {
        // Keep at least one checkbox selected so requests always stay valid.
        return prev.length > 1 ? prev.filter((item) => item !== typeId) : prev
      }
      return [...prev, typeId]
    })
  }

  async function handleGenerateSubmit(e) {
    e.preventDefault()
    if (generateLockRef.current || !selectedReadyDocId || questionTypes.length === 0) return

    generateLockRef.current = true
    setGenerating(true)
    setGenerateError('')

    try {
      const response = await generateQuiz(authFetch, {
        documentId: selectedReadyDocId,
        studySessionId: lockedCourseId || undefined,
        totalQuestions: count,
        questionTypes,
        difficulty,
      })
      const createdQuizId = response?.quizId || response?.quiz?.id
      if (!createdQuizId) {
        throw new Error('Quiz generation succeeded, but no quiz ID was returned.')
      }
      const sessionQuery = lockedCourseId
        ? `?session=${encodeURIComponent(lockedCourseId)}`
        : ''
      navigate(`/quizzes/${encodeURIComponent(createdQuizId)}${sessionQuery}`)
    } catch (err) {
      setGenerateError(formatQuizApiError(err, 'Failed to generate quiz. Please try again.'))
    } finally {
      generateLockRef.current = false
      setGenerating(false)
    }
  }

  if (docsLoading && candidateDocuments.length === 0) {
    return <LoadingState label="Loading your uploaded PDFs..." rows={4} />
  }

  if (docsError && candidateDocuments.length === 0) {
    return (
      <ErrorState
        title="Unable to load documents"
        description={docsError}
        action={
          <button type="button" className="button small-button" onClick={refreshDocuments}>
            Retry
          </button>
        }
      />
    )
  }

  return (
    <div className="reveal stack gap-6">
      {!lockedCourseId ? (
        <PageHeader
          title="Quizzes"
          action={
            <Link to="/documents" className="button secondary small-button">
              <FileText size={14} /> Manage PDFs
            </Link>
          }
        />
      ) : (
        <div className="between flex-wrap gap-3">
          <h2 className="section-title">Session Quizzes</h2>
          <Link to="/quizzes" className="button secondary small-button">
            All Quizzes
          </Link>
        </div>
      )}

      {readyDocuments.length === 0 && candidateDocuments.length === 0 ? (
        <EmptyState
          icon={<Target size={24} />}
          title="No uploaded PDFs yet"
          description="Upload and process a PDF in Documents to start generating grounded quizzes."
          action={
            <Link to="/documents" className="button small-button">
              <FileText size={14} /> Upload a PDF
            </Link>
          }
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Quiz Studio Configuration */}
          <div className="lg:col-span-7">
            {readyDocuments.length === 0 ? (
              <EmptyState
                icon={<Target size={24} />}
                title="No ready PDFs available yet"
                description={`${nonReadyCount} uploaded PDF${nonReadyCount === 1 ? ' is' : 's are'} still processing or failed. Open Documents to finish processing.`}
                action={
                  <Link to="/documents" className="button small-button">
                    <FileText size={14} /> Go to Documents
                  </Link>
                }
              />
            ) : (
              <div className="sh-card p-6 stack gap-6">
                <div className="row gap-3">
                  <span
                    className="stat-icon shrink-0"
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 10,
                      display: 'grid',
                      placeItems: 'center',
                      background: 'var(--lavender)',
                      color: 'var(--primary)',
                    }}
                  >
                    <Sparkles size={16} />
                  </span>
                  <h2 className="section-title">Configure Quiz</h2>
                </div>

                <form className="stack gap-5" onSubmit={handleGenerateSubmit}>
                  {/* Document Selector */}
                  <label className="label">
                    Source PDF
                    <select
                      className="field"
                      aria-label="Select processed PDF"
                      disabled={generating}
                      value={selectedReadyDocId}
                      onChange={(e) => {
                        const nextId = e.target.value
                        setManualDocId(nextId)
                        setManualHistoryDocId(nextId)
                        setGenerateError('')
                      }}
                    >
                      {readyDocuments.map((doc) => (
                        <option key={doc.id} value={doc.id}>
                          {doc.title || doc.original_filename}
                          {doc.page_count ? ` (${doc.page_count} pages)` : ''}
                        </option>
                      ))}
                    </select>
                  </label>

                  {/* Question Count Pills */}
                  <div className="stack gap-2">
                    <span className="small font-bold">Number of Questions</span>
                    <div
                      className="grid grid-cols-5 gap-2"
                      role="radiogroup"
                      aria-label="Number of questions"
                    >
                      {QUIZ_QUESTION_COUNTS.map((n) => {
                        const active = count === n
                        return (
                          <button
                            key={n}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            disabled={generating}
                            onClick={() => setCount(n)}
                            style={{
                              padding: '10px 6px',
                              borderRadius: 10,
                              border: active
                                ? '1.5px solid var(--primary)'
                                : '1px solid var(--border)',
                              background: active ? 'var(--lavender)' : 'var(--bg-soft)',
                              color: active ? 'var(--primary)' : 'var(--foreground)',
                              fontWeight: 700,
                              fontSize: 13,
                              transition: 'all 0.18s ease',
                            }}
                          >
                            {n}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Question Format Checkboxes */}
                  <div className="stack gap-2">
                    <span className="small font-bold">Question Format</span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {FORMAT_OPTIONS.map((opt) => {
                        const checked = questionTypes.includes(opt.id)
                        return (
                          <label
                            key={opt.id}
                            className="flex items-center gap-3 p-3.5 rounded-xl cursor-pointer transition-all"
                            style={{
                              border: checked
                                ? '1.5px solid var(--primary)'
                                : '1px solid var(--border)',
                              background: checked ? 'var(--lavender)' : 'var(--bg-soft)',
                              opacity: generating ? 0.65 : 1,
                            }}
                          >
                            <input
                              type="checkbox"
                              className="sr-only"
                              checked={checked}
                              disabled={generating}
                              onChange={() => handleTypeToggle(opt.id)}
                            />
                            <span
                              aria-hidden="true"
                              className="shrink-0 grid place-items-center"
                              style={{
                                width: 18,
                                height: 18,
                                borderRadius: 5,
                                border: checked
                                  ? '1.5px solid var(--primary)'
                                  : '1.5px solid var(--border-strong)',
                                background: checked ? 'var(--primary)' : 'var(--card)',
                                color: '#fff',
                                transition: 'all 0.15s ease',
                              }}
                            >
                              {checked && <Check size={12} strokeWidth={3} />}
                            </span>
                            <span className="small font-bold leading-tight">{opt.label}</span>
                          </label>
                        )
                      })}
                    </div>
                  </div>

                  {/* Difficulty Segmented Control */}
                  <div className="stack gap-2">
                    <span className="small font-bold">Difficulty</span>
                    <div className="segmented-control" role="radiogroup" aria-label="Difficulty level">
                      {QUIZ_DIFFICULTY_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={difficulty === opt.value}
                          disabled={generating}
                          className={difficulty === opt.value ? 'active' : ''}
                          onClick={() => setDifficulty(opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {generateError && (
                    <div className="inline-alert inline-alert--error" role="alert">
                      <AlertCircle size={15} className="shrink-0" />
                      <span>{generateError}</span>
                    </div>
                  )}

                  <div className="flex justify-end pt-1">
                    <button
                      type="submit"
                      className="button w-full sm:w-auto"
                      disabled={generating || !selectedReadyDocId || questionTypes.length === 0}
                    >
                      <Sparkles size={15} />
                      <span>{generating ? 'Generating Quiz...' : `Generate ${count} Questions`}</span>
                      {!generating && <ArrowRight size={15} />}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>

          {/* Right: Per-Document Quiz History */}
          <div className="lg:col-span-5">
            <div className="sh-card p-6 stack gap-4">
              <div className="row gap-3">
                <span
                  className="shrink-0"
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    display: 'grid',
                    placeItems: 'center',
                    background: 'var(--bg-soft)',
                    border: '1px solid var(--border)',
                    color: 'var(--primary)',
                  }}
                >
                  <History size={16} />
                </span>
                <h2 className="section-title">Quiz History</h2>
              </div>

              <select
                className="field"
                aria-label="Filter quiz history by document"
                disabled={generating}
                value={historyDocId}
                onChange={(e) => setManualHistoryDocId(e.target.value)}
              >
                {candidateDocuments.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.title || doc.original_filename}
                    {doc.status !== 'ready' ? ` (${doc.status})` : ''}
                  </option>
                ))}
              </select>

              {isHistoryLoading ? (
                <LoadingState label="Loading quiz history..." rows={3} />
              ) : historyError ? (
                <ErrorState
                  title="Unable to load history"
                  description={historyError}
                  action={
                    <button type="button" className="button secondary small-button" onClick={retryHistory}>
                      Retry
                    </button>
                  }
                />
              ) : historyQuizzes.length === 0 ? (
                <EmptyState
                  icon={<Clock size={20} />}
                  title="No quizzes yet"
                  description="Generated quizzes for this PDF will appear here."
                />
              ) : (
                <div className="stack gap-3">
                  {historyQuizzes.map((item) => {
                    const latest = item.latestAttempt
                    const hasAttempts = item.attemptCount > 0 && latest
                    return (
                      <div
                        key={item.quizId}
                        className="p-3.5 rounded-xl stack gap-2.5 transition-all"
                        style={{
                          border: '1px solid var(--border)',
                          background: 'var(--bg-soft)',
                        }}
                      >
                        <div className="between gap-2 items-start">
                          <div className="min-w-0">
                            <div className="row gap-2 flex-wrap">
                              <div className="small font-bold truncate">
                                {item.documentTitle || historyState.document?.title || 'Document Quiz'}
                              </div>
                              {item.isStale && (
                                <Badge variant="warning" className="shrink-0">
                                  Source updated
                                </Badge>
                              )}
                            </div>
                            <div className="tiny muted mt-0.5">
                              {item.totalQuestions} Qs · {formatDifficultyLabel(item.difficulty)} ·{' '}
                              {item.mcqCount > 0 && item.trueFalseCount > 0
                                ? `${item.mcqCount} MCQ, ${item.trueFalseCount} T/F`
                                : item.mcqCount > 0
                                  ? 'MCQ only'
                                  : 'True/False only'}
                            </div>
                          </div>

                          {hasAttempts ? (
                            <Badge variant="success" className="shrink-0">
                              {latest.score}/{latest.totalQuestions} ({latest.percentage}%)
                            </Badge>
                          ) : (
                            <Badge variant="secondary" className="shrink-0">
                              New
                            </Badge>
                          )}
                        </div>

                        <div className="between flex-wrap gap-2 pt-1">
                          <span className="tiny muted">
                            {hasAttempts
                              ? `Completed ${formatQuizDate(latest.completedAt)}`
                              : `Created ${formatQuizDate(item.createdAt)}`}
                          </span>

                          <div className="row gap-2">
                            {hasAttempts && (
                              <Link
                                to={`/quizzes/${encodeURIComponent(item.quizId)}?view=result${lockedCourseId ? `&session=${encodeURIComponent(lockedCourseId)}` : ''}`}
                                className="button secondary small-button"
                              >
                                Result
                              </Link>
                            )}
                            <Link
                              to={`/quizzes/${encodeURIComponent(item.quizId)}${lockedCourseId ? `?session=${encodeURIComponent(lockedCourseId)}` : ''}`}
                              className="button small-button"
                            >
                              {hasAttempts ? (
                                <>
                                  <RotateCcw size={12} /> Retake
                                </>
                              ) : (
                                <>
                                  <Play size={12} /> Start
                                </>
                              )}
                            </Link>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export function CourseQuizzesTab({ courseId }) {
  return <QuizzesHub lockedCourseId={courseId} />
}

export function QuizzesPage() {
  return <QuizzesHub />
}

export function QuizRunnerRoute() {
  const { quizId = '' } = useParams()
  const decodedId = (() => {
    try {
      return decodeURIComponent(quizId)
    } catch {
      return quizId
    }
  })()
  return <QuizRunner quizId={decodedId} />
}
