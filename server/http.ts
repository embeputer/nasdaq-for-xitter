import { randomBytes } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { fileBuy, fileClose, samePerson, type Person } from './book.ts'
import { ALLOWED_CRYPTO, getCandles, getQuotes, isCryptoStock, isInterval, isRestrictedCoin, parseId, searchMarket, spotBase } from './market.ts'
import { cashOut } from './close.ts'
import { withdrawCash } from './withdraw.ts'
import { payoutCents } from './payout.ts'
import { adminNames, findPerson, fetchMe, loadDesks, moderatorNames, readWallet, sendPayout, transferLimit } from './money.ts'
import { canModerate, isMarketRestricted, isUserRestricted, type ModerationAction } from './moderation.ts'
import { DISCLAIMER_NOTE, isCompliant } from './compliance.ts'
import { runIngest } from './ingest.ts'
import {
  clientDocument,
  cookieHeader,
  cookiesOf,
  exchangeCode,
  LOCAL_APP_HELP,
  oauthSetup,
  pkcePair,
  publicOrigin,
  secureOrigin,
  signValue,
  storedVerifier,
  verifyValue,
} from './oauth.ts'
import { ephemeralHost, readEnv } from './env.ts'
import { durableStorage, store as openLedger, type SessionUser } from './store.ts'
import type { AppOrderResult } from './tag.ts'
import { searchPeople } from './xitter.ts'
import { LOGO_BAD, LOGO_MAX_BYTES, readLogo } from './logo.ts'
import { dirname, join } from 'node:path'

