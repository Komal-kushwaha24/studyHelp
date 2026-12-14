import { cn } from '@/lib/cn'

/** Elevated surface container following StudyHelp border, radius, and shadow tokens. */
export function Card({ interactive = false, padded = false, className, ...props }) {
  return (
    <div
      className={cn(
        'sh-card',
        interactive && 'sh-card--interactive',
        padded && 'p-5',
        className,
      )}
      {...props}
    />
  )
}

export function CardHeader({ className, ...props }) {
  return <div className={cn('flex flex-col gap-1.5', className)} {...props} />
}

export function CardTitle({ className, ...props }) {
  return <h2 className={cn('section-title', className)} {...props} />
}

export function CardDescription({ className, ...props }) {
  return <p className={cn('small muted', className)} {...props} />
}

export function CardContent({ className, ...props }) {
  return <div className={cn('mt-4', className)} {...props} />
}

export function CardFooter({ className, ...props }) {
  return <div className={cn('mt-4 flex items-center gap-3', className)} {...props} />
}
