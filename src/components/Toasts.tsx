import { useCallback, useState } from 'react'
import type { OrderFill } from '../lib/api'
import { formatPrice, formatQty, formatUsd, pnlClass } from '../lib/format'
import type { Venue } from '../types'

export type ToastTone = 'buy' | 'sell' | 'short' | 'cover' | 'success' | 'info' | 'error'

export type ToastRow = { label: string; value: string; tone?: string }

export type Toast = {
  id: string
  tone: ToastTone
  /** Short status line, e.g. "Buy filled". */
  title: string
  /** The one line people read: "0.1753 NVDA @ 142.61". */
  headline?: string
  body?: string
  rows?: ToastRow[]
  at: number
  /** A toast with the same key replaces the last one, so a repeating error never piles up. */
  key?: string
}

export type ToastInput = Omit<Toast, 'id' | 'at'>

const MAX = 4
const ICON: Record<ToastTone, string> = {
  buy: '↗',
  sell: '↘',
  short: '↘',
  cover: '↗',
  success: '✓',
  info: 'i',
  error: '!',
}

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((input: ToastInput) => {
    const toast: Toast = { ...input, id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`, at: Date.now() }
    setToasts((current) => {
      // A keyed toast that is still up (a failing poll, say) updates in place instead of stacking.
      const same = input.key ? current.find((item) => item.key === input.key) : undefined
      if (same) return current.map((item) => (item === same ? { ...toast, id: same.id, at: same.at } : item))
      return [toast, ...current].slice(0, MAX)
    })
  }, [])
  const clear = useCallback((key: string) => {
    setToasts((current) => (current.some((item) => item.key === key) ? current.filter((item) => item.key !== key) : current))
  }, [])
  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((item) => item.id !== id))
  }, [])
  return { toasts, push, dismiss, clear }
}

const FILL_TITLE: Record<OrderFill['side'], string> = {
  buy: 'Buy filled',
  sell: 'Sell filled',
  short: 'Short opened',
  cover: 'Short covered',
}

/** Turns a filled order into a trade-confirmation toast. */
export function fillToast(fill: OrderFill, venue: Venue): ToastInput {
  const opening = fill.side === 'buy' || fill.side === 'short'
  // The headline carries the price; the rows carry the money.
  const rows: ToastRow[] = [
    {
      label: opening ? (fill.side === 'short' ? 'Collateral' : 'Cost') : 'To Cash',
      value: formatUsd(fill.notional),
    },
  ]
  if (!opening) rows.push({ label: 'Realized P&L', value: formatUsd(fill.realized, true), tone: pnlClass(fill.realized) })
  return {
    tone: fill.side,
    title: FILL_TITLE[fill.side],
    headline: `${formatQty(fill.qty)} ${fill.label} @ ${formatPrice(fill.price, venue)}`,
    rows,
  }
}

export function ToastStack({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: string) => void }) {
  return (
    <section className="toasts" aria-label="Notifications" aria-live="polite">
      {toasts.map((toast) => (
        <article key={toast.id} className={`toast toast-${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
          <span className="toast-icon" aria-hidden="true">
            {ICON[toast.tone]}
          </span>
          <div className="toast-main">
            <header>
              <strong>{toast.title}</strong>
              <time dateTime={new Date(toast.at).toISOString()}>{clock(toast.at)}</time>
            </header>
            {toast.headline ? <p className="toast-headline">{toast.headline}</p> : null}
            {toast.body ? <p className="toast-body">{toast.body}</p> : null}
            {toast.rows?.length ? (
              <dl className="toast-rows">
                {toast.rows.map((row) => (
                  <div key={row.label}>
                    <dt>{row.label}</dt>
                    <dd className={row.tone || undefined}>{row.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </div>
          <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => onDismiss(toast.id)}>
            ×
          </button>
          {/* The bar runs the toast's clock; hovering the toast pauses it. */}
          <span
            className="toast-life"
            style={{ animationDuration: toast.tone === 'error' ? '10s' : '6s' }}
            onAnimationEnd={() => onDismiss(toast.id)}
            aria-hidden="true"
          />
        </article>
      ))}
    </section>
  )
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}