export async function handleApi(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await ensureSessionSecret()
  const url = new URL(req.url ?? '/', 'http://localhost')
  const origin = publicOrigin(req)
  const secure = secureOrigin(origin)
  try {
    const logoMatch = /^\/api\/logos\/([A-Za-z]{2,8})$/.exec(url.pathname)
    if (logoMatch && req.method === 'GET') {
      await sendLogo(res, logoMatch[1] ?? '')
      return
    }
    if (logoMatch && req.method === 'POST') {
      await replaceLogo(req, res, logoMatch[1] ?? '')
      return
    }
    if (url.pathname === '/api/quotes') {
      const ids = (url.searchParams.get('ids') ?? '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
        .slice(0, 40)
      send(res, 200, { quotes: await quotesFor(ids) })
      return
    }
    if (url.pathname === '/api/candles') {
      const id = url.searchParams.get('id') ?? ''
      const interval = url.searchParams.get('interval') ?? '1m'
      if (!isInterval(interval)) {
        send(res, 400, { error: 'bad_interval' })
        return
      }
      const parsed = parseId(id)
      if (parsed?.venue === 'launch') {
        send(res, 200, { candles: await (await openLedger()).launchCandles(parsed.symbol, interval) })
        return
      }
      send(res, 200, { candles: await getCandles(id, interval) })
      return
    }
    if (url.pathname === '/api/search') {
      const venue = url.searchParams.get('venue') ?? 'stock'
      if (venue === 'launch') {
        send(res, 200, { hits: await (await openLedger()).launchListings(url.searchParams.get('q') ?? '') })
        return
      }
      if (venue !== 'stock' && venue !== 'crypto' && venue !== 'perpetual') {
        send(res, 400, { error: 'bad_venue' })
        return
      }
      const [hits, mod] = await Promise.all([
        searchMarket(venue, url.searchParams.get('q') ?? ''),
        (await openLedger()).moderation(),
      ])
      send(res, 200, {
        hits: hits.filter((hit) => {
          if (hit.venue === 'stock' && isCryptoStock(hit.name, hit.symbol)) return false
          return !isMarketRestricted(mod, hit.venue, hit.symbol)
        }),
      })
      return
    }
    if (url.pathname === '/api/xitter/users') {
      try {
        send(res, 200, { people: await searchPeople(url.searchParams.get('q') ?? '') })
      } catch (error) {
        if (error instanceof Error && error.name === 'MissingToken') {
          send(res, 503, {
            error: 'missing_token',
            message: 'Xitter needs a read token. Make one at xitter.space/account/api and set XITTER_TOKEN.',
          })
          return
        }
        if (error instanceof Error && error.name === 'Unauthorized') {
          send(res, 401, {
            error: 'unauthorized',
            message: 'Xitter refused that token. Make a new read token at xitter.space/account/api.',
          })
          return
        }
        throw error
      }
      return
    }
    if (url.pathname === '/api/oauth/client') {
      send(res, 200, clientDocument(origin))
      return
    }
    if (url.pathname === '/api/oauth/start') {
      await startLogin(res, origin, secure)
      return
    }
    if (url.pathname === '/api/oauth/callback') {
      await finishLogin(req, res, url, origin, secure)
      return
    }
    if (url.pathname === '/api/session') {
      const viewer = await viewerFrom(req)
      send(res, 200, { user: viewer })
      return
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') {
      await logout(req, res, secure)
      return
    }
    if (url.pathname === '/api/book') {
      const ledger = await openLedger()
      const viewer = await viewerFrom(req)
      const desks = (await loadDesks()).map((desk) => desk.screenName)
      send(res, 200, {
        positions: await ledger.positions(),
        fills: await ledger.fills(40),
        desks,
        durable: durableStorage(),
        nqfxCents: viewer ? await ledger.vaultCents(viewer.screenName) : 0,
      })
      return
    }
    if (url.pathname === '/api/positions/open' && req.method === 'POST') {
      await openPosition(req, res)
      return
    }
    if (url.pathname === '/api/launches' && req.method === 'POST') {
      await launchStock(req, res)
      return
    }
    const saleMatch = /^\/api\/launches\/([A-Za-z]{2,8})\/sale$/.exec(url.pathname)
    if (saleMatch && req.method === 'GET') {
      await launchSale(saleMatch[1] ?? '', Number(url.searchParams.get('qty')), res)
      return
    }
    if (url.pathname === '/api/positions/close' && req.method === 'POST') {
      await closePosition(req, res)
      return
    }
    if (url.pathname === '/api/orders' && req.method === 'POST') {
      await placeOrder(req, res)
      return
    }
    if (url.pathname === '/api/vault/withdraw' && req.method === 'POST') {
      await withdrawVault(req, res)
      return
    }
    if (url.pathname === '/api/disclaimer' && req.method === 'POST') {
      const viewer = await viewerFrom(req)
      if (!viewer) {
        send(res, 401, { error: 'unauthorized' })
        return
      }
      const ledger = await openLedger()
      await ledger.acceptDisclaimer(viewer.screenName)
      send(res, 200, { user: { ...viewer, compliant: true } })
      return
    }
    if (url.pathname === '/api/moderation' && req.method === 'GET') {
      await readModerationState(req, res)
      return
    }
    if (url.pathname === '/api/moderation' && req.method === 'POST') {
      await writeModerationState(req, res)
      return
    }
    if (url.pathname === '/api/cron/payments') {
      if (!cronAllowed(req)) {
        send(res, 401, { error: 'unauthorized' })
        return
      }
      send(res, 200, await runIngest())
      return
    }
    send(res, 404, { error: 'not_found' })
  } catch (error) {
    send(res, 502, { error: error instanceof Error ? error.message : 'Market data failed' })
  }
}

async function startLogin(res: ServerResponse, origin: string, secure: boolean) {
  const setup = oauthSetup(origin)
  if ('error' in setup) {
    res.statusCode = 400
    res.setHeader('content-type', 'text/plain; charset=utf-8')
    res.end(LOCAL_APP_HELP)
    return
  }
  const { verifier, challenge } = pkcePair()
  const state = randomBytes(16).toString('base64url')
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: setup.clientId,
    redirect_uri: setup.redirectUri,
    state,
    scope: 'read',
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })
  try {
    await (await openLedger()).setMeta(`pkce:${state}`, `${verifier}.${Date.now()}`)
  } catch (error) {
    console.error('pkce', error instanceof Error ? error.message : 'failed')
  }
  redirect(res, `https://xitter.space/oauth/authorize?${params}`, [
    cookieHeader('larp_pkce', `${state}.${verifier}`, 600, secure),
  ])
}

