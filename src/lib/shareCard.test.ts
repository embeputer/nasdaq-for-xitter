import { describe, expect, it } from 'vitest'
import { cardFileName, cardTitle, chartCard, drawCard, layoutCandles, pnlColor, positionCard, statsText } from './shareCard'
import type { Position } from '../types'

const ant: Position = {
  id: 'pos:stock:ANT:embie',
  venue: 'stock',
  symbol: 'ANT',
  name: 'Anthropic, PBC Class A Common Stock',
  label: 'ANT',
  person: { id: '1', screenName: 'embie', name: 'embie', avatarUrl: null },
  qty: 2,
  avgPrice: 7,
  openedAt: 1,
}

describe('share card text', () => {
  it('titles a card with the ticker and the company', () => {
    expect(cardTitle('ANT', ant.name)).toBe('ANT - Anthropic PBC')
    expect(cardTitle('NVDA', 'NVIDIA Corporation Common Stock')).toBe('NVDA - NVIDIA Corporation')
    expect(cardTitle('BTC', 'Bitcoin')).toBe('BTC - Bitcoin')
    expect(cardTitle('XYZ', 'xyz')).toBe('XYZ')
  })

  it('reads P&L, size and return off the position at a price', () => {
    const card = positionCard(ant, 10.065)
    expect(card).toMatchObject({ kind: 'position', handle: 'embie', title: 'ANT - Anthropic PBC', short: false })
    expect(card?.pnl).toBeCloseTo(6.13)
    expect(statsText(card!)).toBe('Size: $20.13 | PNL +43.79%')
    expect(pnlColor(card!.pnl)).toBe('#4ef55b')
  })

  it('marks a short and values it like one', () => {
    const card = positionCard({ ...ant, side: 'short' }, 8)
    expect(card?.short).toBe(true)
    expect(card?.pnl).toBeCloseTo(-2)
    expect(card?.size).toBeCloseTo(12)
    expect(pnlColor(card!.pnl)).toBe('#ff4d5e')
  })

  it('needs a price for a position and two candles for a chart', () => {
    expect(positionCard(ant, undefined)).toBeNull()
    expect(positionCard(ant, 0)).toBeNull()
    expect(chartCard('ANT', ant.name, [{ time: 1, open: 1, high: 1, low: 1, close: 1 }], 'stock')).toBeNull()
  })

  it('reads the last price and the move over the window off the candles', () => {
    const card = chartCard(
      'ANT',
      ant.name,
      [
        { time: 1, open: 100, high: 101, low: 99, close: 100.5 },
        { time: 2, open: 100.5, high: 111, low: 100, close: 110 },
      ],
      'stock',
      '5m',
    )
    expect(card).toMatchObject({ title: 'ANT - Anthropic PBC', price: '110.00', interval: '5m' })
    expect(card?.changePct).toBeCloseTo(10)
  })

  it('names the file after the ticker and the card', () => {
    expect(cardFileName(positionCard(ant, 10)!)).toBe('nqfx-ant-position.png')
  })
})

describe('layoutCandles', () => {
  const box = { x: 0, y: 0, width: 100, height: 50 }

  it('fits the high to the top and the low to the bottom, newest on the right', () => {
    const bars = layoutCandles(
      [
        { time: 1, open: 10, high: 12, low: 9, close: 11 },
        { time: 2, open: 11, high: 14, low: 8, close: 9 },
      ],
      box,
    )
    expect(bars).toHaveLength(2)
    expect(bars[0]!.x).toBeLessThan(bars[1]!.x)
    expect(bars[1]!.wickTop).toBe(0)
    expect(bars[1]!.wickBottom).toBe(50)
    expect(bars[0]!.up).toBe(true)
    expect(bars[1]!.up).toBe(false)
  })

  it('keeps the newest candles and survives a flat market', () => {
    const flat = Array.from({ length: 300 }, (_, time) => ({ time, open: 5, high: 5, low: 5, close: 5 }))
    const bars = layoutCandles(flat, box)
    expect(bars).toHaveLength(240)
    for (const bar of bars) expect(Number.isFinite(bar.top) && bar.bottom > bar.top).toBe(true)
  })
})

describe('drawCard', () => {
  it('draws both cards on a 2D context without throwing', () => {
    const calls: string[] = []
    const pen = new Proxy(
      { measureText: (text: string) => ({ width: text.length * 10 }) },
      {
        get(target, key) {
          if (key in target) return target[key as keyof typeof target]
          return (...args: unknown[]) => calls.push(`${String(key)}(${args.length})`)
        },
        set() {
          return true
        },
      },
    ) as unknown as Parameters<typeof drawCard>[0]
    drawCard(pen, positionCard(ant, 10.065)!)
    drawCard(pen, chartCard('ANT', ant.name, [
      { time: 1, open: 1, high: 2, low: 0.5, close: 1.5 },
      { time: 2, open: 1.5, high: 1.8, low: 1, close: 1.2 },
    ], 'stock')!)
    expect(calls.filter((call) => call.startsWith('fillText')).length).toBeGreaterThanOrEqual(6)
  })
})
