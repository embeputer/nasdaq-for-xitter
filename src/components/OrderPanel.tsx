import { useRef, useState } from 'react'
import { marketValue, openPnl } from '../lib/account'
import { newOrderId, type OrderOutcome, type OrderRequest } from '../lib/api'
import { formatPrice, formatQty, formatUsd, marketNote, pnlClass } from '../lib/format'
import type { Position, Quote } from '../types'

type Side = 'buy' | 'sell'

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
  held,
  cashCents,
  onOrder,
}: {
  instrument: { id: string; venue: Position['venue']; symbol: string; label: string }
  quote: Quote | null
  /** The viewer's own position in this instrument, if any. */
  held: Position | null
  cashCents: number
  onOrder: (orderId: string, order: OrderRequest) => Promise<OrderOutcome>
}) {
  const [side, setSide] = useState<Side>('buy')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  // One id per order until it fills, so a retry after a lost response cannot fill twice.
  const buyId = useRef<string | null>(null)
  const sellId = useRef<string | null>(null)

  const cents = amountCents(text)
  const price = quote?.price ?? 0
  const curve = instrument.venue === 'launch'
  const tooMuch = Number.isFinite(cents) && cents > cashCents
  const tooSmall = text.trim() !== '' && !(cents >= 100)
  const canBuy = !busy && cents >= 100 && cents <= cashCents && (curve || price > 0)
  const note = quote ? marketNote(quote.marketState, instrument.venue) : null
  const heldValue = held ? marketValue(held, quote?.price) : 0
  const heldPnl = held ? openPnl(held, quote?.price) : 0

  async function send(order: OrderRequest, ref: { current: string | null }) {
    if (busy) return
    const id = ref.current ?? newOrderId()
    ref.current = id
    setBusy(true)
    setResult(null)
    try {
      const outcome = await onOrder(id, order)
      if (outcome.ok) {
        ref.current = null
        setText('')
      }
      setResult({ ok: outcome.ok, message: outcome.message })
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  function pick(next: Side) {
    setSide(next)
    setConfirming(false)
    setResult(null)
  }

  return (
    <section className="panel order">
      <div className="order-tabs" role="tablist" aria-label="Order side">
        <button type="button" role="tab" className="tab-buy" aria-selected={side === 'buy'} onClick={() => pick('buy')}>
          Buy
        </button>
        <button type="button" role="tab" className="tab-sell" aria-selected={side === 'sell'} onClick={() => pick('sell')}>
          Sell
        </button>
      </div>
      {side === 'buy' ? (
        <form
          className="order-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (canBuy) void send({ side: 'buy', id: instrument.id, amount: cents / 100 }, buyId)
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
                setResult(null)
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
            <strong>
              {cents >= 100 && price > 0 ? `≈ ${formatQty(cents / 100 / price)} ${instrument.label}` : '—'}
            </strong>
          </p>
          <p className="order-row">
            <span>Fill</span>
            <strong>{curve ? 'On the curve' : price > 0 ? `Market ${formatPrice(price, instrument.venue)}` : 'Waiting for a price'}</strong>
          </p>
          {tooMuch ? <p className="order-note bad">You don't have that much Cash.</p> : null}
          {tooSmall && !tooMuch ? <p className="order-note bad">Buy at least $1.</p> : null}
          {note ? <p className="order-note">{note}</p> : null}
          {cashCents < 100 ? (
            <p className="order-note">Send Equicoins to the desk with “vault” in the note to add Cash.</p>
          ) : null}
          <button type="submit" className="order-submit buy" disabled={!canBuy}>
            {busy ? 'Placing…' : `Buy ${instrument.label}`}
          </button>
        </form>
      ) : held ? (
        <div className="order-form">
          <p className="order-row">
            <span>Size</span>
            <strong>
              {formatQty(held.qty)} {held.label}
            </strong>
          </p>
          <p className="order-row">
            <span>Value</span>
            <strong>{formatUsd(heldValue)}</strong>
          </p>
          <p className="order-row">
            <span>P&L</span>
            <strong className={pnlClass(heldPnl)}>{formatUsd(heldPnl, true)}</strong>
          </p>
          <p className="order-note">
            Sells the whole position{curve ? ' on the curve' : ' at the market price'}. The money goes to your Cash, not to
            Xitter.
          </p>
          {confirming ? (
            <div className="order-confirm">
              <button type="button" className="order-submit ghost" disabled={busy} onClick={() => setConfirming(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="order-submit sell"
                disabled={busy}
                onClick={() => void send({ side: 'sell', positionId: held.id }, sellId)}
              >
                {busy ? 'Selling…' : `Sell for ≈ ${formatUsd(heldValue)}`}
              </button>
            </div>
          ) : (
            <button type="button" className="order-submit sell" disabled={busy} onClick={() => setConfirming(true)}>
              Sell all to Cash
            </button>
          )}
        </div>
      ) : (
        <p className="order-note pad-note">You don't hold {instrument.label}.</p>
      )}
      {result ? (
        <p className={result.ok ? 'order-result ok' : 'order-result bad'} role="status">
          {result.message}
        </p>
      ) : null}
    </section>
  )
}
