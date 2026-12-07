import { createHash } from 'node:crypto'
import { fileBuy, fileClose, isShort, positionDetail, samePerson, sliceValue, type Fill, type Person, type Position } from './book.ts'
import { REPLIES, retrySkippedAmount, type Command } from './commands.ts'
import { planBuy, planSell, planSpend, quoteSell, type Launch } from './launch.ts'
import type { Venue } from './market.ts'
import { isLaunchDelisted, isLaunchPending, isMarketRestricted, isUserRestricted } from './moderation.ts'
import { isCompliant } from './compliance.ts'
import { coverClose, creditOnce, deskKey, takePadding } from './padding.ts'
import { payoutMarker } from './payout.ts'

export type Mention = {
  id: string
  desk: string
  status: 'skipped' | 'reply' | 'sending' | 'done'
  reply: string
  cents: number
  person: Person | null
  updatedAt: number
}

export type Score = { person: Person; cents: number }

export type Pay = {
  id: string
  status: string
  amountCents: number
  note: string
  desk: string
  senderId: string
  senderName: string
  senderScreen: string
  avatarUrl: string | null
  detail: string
  updatedAt: number
}

export type TradeDoc = {
  positions: Position[]
  fills: Fill[]
  payments: Record<string, Pay>
  vaults: Record<string, { person: Person; cents: number; desks: Record<string, number> }>
  launches: Record<string, Launch>
  mentions: Record<string, Mention>
  scores: Record<string, Score>
  meta: Record<string, string>
}

export type TagPost = { id: string; text: string; author: Person }

export type TagInput = {
  post: TagPost
  desk: string
  command: Command | null
  listing: { venue: Venue; symbol: string; name: string; label: string } | null
  price: number | null
  sendRoom: number | null
  restricted?: boolean
  restrictedStock?: boolean
  now: number
}

export type TagResult = { action: 'idle' | 'wait' } | { action: 'reply'; text: string } | { action: 'send'; cents: number; text: string }

const SCORES_READY = 'scores-ready'

export function decideTag(doc: TradeDoc, input: TagInput): TagResult {
  const current = doc.mentions[input.post.id]
  if (current?.status === 'done' || (current?.status === 'skipped' && !retrySkippedAmount(input.post.text, input.desk))) {
    return { action: 'idle' }
  }
  if (current?.status === 'reply') return { action: 'reply', text: current.reply }
  if (current?.status === 'sending') return { action: 'send', cents: current.cents, text: current.reply }
  if (!input.command) {
    remember(doc, input, 'skipped', '', 0)
    return { action: 'idle' }
  }
  if (input.command.kind === 'withdraw') return withdraw(doc, input, input.command.cents)
  if (!isCompliant(doc.meta, input.post.author.screenName)) return reply(doc, input, REPLIES.disclaimer, 0)
  if (input.restricted) return reply(doc, input, input.restrictedStock ? REPLIES.restrictedStock : REPLIES.restricted, 0)
  if (!input.listing || input.listing.venue === 'perpetual') return reply(doc, input, REPLIES.unresolved, 0)
  if (input.command.kind === 'sell') return sell(doc, input, input.listing)
  return buy(doc, input, input.listing, input.command.cents)
}

export function undoWithdraw(doc: TradeDoc, id: string, now: number): string {
  const mention = doc.mentions[id]
  if (!mention || mention.status !== 'sending' || !mention.person) return mention?.reply || REPLIES.short
  addVault(doc, mention.person, mention.desk, mention.cents)
  doc.mentions[id] = { ...mention, status: 'reply', reply: REPLIES.short, updatedAt: now }
  return REPLIES.short
}

export type CashTransfer = { desk: string; cents: number; id: string; parts: number[]; sent: number }

export type CashHold = { action: 'send'; transfers: CashTransfer[] } | { action: 'poor' | 'over' | 'short' | 'bad' }

export function cashMarker(screenName: string): string {
  return `cash-out:${screenName.trim().replace(/^@/, '').toLowerCase()}`
}

