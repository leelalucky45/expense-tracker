import { ApiError } from './api-error'
import { supabase } from './supabase'

export const CATEGORIES = [
  'Food',
  'Transport',
  'Shopping',
  'Bills',
  'Health',
  'Entertainment',
  'Other',
] as const

export type Category = (typeof CATEGORIES)[number]

/** Amounts are decimal strings such as "1250.00", never floating point numbers. */
export interface ExpenseInput {
  amount: string
  category: Category
  description: string | null
  expense_date: string
}

export interface Expense extends ExpenseInput {
  id: string
  created_at: string
  updated_at: string
}

export interface ExpensePage {
  items: Expense[]
  total: number
  page: number
  page_size: number
}

export interface Summary {
  month: string
  total: string
  previous_month_total: string
  by_category: { category: Category; total: string; count: number }[]
}

export interface ExpenseFilters {
  month: string
  category?: Category | ''
  search?: string
  page?: number
  pageSize?: number
}

export const BASE_URL = `${(import.meta.env.API_URL ?? '').replace(/\/+$/, '')}/api/v1`

function messageFor(status: number): string {
  if (status === 401) return 'Your session has expired. Log out, then log in again.'
  if (status === 404) return 'This expense no longer exists.'
  if (status === 422) return 'Some details are not valid. Check them and try again.'
  return 'The server had a problem. Try again in a moment.'
}

/** The login header for API calls. Throws a 401 ApiError when logged out. */
export async function authHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession() // refreshes an expired token
  if (!data.session) throw new ApiError(401, messageFor(401))
  return { Authorization: `Bearer ${data.session.access_token}` }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = await authHeaders()

  let response: Response
  try {
    response = await fetch(BASE_URL + path, {
      ...init,
      headers: {
        ...headers,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    })
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.')
  }
  if (!response.ok) throw new ApiError(response.status, messageFor(response.status))
  return (response.status === 204 ? undefined : await response.json()) as T
}

export function listExpenses(filters: ExpenseFilters, signal?: AbortSignal) {
  const params = new URLSearchParams({
    month: filters.month,
    page: String(filters.page ?? 1),
    page_size: String(filters.pageSize ?? 20),
  })
  if (filters.category) params.set('category', filters.category)
  if (filters.search) params.set('search', filters.search)
  return request<ExpensePage>(`/expenses?${params}`, { signal })
}

/** Fetch every page of a month. */
export async function listAllExpenses(month: string): Promise<Expense[]> {
  // Keyed by ID, because an expense can move between pages if data changes meanwhile.
  const expenses = new Map<string, Expense>()
  for (let page = 1; ; page++) {
    const result = await listExpenses({ month, page, pageSize: 100 })
    for (const expense of result.items) expenses.set(expense.id, expense)
    if (page * result.page_size >= result.total || result.items.length === 0) break
  }
  return [...expenses.values()]
}

export function getSummary(month: string, signal?: AbortSignal) {
  return request<Summary>(`/summary?month=${month}`, { signal })
}

export function createExpense(input: ExpenseInput) {
  return request<Expense>('/expenses', { method: 'POST', body: JSON.stringify(input) })
}

export function updateExpense(id: string, input: ExpenseInput) {
  return request<Expense>(`/expenses/${id}`, { method: 'PATCH', body: JSON.stringify(input) })
}

export function deleteExpense(id: string) {
  return request<undefined>(`/expenses/${id}`, { method: 'DELETE' })
}
