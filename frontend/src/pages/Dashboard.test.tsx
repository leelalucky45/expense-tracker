import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Expense } from '../lib/api'
import * as csv from '../lib/csv'
import { Dashboard } from './Dashboard'

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { access_token: 'token-123' } } }) },
  },
}))

let expenses: Expense[]
let failing: boolean
const fetchMock = vi.fn<typeof fetch>()

function makeExpense(index: number): Expense {
  return {
    id: `id-${index}`,
    amount: '100.00',
    category: 'Food',
    description: `Meal ${index}`,
    expense_date: '2026-03-15',
    created_at: '2026-03-15T00:00:00Z',
    updated_at: '2026-03-15T00:00:00Z',
  }
}

/** A small in-memory stand-in for the API. */
async function fakeApi(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input))
  if (failing) return Response.json({}, { status: 500 })
  if (init?.method === 'DELETE') {
    expenses = expenses.filter((expense) => !url.pathname.endsWith(expense.id))
    return new Response(null, { status: 204 })
  }
  if (init?.method === 'POST') {
    const created = { ...makeExpense(999), ...JSON.parse(String(init.body)) }
    expenses = [created, ...expenses]
    return Response.json(created, { status: 201 })
  }
  if (url.pathname.endsWith('/summary')) {
    return Response.json({
      month: url.searchParams.get('month'),
      total: '125000.00',
      previous_month_total: '100000.00',
      by_category: [{ category: 'Food', total: '125000.00', count: expenses.length }],
    })
  }
  const page = Number(url.searchParams.get('page'))
  const size = Number(url.searchParams.get('page_size'))
  const search = url.searchParams.get('search') ?? ''
  const matches = expenses.filter((expense) => expense.description?.includes(search))
  return Response.json({
    items: matches.slice((page - 1) * size, page * size),
    total: matches.length,
    page,
    page_size: size,
  })
}

function renderDashboard() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/?month=2026-03']}>
        <Dashboard userId="user-1" email="user@example.com" />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  expenses = [makeExpense(1), makeExpense(2)]
  failing = false
  fetchMock.mockReset().mockImplementation(fakeApi)
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
})

describe('Dashboard', () => {
  it('shows the total and change, and sends the access token', async () => {
    renderDashboard()
    expect(await screen.findByText('₹25,000.00 (25%) more than February 2026')).toBeVisible()
    expect(await screen.findByText('Meal 1')).toBeVisible()
    for (const [, init] of fetchMock.mock.calls) {
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer token-123' })
    }
  })

  it('switches month', async () => {
    const user = renderDashboard()
    await user.click(screen.getByRole('button', { name: 'Previous month' }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('February 2026')
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('month=2026-02'))).toBe(true),
    )
  })

  it('validates, then adds an expense', async () => {
    const user = renderDashboard()
    await user.click(screen.getByRole('button', { name: 'Add expense' }))
    const form = within(screen.getByRole('dialog'))
    await user.click(form.getByRole('button', { name: 'Add expense' }))
    expect(form.getByLabelText(/Amount/)).toHaveFocus()
    expect(form.getByLabelText(/Amount/)).toHaveAccessibleDescription(/above 0/)
    expect(form.getByText('Choose a category.')).toBeVisible()

    await user.type(form.getByLabelText(/Amount/), '1,250.5')
    await user.selectOptions(form.getByLabelText('Category'), 'Bills')
    await user.type(form.getByLabelText(/Description/), 'Electricity')
    await user.click(form.getByRole('button', { name: 'Add expense' }))

    expect(await screen.findByText('Electricity')).toBeVisible()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      amount: '1250.5',
      category: 'Bills',
      description: 'Electricity',
    })
  })

  it('deletes only after confirmation', async () => {
    const user = renderDashboard()
    await user.click(await screen.findByRole('button', { name: /Delete Meal 1,/ }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(expenses).toHaveLength(2)

    await user.click(screen.getByRole('button', { name: /Delete Meal 1,/ }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByText('Meal 1')).not.toBeInTheDocument())
    expect(expenses.map((expense) => expense.id)).toEqual(['id-2'])
  })

  it('steps back when the last page becomes empty', async () => {
    expenses = Array.from({ length: 21 }, (_, index) => makeExpense(index + 1))
    const user = renderDashboard()
    await user.click(await screen.findByRole('button', { name: 'Next page' }))
    await user.click(await screen.findByRole('button', { name: /Delete Meal 21,/ }))
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText('1–20 of 20')).toBeVisible()
    expect(screen.getByText('Meal 1')).toBeVisible()
  })

  it('searches, and clears filters that match nothing', async () => {
    const user = renderDashboard()
    await user.type(screen.getByLabelText('Search descriptions'), 'zzz')
    expect(await screen.findByText('No matching expenses')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(await screen.findByText('Meal 2')).toBeVisible()
  })

  it('exports every page of the month', async () => {
    expenses = Array.from({ length: 250 }, (_, index) => makeExpense(index + 1))
    const download = vi.spyOn(csv, 'downloadCsv').mockImplementation(() => {})
    const user = renderDashboard()
    await user.click(screen.getByRole('button', { name: /Export month/ }))
    expect(await screen.findByText('Exported 250 expenses.')).toBeVisible()
    const [filename, content] = download.mock.calls[0] ?? []
    expect(filename).toBe('expenses-2026-03.csv')
    expect(content?.trimEnd().split('\r\n')).toHaveLength(251)
  })

  it('shows an error and recovers on retry', async () => {
    failing = true
    const user = renderDashboard()
    expect(await screen.findByText('Couldn’t load your expenses')).toBeVisible()
    failing = false
    for (const button of await screen.findAllByRole('button', { name: 'Try again' })) {
      await user.click(button)
    }
    expect(await screen.findByText('Meal 1')).toBeVisible()
  })
})