export function placeCash(
  doc: TradeDoc,
  person: Person,
  rooms: { desk: string; room: number; maxCents: number }[],
  cents: number,
  now: number,
): CashHold {
  const name = person.screenName.trim().replace(/^@/, '').toLowerCase()
  const key = cashMarker(name)
  const saved = readCash(doc.meta[key])
  if (saved === 'bad') return { action: 'bad' }
  if (saved) return { action: 'send', transfers: saved }
  if (!Number.isSafeInteger(cents) || cents < 100) return { action: 'poor' }
  const total = Object.values(doc.vaults).reduce(
    (sum, vault) => (vault.person.screenName.toLowerCase() === name ? sum + vault.cents : sum),
    0,
  )
  if (total < cents) return { action: 'over' }
  const piles = rooms
    .map((room) => ({
      desk: room.desk,
      available: Math.min(deskVault(doc, name, room.desk), Math.max(0, room.room)),
      maxCents: room.maxCents,
    }))
    .filter((pile) => pile.available >= 1)
    .sort((a, b) => b.available - a.available || a.desk.localeCompare(b.desk))
  if (piles.reduce((sum, pile) => sum + pile.available, 0) < cents) return { action: 'short' }
  const plans: { desk: string; cents: number; parts: number[] }[] = []
  let left = cents
  for (const pile of piles) {
    if (left < 1) break
    const take = Math.min(left, pile.available)
    plans.push({ desk: pile.desk, cents: take, parts: chunkCents(take, pile.maxCents) })
    left -= take
  }
  const transfers: CashTransfer[] = []
  const taken: { desk: string; cents: number }[] = []
  for (const [index, plan] of plans.entries()) {
    if (!takeVault(doc, person, plan.desk, plan.cents)) {
      for (const row of taken) addVault(doc, person, row.desk, row.cents)
      return { action: 'poor' }
    }
    taken.push({ desk: plan.desk, cents: plan.cents })
    transfers.push({
      desk: deskKey(plan.desk),
      cents: plan.cents,
      id: `c${createHash('sha256').update(`${name}:${plan.desk}:${now}:${index}`).digest('hex').slice(0, 20)}`,
      parts: plan.parts,
      sent: 0,
    })
  }
  doc.meta[key] = JSON.stringify(transfers)
  return { action: 'send', transfers }
}

export function noteCash(doc: TradeDoc, screenName: string, id: string): void {
  const key = cashMarker(screenName)
  const saved = readCash(doc.meta[key])
  if (!saved || saved === 'bad') return
  const row = saved.find((item) => item.id === id)
  if (!row || row.sent >= row.parts.length) return
  row.sent += 1
  const pending = saved.filter((item) => item.sent < item.parts.length)
  if (pending.length === 0) delete doc.meta[key]
  else doc.meta[key] = JSON.stringify(pending)
}

export function releaseCash(doc: TradeDoc, screenName: string): void {
  const name = screenName.trim().replace(/^@/, '').toLowerCase()
  const key = cashMarker(name)
  const saved = readCash(doc.meta[key])
  if (!saved || saved === 'bad') return
  const person = { id: '', screenName: name, name, avatarUrl: null }
  for (const row of saved) {
    if (row.sent === 0) addVault(doc, person, row.desk, row.cents)
  }
  const pending = saved.filter((row) => row.sent > 0 && row.sent < row.parts.length)
  if (pending.length === 0) delete doc.meta[key]
  else doc.meta[key] = JSON.stringify(pending)
}

function chunkCents(cents: number, max: number): number[] {
  const size = max > 0 ? max : 100_000
  const parts: number[] = []
  let left = cents
  while (left > 0) {
    const part = Math.min(left, size)
    parts.push(part)
    left -= part
  }
  return parts
}

