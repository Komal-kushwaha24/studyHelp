import { useState } from 'react'
import { Download, Info, List, Sparkles } from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui'
import { useAppState } from './app-state'

/**
 * Pure Frontend UI — AI Notes tab.
 * Includes chapter/section navigation layout and empty, loading, and unavailable states.
 * NO fake AI-generated notes.
 * TODO(backend): Connect GET/POST /api/courses/:courseId/notes.
 */
export function NotesTab() {
  const { notesFontSize, setNotesFontSize } = useAppState()
  const [viewState, setViewState] = useState('empty') // 'empty' | 'loading' | 'unavailable'
  const [notice, setNotice] = useState('')

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="card panel between" style={{ flexWrap: 'wrap', gap: 10, padding: '12px 16px' }}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <List size={15} style={{ color: 'var(--primary)' }} />
          <strong className="small">AI Notes</strong>
          <span className="pill">Chapter navigation ready</span>
        </div>

        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <label className="row tiny muted" style={{ gap: 6 }}>
            <span>A</span>
            <input
              type="range"
              min={12}
              max={20}
              aria-label="Notes font size"
              value={notesFontSize}
              onChange={(e) => setNotesFontSize(e.target.value)}
              style={{ width: 68, accentColor: 'var(--primary)' }}
            />
            <span style={{ fontSize: 15, fontWeight: 700 }}>A</span>
          </label>
          <button type="button" className="button secondary small-button" disabled>
            <Download size={13} /> Export .md
          </button>
        </div>
      </div>

      {/* Chapter / Section Navigation Shell */}
      <div className="notes-shell">
        <aside className="card panel stack" style={{ gap: 8, padding: 14 }}>
          <div className="tiny muted" style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
            Chapters / Sections
          </div>
          <p className="tiny muted">
            Detected chapters and fallback sections will appear here after backend document
            processing runs.
          </p>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            {[
              ['empty', 'Empty'],
              ['loading', 'Loading'],
              ['unavailable', 'Unavailable'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`source-pill ${viewState === id ? 'active' : ''}`}
                style={{ fontSize: 11, padding: '4px 9px' }}
                onClick={() => {
                  setViewState(id)
                  setNotice('')
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </aside>

        <div className="stack" style={{ gap: 12, fontSize: `${notesFontSize}px` }}>
          {notice && (
            <div className="inline-alert inline-alert--info" role="status">
              <Info size={14} />
              <span>{notice}</span>
            </div>
          )}

          {viewState === 'loading' ? (
            <LoadingState label="Preparing AI Notes layout (backend pending)..." rows={4} />
          ) : viewState === 'unavailable' ? (
            <ErrorState
              badge="Unavailable"
              title="AI Notes generation unavailable"
              description="Note generation requires the backend Gemini & document-processing pipeline (POST /api/courses/:courseId/notes)."
              action={
                <button
                  type="button"
                  className="button secondary small-button"
                  onClick={() => setViewState('empty')}
                >
                  Back to empty state
                </button>
              }
            />
          ) : (
            <EmptyState
              icon={<Sparkles size={22} />}
              title="No AI notes generated yet"
              description="Chapter-wise notes from your selected study materials will appear here once backend AI note generation is connected."
              action={
                <button
                  type="button"
                  className="button small-button"
                  onClick={() =>
                    setNotice(
                      'Frontend UI only — connect POST /api/courses/:courseId/notes to generate real notes.',
                    )
                  }
                >
                  <Sparkles size={14} /> Generate Notes
                </button>
              }
            />
          )}
        </div>
      </div>
    </div>
  )
}
