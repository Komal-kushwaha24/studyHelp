import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  FileText,
  HelpCircle,
  RotateCcw,
  Target,
  XCircle,
} from 'lucide-react'
import {
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  Progress,
} from '@/components/ui'
import {
  formatDifficultyLabel,
  formatQuizApiError,
  formatQuizDate,
  getQuiz,
  getQuizResult,
  submitQuiz,
} from '@/lib/quiz-api'
import { useAuth } from './auth-context'
import { ProgressRing } from './shared'

function formatPageRange(start, end) {
  if (!Number.isInteger(start)) return ''
  if (Number.isInteger(end) && end !== start) {
    return `Pages ${start}–${end}`
  }
  return `Page ${start}`
}

/**
 * Interactive single-question quiz attempt view centered in a distraction-free
 * reading column. Preserves answers across navigation and confirms before submit.
 */
function QuizAttemptView({ quizId, sessionId = '' }) {
  const { authFetch } = useAuth()
  const navigate = useNavigate()
  const [reloadNonce, setReloadNonce] = useState(0)
  const [loadState, setLoadState] = useState({
    status: 'loading',
    quiz: null,
    error: '',
  })
  const [currentIndex, setCurrentIndex] = useState(0)
  const [answers, setAnswers] = useState({})
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const submitLockRef = useRef(false)

  const resolvedSessionId = loadState.quiz?.studySessionId || sessionId || ''
  const backToQuizzesHref = resolvedSessionId
    ? `/courses/${encodeURIComponent(resolvedSessionId)}/quizzes`
    : '/quizzes'

  useEffect(() => {
    let active = true

    getQuiz(authFetch, quizId)
      .then((quiz) => {
        if (!active) return
        if (!quiz) {
          setLoadState({ status: 'error', quiz: null, error: 'Quiz not found.' })
          return
        }
        setLoadState({ status: 'ready', quiz, error: '' })
      })
      .catch((err) => {
        if (!active) return
        setLoadState({
          status: 'error',
          quiz: null,
          error: formatQuizApiError(err, 'Unable to load this quiz.'),
        })
      })

    return () => {
      active = false
    }
  }, [authFetch, quizId, reloadNonce])

  const retryLoad = useCallback(() => {
    setLoadState({ status: 'loading', quiz: null, error: '' })
    setReloadNonce((n) => n + 1)
  }, [])

  if (loadState.status === 'loading') {
    return <LoadingState label="Loading quiz questions..." rows={5} />
  }

  if (loadState.status === 'error') {
    return (
      <ErrorState
        title="Unable to load quiz"
        description={loadState.error}
        action={
          <>
            <button type="button" className="button small-button" onClick={retryLoad}>
              Retry
            </button>
            <Link to={backToQuizzesHref} className="button secondary small-button">
              Back to Quizzes
            </Link>
          </>
        }
      />
    )
  }

  const quiz = loadState.quiz
  const questions = Array.isArray(quiz?.questions) ? quiz.questions : []

  if (questions.length === 0) {
    return (
      <EmptyState
        icon={<Target size={24} />}
        title="This quiz has no questions"
        description="Return to Quizzes to generate a fresh quiz from a processed PDF."
        action={
          <Link to={backToQuizzesHref} className="button small-button">
            Back to Quizzes
          </Link>
        }
      />
    )
  }

  const safeIndex = Math.min(Math.max(0, currentIndex), questions.length - 1)
  const currentQuestion = questions[safeIndex]
  const selectedForCurrent = answers[currentQuestion.id] ?? ''
  const answeredCount = questions.reduce(
    (sum, q) => (typeof answers[q.id] === 'string' && answers[q.id].trim() !== '' ? sum + 1 : sum),
    0,
  )
  const unansweredCount = questions.length - answeredCount
  const progressPercent = Math.round(((safeIndex + 1) / questions.length) * 100)

  function selectOption(option) {
    if (submitting) return
    setSubmitError('')
    setAnswers((prev) => ({ ...prev, [currentQuestion.id]: option }))
  }

  function clearCurrentAnswer() {
    if (submitting) return
    setAnswers((prev) => {
      if (!(currentQuestion.id in prev)) return prev
      const next = { ...prev }
      delete next[currentQuestion.id]
      return next
    })
  }

  async function handleConfirmSubmit() {
    if (submitLockRef.current) return
    submitLockRef.current = true
    setSubmitting(true)
    setSubmitError('')

    try {
      const result = await submitQuiz(authFetch, quiz.id, answers)
      const attemptId = result?.attempt?.id
      setConfirmOpen(false)
      const params = new URLSearchParams({ view: 'result' })
      if (attemptId) params.set('attemptId', attemptId)
      if (resolvedSessionId) params.set('session', resolvedSessionId)
      navigate(`/quizzes/${encodeURIComponent(quiz.id)}?${params.toString()}`, {
        replace: true,
      })
    } catch (err) {
      setSubmitError(formatQuizApiError(err, 'Unable to submit quiz answers right now.'))
    } finally {
      submitLockRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <div className="reveal max-w-3xl mx-auto stack gap-5">
      {/* Compact top navigation bar */}
      <div className="between flex-wrap gap-3">
        <div className="row gap-3 min-w-0">
          <Link to={backToQuizzesHref} className="icon-button shrink-0" aria-label="Back to Quizzes">
            <ArrowLeft size={16} />
          </Link>
          <h1 className="section-title truncate">{quiz.documentTitle || 'Document Quiz'}</h1>
        </div>
        <div className="row gap-2 shrink-0">
          <Badge variant="outline">{formatDifficultyLabel(quiz.difficulty)}</Badge>
          <Badge variant="secondary">
            {answeredCount}/{questions.length}
          </Badge>
        </div>
      </div>

      {quiz.isStale && (
        <div className="inline-alert inline-alert--warning" role="status">
          <AlertTriangle size={15} style={{ flexShrink: 0 }} />
          <span>
            The source PDF was reprocessed after this quiz was generated. Existing questions and
            attempts are preserved; generate a new quiz for the latest content.
          </span>
        </div>
      )}

      {/* Sleek Question Card */}
      <div className="sh-card p-6 sm:p-7 stack gap-5">
        <div className="stack gap-2.5">
          <div className="between flex-wrap gap-2">
            <span
              className="tiny muted font-bold"
              style={{ textTransform: 'uppercase', letterSpacing: '0.06em' }}
            >
              Question {safeIndex + 1} of {questions.length} ·{' '}
              {currentQuestion.questionType === 'true_false' ? 'True / False' : 'Multiple Choice'}
            </span>
            {selectedForCurrent && (
              <button
                type="button"
                className="tiny font-semibold"
                style={{ color: 'var(--primary)' }}
                disabled={submitting}
                onClick={clearCurrentAnswer}
              >
                Clear answer
              </button>
            )}
          </div>
          <Progress value={progressPercent} />
        </div>

        <h2 style={{ fontSize: 18, fontWeight: 650, lineHeight: 1.55, letterSpacing: '-0.01em' }}>
          {currentQuestion.questionText}
        </h2>

        <div className="stack gap-2.5" role="radiogroup" aria-label="Answer options">
          {(currentQuestion.options ?? []).map((option, optIdx) => {
            const isSelected = selectedForCurrent === option
            const badgeText =
              currentQuestion.questionType === 'mcq'
                ? String.fromCharCode(65 + optIdx)
                : option === 'True'
                  ? 'T'
                  : 'F'
            return (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={isSelected}
                disabled={submitting}
                className="w-full flex items-center justify-between gap-3 p-3.5 rounded-xl text-left transition-all"
                style={{
                  border: isSelected ? '1.5px solid var(--primary)' : '1px solid var(--border)',
                  background: isSelected ? 'var(--lavender)' : 'var(--bg-soft)',
                  color: 'var(--foreground)',
                }}
                onClick={() => selectOption(option)}
              >
                <span className="row gap-3 min-w-0">
                  <span
                    className="shrink-0 grid place-items-center text-xs font-bold"
                    style={{
                      width: 28,
                      height: 28,
                      borderRadius: 8,
                      background: isSelected ? 'var(--primary)' : 'var(--card)',
                      border: isSelected ? '1px solid var(--primary)' : '1px solid var(--border)',
                      color: isSelected ? '#fff' : 'var(--subtle)',
                    }}
                  >
                    {badgeText}
                  </span>
                  <span className="small font-medium leading-snug">{option}</span>
                </span>
                {isSelected && <Check size={16} style={{ color: 'var(--primary)', flexShrink: 0 }} />}
              </button>
            )
          })}
        </div>

        <hr className="divider" />

        <div className="between flex-wrap gap-3">
          <button
            type="button"
            className="button secondary"
            disabled={safeIndex === 0 || submitting}
            onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
          >
            <ArrowLeft size={15} /> Previous
          </button>

          <div className="row gap-2.5 flex-wrap">
            {safeIndex < questions.length - 1 && (
              <button
                type="button"
                className="button secondary"
                disabled={submitting}
                onClick={() => setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))}
              >
                Next <ArrowRight size={15} />
              </button>
            )}
            <button
              type="button"
              className="button"
              disabled={submitting}
              onClick={() => {
                setSubmitError('')
                setConfirmOpen(true)
              }}
            >
              <CheckCircle2 size={15} /> Submit Quiz
            </button>
          </div>
        </div>
      </div>

      {/* Question Map Strip */}
      <div className="sh-card p-4">
        <div className="flex flex-wrap gap-1.5" aria-label="Question navigator">
          {questions.map((q, idx) => {
            const isAnswered = typeof answers[q.id] === 'string' && answers[q.id].trim() !== ''
            const isCurrent = idx === safeIndex
            return (
              <button
                key={q.id}
                type="button"
                disabled={submitting}
                aria-label={`Question ${idx + 1}${isAnswered ? ' (answered)' : ' (unanswered)'}`}
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => setCurrentIndex(idx)}
                style={{
                  minWidth: 32,
                  height: 30,
                  padding: '0 8px',
                  borderRadius: 8,
                  border: isCurrent ? '1.5px solid var(--primary)' : '1px solid var(--border)',
                  background: isCurrent
                    ? 'var(--primary)'
                    : isAnswered
                      ? 'var(--lavender)'
                      : 'var(--card)',
                  color: isCurrent
                    ? '#fff'
                    : isAnswered
                      ? 'var(--primary)'
                      : 'var(--subtle)',
                  fontSize: 12,
                  fontWeight: 700,
                }}
              >
                {idx + 1}
              </button>
            )
          })}
        </div>
      </div>

      {/* Submission Confirmation Modal */}
      {confirmOpen && (
        <Modal
          title="Submit your quiz?"
          description="Answers are graded on the server and saved to your quiz history."
          onClose={submitting ? undefined : () => setConfirmOpen(false)}
          footer={
            <div className="between w-full flex-wrap gap-2.5">
              <button
                type="button"
                className="button secondary"
                disabled={submitting}
                onClick={() => setConfirmOpen(false)}
              >
                Review Answers
              </button>
              <button
                type="button"
                className="button"
                disabled={submitting}
                onClick={handleConfirmSubmit}
              >
                {submitting ? 'Submitting...' : 'Confirm & Submit'}
              </button>
            </div>
          }
        >
          <div className="stack gap-3">
            <div className="grid grid-2 gap-3">
              <div className="p-3 rounded-xl stack gap-0.5" style={{ border: '1px solid var(--border)', background: 'var(--bg-soft)' }}>
                <span className="tiny muted">Answered</span>
                <strong>{answeredCount} of {questions.length}</strong>
              </div>
              <div className="p-3 rounded-xl stack gap-0.5" style={{ border: '1px solid var(--border)', background: 'var(--bg-soft)' }}>
                <span className="tiny muted">Unanswered</span>
                <strong>{unansweredCount}</strong>
              </div>
            </div>

            {unansweredCount > 0 && (
              <div className="inline-alert inline-alert--info" role="status">
                <HelpCircle size={15} />
                <span>
                  {unansweredCount} unanswered question{unansweredCount === 1 ? '' : 's'} will count as 0 marks.
                </span>
              </div>
            )}

            {submitError && (
              <div className="inline-alert inline-alert--error" role="alert">
                <AlertCircle size={15} />
                <span>{submitError}</span>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}

/**
 * Clean backend-scored Quiz Results & Review page powered strictly by
 * `GET /api/quizzes/:quizId/result`. Uses backend score/counts/percentage only.
 */
function QuizResultView({ quizId, attemptId, sessionId = '' }) {
  const { authFetch } = useAuth()
  const navigate = useNavigate()
  const [reloadNonce, setReloadNonce] = useState(0)
  const [loadState, setLoadState] = useState({
    status: 'loading',
    result: null,
    error: '',
  })

  const resolvedSessionId = loadState.result?.quiz?.studySessionId || sessionId || ''
  const backToQuizzesHref = resolvedSessionId
    ? `/courses/${encodeURIComponent(resolvedSessionId)}/quizzes`
    : '/quizzes'
  const sessionQs = resolvedSessionId
    ? `?session=${encodeURIComponent(resolvedSessionId)}`
    : ''

  useEffect(() => {
    let active = true

    getQuizResult(authFetch, quizId, attemptId)
      .then((data) => {
        if (!active) return
        setLoadState({ status: 'ready', result: data, error: '' })
      })
      .catch((err) => {
        if (!active) return
        setLoadState({
          status: 'error',
          result: null,
          error: formatQuizApiError(err, 'Unable to load quiz result.'),
        })
      })

    return () => {
      active = false
    }
  }, [authFetch, quizId, attemptId, reloadNonce])

  const retryLoad = useCallback(() => {
    setLoadState({ status: 'loading', result: null, error: '' })
    setReloadNonce((n) => n + 1)
  }, [])

  if (loadState.status === 'loading') {
    return <LoadingState label="Loading your quiz results..." rows={5} />
  }

  if (loadState.status === 'error') {
    return (
      <ErrorState
        title="Quiz results unavailable"
        description={loadState.error}
        action={
          <>
            <button type="button" className="button small-button" onClick={retryLoad}>
              Retry
            </button>
            <Link to={`/quizzes/${encodeURIComponent(quizId)}${sessionQs}`} className="button secondary small-button">
              Take Quiz
            </Link>
            <Link to={backToQuizzesHref} className="button secondary small-button">
              Back to Quizzes
            </Link>
          </>
        }
      />
    )
  }

  const { quiz, attempt, questions = [], attempts = [] } = loadState.result ?? {}

  if (!quiz || !attempt) {
    return (
      <EmptyState
        icon={<Target size={24} />}
        title="No completed attempt found"
        description="Complete this quiz first to view your score and question explanations."
        action={
          <Link to={`/quizzes/${encodeURIComponent(quizId)}${sessionQs}`} className="button small-button">
            Start Quiz Attempt
          </Link>
        }
      />
    )
  }

  return (
    <div className="reveal max-w-4xl mx-auto stack gap-5">
      {quiz.isStale && (
        <div className="inline-alert inline-alert--warning" role="status">
          <AlertTriangle size={15} style={{ flexShrink: 0 }} />
          <span>
            The source PDF was reprocessed after this quiz was generated. Past scores and review
            explanations remain preserved.
          </span>
        </div>
      )}
      {/* Results Hero Card */}
      <div className="sh-card p-6 stack gap-5">
        <div className="between flex-wrap gap-4">
          <div className="row gap-4 min-w-0">
            <ProgressRing
              value={attempt.percentage}
              size={68}
              stroke={6}
              label={`${attempt.percentage}% score`}
            />
            <div className="min-w-0 stack gap-1">
              <h1 className="section-title truncate">{quiz.documentTitle || 'Quiz Results'}</h1>
              <p className="small muted">
                Score <strong style={{ color: 'var(--foreground)' }}>{attempt.score} / {attempt.totalQuestions}</strong> ({attempt.percentage}%) · {formatDifficultyLabel(quiz.difficulty)}
              </p>
              <span className="tiny muted">Completed {formatQuizDate(attempt.completedAt)}</span>
            </div>
          </div>

          <div className="row gap-2.5 flex-wrap">
            <button
              type="button"
              className="button small-button"
              onClick={() => navigate(`/quizzes/${encodeURIComponent(quiz.id)}${sessionQs}`)}
            >
              <RotateCcw size={14} /> Retake Quiz
            </button>
            <Link to={backToQuizzesHref} className="button secondary small-button">
              All Quizzes
            </Link>
          </div>
        </div>

        <hr className="divider" />

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3 rounded-xl" style={{ background: 'var(--bg-soft)' }}>
            <div className="tiny muted">Total Questions</div>
            <div className="text-lg font-bold">{attempt.totalQuestions}</div>
          </div>
          <div className="p-3 rounded-xl" style={{ background: 'var(--bg-soft)' }}>
            <div className="tiny muted">Correct</div>
            <div className="text-lg font-bold" style={{ color: 'var(--green)' }}>
              {attempt.correctCount}
            </div>
          </div>
          <div className="p-3 rounded-xl" style={{ background: 'var(--bg-soft)' }}>
            <div className="tiny muted">Incorrect</div>
            <div className="text-lg font-bold" style={{ color: 'var(--red)' }}>
              {attempt.incorrectCount}
            </div>
          </div>
          <div className="p-3 rounded-xl" style={{ background: 'var(--bg-soft)' }}>
            <div className="tiny muted">Unanswered</div>
            <div className="text-lg font-bold">{attempt.unansweredCount}</div>
          </div>
        </div>
      </div>

      {/* Saved Attempts Switcher */}
      {attempts.length > 1 && (
        <div className="sh-card p-4 row flex-wrap gap-2">
          <span className="tiny muted font-bold">Saved Attempts:</span>
          {attempts.map((item, idx) => {
            const isActive = item.id === attempt.id
            return (
              <button
                key={item.id}
                type="button"
                className={`type-chip ${isActive ? 'active' : ''}`}
                onClick={() =>
                  navigate(
                    `/quizzes/${encodeURIComponent(quiz.id)}?view=result&attemptId=${encodeURIComponent(item.id)}${resolvedSessionId ? `&session=${encodeURIComponent(resolvedSessionId)}` : ''}`,
                  )
                }
              >
                #{attempts.length - idx}: {item.score}/{item.totalQuestions} ({item.percentage}%)
              </button>
            )
          })}
        </div>
      )}

      {/* Question-by-Question Review */}
      <div className="stack gap-3.5">
        <h2 className="section-title">Question Review ({questions.length})</h2>
        {questions.map((q, idx) => {
          const pageLabel = formatPageRange(q.sourcePageStart, q.sourcePageEnd)
          return (
            <div key={q.id} className="sh-card p-5 stack gap-3">
              <div className="between flex-wrap gap-2">
                <div className="row gap-2">
                  <span className="small font-bold">Question {idx + 1}</span>
                  {q.isUnanswered ? (
                    <Badge variant="warning">Unanswered</Badge>
                  ) : q.isCorrect ? (
                    <Badge variant="success">Correct</Badge>
                  ) : (
                    <Badge variant="danger">Incorrect</Badge>
                  )}
                </div>
                {pageLabel && (
                  <span className="tiny muted row gap-1">
                    <FileText size={12} /> {pageLabel}
                  </span>
                )}
              </div>

              <p className="font-semibold leading-relaxed" style={{ fontSize: 15 }}>
                {q.questionText}
              </p>

              <div className="stack gap-2">
                {(q.options ?? []).map((option) => {
                  const isCorrectOption = option === q.correctAnswer
                  const isUserPick = option === q.selectedAnswer
                  const cls = isCorrectOption
                    ? 'quiz-option correct'
                    : isUserPick && !isCorrectOption
                      ? 'quiz-option wrong'
                      : 'quiz-option'
                  return (
                    <div key={option} className={cls} style={{ padding: '10px 12px' }}>
                      <span>{option}</span>
                      <span className="tiny font-bold shrink-0">
                        {isUserPick && !isCorrectOption && (
                          <>
                            Your answer <XCircle size={13} className="inline align-text-bottom" />
                          </>
                        )}
                        {isCorrectOption && (
                          <>
                            {isUserPick ? 'Your answer · Correct' : 'Correct answer'}{' '}
                            <CheckCircle2 size={13} className="inline align-text-bottom" />
                          </>
                        )}
                      </span>
                    </div>
                  )
                })}
              </div>

              <div
                className="p-3 rounded-lg"
                style={{
                  borderLeft: '3px solid var(--primary)',
                  background: 'var(--bg-soft)',
                }}
              >
                <span className="small muted leading-relaxed">
                  <strong style={{ color: 'var(--foreground)' }}>Explanation:</strong> {q.explanation}
                </span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Route controller for `/quizzes/:quizId`. Switches cleanly between
 * interactive attempt mode (`GET /api/quizzes/:quizId`) and backend result
 * review mode (`?view=result`, `GET /api/quizzes/:quizId/result`).
 */
export function QuizRunner({ quizId }) {
  const [searchParams] = useSearchParams()
  const viewMode = searchParams.get('view') === 'result' ? 'result' : 'attempt'
  const attemptId = searchParams.get('attemptId') || ''
  const sessionId = searchParams.get('session') || ''

  if (!quizId) {
    return (
      <EmptyState
        icon={<Target size={24} />}
        title="Quiz not specified"
        description="Select or generate a quiz from a processed PDF."
        action={
          <Link to={sessionId ? `/courses/${encodeURIComponent(sessionId)}/quizzes` : '/quizzes'} className="button small-button">
            Go to Quizzes
          </Link>
        }
      />
    )
  }

  if (viewMode === 'result') {
    return (
      <QuizResultView
        key={`result:${quizId}:${attemptId}`}
        quizId={quizId}
        attemptId={attemptId}
        sessionId={sessionId}
      />
    )
  }

  return <QuizAttemptView key={`attempt:${quizId}`} quizId={quizId} sessionId={sessionId} />
}