function readCash(value: string | undefined): CashTransfer[] | null | 'bad' {
  if (!value) return null
  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed) || parsed.length === 0) return 'bad'
    const transfers: CashTransfer[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') return 'bad'
      const row = item as Record<string, unknown>
      const desk = typeof row.desk === 'string' ? row.desk : ''
      const id = typeof row.id === 'string' ? row.id : ''
      const cents = row.cents
      const sent = row.sent
      const parts = row.parts
      if (!desk || !id || typeof cents !== 'number' || !Number.isSafeInteger(cents) || cents < 1) return 'bad'
      if (typeof sent !== 'number' || !Number.isSafeInteger(sent) || sent < 0) return 'bad'
      if (!Array.isArray(parts) || parts.some((part) => typeof part !== 'number' || !Number.isSafeInteger(part) || part < 1)) return 'bad'
      if (parts.reduce((sum, part) => sum + part, 0) !== cents || sent > parts.length) return 'bad'
      transfers.push({ desk, cents, id, parts: parts as number[], sent })
    }
    return transfers
  } catch {
    return 'bad'
  }
}

export function ensureScores(doc: TradeDoc): void {
  if (doc.meta[SCORES_READY] === '1') return
  doc.scores = {}
  for (const fill of doc.fills) addScore(doc, fill)
  doc.meta[SCORES_READY] = '1'
}

export function addScore(doc: TradeDoc, fill: Fill): void {
  if (fill.side !== 'sell' && fill.side !== 'cover') return
  const cents = Math.round(fill.realized * 100)
  if (!Number.isSafeInteger(cents) || cents === 0) return
  const key = scoreKey(fill.person)
  const existing = doc.scores[key]
  doc.scores[key] = { person: existing?.person ?? fill.person, cents: (existing?.cents ?? 0) + cents }
}

function buy(doc: TradeDoc, input: TagInput, listing: NonNullable<TagInput['listing']>, cents: number): TagResult {
  const payId = `tag:${input.post.id}`
  if (doc.payments[payId]?.status === 'filled') return reply(doc, input, REPLIES.opened, cents)
  if (isUserRestricted(doc.meta, input.post.author.screenName)) return reply(doc, input, REPLIES.restrictedUser, 0)
  if (isMarketRestricted(doc.meta, listing.venue, listing.symbol)) {
    return reply(doc, input, listing.venue === 'crypto' ? REPLIES.restricted : REPLIES.restrictedStock, 0)
  }
  if (listing.venue === 'launch') {
    const launch = doc.launches[listing.symbol]
    if (!launch || isLaunchDelisted(doc.meta, listing.symbol) || isLaunchPending(doc.meta, listing.symbol)) return reply(doc, input, REPLIES.restrictedStock, 0)
    const planned = planBuy(launch, cents, input.now)
    if (!planned) return reply(doc, input, REPLIES.unresolved, 0)
    if (!takeVault(doc, input.post.author, input.desk, cents)) return reply(doc, input, REPLIES.poor, 0)
    const bought = fileBuy(doc.positions, {
      venue: 'launch',
      symbol: listing.symbol,
      name: launch.name,
      label: launch.label,
      person: cleanPerson(input.post.author),
      amount: cents / 100,
      price: planned.fillPrice,
      now: input.now,
    })
    doc.launches[listing.symbol] = planned.launch
    doc.positions = bought.positions
    keepFill(doc, bought.fill)
    savePay(doc, input, payId, cents, `launch:${listing.symbol}`)
    return reply(doc, input, REPLIES.opened, cents)
  }
  if (!(input.price && input.price > 0)) return { action: 'wait' }
  if (!takeVault(doc, input.post.author, input.desk, cents)) return reply(doc, input, REPLIES.poor, 0)
  const bought = fileBuy(doc.positions, {
    venue: listing.venue,
    symbol: listing.symbol,
    name: listing.name,
    label: listing.label,
    person: cleanPerson(input.post.author),
    amount: cents / 100,
    price: input.price,
    now: input.now,
  })
  doc.positions = bought.positions
  keepFill(doc, bought.fill)
  savePay(doc, input, payId, cents, `${listing.venue}:${listing.symbol}`)
  return reply(doc, input, REPLIES.opened, cents)
}

