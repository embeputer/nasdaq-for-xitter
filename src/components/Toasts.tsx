import { useCallback, useEffect, useRef, useState } from 'react'
import type { OrderFill } from '../lib/api'
import { formatPrice, formatQty, formatUsd, pnlClass } from '../lib/format'
import type { Venue } from '../types'

export type ToastTone = 'buy' | 'sell' | 'short' | 'cover' | 'success' | 'info' | 'error'

export type Toast = {
  id: string
  tone: ToastTone
  /** A verb in front of the title, colored by side: "Bought". */
  lead?: string
  /** "0.1753 NVDA", or a whole sentence for anything that isn't a fill. */
  title: string
  /** The dim second line: price, proceeds or the reason. */
  detail?: string
  /** Money on the right of the first line. */
  amount?: string
  /** 'up' or 'down' to color the amount. */
  amountTone?: string
  at: number
  /** A toast with the same key replaces the last one, so a repeating error never piles up. */
  key?: string
}

export type ToastInput = Omit<Toast, 'id' | 'at'>

const MAX = 3
const LIFE_MS: Record<ToastTone, number> = { buy: 5000, sell: 5000, short: 5000, cover: 5000, success: 5000, info: 5000, error: 9000 }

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

const VERB: Record<OrderFill['side'], string> = { buy: 'Bought', sell: 'Sold', short: 'Shorted', cover: 'Covered' }

/** Turns a filled order into a one-glance confirmation. */
export function fillToast(fill: OrderFill, venue: Venue): ToastInput {
  const at = `at ${formatPrice(fill.price, venue)}`
  const base = { tone: fill.side, lead: VERB[fill.side], title: `${formatQty(fill.qty)} ${fill.label}` }
  if (fill.side === 'buy' || fill.side === 'short') return { ...base, detail: at, amount: formatUsd(fill.notional) }
  return {
    ...base,
    detail: `${at} · ${formatUsd(fill.notional)} to Cash`,
    amount: formatUsd(fill.realized, true),
    amountTone: pnlClass(fill.realized),
  }
}

const LEAD_TONE: Record<ToastTone, string | undefined> = {
  buy: 'up',
  cover: 'up',
  sell: 'down',
  short: 'down',
  error: 'down',
  success: undefined,
  info: undefined,
}

/** Newest nearest the corner. Hovering the stack holds every toast where it is. */
export function ToastStack({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: string) => void }) {
  const [held, setHeld] = useState(false)
  return (
    <ol
      className="toasts"
      aria-label="Notifications"
      aria-live="polite"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHeld(false)
      }}
    >
      {toasts.map((toast) => (
        <ToastRow key={toast.id} toast={toast} held={held} onDismiss={onDismiss} />
      ))}
    </ol>
  )
}

function ToastRow({ toast, held, onDismiss }: { toast: Toast; held: boolean; onDismiss: (id: string) => void }) {
  const left = useRef(LIFE_MS[toast.tone])
  useEffect(() => {
    if (held) return
    const started = Date.now()
    const timer = window.setTimeout(() => onDismiss(toast.id), Math.max(left.current, 0))
    return () => {
      window.clearTimeout(timer)
      left.current -= Date.now() - started
    }
  }, [held, toast.id, onDismiss])

  const tone = LEAD_TONE[toast.tone]
  return (
    <li className={`toast${toast.tone === 'error' ? ' toast-error' : ''}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
      <p className="toast-title">
        {toast.lead ? <b className={tone}>{toast.lead} </b> : null}
        <span className={!toast.lead && toast.tone === 'error' ? 'down' : undefined}>{toast.title}</span>
      </p>
      {toast.amount ? <span className={`toast-amount${toast.amountTone ? ` ${toast.amountTone}` : ''}`}>{toast.amount}</span> : null}
      <p className="toast-detail">{toast.detail}</p>
      <time dateTime={new Date(toast.at).toISOString()}>{clock(toast.at)}</time>
      <button type="button" className="toast-x" aria-label="Dismiss" onClick={() => onDismiss(toast.id)}>
        ×
      </button>
    </li>
  )
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
}