async function finishLogin(req: IncomingMessage, res: ServerResponse, url: URL, origin: string, secure: boolean) {
  const setup = oauthSetup(origin)
  const failed = (step: string) => `${origin}/?login=failed&step=${step}#portfolio`
  if ('error' in setup) {
    redirect(res, failed('setup'), [])
    return
  }
  const code = url.searchParams.get('code') ?? ''
  const queryState = url.searchParams.get('state') ?? ''
  const pkce = cookiesOf(req).larp_pkce ?? ''
  const split = pkce.indexOf('.')
  const cookieState = split >= 0 ? pkce.slice(0, split) : ''
  const cookieVerifier = split >= 0 ? pkce.slice(split + 1) : ''
  const ledger = await openLedger()
  const saved = storedVerifier(queryState ? await ledger.meta(`pkce:${queryState}`) : null, Date.now())
  if (queryState) {
    try {
      await ledger.setMeta(`pkce:${queryState}`, '')
    } catch (error) {
      console.error('pkce', error instanceof Error ? error.message : 'failed')
    }
  }
  const verifier = cookieState === queryState && cookieVerifier ? cookieVerifier : saved
  if (!code || !queryState || !verifier) {
    redirect(res, failed('cookie'), [cookieHeader('larp_pkce', '', 0, secure)])
    return
  }
  try {
    const accessToken = await exchangeCode(code, verifier, setup.clientId, setup.redirectUri)
    const person = await fetchMe(accessToken)
    const session: SessionUser = {
      id: randomBytes(24).toString('base64url'),
      screenName: person.screenName,
      name: person.name,
      avatarUrl: person.avatarUrl,
      accessToken,
      expiresAt: Date.now() + 30 * 24 * 3600 * 1000,
    }
    await ledger.saveSession(session)
    redirect(res, `${origin}/#portfolio`, [cookieHeader('larp_session', signValue(session.id), 30 * 24 * 3600, secure)])
  } catch (error) {
    const message = error instanceof Error ? error.message : 'failed'
    console.error('login', message)
    const step = message.startsWith('me_') ? 'profile' : message.startsWith('token_') ? 'token' : 'book'
    redirect(res, failed(step), [cookieHeader('larp_pkce', '', 0, secure)])
  }
}

async function logout(req: IncomingMessage, res: ServerResponse, secure: boolean) {
  const id = verifyValue(cookiesOf(req).larp_session ?? '')
  if (id) await (await openLedger()).deleteSession(id)
  send(res, 200, { ok: true }, [cookieHeader('larp_session', '', 0, secure)])
}

async function openPosition(req: IncomingMessage, res: ServerResponse) {
  const viewer = await viewerFrom(req)
  if (!viewer) {
    send(res, 401, { error: 'unauthorized' })
    return
  }
  if (!viewer.admin) {
    send(res, 403, { error: 'forbidden' })
    return
  }
  const body = await readJson(req)
  const id = text(body.id)
  const screenName = text(body.screenName).replace(/^@/, '')
  const amount = typeof body.amount === 'number' ? body.amount : Number(body.amount)
  const parsed = parseId(id)
  if (!parsed || !(amount >= 1)) {
    send(res, 400, { error: 'bad_order' })
    return
  }
  if (parsed.venue === 'perpetual') {
    send(res, 400, { error: 'closed', message: 'Perpetuals are closed.' })
    return
  }
  if (parsed.venue === 'crypto' && (!ALLOWED_CRYPTO.has(spotBase(parsed.symbol)) || (await isRestrictedCoin(parsed.symbol)))) {
    send(res, 400, { error: 'restricted', message: "That coin isn't available." })
    return
  }
  const ledger = await openLedger()
  const mod = await ledger.moderation()
  if (isMarketRestricted(mod, parsed.venue, parsed.symbol)) {
    const message = parsed.venue === 'crypto' ? "That coin isn't available." : "That stock isn't available."
    send(res, 400, { error: 'restricted', message })
    return
  }
  const person = await findPerson(screenName)
  if (!person) {
    send(res, 400, { error: 'no_person' })
    return
  }
  if (isUserRestricted(mod, person.screenName)) {
    send(res, 400, { error: 'restricted_user', message: 'That account is restricted.' })
    return
  }
  if (!isCompliant(await ledger.compliance(), person.screenName)) {
    send(res, 403, { error: 'disclaimer', message: DISCLAIMER_NOTE })
    return
  }
  const [quote] = parsed.venue === 'launch' ? [await ledger.launchQuote(parsed.symbol)] : await getQuotes([id])
  if (!quote || !(quote.price > 0)) {
    send(res, 502, { error: 'no_price' })
    return
  }
  if (parsed.venue === 'stock' && isCryptoStock(quote.name || '', parsed.symbol)) {
    send(res, 400, { error: 'restricted', message: "That stock isn't available." })
    return
  }
  await ledger.updateBook((positions) =>
    fileBuy(positions, {
      venue: parsed.venue,
      symbol: parsed.symbol,
      name: quote.name || parsed.symbol,
      label: labelFor(parsed.venue, parsed.symbol),
      person,
      amount,
      price: quote.price,
    }),
  )
  send(res, 200, { ok: true, screenName: person.screenName })
}

