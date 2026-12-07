import { useState, type ReactNode } from 'react'
import { formatPct, formatPrice, formatQty, formatUsd, pnlClass } from '../lib/format'
import { isShort, marketValue, openPnl, openReturn } from '../lib/account'
import { VENUE_LABEL } from '../data/universe'
import type { Candle, Instrument, Interval, Position, Quote } from '../types'
import type { OrderOutcome, OrderRequest, Viewer } from '../lib/api'
import { ChartPane } from './ChartPane'
import { AssetMark } from './AssetMark'
import { LogoMark } from './LogoMark'
import { OrderPanel } from './OrderPanel'
import { ShareDialog, type ShareKind } from './ShareDialog'
import { chartCard, positionCard, type ShareCard } from '../lib/shareCard'

const INTERVALS: Interval[] = ['1m', '5m', '15m', '1h', '1d']

export function positionGroups(positions: Position[]): { screenName: string; positions: Position[] }[] {
  const rows = new Map<string, Position[]>()
  const label = new Map<string, string>()
  for (const position of positions) {
    const key = position.person.screenName.toLowerCase()
    const group = rows.get(key)
    if (group) group.push(position)
    else {
      rows.set(key, [position])
      label.set(key, position.person.screenName)
    }
  }
  return [...rows.keys()]
    .sort((a, b) => a.localeCompare(b))
    .map((key) => ({ screenName: label.get(key) ?? key, positions: rows.get(key) ?? [] }))
}

