import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Blotter, fillWhen } from './Blotter.tsx'
import { tapeItems } from './TickerTape.tsx'
import type { Position, Quote } from '../types'

function position(id: string, screenName: string, symbol: string, qty: number): Position {
  return {
    id,
    venue: 'stock',
    symbol,
    name: symbol,
    label: symbol,
    person: { id, screenName, name: screenName, avatarUrl: null },
    qty,
    avgPrice: 10,
    openedAt: 1,
  }
}

function quote(symbol: string, price: number): Quote {
  return { id: `stock:${symbol}`, venue: 'stock', symbol, name: symbol, price, change: 0, changePct: 0, marketState: null, asOf: 1 }
}

describe('ticker tape', () => {
  it('lists each priced instrument once', () => {
    const items = tapeItems(
      [position('1', 'ada', 'SPY', 1), position('2', 'ember', 'SPY', 1), position('3', 'ada', 'NVDA', 1)],
      { 'stock:SPY': quote('SPY', 5) },
    )
    expect(items.map((item) => item.id)).toEqual(['stock:SPY'])
  })
})

describe('blotter', () => {
  it('sorts positions by value and shows P&L against the mark', () => {
    const html = renderToStaticMarkup(
      createElement(Blotter, {
        positions: [position('1', 'ada', 'SPY', 1), position('2', 'ember', 'NVDA', 3)],
        fills: [],
        quotes: { 'stock:SPY': quote('SPY', 12), 'stock:NVDA': quote('NVDA', 9) },
        selectedId: '2',
        onSelect: () => undefined,
      }),
    )
    expect(html.indexOf('>NVDA<')).toBeLessThan(html.indexOf('>SPY<'))
    expect(html).toContain('+$2.00 (+20.00%)')
    expect(html).toContain('−$3.00 (−10.00%)')
    expect(html).toContain('row-on')
  })

  it('shows only the clock for fills from today', () => {
    const now = new Date(2026, 11, 7, 15, 30).getTime()
    expect(fillWhen(new Date(2026, 11, 7, 9, 5).getTime(), now)).toBe('09:05')
    expect(fillWhen(new Date(2026, 11, 5, 9, 5).getTime(), now)).toBe('Dec 5 09:05')
  })
})
