import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ToastStack, fillToast } from './Toasts.tsx'

describe('fillToast', () => {
  it('describes a buy by size, price and cost', () => {
    const toast = fillToast({ side: 'buy', label: 'NVDA', qty: 0.5, price: 150, notional: 75, realized: 0 }, 'stock')
    expect(toast.tone).toBe('buy')
    expect(toast.title).toBe('Buy filled')
    expect(toast.headline).toContain('NVDA @ 150.00')
    expect(toast.symbol).toBe('NVDA')
    expect(toast.amount).toEqual({ label: 'Cost', value: '$75.00' })
    expect(toast.rows).toBeUndefined()
  })

  it('calls the short side collateral', () => {
    const toast = fillToast({ side: 'short', label: 'NVDA', qty: 1, price: 100, notional: 100, realized: 0 }, 'stock')
    expect(toast.title).toBe('Short opened')
    expect(toast.amount?.label).toBe('Collateral')
  })

  it('leads a close with realized P&L, toned by sign, and puts the proceeds under it', () => {
    const sold = fillToast({ side: 'sell', label: 'NVDA', qty: 1, price: 90, notional: 90, realized: -10 }, 'stock')
    expect(sold.amount).toEqual({ label: 'Realized', value: expect.stringContaining('10.00'), tone: 'down' })
    expect(sold.rows).toEqual([{ label: 'To Cash', value: '$90.00' }])
    const covered = fillToast({ side: 'cover', label: 'NVDA', qty: 1, price: 90, notional: 110, realized: 10 }, 'stock')
    expect(covered.title).toBe('Short covered')
    expect(covered.amount?.tone).toBe('up')
  })
})

describe('ToastStack', () => {
  it('announces errors as alerts and the rest politely', () => {
    const html = renderToStaticMarkup(
      createElement(ToastStack, {
        toasts: [
          { id: 'a', tone: 'error', title: 'Could not sell', body: 'No price.', at: 0 },
          { id: 'b', tone: 'buy', title: 'Buy filled', headline: '1 NVDA @ 100.00', at: 0 },
        ],
        onDismiss: () => {},
      }),
    )
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('class="toast toast-error" role="alert"')
    expect(html).toContain('class="toast toast-buy" role="status"')
    expect(html).toContain('1 NVDA @ 100.00')
  })
})
