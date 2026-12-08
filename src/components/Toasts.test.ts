import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ToastStack, fillToast } from './Toasts.tsx'

describe('fillToast', () => {
  it('reads a buy as verb, size and cost', () => {
    const toast = fillToast({ side: 'buy', label: 'NVDA', qty: 0.5, price: 150, notional: 75, realized: 0 }, 'stock')
    expect(toast).toMatchObject({ tone: 'buy', lead: 'Bought', title: '0.5 NVDA', detail: 'at 150.00', amount: '$75.00' })
    expect(toast.amountTone).toBeUndefined()
  })

  it('reads a short the same way, with the collateral as the amount', () => {
    const toast = fillToast({ side: 'short', label: 'NVDA', qty: 1, price: 100, notional: 100, realized: 0 }, 'stock')
    expect(toast).toMatchObject({ lead: 'Shorted', title: '1 NVDA', amount: '$100.00' })
  })

  it('leads a close with realized P&L, toned by sign, and puts the proceeds in the detail', () => {
    const sold = fillToast({ side: 'sell', label: 'NVDA', qty: 1, price: 90, notional: 90, realized: -10 }, 'stock')
    expect(sold).toMatchObject({ lead: 'Sold', detail: 'at 90.00 · $90.00 to Cash', amountTone: 'down' })
    expect(sold.amount).toContain('10.00')
    const covered = fillToast({ side: 'cover', label: 'NVDA', qty: 1, price: 90, notional: 110, realized: 10 }, 'stock')
    expect(covered).toMatchObject({ lead: 'Covered', amount: '+$10.00', amountTone: 'up' })
  })
})

describe('ToastStack', () => {
  it('announces errors as alerts and the rest politely, with the verb colored by side', () => {
    const html = renderToStaticMarkup(
      createElement(ToastStack, {
        toasts: [
          { id: 'a', tone: 'error', title: "Couldn't sell", detail: 'No price.', at: 0 },
          { id: 'b', tone: 'buy', lead: 'Bought', title: '1 NVDA', amount: '$100.00', detail: 'at 100.00', at: 0 },
        ],
        onDismiss: () => {},
      }),
    )
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('class="toast toast-error" role="alert"')
    expect(html).toContain('class="toast" role="status"')
    expect(html).toContain('<b class="up">Bought </b>')
    expect(html).toContain('$100.00')
  })
})
