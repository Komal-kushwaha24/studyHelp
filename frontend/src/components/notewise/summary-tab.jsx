import { useState } from 'react'
import { FileText, Info, Sparkles } from 'lucide-react'
import { EmptyState } from '@/components/ui'

/**
 * AI Summary tab.
 * Clean summary viewing layout with an honest empty state until summary
 * generation is connected. No fake summary content is rendered.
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
        description="Document and session summaries will appear here once AI Summary is available. For chapter-wise explanations right now, open AI Notes."
        action={
          <button
            type="button"
            className="button small-button"
            onClick={() =>
              setNotice(
                'AI Summary is not available yet. Use AI Notes to generate chapter-wise notes and summaries from this PDF.',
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