async function launchSale(symbol: string, qty: number, res: ServerResponse) {
  const sale = await (await openLedger()).launchSale(symbol.toUpperCase(), qty)
  if (!sale) {
    send(res, 404, { error: 'no_price', message: "There's no price for this yet." })
    return
  }
  send(res, 200, sale)
}

async function closePosition(req: IncomingMessage, res: ServerResponse) {
  const viewer = await viewerFrom(req)
  if (!viewer) {
    send(res, 401, { error: 'unauthorized', message: 'Log in to close a position.' })
    return
  }
  const body = await readJson(req)
  const id = text(body.id)
  const cash = body.cash !== false
  if (!cash && !viewer.admin) {
    send(res, 403, { error: 'forbidden', message: 'Only an admin can close without sending cash.' })
    return
  }
  const ledger = await openLedger()
  const position = (await ledger.positions()).find((item) => item.id === id)
  if (!position) {
    send(res, 404, { error: 'not_found', message: 'That position is already closed.' })
    return
  }
  if (!viewer.admin && !samePerson(viewer.screenName, position.person.screenName)) {
    send(res, 403, { error: 'forbidden', message: 'You can only close your own position.' })
    return
  }
  const quote =
    position.venue === 'launch'
      ? await ledger.launchQuote(position.symbol)
      : (await getQuotes([`${position.venue}:${position.symbol}`]))[0]
  const sale = position.venue === 'launch' ? await ledger.launchSale(position.symbol, position.qty) : null
  // A curve sale under 1¢ is a real quote that pays nothing. It is not a missing price.
  const dust = position.venue === 'launch' && !(sale && sale.cents >= 1)
  if (!dust && (!quote || !(quote.price > 0))) {
    send(res, 502, { error: 'no_price', message: "There's no price for this yet, so it can't be closed." })
    return
  }
  const marked = sale?.fillPrice && sale.fillPrice > 0 ? sale.fillPrice : quote?.price
  const closePrice = marked && marked > 0 ? marked : position.avgPrice > 0 ? position.avgPrice : 1
  if (!cash || dust) {
    const bookPrice = dust && quote?.price && quote.price > 0 ? quote.price : closePrice
    await ledger.updateBook((positions) => fileClose(positions, id, bookPrice))
    if (position.venue === 'launch') await ledger.settleLaunch(position, dust ? 0 : (payoutCents(position.qty, closePrice) ?? 0))
    send(res, 200, { ok: true, cash: false })
    return
  }
  await withCloseLock(id, async () => {
    const result = await cashOut({
      ledger,
      id,
      price: closePrice,
      desks: await loadDesks(),
      limit: (desk) => transferLimit(desk.writeToken),
      balance: async (desk) => (await readWallet(desk.readToken)).balanceCents,
      pay: (desk, to, cents, note, key) => sendPayout(desk.writeToken, to, cents, note, key),
    })
    if (!result.ok) {
      send(res, result.status, { error: result.error, message: result.message })
      return
    }
    if (position.venue === 'launch') await ledger.settleLaunch(position, result.cents)
    send(res, 200, { ok: true, cash: true, cents: result.cents, screenName: result.screenName })
  })
}

const ORDER_ID = /^[A-Za-z0-9_-]{8,80}$/

