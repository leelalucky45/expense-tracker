import { useMutation, useQueryClient } from '@tanstack/react-query'
import { deleteExpense, type Expense } from '../lib/api'
import { ApiError } from '../lib/api-error'
import { formatDate } from '../lib/dates'
import { formatRupees } from '../lib/money'
import { Dialog } from './Dialog'
import { FormError } from './Feedback'

export function DeleteDialog({ expense, onClose, onDeleted }: {
  expense: Expense
  onClose: () => void
  onDeleted: () => void
}) {
  const queryClient = useQueryClient()
  const remove = useMutation({
    mutationFn: async () => {
      try {
        await deleteExpense(expense.id)
      } catch (error) {
        // Already deleted, for example in another tab.
        if (!(error instanceof ApiError && error.status === 404)) throw error
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries()
      onDeleted()
    },
  })

  return (
    <Dialog title="Delete this expense?" onClose={onClose}>
      <p className="wrap-anywhere">
        <span className="font-semibold">{formatRupees(expense.amount)}</span> for{' '}
        {expense.description ?? expense.category} on {formatDate(expense.expense_date)}. You can’t
        undo this.
      </p>
      <div className="mt-3">
        <FormError message={remove.error?.message} />
      </div>
      <div className="mt-5 flex justify-end gap-3">
        <button type="button" className="btn btn-secondary" onClick={onClose} data-autofocus>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-danger"
          aria-disabled={remove.isPending}
          onClick={() => {
            if (!remove.isPending) remove.mutate()
          }}
        >
          {remove.isPending ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </Dialog>
  )
}
