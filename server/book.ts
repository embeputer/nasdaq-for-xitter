export type Venue = 'stock' | 'crypto' | 'perpetual' | 'launch'

export type Person = {
  id: string
  screenName: string
  name: string
  avatarUrl: string | null
}

export type Position = {
  id: string
  venue: Venue
  symbol: string
  name: string
  label: string
  person: Person
  qty: number
  avgPrice: number
  openedAt: number
  /** Absent on longs. A short is cash-secured: no leverage, and it can lose at most what was put in. */
  side?: 'short'
}

export type Fill = {
  id: string
  time: number
  venue: Venue
  symbol: string
  name: string
  label: string
  person: Person
  /** buy and sell move a long; short and cover move a short. */
  side: 'buy' | 'sell' | 'short' | 'cover'
  qty: number
  price: number
  notional: number
  realized: number
}

export type Order = {
  venue: Venue
  symbol: string
  name: string
  label: string
  person: Person
  amount: number
  price: number
  now?: number
}

export function positionId(venue: Venue, symbol: string, screenName: string, short = false): string {
  return `pos:${venue}:${symbol}:${screenName.toLowerCase()}${short ? ':short' : ''}`
}

export function isShort(position: { side?: string }): boolean {
  return position.side === 'short'
}

/** The payment detail that ties paid-in money to a position. Shorts keep their own, so a long and a short never share principal. */
export function detailFor(venue: Venue, symbol: string, short = false): string {
  return `${venue}:${symbol}${short ? ':short' : ''}`
}

export function positionDetail(position: Pick<Position, 'venue' | 'symbol' | 'side'>): string {
  return detailFor(position.venue, position.symbol, isShort(position))
}

/**
 * What a slice of a position is worth at a price, in dollars.
 * A long is qty × price. A short holds its collateral (qty × entry) plus qty × (entry − price), never below zero.
 */
export function sliceValue(position: Pick<Position, 'avgPrice' | 'side'>, qty: number, price: number): number {
  if (!(qty > 0) || !(price > 0)) return 0
  if (!isShort(position)) return qty * price
  return Math.max(0, qty * (2 * position.avgPrice - price))
}

export function slicePnl(position: Pick<Position, 'avgPrice' | 'side'>, qty: number, price: number): number {
  return sliceValue(position, qty, price) - qty * position.avgPrice
}

export function samePerson(a: string, b: string): boolean {
  return a.trim().replace(/^@/, '').toLowerCase() === b.trim().replace(/^@/, '').toLowerCase()
}

export function fileBuy(positions: Position[], order: Order & { short?: boolean }): { positions: Position[]; fill: Fill } {
  const amount = cents(order.amount)
  if (!(amount > 0)) throw new Error('Amount has to be more than zero.')
  if (!(order.price > 0)) throw new Error('No price yet.')
  const screenName = order.person.screenName.trim().replace(/^@/, '')
  if (!screenName) throw new Error('Choose a person.')
  const person = { ...order.person, screenName }
  const qty = amount / order.price
  const now = order.now ?? Date.now()
  const short = order.short === true
  const id = positionId(order.venue, order.symbol, screenName, short)
  const existing = positions.find((position) => position.id === id)
  const next = existing
    ? positions.map((position) => {
        if (position.id !== id) return position
        const nextQty = position.qty + qty
        return {
          ...position,
          qty: nextQty,
          avgPrice: (position.qty * position.avgPrice + qty * order.price) / nextQty,
          name: order.name,
          label: order.label,
          person,
        }
      })
    : [
        ...positions,
        {
          id,
          venue: order.venue,
          symbol: order.symbol,
          name: order.name,
          label: order.label,
          person,
          qty,
          avgPrice: order.price,
          openedAt: now,
          ...(short ? { side: 'short' as const } : {}),
        },
      ]
  const fill: Fill = {
    id: crypto.randomUUID(),
    time: now,
    venue: order.venue,
    symbol: order.symbol,
    name: order.name,
    label: order.label,
    person,
    side: short ? 'short' : 'buy',
    qty,
    price: order.price,
    notional: amount,
    realized: 0,
  }
  return { positions: next, fill }
}

/** Closes a position, or only `qty` of it. What is left keeps its entry price and open time. */
export function fileClose(
  positions: Position[],
  positionIdToClose: string,
  price: number,
  now = Date.now(),
  qty?: number,
): { positions: Position[]; fill: Fill } {
  const position = positions.find((item) => item.id === positionIdToClose)
  if (!position) throw new Error('That position is already closed.')
  if (!(price > 0)) throw new Error('No price yet.')
  const whole = qty === undefined || !(qty < position.qty)
  if (!whole && !(qty > 0)) throw new Error('Sell more than zero.')
  const sold = whole ? position.qty : qty
  const short = isShort(position)
  const notional = cents(sliceValue(position, sold, price))
  const fill: Fill = {
    id: crypto.randomUUID(),
    time: now,
    venue: position.venue,
    symbol: position.symbol,
    name: position.name,
    label: position.label,
    person: position.person,
    side: short ? 'cover' : 'sell',
    qty: sold,
    price,
    notional,
    realized: slicePnl(position, sold, price),
  }
  if (whole) return { positions: positions.filter((item) => item.id !== position.id), fill }
  return {
    positions: positions.map((item) => (item.id === position.id ? { ...item, qty: item.qty - sold } : item)),
    fill,
  }
}

function cents(value: number): number {
  return Math.round(value * 100) / 100
}
