import { createHash } from 'node:crypto'
import { positionDetail, samePerson, sliceValue, type Position } from './book.ts'
import { coverClose, deskKey } from './padding.ts'
import type { PaymentRow } from './store.ts'

export type PayTransfer = {
  desk: string
  cents: number
  note: string
  key: string
}

// Frozen before the first send. A retry pays this plan again: Xitter keeps the
// first payment for a repeated idempotency key and does not apply a new amount.
export type PayPlan = {
  qty: number
  price: number
  cents: number
  transfers: PayTransfer[]
  reserves: { desk: string; cents: number }[]
  credit: { desk: string; cents: number }[]
}

export type CloseError = { ok: false; status: number; error: string; message: string }

const KEY = /^[\w-]{8,64}$/
const TAIL = ' - paid out by Nasdaq for Xitter'

export function payoutCents(qty: number, price: number): number | null {
  if (!Number.isFinite(qty) || !Number.isFinite(price) || qty <= 0 || price <= 0) return null
  const cents = Math.round(qty * price * 100)
  if (!Number.isSafeInteger(cents) || cents < 1) return null
  return cents
}

export function closeNote(label: string): string {
  const clean = label.replace(/\s+/g, ' ').trim() || 'a position'
  const room = 140 - TAIL.length
  const head = [...`Closed ${clean}`].slice(0, Math.max(0, room)).join('')
  return `${head}${TAIL}`
}

// The cents and the chunk index are part of the key. The same close retries
// with the same key; a different amount is a different payment.
export function closeKey(positionId: string, openedAt: number, desk: string, cents: number, part: number): string {
  const digest = createHash('sha256').update(`${positionId}\n${openedAt}\n${desk}\n${cents}\n${part}`).digest('hex').slice(0, 40)
  return `close-${digest}`
}

/** A whole position's value in cents at a price: a short is worth its collateral plus its gain, never below zero. */
export function valueCents(position: Position, price: number): number | null {
  if (!Number.isFinite(position.qty) || !Number.isFinite(price) || position.qty <= 0 || price <= 0) return null
  const cents = Math.round(sliceValue(position, position.qty, price) * 100)
  if (!Number.isSafeInteger(cents) || cents < 1) return null
  return cents
}

export function payoutMarker(position: Position): string {
  return `payout:${position.id}:${position.openedAt}`
}

export function planPayout(input: {
  position: Position
  price: number
  payments: PaymentRow[]
  padding: Record<string, number>
  balances: Record<string, number> | null
  desks: { screenName: string; canSend: boolean; maxCents: number }[]
}): { ok: true; plan: PayPlan } | CloseError {
  const cents = valueCents(input.position, input.price)
  if (cents === null) {
    return { ok: false, status: 400, error: 'too_small', message: "This position is worth less than 1¢, so it can't be paid out." }
  }
  const paid: PaymentRow[] = []
  const labels = new Map<string, string>()
  const detail = positionDetail(input.position)
  for (const row of input.payments) {
    if (row.status !== 'filled' || row.detail !== detail) continue
    if (!samePerson(row.senderScreen, input.position.person.screenName)) continue
    if (!Number.isSafeInteger(row.amountCents) || row.amountCents < 1) continue
    const key = deskKey(row.desk)
    if (!key) continue
    paid.push(row)
    if (!labels.has(key)) labels.set(key, row.desk.trim().replace(/^@/, ''))
  }
  if (paid.length === 0) {
    return {
      ok: false,
      status: 409,
      error: 'no_desk',
      message: "No Equicoins were paid in for this position, so it can't be closed for cash.",
    }
  }
  const covered = coverClose({
    cents,
    payments: paid.map((row) => ({ desk: row.desk, amountCents: row.amountCents, updatedAt: row.updatedAt, id: row.id })),
    padding: input.padding,
    balances: input.balances,
    sendable: new Set(input.desks.filter((desk) => desk.canSend).map((desk) => deskKey(desk.screenName))),
  })
  if (covered === 'no_account') {
    const label = input.desks.find((desk) => !desk.canSend)?.screenName || paid[0]?.desk || 'nasdaq'
    return {
      ok: false,
      status: 502,
      error: 'no_account',
      message: `@${label.replace(/^@/, '')} can't send Equicoins right now. The position is still open.`,
    }
  }
  if (covered === 'short') {
    return {
      ok: false,
      status: 409,
      error: 'short_fund',
      message: "The padding fund can't cover this close. The position is still open.",
    }
  }
  const note = closeNote(input.position.label)
  const transfers: PayTransfer[] = []
  for (const share of covered.shares) {
    const desk = input.desks.find((item) => deskKey(item.screenName) === share.desk)
    const label = desk?.screenName || labels.get(share.desk) || share.desk
    if (!desk?.canSend) {
      return {
        ok: false,
        status: 502,
        error: 'no_account',
        message: `@${label} can't send Equicoins right now. The position is still open.`,
      }
    }
    if (!Number.isSafeInteger(desk.maxCents) || desk.maxCents < 1) {
      return {
        ok: false,
        status: 502,
        error: 'payout_failed',
        message: `Couldn't see how much @${label} can send. The position is still open.`,
      }
    }
    const parts = chunk(share.cents, desk.maxCents)
    if (!parts) {
      return {
        ok: false,
        status: 409,
        error: 'too_large',
        message: "This position is too large to pay out in one close. The position is still open.",
      }
    }
    parts.forEach((part, index) => {
      transfers.push({
        desk: share.desk,
        cents: part,
        note,
        key: closeKey(input.position.id, input.position.openedAt, share.desk, part, index),
      })
    })
  }
  return { ok: true, plan: { qty: input.position.qty, price: input.price, cents, transfers, reserves: covered.reserves, credit: covered.credit } }
}

