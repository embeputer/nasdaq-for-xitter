import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Discover } from './Discover.tsx'
import { amountCents, OrderPanel } from './OrderPanel.tsx'
import type { Position } from '../types'

const mine: Position = {
  id: 'pos:stock:NVDA:ember',
  venue: 'stock',
  symbol: 'NVDA',
  name: 'NVIDIA',
  label: 'NVDA',
  person: { id: '1', screenName: 'ember', name: 'Ember', avatarUrl: null },
  qty: 2,
  avgPrice: 10,
  openedAt: 1,
}

const viewer = { screenName: 'Ember', name: 'Ember', avatarUrl: null, admin: false, moderator: false, compliant: true }
const onOrder = async () => ({ ok: true as const, side: 'buy' as const, cents: 0, message: '', fill: null })

describe('order panel', () => {
  it('reads dollar amounts as cents', () => {
    expect(amountCents('10')).toBe(1000)
    expect(amountCents('$1,250.5')).toBe(125050)
    expect(amountCents('0.99')).toBe(99)
    expect(amountCents('1.234')).toBeNaN()
    expect(amountCents('ten')).toBeNaN()
    expect(amountCents('')).toBeNaN()
  })

  it('opens on Buy with the viewer’s Cash', () => {
    const html = renderToStaticMarkup(
      createElement(OrderPanel, {
        instrument: { id: 'stock:NVDA', venue: 'stock', symbol: 'NVDA', label: 'NVDA' },
        quote: null,
        long: null,
        short: null,
        cashCents: 125050,
        onOrder,
      }),
    )
    expect(html).toContain('$1,250.50')
    expect(html).toContain('Buy NVDA')
    expect(html).toContain('aria-selected="true">Buy<')
  })

  it('shows the order panel in Discover only for a signed-in viewer', () => {
    const props = {
      positions: [mine],
      quotes: {},
      desks: ['nasdaq'],
      selected: mine,
      onSelect: () => undefined,
      candles: [],
      chartError: null,
      cashCents: 500,
      onOrder,
    }
    const signedIn = renderToStaticMarkup(createElement(Discover, { ...props, viewer }))
    expect(signedIn).toContain('order-tabs')
    expect(signedIn).toContain('Or post on Xitter')
    const signedOut = renderToStaticMarkup(createElement(Discover, { ...props, viewer: null }))
    expect(signedOut).not.toContain('order-tabs')
    expect(signedOut).toContain('Trade on Xitter')
  })
})
