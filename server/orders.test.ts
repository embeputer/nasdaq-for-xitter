import { describe, expect, it } from 'vitest'
import type { Person } from './book.ts'
import { REPLIES } from './commands.ts'
import { payoutMarker } from './payout.ts'
import { memoryStore, type PaymentRow } from './store.ts'
import type { AppOrder } from './tag.ts'

const person: Person = { id: 'u1', screenName: 'z1xus', name: 'z', avatarUrl: null }
const other: Person = { id: 'u2', screenName: 'ada', name: 'Ada', avatarUrl: null }
const nvda = { venue: 'stock' as const, symbol: 'NVDA', name: 'NVIDIA', label: 'NVDA' }

function vault(id: string, desk: string, amountCents: number, who: Person = person): PaymentRow {
  return {
    id,
    status: 'processing',
    amountCents,
    note: 'vault',
    desk,
    senderId: who.id,
    senderName: who.name,
    senderScreen: who.screenName,
    avatarUrl: null,
    detail: '',
    updatedAt: 1,
  }
}

type Listing = Extract<AppOrder, { side: 'buy' }>['listing']

function buy(id: string, cents: number, price: number | null = 10, listing: Listing = nvda, who = person): AppOrder {
  return { id, person: who, now: 5, side: 'buy', listing, cents, price }
}

function sell(id: string, positionId: string, price: number | null, who = person): AppOrder {
  return { id, person: who, now: 6, side: 'sell', positionId, price, desks: ['nasdaq', 'nyse'] }
}

async function ready() {
  const ledger = memoryStore()
  await ledger.acceptDisclaimer('z1xus')
  return ledger
}

