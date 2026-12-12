import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Expense } from '../lib/api'
import type { CategorySuggestion } from '../lib/ai'
import { ExpenseDialog } from './ExpenseDialog'

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: 'token-123' } } }) },
  },
}))

const fetchMock = vi.fn<typeof fetch>()
let suggestion: CategorySuggestion
const onSaved = vi.fn()

const EXISTING: Expense = {
  id: 'id-1',
  amount: '100.00',
  category: 'Food',
  description: 'Swiggy lunch',
  expense_date: '2026-03-15',
  created_at: '2026-03-15T00:00:00Z',
  updated_at: '2026-03-15T00:00:00Z',
}

function renderDialog(expense?: Expense) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ExpenseDialog expense={expense} onClose={() => {}} onSaved={onSaved} />
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

function suggestionRequests() {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith('/ai/categorize'))
    .map(([, init]) => JSON.parse(String(init?.body)) as { description: string })
}

const category = () => screen.getByLabelText<HTMLSelectElement>('Category')
const description = () => screen.getByLabelText(/Description/)

beforeEach(() => {
  suggestion = { category: 'Transport', source: 'ai' }
  onSaved.mockReset()
  fetchMock.mockReset().mockImplementation(async (input, init) => {
    if (String(input).endsWith('/ai/categorize')) return Response.json(suggestion)
    return Response.json({ ...EXISTING, ...JSON.parse(String(init?.body)) }, { status: 201 })
  })
  vi.stubGlobal('fetch', fetchMock)
})

describe('category suggestions', () => {
  it('fills an empty category, waiting until typing pauses', async () => {
    const user = renderDialog()
    await user.type(screen.getByLabelText(/Amount/), '250')
    await user.type(description(), 'Uber to office')

    expect(await screen.findByText('Suggested by AI')).toBeInTheDocument()
    expect(category().value).toBe('Transport')
    expect(suggestionRequests()).toEqual([{ description: 'Uber to office' }]) // one, not 14

    await user.click(screen.getByRole('button', { name: 'Add expense' }))
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled())
    const post = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/expenses'))
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({ category: 'Transport' })
  })

  it('says when the suggestion comes from past expenses', async () => {
    suggestion = { category: 'Food', source: 'history' }
    const user = renderDialog()
    await user.type(description(), 'Swiggy dinner')
    expect(await screen.findByText('Suggested from your past expenses')).toBeInTheDocument()
    expect(category().value).toBe('Food')
  })

  it('never overrides a chosen category, but offers the suggestion', async () => {
    const user = renderDialog()
    await user.selectOptions(category(), 'Bills')
    await user.type(description(), 'Uber to office')

    const use = await screen.findByRole('button', { name: 'Use Transport' })
    expect(category().value).toBe('Bills')
    expect(screen.getByText(/Suggested: Transport/)).toBeInTheDocument()

    await user.click(use)
    expect(category().value).toBe('Transport')
    expect(screen.queryByRole('button', { name: 'Use Transport' })).not.toBeInTheDocument()
  })

  it('shows nothing without a confident suggestion', async () => {
    suggestion = { category: null, source: null }
    const user = renderDialog()
    await user.type(description(), 'Something new')
    await vi.waitFor(() => expect(suggestionRequests()).toHaveLength(1))
    expect(category().value).toBe('')
    expect(screen.queryByText(/Suggested/)).not.toBeInTheDocument()
  })

  it('shows nothing when the request fails, and the form still works', async () => {
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).endsWith('/ai/categorize')) return Response.json({}, { status: 503 })
      return Response.json({ ...EXISTING, ...JSON.parse(String(init?.body)) }, { status: 201 })
    })
    const user = renderDialog()
    await user.type(screen.getByLabelText(/Amount/), '250')
    await user.type(description(), 'Uber')
    await vi.waitFor(() => expect(suggestionRequests()).toHaveLength(1))
    expect(screen.queryByText(/Suggested/)).not.toBeInTheDocument()
    await user.selectOptions(category(), 'Transport')
    await user.click(screen.getByRole('button', { name: 'Add expense' }))
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled())
  })

  it('makes no suggestions when editing', async () => {
    const user = renderDialog(EXISTING)
    expect(category().value).toBe('Food')
    await user.type(description(), ' with friends')
    await new Promise((resolve) => setTimeout(resolve, 900))
    expect(suggestionRequests()).toEqual([])
  })
})
