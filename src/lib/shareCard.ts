// Share cards: PNG images of a position or a chart, drawn on a canvas so people can post them.
import { isShort, marketValue, openPnl, openReturn } from './account'
import { formatPct, formatPrice, formatUsd } from './format'
import type { Candle, Interval, Position, Venue } from '../types'

export type PositionCard = {
  kind: 'position'
  handle: string
  title: string
  pnl: number
  size: number
  /** Percent return on what was put in, or null when there is no entry price. */
  returnPct: number | null
  short: boolean
}

export type ChartCard = {
  kind: 'chart'
  title: string
  candles: Candle[]
  /** The last close, formatted for its market. */
  price: string
  /** Move from the first candle's open to the last close: what the picture shows. */
  changePct: number
  interval: Interval | null
}

export type ShareCard = PositionCard | ChartCard

/** Cards are laid out in these units and drawn at SCALE times the size. */
export const CARD_SIZE: Record<ShareCard['kind'], { width: number; height: number }> = {
  chart: { width: 540, height: 540 },
  position: { width: 720, height: 540 },
}
export const SCALE = 2

const SANS = '"Geist Variable", Geist, -apple-system, "Segoe UI", Helvetica, Arial, sans-serif'
const MONO = '"Geist Mono Variable", "Geist Mono", ui-monospace, Menlo, monospace'
const BG = '#111111'
const INK = '#ffffff'
const GAIN = '#4ef55b'
const LOSS = '#ff4d5e'

/** The position card for a holding at a price, or null with no price to mark it at. */
export function positionCard(position: Position, price: number | undefined): PositionCard | null {
  if (!price || !(price > 0)) return null
  return {
    kind: 'position',
    handle: position.person.screenName,
    title: cardTitle(position.label, position.name),
    pnl: openPnl(position, price),
    size: marketValue(position, price),
    returnPct: position.avgPrice > 0 ? openReturn(position, price) : null,
    short: isShort(position),
  }
}

export function chartCard(
  label: string,
  name: string,
  candles: Candle[],
  venue: Venue,
  interval: Interval | null = null,
): ChartCard | null {
  if (candles.length < 2) return null
  const first = candles[0]!.open
  const last = candles.at(-1)!.close
  return {
    kind: 'chart',
    title: cardTitle(label, name),
    candles: candles.slice(),
    price: formatPrice(last, venue),
    changePct: first > 0 ? ((last - first) / first) * 100 : 0,
    interval,
  }
}

/** "ANT - Anthropic PBC": the ticker, then the company without the share-class tail. */
export function cardTitle(label: string, name: string): string {
  const company = name
    .replace(/\s+class\s+[a-z0-9]+\s+(common|ordinary)\s+(stock|shares)$/i, '')
    .replace(/\s+(common|preferred)\s+stock$/i, '')
    .replace(/\s+ordinary\s+shares$/i, '')
    .replace(/,/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!company || company.toLowerCase() === label.toLowerCase()) return label
  return `${label} - ${company}`
}

export function pnlText(card: PositionCard): string {
  return formatUsd(card.pnl, true)
}

export function statsText(card: PositionCard): string {
  const parts = [`Size: ${formatUsd(card.size)}`]
  if (card.returnPct !== null) parts.push(`PNL ${formatPct(card.returnPct)}`)
  return parts.join(' | ')
}

export function pnlColor(pnl: number): string {
  if (pnl > 0.004) return GAIN
  if (pnl < -0.004) return LOSS
  return INK
}

export function cardFileName(card: ShareCard): string {
  const ticker = card.title.split(' - ')[0] ?? 'card'
  const slug = ticker.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'card'
  return `nqfx-${slug}-${card.kind}.png`
}

export type CandleBar = { x: number; width: number; wickTop: number; wickBottom: number; top: number; bottom: number; up: boolean }

