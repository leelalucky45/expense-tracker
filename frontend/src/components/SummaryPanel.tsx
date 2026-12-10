import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { getSummary } from '../lib/api'
import { addMonths, FIRST_MONTH, formatMonth } from '../lib/dates'
import { describeChange, formatRupees } from '../lib/money'
import { ErrorState, Skeleton } from './Feedback'

const CategoryChart = lazy(() => import('./CategoryChart'))

export function SummaryPanel({ userId, month }: { userId: string; month: string }) {
  const summary = useQuery({
    queryKey: ['summary', userId, month],
    queryFn: ({ signal }) => getSummary(month, signal),
  })

  if (summary.isPending) {
    return (
      <section aria-label="Summary" aria-busy className="card p-5 sm:p-6">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="mt-3 h-10 w-52" />
        <Skeleton className="mt-3 h-4 w-60 max-w-full" />
        <Skeleton className="mt-8 h-40 w-full" />
      </section>
    )
  }
  if (summary.isError) {
    return (
      <section aria-label="Summary" className="card">
        <ErrorState
          title="Couldn’t load the summary"
          error={summary.error}
          onRetry={() => void summary.refetch()}
        />
      </section>
    )
  }

  const { total, previous_month_total: previous, by_category: categories } = summary.data
  const change =
    month === FIRST_MONTH ? null : describeChange(total, previous, formatMonth(addMonths(month, -1)))

  return (
    <section aria-label="Summary" className="card p-5 sm:p-6">
      <h2 className="text-sm font-medium text-muted">Total spent</h2>
      <p className="mt-1 text-3xl font-semibold tracking-tight wrap-anywhere sm:text-4xl">
        {formatRupees(total)}
      </p>
      {change && (
        <p className="mt-2 flex items-start gap-1.5 text-sm text-muted">
          {change.direction === 'up' && <ArrowUp aria-hidden className="mt-0.5 size-4 shrink-0" />}
          {change.direction === 'down' && (
            <ArrowDown aria-hidden className="mt-0.5 size-4 shrink-0" />
          )}
          {change.text}
        </p>
      )}
      <h2 className="mt-6 mb-3 border-t border-line pt-5 font-semibold">Spending by category</h2>
      {categories.length === 0 ? (
        <p className="text-sm text-muted">The chart appears once this month has an expense.</p>
      ) : (
        <Suspense fallback={<Skeleton className="h-40 w-full" />}>
          <CategoryChart summary={summary.data} />
        </Suspense>
      )}
    </section>
  )
}
