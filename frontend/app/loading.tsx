import { LoadingState } from '@/components/ui'

export default function Loading() {
  return (
    <div className="grid min-h-[60vh] place-items-center p-8">
      <div className="w-full max-w-md">
        <LoadingState label="Preparing StudyHelp..." rows={3} />
      </div>
    </div>
  )
}