function sell(doc: TradeDoc, input: TagInput, listing: NonNullable<TagInput['listing']>): TagResult {
  const position = doc.positions.find(
    (item) =>
      item.venue === listing.venue &&
      item.symbol === listing.symbol &&
      !isShort(item) &&
      samePerson(item.person.screenName, input.post.author.screenName),
  )
  if (position?.venue === 'launch') return sellLaunch(doc, input, position)
  if (!(input.price && input.price > 0)) return { action: 'wait' }
  if (!position) return reply(doc, input, REPLIES.missing, 0)
  const cents = Math.round(position.qty * input.price * 100)
  if (!Number.isSafeInteger(cents) || cents < 1) return reply(doc, input, REPLIES.short, 0)
  const paid = principalPayments(doc, position)
  const padding = paddingOf(doc)
  const sendable = new Set<string>([deskKey(input.desk), ...paid.map((row) => deskKey(row.desk)), ...Object.keys(padding)])
  const plan = coverClose({
    cents,
    payments: paid.map((row) => ({ desk: row.desk, amountCents: row.amountCents, updatedAt: row.updatedAt, id: row.id })),
    padding,
    balances: null,
    sendable,
  })
  if (plan === 'short' || plan === 'no_account') return reply(doc, input, REPLIES.short, 0)
  if (!takePadding(doc.meta, plan.reserves)) return reply(doc, input, REPLIES.short, 0)
  creditOnce(doc.meta, `pad:tag:${input.post.id}`, plan.credit)
  addVault(doc, input.post.author, input.desk, cents)
  const closed = fileClose(doc.positions, position.id, input.price, input.now)
  doc.positions = closed.positions
  ensureScores(doc)
  keepFill(doc, closed.fill)
  addScore(doc, closed.fill)
  return reply(doc, input, REPLIES.closed, cents)
}

function sellLaunch(doc: TradeDoc, input: TagInput, position: Position): TagResult {
  const launch = doc.launches[position.symbol]
  const sale = launch ? quoteSell(launch, position.qty) : null
  if (!launch || !sale) return reply(doc, input, REPLIES.short, 0)
  const cents = sale.cents
  const paid = principalPayments(doc, position)
  const padding = paddingOf(doc)
  const sendable = new Set<string>([deskKey(input.desk), ...paid.map((row) => deskKey(row.desk)), ...Object.keys(padding)])
  const plan = coverClose({
    cents,
    payments: paid.map((row) => ({ desk: row.desk, amountCents: row.amountCents, updatedAt: row.updatedAt, id: row.id })),
    padding,
    balances: null,
    sendable,
  })
  if (plan === 'short' || plan === 'no_account') return reply(doc, input, REPLIES.short, 0)
  if (!takePadding(doc.meta, plan.reserves)) return reply(doc, input, REPLIES.short, 0)
  creditOnce(doc.meta, `pad:tag:${input.post.id}`, plan.credit)
  addVault(doc, input.post.author, input.desk, cents)
  const closed = fileClose(doc.positions, position.id, sale.fillPrice, input.now)
  doc.positions = closed.positions
  ensureScores(doc)
  keepFill(doc, closed.fill)
  addScore(doc, closed.fill)
  doc.launches[position.symbol] = planSell(launch, position.qty, cents, input.now)
  return reply(doc, input, REPLIES.closed, cents)
}

function withdraw(doc: TradeDoc, input: TagInput, cents: number): TagResult {
  const have = vaultHave(doc, input.post.author, input.desk)
  if (have < cents) return reply(doc, input, REPLIES.poor, 0)
  if (input.sendRoom === null || input.sendRoom < cents) return reply(doc, input, REPLIES.short, 0)
  if (!takeVault(doc, input.post.author, input.desk, cents)) return reply(doc, input, REPLIES.poor, 0)
  doc.mentions[input.post.id] = mention(input, 'sending', REPLIES.withdrawn, cents)
  return { action: 'send', cents, text: REPLIES.withdrawn }
}

