import { Link } from 'react-router-dom'
import { BookOpen, FileText, Layers3, Target } from 'lucide-react'
import { calculateLearningOverview, calculateTopicMastery } from '@/lib/analytics-engine'
import { useAppState } from './app-state'
import { PageHeader, Progress } from './shared'

/**
 * Basic learning progress page reusing existing `analytics-engine.js`.
 * Advanced analytics remain deferred per final plan.
 */
export function AnalyticsPage() {
  const state = useAppState()
  const overview = calculateLearningOverview(state)
  const topics = calculateTopicMastery(state)

  return (
    <div className="reveal stack" style={{ gap: 20 }}>
      <PageHeader
        title="Learning Progress"
        description="Basic overview of your courses, documents, quiz accuracy, and flashcard mastery."
      />

      <div className="grid grid-4">
        <div className="card stat-card">
          <div className="between">
            <span className="muted small">Courses</span>
            <span className="stat-icon"><BookOpen size={16} /></span>
          </div>
          <strong>{overview.totalCoursesCount}</strong>
        </div>
        <div className="card stat-card">
          <div className="between">
            <span className="muted small">Sources</span>
            <span className="stat-icon"><FileText size={16} /></span>
          </div>
          <strong>{overview.totalDocumentsCount}</strong>
        </div>
        <div className="card stat-card">
          <div className="between">
            <span className="muted small">Quiz Accuracy</span>
            <span className="stat-icon"><Target size={16} /></span>
          </div>
          <strong>
            {overview.averageQuizAccuracy !== null ? `${overview.averageQuizAccuracy}%` : '—'}
          </strong>
          <span className="tiny muted">{overview.totalQuizzesAttempted} attempt(s)</span>
        </div>
        <div className="card stat-card">
          <div className="between">
            <span className="muted small">Flashcard Mastery</span>
            <span className="stat-icon"><Layers3 size={16} /></span>
          </div>
          <strong>{overview.flashcardMasteryPercent}%</strong>
          <span className="tiny muted">
            {overview.masteredFlashcardsCount}/{overview.totalFlashcardsCount} mastered
          </span>
        </div>
      </div>

      <div className="card panel stack" style={{ gap: 12 }}>
        <div className="between">
          <h2 className="section-title">Progress by topic / chapter</h2>
          <Link to="/courses" className="small" style={{ color: 'var(--primary)' }}>
            Open courses →
          </Link>
        </div>

        {topics.length === 0 ? (
          <div className="empty" style={{ padding: '28px 14px' }}>
            <strong>No activity yet</strong>
            <p className="small muted" style={{ marginTop: 6 }}>
              Attempt a quiz or review a flashcard deck to track your progress here.
            </p>
          </div>
        ) : (
          topics.map((topic) => (
            <div key={topic.topicId} className="topic-row stack" style={{ gap: 6 }}>
              <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div>
                  <strong className="small">{topic.topicName}</strong>
                  <span className="tiny muted" style={{ marginLeft: 8 }}>{topic.courseName}</span>
                </div>
                <span className="pill">
                  {topic.accuracyPercent !== null ? `${topic.accuracyPercent}% quiz` : 'No quiz yet'}
                  {topic.flashcardsMasteryPercent !== null
                    ? ` · ${topic.flashcardsMasteryPercent}% cards`
                    : ''}
                </span>
              </div>
              <Progress value={topic.accuracyPercent ?? topic.flashcardsMasteryPercent ?? 0} />
            </div>
          ))
        )}
      </div>
    </div>
  )
}
