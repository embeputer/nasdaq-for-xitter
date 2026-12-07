import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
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
  /** Ticker chip next to the title. */
  symbol?: string
  /** The one line people read: "0.1753 NVDA @ 142.61". */
  headline?: string
  /** The money that matters, set large on the right: cost, collateral or realized P&L. */
  amount?: ToastRow
  body?: string
  /** Smaller figures under the headline. */
  rows?: ToastRow[]
  at: number
  /** A toast with the same key replaces the last one, so a repeating error never piles up. */
  key?: string
}

export type ToastInput = Omit<Toast, 'id' | 'at'>

const MAX = 4
/** How long each tone stays up, in seconds. Errors wait longer so they can be read. */
const LIFE: Record<ToastTone, number> = { buy: 6, sell: 6, short: 6, cover: 6, success: 6, info: 6, error: 10 }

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
  const base = {
    tone: fill.side,
    title: FILL_TITLE[fill.side],
    symbol: fill.label,
    headline: `${formatQty(fill.qty)} ${fill.label} @ ${formatPrice(fill.price, venue)}`,
  }
  if (fill.side === 'buy') return { ...base, amount: { label: 'Cost', value: formatUsd(fill.notional) } }
  if (fill.side === 'short') return { ...base, amount: { label: 'Collateral', value: formatUsd(fill.notional) } }
  return {
    ...base,
    amount: { label: 'Realized', value: formatUsd(fill.realized, true), tone: pnlClass(fill.realized) },
    rows: [{ label: 'To Cash', value: formatUsd(fill.notional) }],
  }
}

const GAP = 8
const PEEK = 10
const DECK = 3

/**
 * Newest toast in front, older ones tucked behind it like a deck.
 * Hovering or tabbing into the stack fans them out and pauses every timer.
 */
export function ToastStack({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: string) => void }) {
  const [hovered, setHovered] = useState(false)
  const [heights, setHeights] = useState<Record<string, number>>({})
  const open = hovered && toasts.length > 1
  const onHeight = useCallback((id: string, height: number) => {
    setHeights((current) => (current[id] === height ? current : { ...current, [id]: height }))
  }, [])

  const front = (toasts[0] && heights[toasts[0].id]) || 0
  // Where each toast sits when fanned out: stacked upward from the corner.
  const lifts: number[] = []
  for (let index = 0; index < toasts.length; index++) {
    const below = toasts[index - 1]
    lifts.push(below ? lifts[index - 1]! + (heights[below.id] ?? front) + GAP : 0)
  }
  const last = toasts.at(-1)
  const fanned = last ? lifts[lifts.length - 1]! + (heights[last.id] ?? front) : 0
  const stackHeight = open ? fanned : front + Math.min(toasts.length - 1, DECK - 1) * PEEK

  return (
    <section
      className={`toasts${open ? ' open' : ''}`}
      aria-label="Notifications"
      aria-live="polite"
      style={{ height: toasts.length ? stackHeight : 0 }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHovered(false)
      }}
    >
      {toasts.map((toast, index) => {
        const depth = Math.min(index, DECK - 1)
        const behind = !open && index > 0
        return (
          <ToastCard
            key={toast.id}
            toast={toast}
            behind={behind}
            onDismiss={onDismiss}
            onHeight={onHeight}
            style={{
              transform: `translateY(${open ? -(lifts[index] ?? 0) : -depth * PEEK}px) scale(${open ? 1 : 1 - depth * 0.05})`,
              zIndex: toasts.length - index,
              // Tucked toasts are clipped to the front one's height so the deck edges line up.
              height: behind && front ? front : undefined,
              opacity: !open && index >= DECK ? 0 : 1,
            }}
          />
        )
      })}
    </section>
  )
}

function ToastCard({
  toast,
  behind,
  style,
  onDismiss,
  onHeight,
}: {
  toast: Toast
  behind: boolean
  style: CSSProperties
  onDismiss: (id: string) => void
  onHeight: (id: string, height: number) => void
}) {
  const card = useRef<HTMLElement>(null)
  useEffect(() => {
    const node = card.current
    if (!node) return
    onHeight(toast.id, node.offsetHeight)
    if (typeof ResizeObserver === 'undefined') return
    const watcher = new ResizeObserver(() => onHeight(toast.id, node.offsetHeight))
    watcher.observe(node)
    return () => watcher.disconnect()
  }, [toast.id, onHeight])

  return (
    <div className={`toast-slot${behind ? ' behind' : ''}`} style={style}>
      <article ref={card} className={`toast toast-${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
        <span className="toast-icon" aria-hidden="true">
          <ToastIcon tone={toast.tone} />
        </span>
        <div className="toast-main">
          <header>
            <strong>{toast.title}</strong>
            {toast.symbol ? <span className="toast-sym">{toast.symbol}</span> : null}
            <time dateTime={new Date(toast.at).toISOString()}>{clock(toast.at)}</time>
          </header>
          {toast.headline || toast.amount ? (
            <div className="toast-line">
              {toast.headline ? <p className="toast-headline">{toast.headline}</p> : null}
              {toast.amount ? (
                <p className="toast-amount">
                  <span>{toast.amount.label}</span>
                  <b className={toast.amount.tone || undefined}>{toast.amount.value}</b>
                </p>
              ) : null}
            </div>
          ) : null}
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
          <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
            <path d="M2.5 2.5l7 7m0-7l-7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
        {/* The bar runs the toast's clock; hovering the stack pauses it. */}
        <span
          className="toast-life"
          style={{ animationDuration: `${LIFE[toast.tone]}s` }}
          onAnimationEnd={() => onDismiss(toast.id)}
          aria-hidden="true"
        />
      </article>
    </div>
  )
}

function ToastIcon({ tone }: { tone: ToastTone }) {
  const path =
    tone === 'buy' || tone === 'cover'
      ? 'M5 11L11 5M6 5h5v5'
      : tone === 'sell' || tone === 'short'
        ? 'M5 5l6 6M11 6v5H6'
        : tone === 'success'
          ? 'M4.5 8.5l2.25 2.25L11.5 5.5'
          : tone === 'error'
            ? 'M8 4.5v4.25M8 11.25v.25'
            : 'M8 7.25v4M8 4.75v.25'
  return (
    <svg viewBox="0 0 16 16" width="14" height="14">
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}