function reply(doc: TradeDoc, input: TagInput, text: string, cents: number): TagResult {
  doc.mentions[input.post.id] = mention(input, 'reply', text, cents)
  return { action: 'reply', text }
}

function remember(doc: TradeDoc, input: TagInput, status: Mention['status'], text: string, cents: number) {
  if (doc.mentions[input.post.id]) return
  doc.mentions[input.post.id] = mention(input, status, text, cents)
}

function mention(input: TagInput, status: Mention['status'], text: string, cents: number): Mention {
  return {
    id: input.post.id,
    desk: deskKey(input.desk),
    status,
    reply: text,
    cents,
    person: input.post.author.screenName ? cleanPerson(input.post.author) : null,
    updatedAt: input.now,
  }
}

function savePay(doc: TradeDoc, input: TagInput, id: string, cents: number, detail: string) {
  const person = cleanPerson(input.post.author)
  doc.payments[id] = {
    id,
    status: 'filled',
    amountCents: cents,
    note: input.post.text.slice(0, 140),
    desk: deskKey(input.desk),
    senderId: person.id,
    senderName: person.name,
    senderScreen: person.screenName,
    avatarUrl: person.avatarUrl,
    detail,
    updatedAt: input.now,
  }
}

function keepFill(doc: TradeDoc, fill: Fill) {
  doc.fills = [fill, ...doc.fills.filter((item) => item.id !== fill.id)].slice(0, 400)
}

function principalPayments(doc: TradeDoc, position: Position): Pay[] {
  const detail = positionDetail(position)
  return Object.values(doc.payments).filter(
    (row) => row.status === 'filled' && row.detail === detail && samePerson(row.senderScreen, position.person.screenName),
  )
}

function paddingOf(doc: TradeDoc): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [key, value] of Object.entries(doc.meta)) {
    if (!key.startsWith('padding:') || key.startsWith('padding-ready:')) continue
    const cents = Number(value)
    if (Number.isSafeInteger(cents) && cents >= 0) out[key.slice('padding:'.length)] = cents
  }
  return out
}

export function deskVault(doc: TradeDoc, screenName: string, desk: string): number {
  return vaultHave(doc, { id: '', screenName, name: screenName, avatarUrl: null }, desk)
}

function vaultHave(doc: TradeDoc, person: Person, desk: string): number {
  const name = person.screenName.trim().replace(/^@/, '').toLowerCase()
  const key = deskKey(desk)
  return Object.values(doc.vaults).reduce(
    (sum, vault) => (vault.person.screenName.toLowerCase() === name ? sum + (vault.desks[key] ?? 0) : sum),
    0,
  )
}

function takeVault(doc: TradeDoc, person: Person, desk: string, cents: number): boolean {
  const name = person.screenName.trim().replace(/^@/, '').toLowerCase()
  const key = deskKey(desk)
  const records = Object.entries(doc.vaults)
    .filter(([, vault]) => vault.person.screenName.toLowerCase() === name && (vault.desks[key] ?? 0) > 0)
    .map(([id, vault]) => ({ key: id, desks: { [key]: vault.desks[key] ?? 0 } }))
  const spent = planSpend(records, cents)
  if (!spent) return false
  for (const row of spent.next) {
    const existing = doc.vaults[row.key]
    if (!existing) continue
    const desks = { ...existing.desks }
    if ((row.desks[key] ?? 0) > 0) desks[key] = row.desks[key] ?? 0
    else delete desks[key]
    doc.vaults[row.key] = { ...existing, person: cleanPerson(person), cents: sumDesks(desks), desks }
  }
  return true
}