/** Places candles in a box: newest on the right, high and low touching the top and bottom. */
export function layoutCandles(candles: Candle[], box: { x: number; y: number; width: number; height: number }, most = 240): CandleBar[] {
  const rows = candles.filter((c) => [c.open, c.high, c.low, c.close].every(Number.isFinite)).slice(-most)
  if (rows.length === 0) return []
  let low = Math.min(...rows.map((c) => c.low))
  let high = Math.max(...rows.map((c) => c.high))
  if (high - low < Math.abs(high) * 1e-9 || high === low) {
    const pad = Math.abs(high) * 0.01 || 1
    low -= pad
    high += pad
  }
  const step = box.width / rows.length
  const width = Math.max(0.6, Math.min(step * 0.62, 9))
  const y = (price: number) => box.y + ((high - price) / (high - low)) * box.height
  return rows.map((c, index) => {
    const top = y(Math.max(c.open, c.close))
    const bottom = Math.max(y(Math.min(c.open, c.close)), top + 0.6)
    return { x: box.x + step * (index + 0.5), width, wickTop: y(c.high), wickBottom: y(c.low), top, bottom, up: c.close >= c.open }
  })
}

/** The 2D calls the cards use; a real CanvasRenderingContext2D satisfies it. */
type Pen = Pick<
  CanvasRenderingContext2D,
  | 'fillStyle'
  | 'strokeStyle'
  | 'lineWidth'
  | 'font'
  | 'textAlign'
  | 'textBaseline'
  | 'fillRect'
  | 'fillText'
  | 'measureText'
  | 'beginPath'
  | 'moveTo'
  | 'lineTo'
  | 'stroke'
  | 'fill'
  | 'save'
  | 'restore'
  | 'clip'
  | 'roundRect'
  | 'setLineDash'
> & { letterSpacing?: string }

export function drawCard(pen: Pen, card: ShareCard): void {
  if (card.kind === 'chart') drawChart(pen, card)
  else drawPosition(pen, card)
}

function drawChart(pen: Pen, card: ChartCard): void {
  const { width, height } = CARD_SIZE.chart
  pen.fillStyle = BG
  pen.fillRect(0, 0, width, height)

  pen.fillStyle = INK
  pen.textAlign = 'center'
  pen.textBaseline = 'middle'
  pen.font = `400 26px ${SANS}`
  pen.fillText(fit(pen, card.title, 460), width / 2, 44)

  // Price, move over the window and candle size, centered as one line in three colors.
  const parts: [string, string][] = [
    [card.price, INK],
    [`  ${formatPct(card.changePct)}`, pnlColor(card.changePct)],
    [card.interval ? `  ·  ${card.interval}` : '', '#6f6f6f'],
  ]
  pen.font = `500 15px ${MONO}`
  pen.textAlign = 'left'
  let cursor = width / 2 - parts.reduce((sum, [text]) => sum + pen.measureText(text).width, 0) / 2
  for (const [text, color] of parts) {
    pen.fillStyle = color
    pen.fillText(text, cursor, 76)
    cursor += pen.measureText(text).width
  }

  const panel = { x: 70, y: 100, width: 400, height: 384 }
  pen.save()
  pen.beginPath()
  pen.roundRect(panel.x, panel.y, panel.width, panel.height, 28)
  pen.fillStyle = '#000000'
  pen.fill()
  pen.clip()

  pen.strokeStyle = '#1d1d1d'
  pen.lineWidth = 0.75
  pen.beginPath()
  for (let row = 1; row < 9; row++) {
    const y = Math.round(panel.y + (panel.height * row) / 9) + 0.5
    pen.moveTo(panel.x, y)
    pen.lineTo(panel.x + panel.width, y)
  }
  for (let col = 1; col < 4; col++) {
    const x = Math.round(panel.x + (panel.width * col) / 4) + 0.5
    pen.moveTo(x, panel.y)
    pen.lineTo(x, panel.y + panel.height)
  }
  pen.stroke()

  // Room on the right for the last-price tag, like a live chart's axis.
  pen.font = `600 11px ${MONO}`
  const tagWidth = Math.ceil(pen.measureText(card.price).width) + 14
  const tagX = panel.x + panel.width - 10 - tagWidth
  const bars = layoutCandles(card.candles, { x: panel.x + 4, y: panel.y + 44, width: tagX - 14 - (panel.x + 4), height: panel.height - 84 })
  for (const up of [false, true]) {
    const color = up ? '#ececec' : '#7f7f7f'
    pen.strokeStyle = color
    pen.fillStyle = color
    pen.lineWidth = 0.8
    pen.beginPath()
    for (const bar of bars) {
      if (bar.up !== up) continue
      pen.moveTo(bar.x, bar.wickTop)
      pen.lineTo(bar.x, bar.wickBottom)
    }
    pen.stroke()
    for (const bar of bars) {
      if (bar.up !== up) continue
      pen.fillRect(bar.x - bar.width / 2, bar.top, bar.width, bar.bottom - bar.top)
    }
  }

  const lastBar = bars.at(-1)
  if (lastBar) {
    const lastY = lastBar.up ? lastBar.top : lastBar.bottom
    pen.strokeStyle = 'rgb(255 255 255 / 0.4)'
    pen.lineWidth = 0.75
    pen.setLineDash([2, 3])
    pen.beginPath()
    pen.moveTo(panel.x, Math.round(lastY) + 0.5)
    pen.lineTo(tagX, Math.round(lastY) + 0.5)
    pen.stroke()
    pen.setLineDash([])
    const tagY = Math.min(Math.max(lastY - 10, panel.y + 12), panel.y + panel.height - 32)
    pen.beginPath()
    pen.roundRect(tagX, tagY, tagWidth, 20, 5)
    pen.fillStyle = INK
    pen.fill()
    pen.fillStyle = '#000000'
    pen.textAlign = 'center'
    pen.textBaseline = 'middle'
    pen.font = `600 11px ${MONO}`
    pen.fillText(card.price, tagX + tagWidth / 2, tagY + 10.5)
  }
  pen.restore()

  pen.fillStyle = '#e6e6e6'
  pen.textAlign = 'center'
  pen.font = `400 13px ${SANS}`
  pen.fillText('Nasdaq for Xitter', width / 2, 516)
}

