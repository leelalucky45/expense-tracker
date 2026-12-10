import {
  Bus,
  Clapperboard,
  HeartPulse,
  type LucideIcon,
  Pencil,
  ReceiptText,
  ShoppingBag,
  Tag,
  Trash2,
  Utensils,
} from 'lucide-react'
import type { Category, Expense } from '../lib/api'
import { formatDate } from '../lib/dates'
import { formatRupees } from '../lib/money'

const ICONS: Record<Category, LucideIcon> = {
  Food: Utensils,
  Transport: Bus,
  Shopping: ShoppingBag,
  Bills: ReceiptText,
  Health: HeartPulse,
  Entertainment: Clapperboard,
  Other: Tag,
}

export function ExpenseRow({ expense, onEdit, onDelete }: {
  expense: Expense
  onEdit: () => void
  onDelete: () => void
}) {
  const Icon = ICONS[expense.category]
  const title = expense.description ?? expense.category
  const amount = formatRupees(expense.amount)
  const name = `${title}, ${amount}, ${formatDate(expense.expense_date)}`

  return (
    <li className="flex items-center gap-3 py-2 pr-2 pl-4 sm:pl-6">
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-tint text-accent">
        <Icon aria-hidden className="size-5" />
      </span>
      <div className="min-w-0 flex-1 py-1">
        <p className="line-clamp-2 font-medium wrap-anywhere">{title}</p>
        <p className="text-sm text-muted">
          {expense.description && `${expense.category}, `}
          <time dateTime={expense.expense_date}>{formatDate(expense.expense_date)}</time>
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end sm:flex-row sm:items-center sm:gap-3">
        <p className="pt-1 pr-2 font-semibold tabular-nums sm:p-0">{amount}</p>
        <div className="flex">
          <button type="button" className="btn-icon" onClick={onEdit} aria-label={`Edit ${name}`}>
            <Pencil aria-hidden className="size-4" />
          </button>
          <button
            type="button"
            className="btn-icon"
            onClick={onDelete}
            aria-label={`Delete ${name}`}
          >
            <Trash2 aria-hidden className="size-4" />
          </button>
        </div>
      </div>
    </li>
  )
}