describe('app orders', () => {
  it('buys with Cash spread across desks and records which desk paid', async () => {
    const ledger = await ready()
    await ledger.creditVault(vault('a', 'nasdaq', 1500), person)
    await ledger.creditVault(vault('b', 'nyse', 1000), person)
    const result = await ledger.placeOrder(buy('order-0001', 2000))
    expect(result).toEqual({ ok: true, side: 'buy', cents: 2000, message: 'Bought $20.00 of NVDA.', repeated: false })
    expect(await ledger.vaultCents('z1xus')).toBe(500)
    expect(await ledger.vaultDesk('z1xus', 'nasdaq')).toBe(0)
    expect(await ledger.vaultDesk('z1xus', 'nyse')).toBe(500)
    const [held] = await ledger.positions()
    expect(held?.qty).toBeCloseTo(2)
    expect(held?.person.screenName).toBe('z1xus')
    const paid = (await ledger.payments()).filter((row) => row.id.startsWith('app:'))
    expect(paid.map((row) => [row.desk, row.amountCents, row.detail]).sort()).toEqual([
      ['nasdaq', 1500, 'stock:NVDA'],
      ['nyse', 500, 'stock:NVDA'],
    ])
  })

  it('fills an order id once, even when it is sent again', async () => {
    const ledger = await ready()
    await ledger.creditVault(vault('a', 'nasdaq', 5000), person)
    await ledger.placeOrder(buy('order-0002', 2000))
    const again = await ledger.placeOrder(buy('order-0002', 2000))
    expect(again).toMatchObject({ ok: true, cents: 2000, repeated: true })
    expect(await ledger.vaultCents('z1xus')).toBe(3000)
    expect((await ledger.fills(10)).length).toBe(1)
  })

  it('refuses the same things a posted buy refuses', async () => {
    const ledger = memoryStore()
    await ledger.creditVault(vault('a', 'nasdaq', 5000), person)
    expect(await ledger.placeOrder(buy('order-1000', 2000))).toMatchObject({ ok: false, error: 'disclaimer', message: REPLIES.disclaimer })
    await ledger.acceptDisclaimer('z1xus')
    expect(await ledger.placeOrder(buy('order-1001', 9000))).toMatchObject({ ok: false, status: 409, error: 'poor' })
    expect(await ledger.placeOrder(buy('order-1002', 50))).toMatchObject({ ok: false, error: 'small' })
    expect(await ledger.placeOrder(buy('order-1003', 2000, null))).toMatchObject({ ok: false, error: 'no_price' })
    await ledger.moderate({ kind: 'restrict_market', target: 'stock:NVDA', active: true })
    expect(await ledger.placeOrder(buy('order-1004', 2000))).toMatchObject({ ok: false, error: 'restricted' })
    await ledger.moderate({ kind: 'restrict_market', target: 'stock:NVDA', active: false })
    await ledger.moderate({ kind: 'restrict_user', target: 'z1xus', active: true })
    expect(await ledger.placeOrder(buy('order-1005', 2000))).toMatchObject({ ok: false, error: 'restricted_user' })
    expect(await ledger.vaultCents('z1xus')).toBe(5000)
    expect(await ledger.positions()).toEqual([])
  })

  it('sells back into Cash and pays a gain out of padding', async () => {
    const ledger = await ready()
    await ledger.creditVault(vault('a', 'nasdaq', 2000), person)
    await ledger.setMeta('padding:nasdaq', '5000')
    await ledger.placeOrder(buy('order-2000', 2000))
    const [held] = await ledger.positions()
    const result = await ledger.placeOrder(sell('order-2001', held!.id, 15))
    expect(result).toEqual({ ok: true, side: 'sell', cents: 3000, message: 'Sold NVDA. $30.00 is in your Cash.', repeated: false })
    expect(await ledger.positions()).toEqual([])
    expect(await ledger.vaultCents('z1xus')).toBe(3000)
    expect(await ledger.paddingCents('nasdaq')).toBe(4000)
    expect((await ledger.fills(10))[0]?.side).toBe('sell')
    const again = await ledger.placeOrder(sell('order-2001', held!.id, 15))
    expect(again).toMatchObject({ ok: true, repeated: true, cents: 3000 })
    expect(await ledger.vaultCents('z1xus')).toBe(3000)
  })

  it('keeps the position when the gain cannot be covered, and lets only the holder sell', async () => {
    const ledger = await ready()
    await ledger.creditVault(vault('a', 'nasdaq', 2000), person)
    await ledger.placeOrder(buy('order-3000', 2000))
    await ledger.acceptDisclaimer('ada')
    const [held] = await ledger.positions()
    expect(await ledger.placeOrder(sell('order-3001', held!.id, 15))).toMatchObject({ ok: false, error: 'short' })
    expect(await ledger.placeOrder(sell('order-3002', held!.id, 15, other))).toMatchObject({ ok: false, error: 'forbidden' })
    expect(await ledger.placeOrder(sell('order-3003', held!.id, null))).toMatchObject({ ok: false, error: 'no_price' })
    await ledger.setMeta(payoutMarker(held!), '{}')
    expect(await ledger.placeOrder(sell('order-3004', held!.id, 5))).toMatchObject({ ok: false, error: 'payout_started' })
    expect(await ledger.positions()).toHaveLength(1)
    expect(await ledger.vaultCents('z1xus')).toBe(0)
  })

  it('buys and sells a xitStock on its curve', async () => {
    const ledger = await ready()
    await ledger.creditVault(vault('v', 'nasdaq', 10_000), person)
    await ledger.creditVault(vault('w', 'nyse', 10_000), person)
    const opened = await ledger.openLaunch({ person, symbol: 'YAMS', name: 'The Yams', liquidityCents: 10_000, investCents: 0, now: 1 })
    expect(opened.ok).toBe(true)
    const yams = { venue: 'launch' as const, symbol: 'YAMS', name: 'YAMS', label: 'xitYAMS' }
    expect(await ledger.placeOrder(buy('order-4000', 10_000, null, yams))).toMatchObject({ ok: false, error: 'restricted' })
    await ledger.moderate({ kind: 'approve_launch', target: 'YAMS', active: true })
    const bought = await ledger.placeOrder(buy('order-4001', 10_000, null, yams))
    expect(bought).toMatchObject({ ok: true, message: 'Bought $100.00 of xitYAMS.' })
    const [held] = await ledger.positions()
    expect(held?.name).toBe('The Yams')
    expect(held?.qty).toBeCloseTo(50)
    expect((await ledger.launchQuote('YAMS'))?.price).toBeCloseTo(4)
    expect(await ledger.vaultCents('z1xus')).toBe(0)
    const sold = await ledger.placeOrder(sell('order-4002', held!.id, null))
    expect(sold).toMatchObject({ ok: true, side: 'sell', cents: 10_000 })
    expect(await ledger.positions()).toEqual([])
    expect(await ledger.vaultCents('z1xus')).toBe(10_000)
    expect((await ledger.launchQuote('YAMS'))?.price).toBeCloseTo(1)
  })

  it('never replays an app order as a reply on Xitter', async () => {
    const ledger = await ready()
    await ledger.creditVault(vault('a', 'nasdaq', 2000), person)
    await ledger.placeOrder(buy('order-5000', 2000))
    expect(await ledger.openMentions()).toEqual([])
  })
})