function addVault(doc: TradeDoc, person: Person, desk: string, cents: number) {
  if (!Number.isSafeInteger(cents) || cents < 1) return
  const clean = cleanPerson(person)
  const key = vaultKey(doc, clean)
  const existing = doc.vaults[key] ?? { person: clean, cents: 0, desks: {} }
  const deskName = deskKey(desk)
  const desks = { ...existing.desks, [deskName]: (existing.desks[deskName] ?? 0) + cents }
  doc.vaults[key] = { person: clean, cents: sumDesks(desks), desks }
}

function vaultKey(doc: TradeDoc, person: Person): string {
  const name = person.screenName.toLowerCase()
  const found = Object.entries(doc.vaults).find(([, vault]) => vault.person.screenName.toLowerCase() === name)
  return found?.[0] ?? (person.id || name)
}

function sumDesks(desks: Record<string, number>): number {
  return Object.values(desks).reduce((sum, value) => sum + value, 0)
}

function cleanPerson(person: Person): Person {
  const screenName = person.screenName.trim().replace(/^@/, '')
  return { ...person, screenName }
}

function scoreKey(person: Person): string {
  return person.id || person.screenName.trim().replace(/^@/, '').toLowerCase()
}

/* ---------- Orders placed in the app with vaulted Cash ---------- */

export type AppOrder = {
  /** Client-made id. The same id never fills twice. */
  id: string
  person: Person
  now: number
} & (
  | {
      side: 'buy'
      listing: { venue: Venue; symbol: string; name: string; label: string }
      cents: number
      /** Live quote for stocks and crypto. xitStocks price on their curve. */
      price: number | null
      /** Opens or adds to a cash-secured short instead of a long. */
      short?: boolean
    }
  | {
      side: 'sell'
      positionId: string
      price: number | null
      /** Every desk the app knows, so the sale can be covered by any of them. */
      desks: string[]
      /** Share of the position to sell, above 0 and up to 1. Missing means all of it. */
      fraction?: number
    }
)

export type OrderFill = { side: Fill['side']; label: string; qty: number; price: number; notional: number; realized: number }

export type AppOrderResult =
  | { ok: true; side: 'buy' | 'sell'; cents: number; message: string; repeated: boolean; fill?: OrderFill }
  | { ok: false; status: number; error: string; message: string }

/** A sale this close to the whole position closes all of it, so no dust is left behind. */
const WHOLE = 0.999

export function orderKey(screenName: string, id: string): string {
  return `app:${screenName.trim().replace(/^@/, '').toLowerCase()}:${id}`
}

export function decideOrder(doc: TradeDoc, order: AppOrder): AppOrderResult {
  const key = orderKey(order.person.screenName, order.id)
  const done = doc.mentions[key]
  if (done) {
    return { ok: true, side: done.desk === 'app-sell' ? 'sell' : 'buy', cents: done.cents, message: done.reply, repeated: true }
  }
  if (!isCompliant(doc.meta, order.person.screenName)) return refuse(403, 'disclaimer', REPLIES.disclaimer)
  const result = order.side === 'buy' ? appBuy(doc, order) : appSell(doc, order)
  if (result.ok) {
    // Stored as a finished mention: the reply sender only replays 'reply' and 'sending' rows.
    doc.mentions[key] = {
      id: key,
      desk: order.side === 'buy' ? 'app-buy' : 'app-sell',
      status: 'done',
      reply: result.message,
      cents: result.cents,
      person: cleanPerson(order.person),
      updatedAt: order.now,
    }
  }
  return result
}

function refuse(status: number, error: string, message: string): AppOrderResult {
  return { ok: false, status, error, message }
}

function fillOf(fill: Fill): OrderFill {
  return { side: fill.side, label: fill.label, qty: fill.qty, price: fill.price, notional: fill.notional, realized: fill.realized }
}

