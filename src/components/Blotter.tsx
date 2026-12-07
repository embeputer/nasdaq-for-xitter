import { useState } from 'react'
import { VENUE_LABEL } from '../data/universe'
import { isShort, marketValue, openPnl, openReturn } from '../lib/account'
import { formatPct, formatPrice, formatQty, formatUsd, pnlClass } from '../lib/format'
import type { Fill, Position, Quote } from '../types'

type Tab = 'positions' | 'fills'

export const SIDE_LABEL: Record<Fill['side'], string> = { buy: 'Buy', sell: 'Sell', short: 'Short', cover: 'Cover' }

export function fillWhen(time: number, now = Date.now()): string {
  const date = new Date(time)
  const clock = date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
  if (new Date(now).toDateString() === date.toDateString()) return clock
  return `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${clock}`
}

export function Blotter({
  positions,
  fills,
  quotes,
  selectedId,
  onSelect,
}: {
  positions: Position[]
  fills: Fill[]
  quotes: Record<string, Quote>
  selectedId: string | null
  onSelect: (position: Position) => void
}) {
  const [tab, setTab] = useState<Tab>('positions')
  const priceOf = (position: Position) => quotes[`${position.venue}:${position.symbol}`]?.price
  const rows = [...positions].sort((a, b) => marketValue(b, priceOf(b)) - marketValue(a, priceOf(a)))
  return (
    <section className="blotter">
      <div className="blotter-tabs" role="tablist" aria-label="Book activity">
        <button type="button" role="tab" aria-selected={tab === 'positions'} onClick={() => setTab('positions')}>
          Positions <span>{positions.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === 'fills'} onClick={() => setTab('fills')}>
          Fills <span>{fills.length}</span>
        </button>
      </div>
      <div className="blotter-body">
        {tab === 'positions' ? (
          rows.length ? (
            <table className="grid-table">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Holder</th>
                  <th className="num">Value</th>
                  <th className="num">Qty</th>
                  <th className="num">Entry</th>
                  <th className="num">Mark</th>
                  <th className="num">PnL</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((position) => {
                  const price = priceOf(position)
                  const gain = openPnl(position, price)
                  const pct = price ? openReturn(position, price) : 0
                  return (
                    <tr
                      key={position.id}
                      className={position.id === selectedId ? 'row-on' : undefined}
                      onClick={() => onSelect(position)}
                    >
                      <td>
                        {/* The click bubbles to the row, so keyboard users select through this button. */}
                        <button type="button" className="cell-link">
                          {position.label}
                        </button>
                        <span className="venue-chip">{VENUE_LABEL[position.venue]}</span>
                        {isShort(position) ? <i className="short-tag">Short</i> : null}
                      </td>
                      <td className="muted">@{position.person.screenName}</td>
                      <td className="num">{formatUsd(marketValue(position, price))}</td>
                      <td className="num muted">{formatQty(position.qty)}</td>
                      <td className="num">{formatPrice(position.avgPrice, position.venue)}</td>
                      <td className="num">{price ? formatPrice(price, position.venue) : '—'}</td>
                      <td className={`num ${pnlClass(gain)}`}>
                        {price ? `${formatUsd(gain, true)} (${formatPct(pct)})` : '—'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ) : (
            <p className="blotter-empty">No open positions.</p>
          )
        ) : fills.length ? (
          <table className="grid-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Side</th>
                <th>Asset</th>
                <th>Holder</th>
                <th className="num">Qty</th>
                <th className="num">Price</th>
                <th className="num">Notional</th>
              </tr>
            </thead>
            <tbody>
              {fills.slice(0, 100).map((fill) => (
                <tr key={fill.id}>
                  <td className="muted">{fillWhen(fill.time)}</td>
                  <td className={fill.side === 'buy' || fill.side === 'cover' ? 'up' : 'down'}>{SIDE_LABEL[fill.side]}</td>
                  <td>{fill.label}</td>
                  <td className="muted">@{fill.person.screenName}</td>
                  <td className="num muted">{formatQty(fill.qty)}</td>
                  <td className="num">{formatPrice(fill.price, fill.venue)}</td>
                  <td className="num">{formatUsd(fill.notional)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="blotter-empty">No fills yet.</p>
        )}
      </div>
    </section>
  )
}