function drawPosition(pen: Pen, card: PositionCard): void {
  const { width, height } = CARD_SIZE.position
  const left = 46
  pen.fillStyle = BG
  pen.fillRect(0, 0, width, height)

  pen.textAlign = 'left'
  pen.textBaseline = 'alphabetic'
  pen.fillStyle = INK
  pen.font = `400 20px ${SANS}`
  pen.fillText(fit(pen, `@${card.handle}${card.short ? ' · Short' : ''}`, width - left * 2), left, 58)
  pen.font = `400 28px ${SANS}`
  pen.fillText(fit(pen, card.title, width - left * 2), left, 95)

  // The number is the card: as big as fits, tight like a display face.
  const pnl = pnlText(card)
  let size = 128
  pen.letterSpacing = '-3px'
  pen.font = `700 ${size}px ${SANS}`
  while (size > 48 && pen.measureText(pnl).width > width - left * 2) {
    size -= 4
    pen.font = `700 ${size}px ${SANS}`
  }
  pen.fillStyle = pnlColor(card.pnl)
  pen.fillText(pnl, left - 3, 300)
  pen.letterSpacing = '0px'

  pen.fillStyle = INK
  pen.font = `700 26px ${SANS}`
  pen.fillText(fit(pen, statsText(card), width - left * 2), left, 354)

  pen.beginPath()
  pen.roundRect(654, 471, 54, 54, 11)
  pen.fillStyle = INK
  pen.fill()
}

/** Cuts text with an ellipsis so it fits the width in the pen's current font. */
function fit(pen: Pen, text: string, max: number): string {
  if (pen.measureText(text).width <= max) return text
  let cut = text
  while (cut.length > 1 && pen.measureText(`${cut}…`).width > max) cut = cut.slice(0, -1)
  return `${cut.trimEnd()}…`
}

/** Draws the card on a fresh canvas once the fonts are in, and returns it as a PNG. */
export async function renderCard(card: ShareCard): Promise<Blob> {
  const { width, height } = CARD_SIZE[card.kind]
  if (typeof document !== 'undefined' && document.fonts) {
    await Promise.all([document.fonts.load(`400 26px ${SANS}`), document.fonts.load(`700 128px ${SANS}`), document.fonts.load(`500 15px ${MONO}`)]).catch(() => undefined)
  }
  const canvas = document.createElement('canvas')
  canvas.width = width * SCALE
  canvas.height = height * SCALE
  const pen = canvas.getContext('2d')
  if (!pen) throw new Error('This browser cannot draw images.')
  pen.scale(SCALE, SCALE)
  drawCard(pen, card)
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not make the image.'))), 'image/png')
  })
}
