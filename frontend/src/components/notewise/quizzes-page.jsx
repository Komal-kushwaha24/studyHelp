import { useState } from 'react'
import { ArrowLeft, Check, Info, Sparkles, Target } from 'lucide-react'
import { EmptyState } from '@/components/ui'
import { useAppState } from './app-state'
import { PageHeader } from './shared'

/**
 * Pure Frontend UI — AI Quizzes tab & standalone page.
 * Shows honest empty/unavailable state + quiz configuration UI (MCQ & True/False only).
 * NO fake questions, NO fake quiz backend logic.
 * TODO(backend): Connect GET/POST /api/courses/:courseId/quizzes.
 */
function QuizzesUi({ lockedCourseId }) {
  const { courseContents } = useAppState()
  const [showConfig, setShowConfig] = useState(false)
  const [count, setCount] = useState(10)
  const [types, setTypes] = useState(['mcq', 'true_false'])
  const [difficulty, setDifficulty] = useState('Medium')
  const [notice, setNotice] = useState('')

  const sessionDocs = lockedCourseId ? courseContents[lockedCourseId]?.documents ?? [] : []

  function toggleType(t) {
    setTypes((prev) => {
      if (prev.includes(t)) return prev.length > 1 ? prev.filter((x) => x !== t) : prev
      return [...prev, t]
    })
  }

  return (
    <div className="stack" style={{ gap: 16 }}>
      {!lockedCourseId ? (
        <PageHeader
          title="Quizzes"
          description="Practice with Multiple Choice and True/False quizzes once backend generation is connected."
          action={
            <button type="button" className="button" onClick={() => setShowConfig(true)}>
              <Sparkles size={15} /> Create Quiz UI
            </button>
          }
        />
      ) : (
        <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="section-title">AI Quizzes</h2>
            <p className="tiny muted">Multiple Choice &amp; True/False workspace UI.</p>
          </div>
          {!showConfig && (
            <button type="button" className="button small-button" onClick={() => setShowConfig(true)}>
              <Sparkles size={14} /> Create Quiz
            </button>
          )}
        </div>
      )}

      {notice && (
        <div className="inline-alert inline-alert--info" role="status">
          <Info size={14} />
          <span>{notice}</span>
        </div>
      )}

      {showConfig ? (
        <div className="card panel stack" style={{ gap: 16 }}>
          <div className="row" style={{ gap: 10 }}>
            <button
              type="button"
              className="icon-button"
              aria-label="Back to quiz empty state"
              onClick={() => setShowConfig(false)}
            >
              <ArrowLeft size={16} />
            </button>
            <div>
              <h2 className="section-title">Create Quiz</h2>
              <p className="tiny muted">UI configuration only — no questions are generated yet.</p>
            </div>
          </div>

          <form
            className="stack"
            style={{ gap: 14 }}
            onSubmit={(e) => {
              e.preventDefault()
              setNotice(
                'Frontend UI only — connect POST /api/courses/:courseId/quizzes to generate real quiz questions.',
              )
            }}
          >
            <label className="label">
              Number of Questions
              <select
                className="field"
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
              >
                {[5, 10, 15, 20, 25, 30].map((n) => (
                  <option key={n} value={n}>{n} questions</option>
                ))}
              </select>
            </label>

            <div className="stack" style={{ gap: 8 }}>
              <span className="small" style={{ fontWeight: 700 }}>Question Types</span>
              <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
                {[
                  ['mcq', 'Multiple Choice'],
                  ['true_false', 'True / False'],
                ].map(([id, label]) => {
                  const active = types.includes(id)
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`type-chip ${active ? 'active' : ''}`}
                      onClick={() => toggleType(id)}
                    >
                      {active && <Check size={13} />} {label}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="stack" style={{ gap: 8 }}>
              <span className="small" style={{ fontWeight: 700 }}>Difficulty</span>
              <div className="segmented-control">
                {['Easy', 'Medium', 'Hard'].map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    className={difficulty === lvl ? 'active' : ''}
                    onClick={() => setDifficulty(lvl)}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>

            {sessionDocs.length > 0 && (
              <div className="stack" style={{ gap: 6 }}>
                <span className="small" style={{ fontWeight: 700 }}>Select Materials</span>
                {sessionDocs.map((doc) => (
                  <label key={doc.id} className="checklist-row">
                    <input type="checkbox" defaultChecked />
                    <span className="small truncate" style={{ flex: 1 }}>{doc.name}</span>
                    <span className="tiny muted">{doc.type}</span>
                  </label>
                ))}
              </div>
            )}

            <button
              type="submit"
              className="button"
              style={{ width: '100%', justifyContent: 'center' }}
            >
              <Sparkles size={15} /> Generate Quiz
            </button>
          </form>
        </div>
      ) : (
        <EmptyState
          icon={<Target size={24} />}
          title="No quizzes generated yet"
          description="AI quiz generation and scoring are not connected in this frontend-only build. Connect POST /api/courses/:courseId/quizzes to enable quizzes."
          action={
            <button type="button" className="button small-button" onClick={() => setShowConfig(true)}>
              <Sparkles size={14} /> Open Create Quiz UI
            </button>
          }
        />
      )}
    </div>
  )
}

export function CourseQuizzesTab({ courseId }) {
  return <QuizzesUi lockedCourseId={courseId} />
}

export function QuizzesPage() {
  return <QuizzesUi />
}

export function QuizRunnerRoute() {
  return <QuizzesUi />
}
