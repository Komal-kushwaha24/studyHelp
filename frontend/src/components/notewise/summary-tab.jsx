import { useState } from 'react'
import { FileText, Info, Sparkles } from 'lucide-react'
import { EmptyState } from '@/components/ui'

/**
 * Pure Frontend UI — AI Summary tab.
 * Clean summary viewing layout with honest empty state until backend generation connects.
 * NO fake summary content.
 * TODO(backend): Connect GET/POST /api/courses/:courseId/summaries.
 */
export function SummaryTab() {
  const [notice, setNotice] = useState('')

  return (
    <div className="stack" style={{ gap: 14 }}>
      {notice && (
        <div className="inline-alert inline-alert--info" role="status">
          <Info size={14} />
          <span>{notice}</span>
        </div>
      )}

      <EmptyState
        icon={<FileText size={24} />}
        title="No AI summary generated yet"
        description="Single-document and combined study-session summaries appear here once backend summary generation is connected."
        action={
          <button
            type="button"
            className="button small-button"
            onClick={() =>
              setNotice(
                'Frontend UI only — connect POST /api/courses/:courseId/summaries to generate a summary.',
              )
            }
          >
            <Sparkles size={14} /> Generate Summary
          </button>
        }
      />
    </div>
  )
}