/** Buys with vaulted Cash, or sells a whole position back into it. Never moves Equicoins. */
async function placeOrder(req: IncomingMessage, res: ServerResponse) {
  const viewer = await viewerFrom(req)
  if (!viewer) {
    send(res, 401, { error: 'unauthorized', message: 'Log in to trade.' })
    return
  }
  // Only the app's own fetch sends JSON with this header; a cross-site form cannot.
  if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) {
    send(res, 415, { error: 'json_only', message: 'Orders must be sent as JSON.' })
    return
  }
  const body = await readJson(req)
  const orderId = text(body.orderId)
  if (!ORDER_ID.test(orderId)) {
    send(res, 400, { error: 'bad_order', message: 'That order is missing its id.' })
    return
  }
  const person: Person = { id: viewer.id, screenName: viewer.screenName, name: viewer.name, avatarUrl: viewer.avatarUrl }
  const ledger = await openLedger()
  const side = text(body.side)
  if (side === 'buy') {
    const id = text(body.id)
    const parsed = parseId(id)
    const cents = moneyCents(body.amount)
    if (!parsed) {
      send(res, 400, { error: 'bad_order', message: 'Pick something to buy.' })
      return
    }
    if (!Number.isSafeInteger(cents) || cents < 100) {
      send(res, 400, { error: 'small', message: 'Buy at least $1.' })
      return
    }
    if (parsed.venue === 'perpetual') {
      send(res, 400, { error: 'closed', message: 'Perpetuals are closed.' })
      return
    }
    if (parsed.venue === 'crypto' && (!ALLOWED_CRYPTO.has(spotBase(parsed.symbol)) || (await isRestrictedCoin(parsed.symbol)))) {
      send(res, 400, { error: 'restricted', message: "That coin isn't available." })
      return
    }
    let price: number | null = null
    let name = parsed.symbol
    if (parsed.venue !== 'launch') {
      const [quote] = await getQuotes([id])
      if (!quote || !(quote.price > 0)) {
        send(res, 502, { error: 'no_price', message: "There's no price for this yet." })
        return
      }
      if (parsed.venue === 'stock' && isCryptoStock(quote.name || '', parsed.symbol)) {
        send(res, 400, { error: 'restricted', message: "That stock isn't available." })
        return
      }
      price = quote.price
      name = quote.name || parsed.symbol
    }
    await withCloseLock(`cash:${viewer.screenName.toLowerCase()}`, async () => {
      const result = await ledger.placeOrder({
        id: orderId,
        person,
        now: Date.now(),
        side: 'buy',
        listing: { venue: parsed.venue, symbol: parsed.symbol, name, label: labelFor(parsed.venue, parsed.symbol) },
        cents,
        price,
        short: body.short === true,
      })
      sendOrder(res, result)
    })
    return
  }
  if (side === 'sell') {
    const positionId = text(body.positionId)
    const position = (await ledger.positions()).find((item) => item.id === positionId)
    if (!position) {
      send(res, 404, { error: 'not_found', message: 'That position is already closed.' })
      return
    }
    let price: number | null = null
    if (position.venue !== 'launch') {
      const [quote] = await getQuotes([`${position.venue}:${position.symbol}`])
      price = quote && quote.price > 0 ? quote.price : null
    }
    const desks = (await loadDesks()).map((desk) => desk.screenName)
    // Shares the Close lock, so a cash payout and a sale to Cash never run on the same position at once.
    await withCloseLock(position.id, async () => {
      const fraction = body.fraction === undefined ? undefined : Number(body.fraction)
      const result = await ledger.placeOrder({ id: orderId, person, now: Date.now(), side: 'sell', positionId, price, desks, fraction })
      sendOrder(res, result)
    })
    return
  }
  send(res, 400, { error: 'bad_order', message: 'An order is a buy or a sell.' })
}

function sendOrder(res: ServerResponse, result: AppOrderResult) {
  if (!result.ok) {
    send(res, result.status, { error: result.error, message: result.message })
    return
  }
  send(res, 200, {
    ok: true,
    side: result.side,
    cents: result.cents,
    message: result.message,
    repeated: result.repeated,
    fill: result.fill ?? null,
  })
}

async function withdrawVault(req: IncomingMessage, res: ServerResponse) {
  const viewer = await viewerFrom(req)
  if (!viewer) {
    send(res, 401, { error: 'unauthorized', message: 'Log in to withdraw Cash.' })
    return
  }
  const body = await readJson(req)
  const cents = moneyCents(body.amount)
  if (!Number.isSafeInteger(cents) || cents < 100) {
    send(res, 409, { error: 'poor', message: 'Withdraw at least $1.' })
    return
  }
  const ledger = await openLedger()
  await withCloseLock(`cash:${viewer.screenName.toLowerCase()}`, async () => {
    const result = await withdrawCash({
      ledger,
      person: viewer,
      desks: await loadDesks(),
      cents,
      wallet: (desk) => readWallet(desk.readToken),
      pay: (desk, to, part, note, key) => sendPayout(desk.writeToken, to, part, note, key),
      now: Date.now(),
    })
    if (!result.ok) {
      send(res, result.status, { error: result.error, message: result.message })
      return
    }
    send(res, 200, { ok: true, cents: result.cents, screenName: result.screenName, short: result.short })
  })
}

