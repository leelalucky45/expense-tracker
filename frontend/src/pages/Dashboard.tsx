import { ChevronLeft, ChevronRight, LogOut, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useSearchParams } from 'react-router'
import { ChatPanel } from '../components/ChatPanel'
import { DeleteDialog } from '../components/DeleteDialog'
import { ExpenseDialog } from '../components/ExpenseDialog'
import { ExpenseList } from '../components/ExpenseList'
import { SummaryPanel } from '../components/SummaryPanel'
import { ThemeToggle } from '../components/ThemeToggle'
import type { Expense } from '../lib/api'
import {
  addMonths,
  currentMonth,
  FIRST_MONTH,
  formatMonth,
  isMonth,
  LAST_MONTH,
} from '../lib/dates'
import { supabase } from '../lib/supabase'

type OpenDialog = { type: 'add' } | { type: 'edit' | 'delete'; expense: Expense } | null

export function Dashboard({ userId, email }: { userId: string; email: string }) {
  const [params, setParams] = useSearchParams()
  const [dialog, setDialog] = useState<OpenDialog>(null)
  const [notice, setNotice] = useState({ text: '', id: 0 })
  const listHeading = useRef<HTMLHeadingElement>(null)

  const requested = params.get('month')
  const month = isMonth(requested) ? requested : currentMonth()
  const goTo = (next: string) => setParams(next === currentMonth() ? {} : { month: next })
  const notify = (text: string) => setNotice(({ id }) => ({ text, id: id + 1 }))
  const close = () => setDialog(null)

  useEffect(() => {
    if (!notice.text) return
    const timer = setTimeout(() => setNotice(({ id }) => ({ text: '', id })), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  function saved(verb: string, expense: Expense) {
    const savedMonth = expense.expense_date.slice(0, 7)
    close()
    // Say where the expense went if it is not in the month on screen.
    notify(savedMonth === month ? `Expense ${verb}.` : `Expense ${verb} in ${formatMonth(savedMonth)}.`)
  }

  async function logOut() {
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    if (error) notify('Could not log out. Check your connection and try again.')
  }

  return (
    <>
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-1 px-4 sm:px-6">
          <img src="/favicon.svg" alt="" className="mr-2 size-8" />
          <p className="font-semibold whitespace-nowrap">Expense Tracker</p>
          <p className="mr-2 ml-auto hidden truncate text-sm text-muted sm:block">{email}</p>
          <div className="ml-auto flex sm:ml-0">
            <ThemeToggle />
            <button type="button" className="btn-icon" onClick={() => void logOut()} aria-label="Log out">
              <LogOut aria-hidden className="size-5" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pt-5 pb-24 sm:px-6 sm:pt-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex w-full items-center gap-1 sm:w-auto">
            <button
              type="button"
              className="btn-icon -ml-3"
              aria-label="Previous month"
              disabled={month === FIRST_MONTH}
              onClick={() => goTo(addMonths(month, -1))}
            >
              <ChevronLeft aria-hidden className="size-5" />
            </button>
            <h1 aria-live="polite" className="text-center text-xl font-semibold sm:min-w-48 sm:text-2xl">
              {formatMonth(month)}
            </h1>
            <button
              type="button"
              className="btn-icon"
              aria-label="Next month"
              disabled={month === LAST_MONTH}
              onClick={() => goTo(addMonths(month, 1))}
            >
              <ChevronRight aria-hidden className="size-5" />
            </button>
            {month !== currentMonth() && (
              <button
                type="button"
                className="btn ml-auto px-3 text-accent hover:bg-tint sm:ml-0"
                onClick={() => goTo(currentMonth())}
              >
                This month
              </button>
            )}
          </div>
          <button
            type="button"
            className="btn btn-primary w-full sm:w-auto"
            onClick={() => setDialog({ type: 'add' })}
          >
            <Plus aria-hidden className="size-4" />
            Add expense
          </button>
        </div>

        <div className="mt-5 grid items-start gap-5 lg:grid-cols-[24rem_1fr]">
          <SummaryPanel userId={userId} month={month} />
          <ExpenseList
            userId={userId}
            month={month}
            headingRef={listHeading}
            onAdd={() => setDialog({ type: 'add' })}
            onEdit={(expense) => setDialog({ type: 'edit', expense })}
            onDelete={(expense) => setDialog({ type: 'delete', expense })}
            onNotice={notify}
          />
        </div>
      </main>

      {dialog?.type === 'add' && (
        <ExpenseDialog onClose={close} onSaved={(expense) => saved('added', expense)} />
      )}
      {dialog?.type === 'edit' && (
        <ExpenseDialog
          expense={dialog.expense}
          onClose={close}
          onSaved={(expense) => saved('updated', expense)}
        />
      )}
      {dialog?.type === 'delete' && (
        <DeleteDialog
          expense={dialog.expense}
          onClose={close}
          onDeleted={() => {
            // The button that opened the dialog is about to disappear, so move focus to the
            // heading. The dialog must be closed first, because it blocks focus outside it.
            flushSync(close)
            listHeading.current?.focus()
            notify('Expense deleted.')
          }}
        />
      )}

      <ChatPanel userId={userId} />

      <div role="status" className="pointer-events-none fixed inset-x-4 bottom-5 flex justify-center">
        {notice.text && (
          <p
            key={notice.id}
            className="rounded-lg bg-ink px-4 py-3 text-sm font-medium text-page shadow-lg"
          >
            {notice.text}
          </p>
        )}
      </div>
    </>
  )
}