export function Discover({
  house = null,
  positions,
  quotes,
  viewer,
  desks,
  selected,
  onSelect,
  candles,
  chartError,
  onLogoSaved,
  interval = '1m',
  onInterval,
  dock = null,
  cashCents = 0,
  onOrder,
}: {
  house?: Position | null
  positions: Position[]
  quotes: Record<string, Quote>
  viewer: Viewer | null
  desks: string[]
  selected: Position | null
  onSelect: (position: Position) => void
  candles: Candle[]
  chartError: string | null
  onLogoSaved?: () => void
  interval?: Interval
  onInterval?: (interval: Interval) => void
  dock?: ReactNode
  cashCents?: number
  onOrder?: (orderId: string, order: OrderRequest) => Promise<OrderOutcome>
}) {
  const instrument: Instrument | null = selected
    ? {
        id: `${selected.venue}:${selected.symbol}`,
        venue: selected.venue,
        symbol: selected.symbol,
        label: selected.label,
        name: selected.name,
      }
    : null
  const quote = instrument ? (quotes[instrument.id] ?? null) : null
  const [openNames, setOpenNames] = useState<Record<string, boolean>>({})
  const [sharing, setSharing] = useState<{ cards: Partial<Record<ShareKind, ShareCard>>; initial: ShareKind } | null>(null)
  const groups = positionGroups(positions)
  const isHouse = Boolean(house && selected && selected.id === house.id)
  const allDay = selected ? selected.venue === 'crypto' || selected.venue === 'perpetual' : false
  const high = candles.length ? Math.max(...candles.map((candle) => candle.high)) : null
  const low = candles.length ? Math.min(...candles.map((candle) => candle.low)) : null
  const last = candles.at(-1)
  const houseQuote = house ? quotes[`${house.venue}:${house.symbol}`] : undefined
  const canShareChart = Boolean(selected && candles.length > 1)
  const canSharePosition = Boolean(selected && !isHouse && quote && quote.price > 0)
  // The dialog keeps a snapshot, so the image doesn't redraw under the person as prices tick.
  function share(initial: ShareKind) {
    if (!selected) return
    const position = isHouse ? null : positionCard(selected, quote?.price)
    const chart = chartCard(selected.label, selected.name, candles, selected.venue, interval)
    setSharing({ cards: { ...(position ? { position } : {}), ...(chart ? { chart } : {}) }, initial })
  }
  return (
    <div className="terminal">
      <aside className="book">
        <div className="panel-head">
          <p className="feed-kicker">Watchlist</p>
          <span className="panel-count">{groups.length} accounts</span>
        </div>
        {house ? (
          <button
            type="button"
            className={selected?.id === house.id ? 'name house selected' : 'name house'}
            onClick={() => onSelect(house)}
          >
            <span>
              <strong>{house.label}</strong>
              <em>{house.name}</em>
            </span>
            <span className="name-px">
              <strong>{houseQuote ? formatPrice(houseQuote.price, house.venue) : '—'}</strong>
              {houseQuote ? <em className={pnlClass(houseQuote.changePct)}>{formatPct(houseQuote.changePct)}</em> : null}
            </span>
          </button>
        ) : null}
        <ul className="names">
          {groups.map((group) => {
            const key = group.screenName.toLowerCase()
            const open = openNames[key] === true
            const mine = viewer ? viewer.screenName.toLowerCase() === key : false
            const value = group.positions.reduce(
              (sum, position) => sum + marketValue(position, quotes[`${position.venue}:${position.symbol}`]?.price),
              0,
            )
            return (
              <li key={key} className="person-group">
                <button
                  type="button"
                  className="group-toggle"
                  aria-expanded={open}
                  onClick={() => setOpenNames((current) => ({ ...current, [key]: !current[key] }))}
                >
                  <span className="group-mark">
                    <span className="group-chev" aria-hidden="true">
                      {open ? '▾' : '▸'}
                    </span>
                    <strong>
                      @{group.screenName}
                      {mine ? <i className="yours">Yours</i> : null}
                    </strong>
                  </span>
                  <span className="group-count">
                    <span className="group-value">{formatUsd(value)}</span>
                    {group.positions.length}
                  </span>
                </button>
                {open ? (
                  <ul className="group-positions">
                    {group.positions.map((position) => {
                      const mark = quotes[`${position.venue}:${position.symbol}`]
                      const gain = openPnl(position, mark?.price)
                      return (
                        <li key={position.id}>
                          <button
                            type="button"
                            className={position.id === selected?.id ? 'name selected' : 'name'}
                            onClick={() => onSelect(position)}
                          >
                            <span className="name-id">
                              {position.venue === 'launch' ? (
                                <AssetMark
                                  venue="launch"
                                  symbol={position.symbol}
                                  label={position.label}
                                  logo={mark?.logo}
                                />
                              ) : null}
                              <span>
                                <strong>
                                  {position.label}
                                  {isShort(position) ? <i className="short-tag">Short</i> : null}
                                </strong>
                                <em>{position.name}</em>
                              </span>
                            </span>
                            <span className="name-px">
                              <strong>{formatUsd(marketValue(position, mark?.price))}</strong>
                              <em className={pnlClass(gain)}>
                                {mark && position.avgPrice > 0 ? formatPct(openReturn(position, mark.price)) : '—'}
                              </em>
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                ) : null}
              </li>
            )
          })}
        </ul>
        {positions.length === 0 ? (
          <p className="hint pad">
            No open positions. Equicoins sent to {deskList(desks)} with a ticker in the note show up here.
          </p>
        ) : null}
      </aside>
      <section className="stage">
        {selected ? (
          <>
            <header className="quote-head">
              <div className="quote-title">
                {selected.venue === 'launch' ? (
                  <LogoMark
                    symbol={selected.symbol}
                    label={selected.label}
                    src={quote?.logo}
                    editable={Boolean(viewer && quote?.creator && sameName(viewer.screenName, quote.creator))}
                    onSaved={() => onLogoSaved?.()}
                  />
                ) : (
                  <AssetMark venue={selected.venue} symbol={selected.symbol} label={selected.label} name={selected.name} logo={quote?.logo} />
                )}
                <div>
                  <h2>
                    {shortName(selected.name)} · {selected.label}
                    {allDay ? <span className="all-day">Trades all day</span> : null}
                  </h2>
                  <p className="label-name">
                    <span>{selected.name}</span>
                    {selected.venue === 'launch' &&
                    quote?.creator &&
                    quote.creator.toLowerCase() !== selected.person.screenName.toLowerCase() ? (
                      <a className="creator" href={`https://xitter.space/${encodeURIComponent(quote.creator)}`}>
                        @{quote.creator}
                      </a>
                    ) : null}
                  </p>
                </div>
              </div>
              <div className="last">
                <strong className={quote ? pnlClass(quote.change) : undefined}>
                  {quote ? formatPrice(quote.price, selected.venue) : '—'}
                </strong>
                <em>{quote ? 'Last price' : 'Waiting for a price'}</em>
              </div>
              <dl className="quote-stats">
                <div>
                  <dt>Change</dt>
                  <dd className={quote ? pnlClass(quote.change) : undefined}>
                    {quote ? `${formatPrice(Math.abs(quote.change), selected.venue)} ${formatPct(quote.changePct)}` : '—'}
                  </dd>
                </div>
                <div>
                  <dt>Chart high</dt>
                  <dd>{high !== null ? formatPrice(high, selected.venue) : '—'}</dd>
                </div>
                <div>
                  <dt>Chart low</dt>
                  <dd>{low !== null ? formatPrice(low, selected.venue) : '—'}</dd>
                </div>
                <div>
                  <dt>Market</dt>
                  <dd>{VENUE_LABEL[selected.venue]}</dd>
                </div>
                <div>
                  <dt>Hours</dt>
                  <dd>{selected.venue === 'stock' ? '23/5' : '24/7'}</dd>
                </div>
              </dl>
            </header>
            <div className="chart-bar">
              <div className="intervals" role="group" aria-label="Candle size">
                {INTERVALS.map((item) => (
                  <button key={item} type="button" aria-pressed={item === interval} onClick={() => onInterval?.(item)}>
                    {item}
                  </button>
                ))}
              </div>
              {last ? (
                <p className="ohlc">
                  <span>O</span>
                  <strong>{formatPrice(last.open, selected.venue)}</strong>
                  <span>H</span>
                  <strong>{formatPrice(last.high, selected.venue)}</strong>
                  <span>L</span>
                  <strong>{formatPrice(last.low, selected.venue)}</strong>
                  <span>C</span>
                  <strong className={pnlClass(last.close - last.open)}>{formatPrice(last.close, selected.venue)}</strong>
                </p>
              ) : null}
              <button type="button" className="share-btn" disabled={!canShareChart} onClick={() => share('chart')}>
                <ShareIcon />
                Share chart
              </button>
            </div>
            <div className="chart-wrap">
              <ChartPane candles={candles} quote={quote} seriesId={`${selected.venue}:${selected.symbol}:${interval}`} />
              {chartError ? <p className="chart-error">{chartError}</p> : null}
              {candles.length === 0 && !chartError ? <p className="chart-error">Loading the chart…</p> : null}
            </div>
          </>
        ) : (
          <p className="hint pad">Pick a position to open its chart.</p>
        )}
        {dock}
      </section>
      <aside className="info">
        {selected && viewer && onOrder && selected.venue !== 'perpetual' ? (
          <OrderPanel
            key={`${selected.venue}:${selected.symbol}`}
            instrument={{
              id: `${selected.venue}:${selected.symbol}`,
              venue: selected.venue,
              symbol: selected.symbol,
              label: selected.label,
            }}
            quote={quote}
            long={mineIn(positions, selected, viewer.screenName, false)}
            short={mineIn(positions, selected, viewer.screenName, true)}
            cashCents={cashCents}
            onOrder={onOrder}
          />
        ) : null}
        {selected && !isHouse ? (
          <section className="panel">
            <h3 className="panel-title">
              Position
              {isShort(selected) ? <i className="short-tag">Short</i> : null}
              <button type="button" className="share-btn" disabled={!canSharePosition} onClick={() => share('position')}>
                <ShareIcon />
                Share
              </button>
            </h3>
            <div className="position-card">
              <p>
                <span>Username</span>
                <strong>
                  <a href={`https://xitter.space/${encodeURIComponent(selected.person.screenName)}`}>@{selected.person.screenName}</a>
                </strong>
              </p>
              <p>
                <span>Size</span>
                <strong>{formatUsd(marketValue(selected, quote?.price))}</strong>
              </p>
              <p>
                <span>Qty</span>
                <strong>{formatQty(selected.qty)}</strong>
              </p>
              <p>
                <span>Avg</span>
                <strong>{formatPrice(selected.avgPrice, selected.venue)}</strong>
              </p>
              <p>
                <span>Mark</span>
                <strong>{quote ? formatPrice(quote.price, selected.venue) : '—'}</strong>
              </p>
              <p>
                <span>P&L</span>
                <strong className={pnlClass(openPnl(selected, quote?.price))}>{formatUsd(openPnl(selected, quote?.price), true)}</strong>
              </p>
              {quote && selected.avgPrice > 0 ? (
                <p>
                  <span>Return</span>
                  <strong className={pnlClass(openPnl(selected, quote.price))}>{formatPct(openReturn(selected, quote.price))}</strong>
                </p>
              ) : null}
              {selected.openedAt > 1_000_000_000_000 ? (
                <p>
                  <span>Opened</span>
                  <strong>{new Date(selected.openedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</strong>
                </p>
              ) : null}
            </div>
          </section>
        ) : null}
        {selected ? (
          <TradePanel label={selected.label} desk={desks.find(Boolean) ?? null} secondary={Boolean(viewer && onOrder)} />
        ) : null}
      </aside>
      {sharing ? <ShareDialog cards={sharing.cards} initial={sharing.initial} onClose={() => setSharing(null)} /> : null}
    </div>
  )
}

export function ShareIcon() {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path d="M8 1.5v8.5M4.75 4.75 8 1.5l3.25 3.25M3 8.5v5h10v-5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function TradePanel({ label, desk, secondary }: { label: string; desk: string | null; secondary: boolean }) {
  const [copied, setCopied] = useState<string | null>(null)
  if (!desk) return null
  const lines = [
    { id: 'buy', side: 'Buy', text: `@${desk} buy ${label} 10` },
    { id: 'sell', side: 'Sell', text: `@${desk} sell ${label}` },
  ]
  function copy(id: string, text: string) {
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        setCopied(id)
        window.setTimeout(() => setCopied((current) => (current === id ? null : current)), 1500)
      })
      .catch(() => undefined)
  }
  return (
    <section className="panel trade">
      <h3 className="panel-title">{secondary ? 'Or post on Xitter' : 'Trade on Xitter'}</h3>
      <p className="trade-copy">Post an order to the desk. The last number is the dollar amount.</p>
      {lines.map((line) => (
        <div key={line.id} className={`order-line order-${line.id}`}>
          <span className="order-side">{line.side}</span>
          <code>{line.text}</code>
          <button type="button" className="copy-btn" onClick={() => copy(line.id, line.text)}>
            {copied === line.id ? 'Copied' : 'Copy'}
          </button>
        </div>
      ))}
      <p className="trade-copy">
        Or send Equicoins to @{desk} with <code>{label}</code> in the note.
      </p>
      <a className={secondary ? 'trade-link quiet' : 'trade-link'} href={`https://xitter.space/${encodeURIComponent(desk)}`}>
        Open @{desk} on Xitter
      </a>
    </section>
  )
}

function mineIn(positions: Position[], at: Position, screenName: string, short: boolean): Position | null {
  return (
    positions.find(
      (position) =>
        position.venue === at.venue &&
        position.symbol === at.symbol &&
        isShort(position) === short &&
        sameName(position.person.screenName, screenName),
    ) ?? null
  )
}

function sameName(a: string, b: string): boolean {
  return a.trim().replace(/^@/, '').toLowerCase() === b.trim().replace(/^@/, '').toLowerCase()
}

export function shortName(name: string): string {
  const head = (name.split(',')[0] ?? name).trim()
  const trimmed = head
    .replace(/\s+class\s+[a-z0-9]+\s+common\s+stock$/i, '')
    .replace(/\s+(common|preferred)\s+stock$/i, '')
    .replace(/\s+ordinary\s+shares$/i, '')
    .trim()
  return trimmed || name
}

function deskList(desks: string[]): string {
  const names = desks.filter(Boolean).map((desk) => `@${desk}`)
  if (names.length === 0) return 'the desk'
  if (names.length === 1) return names[0] ?? 'the desk'
  return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`
}