function logoDir(): string {
  return join(dirname(process.env.LEDGER_FILE || '.data/ledger.json'), 'logos')
}

async function sendLogo(res: ServerResponse, symbol: string) {
  const file = await readLogo(logoDir(), symbol.toUpperCase())
  if (!file) {
    send(res, 404, { error: 'missing', message: 'That stock has no logo.' })
    return
  }
  res.statusCode = 200
  res.setHeader('content-type', file.type)
  res.setHeader('cache-control', 'public, max-age=86400')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(file.bytes)
}

async function replaceLogo(req: IncomingMessage, res: ServerResponse, symbol: string) {
  const viewer = await viewerFrom(req)
  if (!viewer) {
    send(res, 401, { error: 'unauthorized', message: 'Log in to change a logo.' })
    return
  }
  const bytes = await readRaw(req, LOGO_MAX_BYTES)
  if (bytes === 'too-big') {
    send(res, 413, { error: 'bad_logo', message: LOGO_BAD })
    return
  }
  const ledger = await openLedger()
  const saved = await ledger.setLaunchLogo(symbol, viewer, bytes)
  if (!saved.ok) {
    const status = saved.error === 'forbidden' ? 403 : saved.error === 'missing' ? 404 : 400
    send(res, status, { error: saved.error, message: saved.message })
    return
  }
  send(res, 200, { ok: true, rev: saved.rev })
}

async function launchStock(req: IncomingMessage, res: ServerResponse) {
  const viewer = await viewerFrom(req)
  if (!viewer) {
    send(res, 401, { error: 'unauthorized', message: 'Log in to launch a stock.' })
    return
  }
  if (!viewer.compliant) {
    send(res, 403, { error: 'disclaimer', message: DISCLAIMER_NOTE })
    return
  }
  const body = await readJson(req)
  const ledger = await openLedger()
  const opened = await ledger.openLaunch({
    person: viewer,
    symbol: text(body.symbol),
    name: text(body.name),
    liquidityCents: moneyCents(body.liquidity),
    investCents: moneyCents(body.invest),
    now: Date.now(),
  })
  if (!opened.ok) {
    const status = opened.error === 'restricted_user' ? 403 : opened.error === 'taken' || opened.error === 'poor' || opened.error === 'delisted' ? 409 : 400
    send(res, status, { error: opened.error, message: opened.message })
    return
  }
  send(res, 200, { ok: true, symbol: opened.launch.symbol, label: opened.launch.label })
}

async function moderationPayload(ledger: Awaited<ReturnType<typeof openLedger>>) {
  const [state, launches] = await Promise.all([ledger.moderation(), ledger.allLaunches()])
  const delisted = new Set(state.delistedLaunches)
  const pending = new Set(state.pendingLaunches)
  return {
    ...state,
    launches: launches.map((launch) => ({
      symbol: launch.symbol,
      label: launch.label,
      name: launch.name,
      creator: launch.creator.screenName,
      delisted: delisted.has(launch.symbol),
      pending: pending.has(launch.symbol),
    })),
  }
}

async function readModerationState(req: IncomingMessage, res: ServerResponse) {
  const viewer = await viewerFrom(req)
  if (!viewer) {
    send(res, 401, { error: 'unauthorized' })
    return
  }
  if (!canModerate(viewer)) {
    send(res, 403, { error: 'forbidden' })
    return
  }
  send(res, 200, await moderationPayload(await openLedger()))
}

async function writeModerationState(req: IncomingMessage, res: ServerResponse) {
  const viewer = await viewerFrom(req)
  if (!viewer) {
    send(res, 401, { error: 'unauthorized' })
    return
  }
  if (!canModerate(viewer)) {
    send(res, 403, { error: 'forbidden' })
    return
  }
  const body = await readJson(req)
  const kind = text(body.kind)
  const target = text(body.target)
  const active = body.active === true
  if (kind !== 'delist_launch' && kind !== 'approve_launch' && kind !== 'restrict_market' && kind !== 'restrict_user') {
    send(res, 400, { error: 'bad_action', message: 'Invalid moderation action.' })
    return
  }
  const action: ModerationAction = { kind, target, active }
  const ledger = await openLedger()
  const updated = await ledger.moderate(action)
  if (!updated) {
    send(res, 400, { error: 'bad_target', message: 'Enter a valid ticker or username.' })
    return
  }
  send(res, 200, await moderationPayload(ledger))
}

