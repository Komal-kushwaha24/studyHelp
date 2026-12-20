import { useEffect, useRef, useState } from 'react'
import { Download, Info, List, RefreshCw, Sparkles } from 'lucide-react'
import { EmptyState, LoadingState } from '@/components/ui'
import { useAppState } from './app-state'

/**
 * Pure Frontend UI — AI Notes tab.
 * Notes are NEVER auto-generated; generation triggers ONLY when the user clicks
 * "Generate AI Notes" and the generated state is persisted per-PDF session.
 */
export function NotesTab({ sessionKey = '', docName = '' }) {
  const {
    notesFontSize,
    setNotesFontSize,
    documentSessions,
    setDocumentSessionNotesStatus,
  } = useAppState()
  const [localStatus, setLocalStatus] = useState('idle')
  const [isGenerating, setIsGenerating] = useState(false)
  const timerRef = useRef(null)

  const persistedStatus = sessionKey
    ? documentSessions?.[sessionKey]?.notesStatus ?? 'idle'
    : localStatus
  const generationState = isGenerating ? 'loading' : persistedStatus

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [])

  function handleGenerateClick() {
    if (isGenerating) return
    setIsGenerating(true)
    timerRef.current = window.setTimeout(() => {
      if (sessionKey) {
        setDocumentSessionNotesStatus(sessionKey, 'generated')
      } else {
        setLocalStatus('generated')
      }
      setIsGenerating(false)
    }, 550)
  }

  const targetLabel = docName || 'your selected document'

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="card panel between" style={{ flexWrap: 'wrap', gap: 10, padding: '12px 16px' }}>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <List size={15} style={{ color: 'var(--primary)' }} />
          <strong className="small">AI Notes</strong>
          <span className="pill">
            {generationState === 'generated' ? 'Saved in session' : 'On-demand'}
          </span>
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
          {generationState === 'generated' && (
            <button
              type="button"
              className="button secondary small-button"
              onClick={handleGenerateClick}
            >
              <RefreshCw size={13} /> Regenerate
            </button>
          )}
          <button
            type="button"
            className="button secondary small-button"
            disabled={generationState !== 'generated'}
          >
            <Download size={13} /> Export .md
          </button>
        </div>
      </div>

      {generationState === 'idle' ? (
        <EmptyState
          icon={<Sparkles size={22} />}
          title="Generate AI Notes when you're ready"
          description={`Notes are only created when you click the button below for ${targetLabel}.`}
          action={
            <button type="button" className="button small-button" onClick={handleGenerateClick}>
              <Sparkles size={14} /> Generate AI Notes
            </button>
          }
        />
      ) : generationState === 'loading' ? (
        <LoadingState label={`Generating AI notes for ${targetLabel}...`} rows={5} />
      ) : (
        <div className="notes-shell" style={{ fontSize: `${notesFontSize}px` }}>
          <aside className="card panel stack" style={{ gap: 8, padding: 14 }}>
            <div
              className="tiny muted"
              style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em' }}
            >
              Sections
            </div>
            <p className="tiny muted">
              Extracted PDF chapters and headings will list here once backend PDF extraction is
              connected.
            </p>
          </aside>

          <div className="card panel stack" style={{ gap: 12 }}>
            <div className="inline-alert inline-alert--info" role="status">
              <Info size={14} />
              <span>
                Session notes ready for <strong>{targetLabel}</strong> — connect backend PDF
                extraction &amp; Gemini notes generation to populate real chapter notes.
              </span>
            </div>

            <div className="stack" style={{ gap: 8 }}>
              <h3 style={{ fontSize: '1.05em' }}>Structured Notes Layout Ready</h3>
              <p className="small muted">
                This session state is saved for <strong>{targetLabel}</strong>. When connected to
                the backend, clicking <strong>Generate AI Notes</strong> will summarize sections,
                bullet key concepts, and highlight formulas strictly from this PDF.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