function appBuy(doc: TradeDoc, order: Extract<AppOrder, { side: 'buy' }>): AppOrderResult {
  const { listing, cents } = order
  const short = order.short === true
  if (isUserRestricted(doc.meta, order.person.screenName)) return refuse(403, 'restricted_user', REPLIES.restrictedUser)
  if (listing.venue === 'perpetual') return refuse(400, 'closed', 'Perpetuals are closed.')
  if (short && listing.venue === 'launch') return refuse(400, 'no_short', "xitStocks can't be shorted.")
  if (isMarketRestricted(doc.meta, listing.venue, listing.symbol)) {
    return refuse(400, 'restricted', listing.venue === 'crypto' ? "That coin isn't available." : "That stock isn't available.")
  }
  if (!Number.isSafeInteger(cents) || cents < 100) return refuse(400, 'small', short ? 'Short at least $1.' : 'Buy at least $1.')
  if (vaultTotal(doc, order.person.screenName) < cents) return refuse(409, 'poor', "You don't have that much Cash.")
  let price = order.price ?? 0
  let name = listing.name
  let label = listing.label
  let launch: Launch | null = null
  if (listing.venue === 'launch') {
    const current = doc.launches[listing.symbol]
    if (!current || isLaunchDelisted(doc.meta, listing.symbol) || isLaunchPending(doc.meta, listing.symbol)) {
      return refuse(400, 'restricted', "That stock isn't available.")
    }
    const planned = planBuy(current, cents, order.now)
    if (!planned) return refuse(400, 'no_price', "That stock can't be bought right now.")
    price = planned.fillPrice
    name = current.name
    label = current.label
    launch = planned.launch
  }
  if (!(price > 0)) return refuse(502, 'no_price', "There's no price for this yet.")
  const spends = spendVault(doc, order.person.screenName, cents)
  if (!spends) return refuse(409, 'poor', "You don't have that much Cash.")
  const person = cleanPerson(order.person)
  const bought = fileBuy(doc.positions, {
    venue: listing.venue,
    symbol: listing.symbol,
    name,
    label,
    person,
    amount: cents / 100,
    price,
    now: order.now,
    short,
  })
  if (launch) doc.launches[listing.symbol] = launch
  doc.positions = bought.positions
  keepFill(doc, bought.fill)
  // One filled payment per desk the Cash came from, so a later close is covered by the same desks.
  const detail = positionDetail({ venue: listing.venue, symbol: listing.symbol, side: short ? 'short' : undefined })
  for (const spend of spends) {
    const id = `${orderKey(person.screenName, order.id)}:${deskKey(spend.desk)}`
    doc.payments[id] = {
      id,
      status: 'filled',
      amountCents: spend.cents,
      note: `app ${short ? 'short' : 'buy'} ${label}`,
      desk: deskKey(spend.desk),
      senderId: person.id,
      senderName: person.name,
      senderScreen: person.screenName,
      avatarUrl: person.avatarUrl,
      detail,
      updatedAt: order.now,
    }
  }
  const message = short ? `Shorted ${money(cents)} of ${label}.` : `Bought ${money(cents)} of ${label}.`
  return { ok: true, side: 'buy', cents, message, repeated: false, fill: fillOf(bought.fill) }
}

