import { describe, expect, it } from 'vitest'
import type { Expense } from './api'
import { csvCell, toCsv } from './csv'
import { addMonths, formatDate, formatMonth, isMonth, today } from './dates'
import { describeChange, formatRupees, parseAmount, toPaise } from './money'

describe('money', () => {
  it('uses Indian number formatting', () => {
    expect(formatRupees('125000.00')).toBe('₹1,25,000.00')
    expect(formatRupees('0.5')).toBe('₹0.50')
    expect(formatRupees('9999999999.99')).toBe('₹9,99,99,99,999.99')
  })

  it('parses typed amounts', () => {
    expect(parseAmount(' ₹1,25,000.50 ')).toBe('125000.50')
    expect(parseAmount('7')).toBe('7')
    for (const bad of ['', '0', '0.00', '-1', '1.234', '1e5', 'abc', '.5', '12345678901']) {
      expect(parseAmount(bad)).toBeNull()
    }
  })

  it('converts to paise exactly', () => {
    expect(toPaise('0.1') + toPaise('0.2')).toBe(30n)
    expect(toPaise('125000')).toBe(12500000n)
  })

  it('describes the change from the previous month', () => {
    expect(describeChange('1500.00', '1000.00', 'May')).toEqual({
      direction: 'up',
      text: '₹500.00 (50%) more than May',
    })
    expect(describeChange('999.95', '1000.00', 'May').text).toBe('₹0.05 (under 0.1%) less than May')
    expect(describeChange('0.00', '10.00', 'May').text).toBe('₹10.00 (100%) less than May')
    expect(describeChange('10.00', '10.00', 'May').text).toBe('Same as May')
    expect(describeChange('10.00', '0.00', 'May').text).toBe('No spending in May')
  })
})

describe('dates', () => {
  it('moves between months', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2026-01', -1)).toBe('2025-12')
  })

  it('formats and validates', () => {
    expect(formatMonth('2026-12')).toBe('December 2026')
    expect(formatDate('2026-12-01')).toContain('1 Dec')
    expect(today(new Date(2026, 0, 5, 0, 1))).toBe('2026-01-05')
    expect(isMonth('2026-12')).toBe(true)
    for (const bad of [null, '', '2026-13', '2026-1', '9999-01']) expect(isMonth(bad)).toBe(false)
  })
})

describe('csv', () => {
  it('disarms spreadsheet formulas', () => {
    for (const text of ['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', '\r=1', '  =1', '＝1']) {
      expect(csvCell(text)).toBe(`"'${text}"`)
    }
    expect(csvCell('Tea = good')).toBe('"Tea = good"')
  })

  it('escapes quotes, commas and line breaks', () => {
    expect(csvCell('a "b", c\nd')).toBe('"a ""b"", c\nd"')
  })

  it('writes a header and one row per expense', () => {
    const expense = { expense_date: '2026-12-01', category: 'Food', description: null, amount: '5.00' }
    expect(toCsv([expense as Expense])).toBe(
      '"Date","Category","Description","Amount (INR)"\r\n"2026-12-01","Food","","5.00"\r\n',
    )
  })
})
