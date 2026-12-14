'use client'

import Link from 'next/link'
import { useEffect } from 'react'
import { Button, ErrorState, buttonVariants } from '@/components/ui'

export default function Error({
  error,
  retry,
}: {
  error: unknown
  retry: () => void
}) {
  useEffect(() => {
    console.error(error)
  }, [error])

  return (
    <div className="grid min-h-[70vh] place-items-center p-6">
      <div className="w-full max-w-md">
        <ErrorState
          title="Something went wrong"
          description="An unexpected error occurred while rendering this page."
          action={
            <>
              <Button onClick={() => retry()}>Try again</Button>
              <Link className={buttonVariants({ variant: 'secondary' })} href="/">
                Back to home
              </Link>
            </>
          }
        />
      </div>
    </div>
  )
}
