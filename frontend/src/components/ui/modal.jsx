import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/cn'

/** Accessible dialog modal with Escape key dismissal, backdrop click, and focus restoration. */
export function Modal({ title, description, size = 'md', children, footer, onClose, className }) {
  const dialogRef = useRef(null)

  useEffect(() => {
    const previouslyFocused = document.activeElement
    dialogRef.current?.focus()

    function onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose?.()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus()
      }
    }
  }, [onClose])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn('modal stack', size === 'lg' && 'modal--lg', className)}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="between">
          <div>
            <h2 className="section-title">{title}</h2>
            {description ? <p className="small muted mt-1">{description}</p> : null}
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
        {children}
        {footer ? <div className="row justify-end gap-2 pt-2">{footer}</div> : null}
      </div>
    </div>
  )
}