function appSell(doc: TradeDoc, order: Extract<AppOrder, { side: 'sell' }>): AppOrderResult {
  const position = doc.positions.find((item) => item.id === order.positionId)
  if (!position) return refuse(404, 'not_found', 'That position is already closed.')
  if (!samePerson(position.person.screenName, order.person.screenName)) {
    return refuse(403, 'forbidden', 'You can only sell your own position.')
  }
  if (doc.meta[payoutMarker(position)]) {
    return refuse(409, 'payout_started', 'A payout for this position is already under way.')
  }
  const fraction = order.fraction ?? 1
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction > 1) return refuse(400, 'bad_fraction', 'Pick how much to sell.')
  const whole = fraction >= WHOLE
  const qty = whole ? position.qty : position.qty * fraction
  const short = isShort(position)
  let cents: number
  let price: number
  let launch: Launch | null = null
  if (position.venue === 'launch') {
    const current = doc.launches[position.symbol]
    const sale = current ? quoteSell(current, qty) : null
    if (!current || !sale) return refuse(409, 'short', REPLIES.short)
    cents = sale.cents
    price = sale.fillPrice
    launch = planSell(current, qty, cents, order.now)
  } else {
    if (!(order.price && order.price > 0)) return refuse(502, 'no_price', "There's no price for this yet, so it can't be sold.")
    price = order.price
    cents = Math.round(sliceValue(position, qty, price) * 100)
  }
  if (!Number.isSafeInteger(cents) || cents < 1) {
    return refuse(409, 'dust', whole ? "It's worth less than 1¢. Close it from Portfolio instead." : 'That slice is worth less than 1¢.')
  }
  // The principal behind the slice being sold, per payment. A partial sale uses its share and leaves the rest.
  const paid = principalPayments(doc, position).map((row) => ({
    row,
    part: whole ? row.amountCents : Math.floor(row.amountCents * fraction),
  }))
  const padding = paddingOf(doc)
  const sendable = new Set<string>([
    ...order.desks.map((desk) => deskKey(desk)),
    ...paid.map(({ row }) => deskKey(row.desk)),
    ...Object.keys(padding),
  ])
  sendable.delete('')
  const plan = coverClose({
    cents,
    payments: paid
      .filter(({ part }) => part > 0)
      .map(({ row, part }) => ({ desk: row.desk, amountCents: part, updatedAt: row.updatedAt, id: row.id })),
    padding,
    balances: null,
    sendable,
  })
  if (plan === 'short' || plan === 'no_account') return refuse(409, 'short', REPLIES.short)
  if (!takePadding(doc.meta, plan.reserves)) return refuse(409, 'short', REPLIES.short)
  creditOnce(doc.meta, `pad:${orderKey(order.person.screenName, order.id)}`, plan.credit)
  // The Cash lands on the desks that covered the sale, keeping each desk's book whole.
  for (const share of plan.shares) addVault(doc, position.person, share.desk, share.cents)
  if (!whole) {
    // What stays open keeps only the principal not yet sold, so reserves and later closes stay exact.
    for (const { row, part } of paid) {
      if (part > 0) doc.payments[row.id] = { ...row, amountCents: row.amountCents - part, updatedAt: order.now }
    }
  }
  const closed = fileClose(doc.positions, position.id, price, order.now, whole ? undefined : qty)
  doc.positions = closed.positions
  ensureScores(doc)
  keepFill(doc, closed.fill)
  addScore(doc, closed.fill)
  if (launch) doc.launches[position.symbol] = launch
  const share = whole ? '' : `${Math.round(fraction * 100)}% of `
  const verb = short ? 'Covered' : 'Sold'
  return {
    ok: true,
    side: 'sell',
    cents,
    message: `${verb} ${share}${position.label}${short ? ' short' : ''}. ${money(cents)} is in your Cash.`,
    repeated: false,
    fill: fillOf(closed.fill),
  }
}

function vaultTotal(doc: TradeDoc, screenName: string): number {
  const name = screenName.trim().replace(/^@/, '').toLowerCase()
  return Object.values(doc.vaults).reduce(
    (sum, vault) => (vault.person.screenName.toLowerCase() === name ? sum + sumDesks(vault.desks) : sum),
    0,
  )
}

/** Takes Cash from the person's largest desk piles first. Returns what each desk gave, or null if short. */
function spendVault(doc: TradeDoc, screenName: string, cents: number): { desk: string; cents: number }[] | null {
  const name = screenName.trim().replace(/^@/, '').toLowerCase()
  const records = Object.entries(doc.vaults)
    .filter(([, vault]) => vault.person.screenName.toLowerCase() === name)
    .map(([key, vault]) => ({ key, desks: { ...vault.desks } }))
  const spent = planSpend(records, cents)
  if (!spent) return null
  for (const row of spent.next) {
    const existing = doc.vaults[row.key]
    if (existing) doc.vaults[row.key] = { ...existing, cents: row.cents, desks: row.desks }
  }
  return spent.spends
}

function money(cents: number): string {
  return `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