async function quotesFor(ids: string[]) {
  const launches: string[] = []
  const rest: string[] = []
  for (const id of ids) {
    const parsed = parseId(id)
    if (parsed?.venue === 'launch') launches.push(parsed.symbol)
    else rest.push(id)
  }
  const ledger = await openLedger()
  const [external, owned] = await Promise.all([
    rest.length ? getQuotes(rest) : Promise.resolve([]),
    ledger.launchQuotes(launches),
  ])
  return [...external, ...owned]
}

const closeLocks = new Map<string, Promise<void>>()

function withCloseLock<T>(id: string, run: () => Promise<T>): Promise<T> {
  const previous = closeLocks.get(id) ?? Promise.resolve()
  const result = previous.then(run, run)
  const settled = result.then(
    () => undefined,
    () => undefined,
  )
  closeLocks.set(id, settled)
  void settled.then(() => {
    if (closeLocks.get(id) === settled) closeLocks.delete(id)
  })
  return result
}

async function viewerFrom(req: IncomingMessage): Promise<(Person & { admin: boolean; moderator: boolean; compliant: boolean }) | null> {
  const id = verifyValue(cookiesOf(req).larp_session ?? '')
  if (!id) return null
  const ledger = await openLedger()
  const session = await ledger.session(id)
  if (!session) return null
  const [admins, moderators, compliance] = await Promise.all([adminNames(), moderatorNames(), ledger.compliance()])
  const name = session.screenName.toLowerCase()
  return {
    id: session.id,
    screenName: session.screenName,
    name: session.name,
    avatarUrl: session.avatarUrl,
    admin: admins.has(name),
    moderator: moderators.has(name),
    compliant: isCompliant(compliance, name),
  }
}

async function ensureSessionSecret() {
  if (readEnv('SESSION_SECRET') || !ephemeralHost()) return
  try {
    const ledger = await openLedger()
    const existing = await ledger.meta('session-secret')
    if (existing) {
      process.env.SESSION_SECRET = existing
      return
    }
    const created = randomBytes(32).toString('hex')
    await ledger.setMeta('session-secret', created)
    process.env.SESSION_SECRET = (await ledger.meta('session-secret')) || created
  } catch (error) {
    console.error('session-secret', error instanceof Error ? error.message : 'failed')
  }
}

function labelFor(venue: 'stock' | 'crypto' | 'perpetual' | 'launch', symbol: string): string {
  if (venue === 'launch') return `xit${symbol}`
  if (venue === 'perpetual') return `${symbol}-PERP`
  if (venue === 'crypto' && symbol.endsWith('USDC')) return `${symbol.slice(0, -4)}-USDC`
  if (venue === 'crypto' && symbol.endsWith('USDT')) return symbol.slice(0, -4)
  return symbol
}

function cronAllowed(req: IncomingMessage): boolean {
  const secret = readEnv('CRON_SECRET')
  const header = req.headers.authorization ?? ''
  if (secret && header === `Bearer ${secret}`) return true
  return !ephemeralHost()
}

function send(res: ServerResponse, status: number, body: unknown, cookies: string[] = []) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  if (cookies.length) res.setHeader('set-cookie', cookies)
  res.end(JSON.stringify(body))
}

function redirect(res: ServerResponse, location: string, cookies: string[]) {
  res.statusCode = 303
  res.setHeader('location', location)
  res.setHeader('cache-control', 'no-store')
  if (cookies.length) res.setHeader('set-cookie', cookies)
  res.end()
}

function readRaw(req: IncomingMessage, max: number): Promise<Buffer | 'too-big'> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let over = false
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > max) {
        over = true
        resolve('too-big')
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!over) resolve(Buffer.concat(chunks))
    })
    req.on('error', (error) => {
      if (!over) reject(error)
    })
  })
}

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 100_000) {
        reject(new Error('body'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (!text) {
        resolve({})
        return
      }
      try {
        const parsed = JSON.parse(text) as unknown
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {})
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

function moneyCents(value: unknown): number {
  if (value === '' || value == null) return 0
  const amount = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(amount)) return Number.NaN
  return Math.round(amount * 100)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}
