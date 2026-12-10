import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { CATEGORIES, type Category, createExpense, type Expense, updateExpense } from '../lib/api'
import { today } from '../lib/dates'
import { parseAmount } from '../lib/money'
import { Dialog } from './Dialog'
import { FormError } from './Feedback'

type Errors = Partial<Record<'amount' | 'category' | 'date', string>>

export function ExpenseDialog({ expense, onClose, onSaved }: {
  /** The expense to edit. Leave out to add a new one. */
  expense?: Expense
  onClose: () => void
  onSaved: (expense: Expense) => void
}) {
  const [errors, setErrors] = useState<Errors>({})
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (input: Parameters<typeof createExpense>[0]) =>
      expense ? updateExpense(expense.id, input) : createExpense(input),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries()
      onSaved(saved)
    },
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (save.isPending) return
    const form = event.currentTarget
    const data = new FormData(form)
    const amount = parseAmount(String(data.get('amount')))
    const category = String(data.get('category'))
    const date = String(data.get('date'))

    const found: Errors = {}
    if (!amount) found.amount = 'Enter an amount above 0, with up to 2 decimal places.'
    if (!category) found.category = 'Choose a category.'
    if (!date || date < '1900-01-01' || date > '2099-12-31') found.date = 'Enter a valid date.'
    setErrors(found)

    const firstInvalid = Object.keys(found)[0]
    if (firstInvalid || !amount) {
      form.querySelector<HTMLElement>(`[name="${firstInvalid}"]`)?.focus()
      return
    }
    save.mutate({
      amount,
      category: category as Category,
      description: String(data.get('description')).trim() || null,
      expense_date: date,
    })
  }

  function errorProps(name: keyof Errors) {
    return errors[name] ? { 'aria-invalid': true, 'aria-describedby': `${name}-error` } : {}
  }

  function errorText(name: keyof Errors) {
    if (!errors[name]) return null
    return (
      <p id={`${name}-error`} className="mt-1.5 text-sm text-danger">
        {errors[name]}
      </p>
    )
  }

  return (
    <Dialog title={expense ? 'Edit expense' : 'Add expense'} onClose={onClose}>
      <form onSubmit={submit} noValidate className="space-y-4">
        <div>
          <label htmlFor="amount" className="mb-1.5 block text-sm font-medium">
            Amount (₹)
          </label>
          <input
            id="amount"
            name="amount"
            className="field h-13 text-xl font-semibold tabular-nums sm:text-xl"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            required
            data-autofocus
            defaultValue={expense?.amount}
            {...errorProps('amount')}
          />
          {errorText('amount')}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="category" className="mb-1.5 block text-sm font-medium">
              Category
            </label>
            <select
              id="category"
              name="category"
              className="field"
              required
              defaultValue={expense?.category ?? ''}
              {...errorProps('category')}
            >
              <option value="" disabled hidden>
                Choose one
              </option>
              {CATEGORIES.map((category) => (
                <option key={category}>{category}</option>
              ))}
            </select>
            {errorText('category')}
          </div>
          <div>
            <label htmlFor="date" className="mb-1.5 block text-sm font-medium">
              Date
            </label>
            <input
              id="date"
              name="date"
              type="date"
              className="field"
              required
              min="1900-01-01"
              max="2099-12-31"
              defaultValue={expense?.expense_date ?? today()}
              {...errorProps('date')}
            />
            {errorText('date')}
          </div>
        </div>
        <div>
          <label htmlFor="description" className="mb-1.5 block text-sm font-medium">
            Description <span className="font-normal text-muted">(optional)</span>
          </label>
          <input
            id="description"
            name="description"
            className="field"
            maxLength={200}
            autoComplete="off"
            defaultValue={expense?.description ?? ''}
          />
        </div>
        <FormError message={save.error?.message} />
        <div className="flex justify-end gap-3 pt-2">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" aria-disabled={save.isPending}>
            {save.isPending ? 'Saving…' : expense ? 'Save changes' : 'Add expense'}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
