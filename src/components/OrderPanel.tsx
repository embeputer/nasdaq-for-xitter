import { useRef, useState } from 'react'
import { marketValue, openPnl } from '../lib/account'
import { newOrderId, type OrderOutcome, type OrderRequest } from '../lib/api'
import { formatPrice, formatQty, formatUsd, marketNote, pnlClass } from '../lib/format'
import type { Position, Quote } from '../types'

type Tab = 'buy' | 'sell' | 'short'

const SHARES = [25, 50, 75, 100]

/** Dollars typed into the amount box, as whole cents. NaN when it isn't a number. */
export function amountCents(text: string): number {
  const cleaned = text.replace(/[$,\s]/g, '')
  if (!cleaned) return Number.NaN
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return Number.NaN
  return Math.round(Number(cleaned) * 100)
}

export function OrderPanel({
  instrument,
  quote,
  long,
  short,
  cashCents,
  onOrder,
}: {
  instrument: { id: string; venue: Position['venue']; symbol: string; label: string }
  quote: Quote | null
  /** The viewer's own long in this instrument, if any. */
  long: Position | null
  /** The viewer's own short in this instrument, if any. */
  short: Position | null
  cashCents: number
  onOrder: (orderId: string, order: OrderRequest) => Promise<OrderOutcome>
}) {
  const [tab, setTab] = useState<Tab>('buy')
  const [text, setText] = useState('')
  const [percent, setPercent] = useState(100)
  const [picked, setPicked] = useState<'long' | 'short'>(long || !short ? 'long' : 'short')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // One id per order until it fills, so a retry after a lost response cannot fill twice.
  const ids = useRef<Record<Tab, string | null>>({ buy: null, sell: null, short: null })

  const cents = amountCents(text)
  const price = quote?.price ?? 0
  const curve = instrument.venue === 'launch'
  const note = quote ? marketNote(quote.marketState, instrument.venue) : null
  const held = picked === 'short' ? (short ?? long) : (long ?? short)

  async function send(order: OrderRequest) {
    if (busy) return
    const id = ids.current[tab] ?? newOrderId()
    ids.current[tab] = id
    setBusy(true)
    setError(null)
    try {
      const outcome = await onOrder(id, order)
      if (outcome.ok) {
        ids.current[tab] = null
        setText('')
        setPercent(100)
      } else setError(outcome.message)
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  function pick(next: Tab) {
    setTab(next)
    setConfirming(false)
    setError(null)
  }

  function amountForm(side: 'buy' | 'short') {
    const tooMuch = Number.isFinite(cents) && cents > cashCents
    const tooSmall = text.trim() !== '' && !(cents >= 100)
    const ready = !busy && cents >= 100 && cents <= cashCents && (curve || price > 0)
    const verb = side === 'buy' ? 'Buy' : 'Short'
    return (
      <form
        className="order-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (!ready) return
          void send({ side: 'buy', id: instrument.id, amount: cents / 100, ...(side === 'short' ? { short: true } : {}) })
        }}
      >
        <p className="order-row">
          <span>Cash</span>
          <strong>{formatUsd(cashCents / 100)}</strong>
        </p>
        <label className="order-amount">
          <span className="sr">Amount in dollars</span>
          <i aria-hidden="true">$</i>
          <input
            inputMode="decimal"
            placeholder="0.00"
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              setError(null)
            }}
          />
          <em>USD</em>
        </label>
        <div className="order-chips">
          {[10, 25, 100].map((dollars) => (
            <button key={dollars} type="button" onClick={() => setText(String(dollars))}>
              ${dollars}
            </button>
          ))}
          <button type="button" disabled={cashCents < 100} onClick={() => setText((Math.floor(cashCents) / 100).toFixed(2))}>
            Max
          </button>
        </div>
        <p className="order-row">
          <span>Est. size</span>
          <strong>{cents >= 100 && price > 0 ? `≈ ${formatQty(cents / 100 / price)} ${instrument.label}` : '—'}</strong>
        </p>
        <p className="order-row">
          <span>{side === 'short' ? 'Entry' : 'Fill'}</span>
          <strong>{curve ? 'On the curve' : price > 0 ? `Market ${formatPrice(price, instrument.venue)}` : 'Waiting for a price'}</strong>
        </p>
        {side === 'short' && price > 0 ? (
          <p className="order-row">
            <span>Worth $0 at</span>
            <strong>{formatPrice(price * 2, instrument.venue)}</strong>
          </p>
        ) : null}
        {tooMuch ? <p className="order-note bad">You don't have that much Cash.</p> : null}
        {tooSmall && !tooMuch ? <p className="order-note bad">{verb} at least $1.</p> : null}
        {note ? <p className="order-note">{note}</p> : null}
        {side === 'short' ? (
          <p className="order-note">
            No leverage: the amount is your collateral. You can lose at most that, and make at most the same again if the price goes to
            zero.
          </p>
        ) : null}
        {cashCents < 100 ? <p className="order-note">Send Equicoins to the desk with “vault” in the note to add Cash.</p> : null}
        <button type="submit" className={`order-submit ${side === 'buy' ? 'buy' : 'sell'}`} disabled={!ready}>
          {busy ? 'Placing…' : `${verb} ${instrument.label}`}
        </button>
      </form>
    )
  }

  function sellForm(position: Position) {
    const isShortSide = position.side === 'short'
    const fraction = percent / 100
    const value = marketValue(position, quote?.price) * fraction
    const pnl = openPnl(position, quote?.price) * fraction
    const verb = isShortSide ? 'Cover' : 'Sell'
    const amount = percent >= 100 ? 'all' : `${percent}%`
    return (
      <div className="order-form">
        {long && short ? (
          <div className="order-pick" role="group" aria-label="Position to close">
            <button type="button" aria-pressed={!isShortSide} onClick={() => setPicked('long')}>
              Long {formatQty(long.qty)}
            </button>
            <button type="button" aria-pressed={isShortSide} onClick={() => setPicked('short')}>
              Short {formatQty(short.qty)}
            </button>
          </div>
        ) : null}
        <p className="order-row">
          <span>{isShortSide ? 'Short' : 'Size'}</span>
          <strong>
            {formatQty(position.qty)} {position.label}
          </strong>
        </p>
        <div className="order-share">
          <input
            type="range"
            min={1}
            max={100}
            value={percent}
            aria-label={`Share of the position to ${verb.toLowerCase()}`}
            onChange={(event) => {
              setPercent(Number(event.target.value))
              setConfirming(false)
            }}
          />
          <output>{percent}%</output>
        </div>
        <div className="order-chips">
          {SHARES.map((share) => (
            <button
              key={share}
              type="button"
              aria-pressed={percent === share}
              onClick={() => {
                setPercent(share)
                setConfirming(false)
              }}
            >
              {share}%
            </button>
          ))}
        </div>
        <p className="order-row">
          <span>{verb}ing</span>
          <strong>
            {formatQty(position.qty * fraction)} {position.label}
          </strong>
        </p>
        <p className="order-row">
          <span>To Cash</span>
          <strong>≈ {formatUsd(value)}</strong>
        </p>
        <p className="order-row">
          <span>P&L on this</span>
          <strong className={pnlClass(pnl)}>{formatUsd(pnl, true)}</strong>
        </p>
        <p className="order-note">
          {curve ? 'Fills on the curve.' : 'Fills at the market price.'} The money goes to your Cash, not to Xitter.
        </p>
        {confirming ? (
          <div className="order-confirm">
            <button type="button" className="order-submit ghost" disabled={busy} onClick={() => setConfirming(false)}>
              Cancel
            </button>
            <button
              type="button"
              className={`order-submit ${isShortSide ? 'buy' : 'sell'}`}
              disabled={busy}
              onClick={() => void send({ side: 'sell', positionId: position.id, fraction })}
            >
              {busy ? 'Placing…' : `Confirm ${verb.toLowerCase()} ${amount}`}
            </button>
          </div>
        ) : (
          <button type="button" className={`order-submit ${isShortSide ? 'buy' : 'sell'}`} disabled={busy} onClick={() => setConfirming(true)}>
            {verb} {amount} · ≈ {formatUsd(value)}
          </button>
        )}
      </div>
    )
  }

  return (
    <section className="panel order">
      <div className="order-tabs" role="tablist" aria-label="Order side">
        <button type="button" role="tab" className="tab-buy" aria-selected={tab === 'buy'} onClick={() => pick('buy')}>
          Buy
        </button>
        <button type="button" role="tab" className="tab-sell" aria-selected={tab === 'sell'} onClick={() => pick('sell')}>
          Sell
        </button>
        <button type="button" role="tab" className="tab-short" aria-selected={tab === 'short'} onClick={() => pick('short')}>
          Short
        </button>
      </div>
      {tab === 'buy' ? amountForm('buy') : null}
      {tab === 'short' ? (curve ? <p className="order-note pad-note">xitStocks can't be shorted.</p> : amountForm('short')) : null}
      {tab === 'sell' ? (held ? sellForm(held) : <p className="order-note pad-note">You don't hold {instrument.label}.</p>) : null}
      {error ? (
        <p className="order-result bad" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  )
}
