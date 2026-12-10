import { Bar, BarChart, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { Summary } from '../lib/api'
import { formatPercent, formatRupees } from '../lib/money'

const ROW_HEIGHT = 40

/** One hue, because bar length carries the amount and the axis names the category. */
export default function CategoryChart({ summary }: { summary: Summary }) {
  // Numbers are only used to size the bars. Labels use the exact decimal strings.
  const rows = summary.by_category.map((row) => ({
    category: row.category,
    size: Number(row.total),
    label: formatRupees(row.total),
    share: formatPercent(Number(row.total) / Number(summary.total)),
    count: `${row.count} ${row.count === 1 ? 'expense' : 'expenses'}`,
  }))
  const longestLabel = Math.max(...rows.map((row) => row.label.length))

  return (
    <>
      <div aria-hidden>
        <ResponsiveContainer width="100%" height={rows.length * ROW_HEIGHT}>
          <BarChart
            data={rows}
            layout="vertical"
            accessibilityLayer={false}
            margin={{ top: 0, right: longestLabel * 7.5 + 8, bottom: 0, left: 0 }}
          >
            <XAxis type="number" hide domain={[0, 'dataMax']} />
            <YAxis
              type="category"
              dataKey="category"
              width={96}
              axisLine={false}
              tickLine={false}
              interval={0}
              tick={{ x: 0, textAnchor: 'start', fill: 'var(--muted)', fontSize: 13 }}
            />
            <Tooltip
              cursor={{ fill: 'var(--tint)' }}
              content={({ active, payload }) => {
                const row = payload?.[0]?.payload as (typeof rows)[number] | undefined
                if (!active || !row) return null
                return (
                  <div className="rounded-lg border border-line bg-surface px-3 py-2 text-sm shadow-lg">
                    <p className="font-semibold">{row.label}</p>
                    <p className="text-muted">
                      {row.category}: {row.share} of total, {row.count}
                    </p>
                  </div>
                )
              }}
            />
            <Bar
              dataKey="size"
              fill="var(--bar)"
              barSize={16}
              radius={[0, 4, 4, 0]}
              minPointSize={2}
              isAnimationActive={false}
            >
              <LabelList
                dataKey="label"
                position="right"
                fill="var(--ink)"
                fontSize={13}
                fontWeight={500}
              />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      {/* Tables ignore the sr-only width, so hide a wrapper instead. */}
      <div className="sr-only">
        <table>
          <caption>Spending by category</caption>
          <thead>
            <tr>
              <th scope="col">Category</th>
              <th scope="col">Amount</th>
              <th scope="col">Share of total</th>
              <th scope="col">Expenses</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.category}>
                <th scope="row">{row.category}</th>
                <td>{row.label}</td>
                <td>{row.share}</td>
                <td>{row.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
