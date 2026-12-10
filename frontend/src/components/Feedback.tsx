import { CircleAlert, LoaderCircle } from 'lucide-react'

export function Spinner({ label }: { label: string }) {
  return (
    <span role="status">
      <LoaderCircle aria-hidden className="size-6 animate-spin text-accent" />
      <span className="sr-only">{label}</span>
    </span>
  )
}

export function ErrorState({ title, error, onRetry }: {
  title: string
  error: Error
  onRetry: () => void
}) {
  return (
    <div role="alert" className="flex flex-col items-center px-4 py-10 text-center">
      <CircleAlert aria-hidden className="size-6 text-danger" />
      <p className="mt-3 font-semibold">{title}</p>
      <p className="mt-1 text-sm text-muted">{error.message}</p>
      <button type="button" className="btn btn-secondary mt-4" onClick={onRetry}>
        Try again
      </button>
    </div>
  )
}

export function FormError({ message }: { message: string | undefined }) {
  if (!message) return null
  return (
    <p role="alert" className="flex gap-2 text-sm text-danger">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      {message}
    </p>
  )
}

export function Skeleton({ className }: { className: string }) {
  return <div aria-hidden className={`animate-pulse rounded-md bg-line ${className}`} />
}