export function readPayout(raw: string | null): PayPlan | 'bad' | null {
  if (!raw) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return 'bad'
  }
  if (!parsed || typeof parsed !== 'object') return 'bad'
  const record = parsed as Record<string, unknown>
  const { qty, price, cents } = record
  if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0) return 'bad'
  if (typeof price !== 'number' || !(price > 0) || !Number.isFinite(price)) return 'bad'
  if (typeof cents !== 'number' || !Number.isSafeInteger(cents) || cents < 1) return 'bad'
  if (!Array.isArray(record.transfers) || record.transfers.length === 0 || record.transfers.length > 100) return 'bad'
  const transfers: PayTransfer[] = []
  let sum = 0
  for (const item of record.transfers) {
    if (!item || typeof item !== 'object') return 'bad'
    const row = item as Record<string, unknown>
    if (typeof row.desk !== 'string' || !deskKey(row.desk)) return 'bad'
    if (typeof row.cents !== 'number' || !Number.isSafeInteger(row.cents) || row.cents < 1) return 'bad'
    if (typeof row.note !== 'string' || [...row.note].length === 0 || [...row.note].length > 140) return 'bad'
    if (typeof row.key !== 'string' || !KEY.test(row.key)) return 'bad'
    sum += row.cents
    transfers.push({ desk: row.desk, cents: row.cents, note: row.note, key: row.key })
  }
  if (sum !== cents) return 'bad'
  const reserves = readAdjust(record.reserves)
  const credit = readAdjust(record.credit)
  if (!reserves || !credit) return 'bad'
  return { qty, price, cents, transfers, reserves, credit }
}

function readAdjust(value: unknown): { desk: string; cents: number }[] | null {
  if (value == null) return []
  if (!Array.isArray(value)) return null
  const out: { desk: string; cents: number }[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') return null
    const row = item as Record<string, unknown>
    if (typeof row.desk !== 'string' || !deskKey(row.desk)) return null
    if (typeof row.cents !== 'number' || !Number.isSafeInteger(row.cents) || row.cents < 1) return null
    out.push({ desk: deskKey(row.desk), cents: row.cents })
  }
  return out
}

function chunk(total: number, max: number): number[] | null {
  const parts: number[] = []
  let left = total
  while (left > 0) {
    if (parts.length === 100) return null
    const next = Math.min(max, left)
    parts.push(next)
    left -= next
  }
  return parts
}


