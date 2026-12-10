const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })
const percent = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 1 })

/** Format a decimal string exactly, for example "125000" as ₹1,25,000.00. */
export function formatRupees(amount: string): string {
  return rupees.format(amount as `${number}`)
}

export function formatPercent(ratio: number): string {
  return percent.format(ratio)
}

/** Convert a decimal string to whole paise, so sums stay exact. */
export function toPaise(amount: string): bigint {
  const [whole = '0', fraction = ''] = amount.split('.')
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0').slice(0, 2))
}

function fromPaise(paise: bigint): string {
  return `${paise / 100n}.${String(paise % 100n).padStart(2, '0')}`
}

/** Turn typed text into a decimal string, or null if it is not a valid amount. */
export function parseAmount(text: string): string | null {
  const cleaned = text.replace(/[₹,\s]/g, '')
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(cleaned) || toPaise(cleaned) === 0n) return null
  return cleaned
}

export interface Change {
  direction: 'up' | 'down' | 'same' | 'none'
  text: string
}

export function describeChange(total: string, previous: string, previousMonth: string): Change {
  const before = toPaise(previous)
  const difference = toPaise(total) - before
  if (before === 0n) return { direction: 'none', text: `No spending in ${previousMonth}` }
  if (difference === 0n) return { direction: 'same', text: `Same as ${previousMonth}` }

  const up = difference > 0n
  const size = up ? difference : -difference
  const ratio = Number(size) / Number(before)
  const share = ratio < 0.001 ? 'under 0.1%' : formatPercent(ratio)
  return {
    direction: up ? 'up' : 'down',
    text: `${formatRupees(fromPaise(size))} (${share}) ${up ? 'more' : 'less'} than ${previousMonth}`,
  }
}
