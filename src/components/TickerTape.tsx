import { formatPct, formatPrice, pnlClass } from '../lib/format'
import type { Position, Quote } from '../types'

type TapeItem = { id: string; position: Position; quote: Quote }

/** One entry per instrument on the book that has a price, in book order. */
export function tapeItems(positions: Position[], quotes: Record<string, Quote>): TapeItem[] {
  const seen = new Set<string>()
  const items: TapeItem[] = []
  for (const position of positions) {
    const id = `${position.venue}:${position.symbol}`
    if (seen.has(id)) continue
    seen.add(id)
    const quote = quotes[id]
    if (quote) items.push({ id, position, quote })
  }
  return items
}

export function TickerTape({
  positions,
  quotes,
  onSelect,
}: {
  positions: Position[]
  quotes: Record<string, Quote>
  onSelect: (position: Position) => void
}) {
  const items = tapeItems(positions, quotes)
  if (items.length === 0) return <div className="tape tape-empty" aria-hidden="true" />
  // The strip is rendered twice so the scroll loops without a gap; the copy is hidden from assistive tech.
  const strip = (copy: boolean) => (
    <ul className="tape-strip" aria-hidden={copy || undefined}>
      {items.map((item) => (
        <li key={item.id}>
          <button type="button" tabIndex={copy ? -1 : undefined} onClick={() => onSelect(item.position)}>
            <strong>{item.position.label}</strong>
            <span>{formatPrice(item.quote.price, item.position.venue)}</span>
            <em className={pnlClass(item.quote.changePct)}>{formatPct(item.quote.changePct)}</em>
          </button>
        </li>
      ))}
    </ul>
  )
  return (
    <div className="tape" aria-label="Prices on the book">
      <div className="tape-track" style={{ animationDuration: `${Math.max(20, items.length * 6)}s` }}>
        {strip(false)}
        {strip(true)}
      </div>
    </div>
  )
}
