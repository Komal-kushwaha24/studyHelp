import { Fragment } from 'react'

// Matches inline tokens: **bold**, *italic*, `code`, and grouped citations like [C1] / [C1, C2].
const INLINE_TOKEN_REGEX =
  /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[(?:C\d+\s*,\s*)*C\d+\]|\*[^*\n]+\*)/g

function renderInline(text, keyPrefix, sourceById, onViewSource) {
  if (!text) return null
  const parts = text.split(INLINE_TOKEN_REGEX)

  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`
    if (!part) return null

    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={key} className="misst-inline-code">
          {part.slice(1, -1)}
        </code>
      )
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={key}>{part.slice(1, -1)}</em>
    }
    if (/^\[(?:C\d+\s*,\s*)*C\d+\]$/i.test(part)) {
      const ids = part
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim().toUpperCase())
      return (
        <span key={key} className="misst-cite-group">
          {ids.map((id, idIdx) => {
            const matchedSource = sourceById.get(id)
            if (matchedSource && onViewSource) {
              return (
                <Fragment key={`${key}-${id}-${idIdx}`}>
                  <button
                    type="button"
                    className="misst-cite-pill"
                    title={`Jump to ${matchedSource.documentName} · p. ${matchedSource.pageStart || matchedSource.pageNumber}`}
                    onClick={() => onViewSource(matchedSource)}
                  >
                    {id}
                  </button>
                </Fragment>
              )
            }
            return (
              <span key={`${key}-${id}-${idIdx}`} className="misst-cite-pill">
                {id}
              </span>
            )
          })}
        </span>
      )
    }
    return <Fragment key={key}>{part}</Fragment>
  })
}

function isTableSeparator(line) {
  return /^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/.test(line)
}

function splitTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map((cell) => cell.trim())
}

function parseBlocks(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  let i = 0

  while (i < lines.length) {
    const raw = lines[i]
    const trimmed = raw.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    // Fenced code block ```...```
    if (trimmed.startsWith('```')) {
      const codeLines = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i])
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push({ type: 'code', text: codeLines.join('\n') })
      continue
    }

    // GFM pipe table
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(raw)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]))
        i += 1
      }
      blocks.push({ type: 'table', headers, rows })
      continue
    }

    // Horizontal rule (---, ***, ___)
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' })
      i += 1
      continue
    }

    // ATX headings (# .. ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed)
    if (headingMatch) {
      blocks.push({ type: 'heading', level: headingMatch[1].length, text: headingMatch[2].trim() })
      i += 1
      continue
    }

    // Unordered list (*, -, •) with optional nested bullets via leading indentation
    if (/^(\*|-|•)\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length) {
        const cur = lines[i]
        const curTrim = cur.trim()
        if (!curTrim) break
        const bulletMatch = /^(\s*)(\*|-|•)\s+(.+)$/.exec(cur)
        if (!bulletMatch) break
        items.push({
          nested: bulletMatch[1].length >= 2,
          text: bulletMatch[3].trim(),
        })
        i += 1
      }
      blocks.push({ type: 'ul', items })
      continue
    }

    // Ordered list (1. ...)
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = []
      while (i < lines.length) {
        const curTrim = lines[i].trim()
        if (!curTrim) break
        const numMatch = /^\d+\.\s+(.+)$/.exec(curTrim)
        if (!numMatch) break
        items.push(numMatch[1].trim())
        i += 1
      }
      blocks.push({ type: 'ol', items })
      continue
    }

    // Regular paragraph (combine contiguous plain lines)
    const paraLines = []
    while (i < lines.length) {
      const curTrim = lines[i].trim()
      if (
        !curTrim ||
        curTrim.startsWith('```') ||
        /^(?:-{3,}|\*{3,}|_{3,})$/.test(curTrim) ||
        /^(#{1,4})\s+/.test(curTrim) ||
        /^(\*|-|•)\s+/.test(curTrim) ||
        /^\d+\.\s+/.test(curTrim) ||
        (curTrim.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break
      }
      paraLines.push(curTrim)
      i += 1
    }
    blocks.push({ type: 'p', text: paraLines.join(' ') })
  }

  return blocks
}

/**
 * Pure React Markdown renderer for MissT Tutor replies.
 * Zero `dangerouslySetInnerHTML`, zero extra dependencies, and turns verified
 * inline `[C1]` tags into clickable jump pills when `onViewSource` is provided.
 */
export function MarkdownMessage({ text, sources = [], onViewSource }) {
  const sourceById = new Map()
  if (Array.isArray(sources)) {
    for (const src of sources) {
      if (src?.citationId) sourceById.set(String(src.citationId).toUpperCase(), src)
    }
  }

  const blocks = parseBlocks(text)
  if (blocks.length === 0) return null

  return (
    <div className="misst-md small">
      {blocks.map((block, bIdx) => {
        const key = `b-${bIdx}`
        if (block.type === 'hr') {
          return <hr key={key} className="misst-md-hr" />
        }
        if (block.type === 'heading') {
          return (
            <h4 key={key} className={`misst-md-h misst-md-h${block.level}`}>
              {renderInline(block.text, key, sourceById, onViewSource)}
            </h4>
          )
        }
        if (block.type === 'code') {
          return (
            <pre key={key} className="misst-md-code">
              <code>{block.text}</code>
            </pre>
          )
        }
        if (block.type === 'table') {
          return (
            <div key={key} className="misst-md-table-wrap">
              <table className="misst-md-table">
                <thead>
                  <tr>
                    {block.headers.map((h, hIdx) => (
                      <th key={`${key}-h-${hIdx}`}>
                        {renderInline(h, `${key}-h-${hIdx}`, sourceById, onViewSource)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rIdx) => (
                    <tr key={`${key}-r-${rIdx}`}>
                      {block.headers.map((_, cIdx) => (
                        <td key={`${key}-r-${rIdx}-c-${cIdx}`}>
                          {renderInline(row[cIdx] ?? '', `${key}-r-${rIdx}-c-${cIdx}`, sourceById, onViewSource)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
        if (block.type === 'ul') {
          return (
            <ul key={key} className="misst-md-list">
              {block.items.map((item, iIdx) => (
                <li key={`${key}-i-${iIdx}`} className={item.nested ? 'misst-md-nested' : undefined}>
                  {renderInline(item.text, `${key}-i-${iIdx}`, sourceById, onViewSource)}
                </li>
              ))}
            </ul>
          )
        }
        if (block.type === 'ol') {
          return (
            <ol key={key} className="misst-md-list misst-md-ol">
              {block.items.map((item, iIdx) => (
                <li key={`${key}-o-${iIdx}`}>
                  {renderInline(item, `${key}-o-${iIdx}`, sourceById, onViewSource)}
                </li>
              ))}
            </ol>
          )
        }
        return (
          <p key={key} className="misst-md-p">
            {renderInline(block.text, key, sourceById, onViewSource)}
          </p>
        )
      })}
    </div>
  )
}
