import { useQuery } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Download, Search } from 'lucide-react'
import { type Ref, useEffect, useState } from 'react'
import { CATEGORIES, type Category, type Expense, listAllExpenses, listExpenses } from '../lib/api'
import { downloadCsv, toCsv } from '../lib/csv'
import { formatMonth } from '../lib/dates'
import { ErrorState, Skeleton } from './Feedback'
import { ExpenseRow } from './ExpenseRow'

const PAGE_SIZE = 20

function useDebounced(value: string, delay = 300): string {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return debounced
}

export function ExpenseList({ userId, month, headingRef, onAdd, onEdit, onDelete, onNotice }: {
  userId: string
  month: string
  headingRef: Ref<HTMLHeadingElement>
  onAdd: () => void
  onEdit: (expense: Expense) => void
  onDelete: (expense: Expense) => void
  onNotice: (message: string) => void
}) {
  const [category, setCategory] = useState<Category | ''>('')
  const [searchText, setSearchText] = useState('')
  const [position, setPosition] = useState({ month, page: 1 })
  const [exporting, setExporting] = useState(false)
  const search = useDebounced(searchText.trim())
  const page = position.month === month ? position.page : 1 // a new month starts at page 1
  const setPage = (next: number) => setPosition({ month, page: next })

  const expenses = useQuery({
    queryKey: ['expenses', userId, month, { category, search, page }],
    queryFn: ({ signal }) =>
      listExpenses({ month, category, search, page, pageSize: PAGE_SIZE }, signal),
    // Keep rows on screen while filtering, but never show one month's rows under another.
    placeholderData: (previous, query) =>
      query?.queryKey[1] === userId && query.queryKey[2] === month ? previous : undefined,
  })

  const filtered = category !== '' || search !== ''
  const total = expenses.data?.total ?? 0
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE))

  // Deleting the last row of the last page leaves that page empty, so step back.
  if (expenses.isSuccess && !expenses.isPlaceholderData && page > lastPage) setPage(lastPage)

  function clearFilters() {
    setCategory('')
    setSearchText('')
    setPage(1)
  }

  async function exportMonth() {
    if (exporting) return
    setExporting(true)
    try {
      const all = await listAllExpenses(month)
      if (all.length === 0) {
        onNotice(`${formatMonth(month)} has no expenses to export.`)
        return
      }
      downloadCsv(`expenses-${month}.csv`, toCsv(all))
      onNotice(`Exported ${all.length} ${all.length === 1 ? 'expense' : 'expenses'}.`)
    } catch (error) {
      onNotice(`Export failed. ${error instanceof Error ? error.message : ''}`)
    } finally {
      setExporting(false)
    }
  }

  function content() {
    if (expenses.isPending) {
      return (
        <div role="status" className="space-y-5 px-4 py-5 sm:px-6">
          <span className="sr-only">Loading expenses</span>
          {[0, 1, 2, 3, 4].map((row) => (
            <Skeleton key={row} className="h-10 w-full" />
          ))}
        </div>
      )
    }
    if (expenses.isError) {
      return (
        <ErrorState
          title="Couldn’t load your expenses"
          error={expenses.error}
          onRetry={() => void expenses.refetch()}
        />
      )
    }
    if (total === 0) {
      return (
        <div className="px-4 py-14 text-center">
          <p className="font-semibold">
            {filtered ? 'No matching expenses' : `No expenses in ${formatMonth(month)}`}
          </p>
          <p className="mt-1 text-sm text-muted">
            {filtered
              ? 'Try a different search or category.'
              : 'Add one to see your total and spending by category.'}
          </p>
          <button
            type="button"
            className="btn btn-secondary mt-4"
            onClick={filtered ? clearFilters : onAdd}
          >
            {filtered ? 'Clear filters' : 'Add expense'}
          </button>
        </div>
      )
    }
    return (
      <ul
        aria-busy={expenses.isPlaceholderData}
        className={`divide-y divide-line ${expenses.isPlaceholderData ? 'opacity-60' : ''}`}
      >
        {expenses.data.items.map((expense) => (
          <ExpenseRow
            key={expense.id}
            expense={expense}
            onEdit={() => onEdit(expense)}
            onDelete={() => onDelete(expense)}
          />
        ))}
      </ul>
    )
  }

  return (
    <section aria-labelledby="expenses-heading" className="card min-w-0">
      <div className="border-b border-line p-4 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <h2 id="expenses-heading" ref={headingRef} tabIndex={-1} className="text-lg font-semibold">
            Expenses
          </h2>
          <button
            type="button"
            className="btn btn-secondary"
            aria-disabled={exporting}
            onClick={() => void exportMonth()}
          >
            <Download aria-hidden className="size-4" />
            {exporting ? 'Exporting…' : 'Export month (CSV)'}
          </button>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_12rem]">
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted"
            />
            <input
              type="search"
              className="field pl-9"
              aria-label="Search descriptions"
              placeholder="Search descriptions"
              maxLength={200}
              value={searchText}
              onChange={(event) => {
                setSearchText(event.target.value)
                setPage(1)
              }}
            />
          </div>
          <select
            className="field"
            aria-label="Filter by category"
            value={category}
            onChange={(event) => {
              setCategory(event.target.value as Category | '')
              setPage(1)
            }}
          >
            <option value="">All categories</option>
            {CATEGORIES.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </div>
      </div>
      {content()}
      {expenses.isSuccess && total > 0 && (
        <nav
          aria-label="Expense pages"
          className="flex items-center justify-between border-t border-line py-2 pr-2 pl-4 text-sm text-muted sm:pl-6"
        >
          <p role="status" className="py-2.5">
            {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
          </p>
          {lastPage > 1 && (
            <div className="flex">
              <button
                type="button"
                className="btn-icon"
                aria-label="Previous page"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              >
                <ChevronLeft aria-hidden className="size-5" />
              </button>
              <button
                type="button"
                className="btn-icon"
                aria-label="Next page"
                disabled={page >= lastPage}
                onClick={() => setPage(page + 1)}
              >
                <ChevronRight aria-hidden className="size-5" />
              </button>
            </div>
          )}
        </nav>
      )}
    </section>
  )
}
