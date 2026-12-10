import type { Expense } from './api'

/**
 * Quote a cell. Spreadsheets run text that starts with a formula character (including
 * full-width forms, and after leading spaces), so prefix such text with an apostrophe.
 */
export function csvCell(value: string): string {
  const safe = /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/.test(value) ? `'${value}` : value
  return `"${safe.replaceAll('"', '""')}"`
}

export function toCsv(expenses: Expense[]): string {
  const rows = expenses.map((expense) => [
    expense.expense_date,
    expense.category,
    expense.description ?? '',
    expense.amount,
  ])
  return [['Date', 'Category', 'Description', 'Amount (INR)'], ...rows]
    .map((row) => row.map(csvCell).join(',') + '\r\n')
    .join('')
}

export function downloadCsv(filename: string, csv: string): void {
  // The byte order mark makes Excel read the file as UTF-8.
  const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
