import { useEffect, useMemo, useState } from 'react'
import {
  acceptDisclaimer,
  closeFor,
  fetchBook,
  fetchCandles,
  fetchQuotes,
  fetchSession,
  logout,
  newOrderId,
  placeOrder,
  withdrawFor,
  type Book,
  type OrderOutcome,
  type OrderRequest,
  type Viewer,
} from './lib/api'
import { marketValue } from './lib/account'
import { formatUsd } from './lib/format'
import { equitySession, sessionFromMarketState, shownSession, type EquitySession } from './lib/session'
import { noisePosition, NOISE_QUOTE } from './lib/noise'
import { CRYPTO_POLL_MS, STOCK_POLL_MS, candlePollMs, quoteGroups } from './lib/poll'
import { Discover } from './components/Discover'
import { SessionRibbon } from './components/SessionRibbon'
import { LaunchForm } from './components/LaunchForm'
import { WithdrawForm } from './components/WithdrawForm'
import { Portfolio } from './components/Portfolio'
import { Blotter } from './components/Blotter'
import { TickerTape } from './components/TickerTape'
import { ToastStack, fillToast, useToasts } from './components/Toasts'
import type { Candle, Interval, Position, Quote, Venue } from './types'

function liveSession(quotes: Record<string, Quote>, selected: Position | null, now: Date): EquitySession {
  // Yahoo has no overnight state and reports the 23/5 night session as closed, so the clock wins there.
  const clock = equitySession(now)
  if (clock === 'night') return clock
  const selectedQuote = selected ? quotes[`${selected.venue}:${selected.symbol}`] : undefined
  const fromSelected = selectedQuote?.venue === 'stock' ? sessionFromMarketState(selectedQuote.marketState) : null
  if (fromSelected) return fromSelected
  for (const quote of Object.values(quotes)) {
    if (quote.venue !== 'stock') continue
    const parsed = sessionFromMarketState(quote.marketState)
    if (parsed) return parsed
  }
  return clock
}

function pollQuotes(ids: string[], ms: number, setQuotes: (update: (current: Record<string, Quote>) => Record<string, Quote>) => void) {
  if (!ids.length) return
  let stop = false
  const load = () => {
    void fetchQuotes(ids)
      .then((rows) => {
        if (stop) return
        setQuotes((current) => {
          const next = { ...current }
          for (const row of rows) next[row.id] = row
          return next
        })
      })
      .catch(() => {
        // the next tick tries again
      })
  }
  load()
  const timer = window.setInterval(load, ms)
  return () => {
    stop = true
    window.clearInterval(timer)
  }
}

const INTERVAL_KEY = 'nqfx:interval'

function savedInterval(): Interval {
  try {
    const value = window.localStorage.getItem(INTERVAL_KEY)
    if (value === '1m' || value === '5m' || value === '15m' || value === '1h' || value === '1d') return value
  } catch {
    // storage can be blocked; the default works
  }
  return '1m'
}

function viewFromLocation(): 'discover' | 'portfolio' {
  if (window.location.hash === '#portfolio') return 'portfolio'
  return 'discover'
}

export default function App() {
  const [view, setView] = useState<'discover' | 'portfolio'>(viewFromLocation)
  const [viewer, setViewer] = useState<Viewer | null>(null)
  const [sessionLoaded, setSessionLoaded] = useState(false)
  const [accepting, setAccepting] = useState(false)
  const [book, setBook] = useState<Book>({ positions: [], fills: [], desks: [], durable: true, nqfxCents: 0 })
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [quotes, setQuotes] = useState<Record<string, Quote>>({})
  const [candles, setCandles] = useState<Candle[]>([])
  const [candleKey, setCandleKey] = useState('')
  const [chartError, setChartError] = useState<string | null>(null)
  const { toasts, push: toast, dismiss: dismissToast, clear: clearToast } = useToasts()
  const [launchOpen, setLaunchOpen] = useState(false)
  const [withdrawOpen, setWithdrawOpen] = useState(false)
  const [now, setNow] = useState(() => new Date())
  const [interval, setIntervalChoice] = useState<Interval>(savedInterval)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const hash = view === 'portfolio' ? '#portfolio' : '#discover'
    const next = `${window.location.pathname}${window.location.search}${hash}`
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== next) {
      window.history.replaceState(null, '', next)
    }
  }, [view])

  useEffect(() => {
    const sync = () => setView(viewFromLocation())
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('login')) {
      const step = params.get('step')
      const detail =
        step === 'cookie'
          ? 'The login cookie did not come back.'
          : step === 'token'
            ? 'Xitter rejected the login code.'
            : step === 'profile'
              ? 'Xitter did not return the profile.'
              : step === 'book'
                ? 'The session did not save.'
                : ''
      toast({ tone: 'error', title: 'Sign-in did not finish', body: detail || 'Try logging in with Xitter again.', key: 'login' })
    }
    void fetchSession().then((user) => {
      setViewer(user)
      setSessionLoaded(true)
    })
  }, [toast])

  useEffect(() => {
    let stop = false
    const load = () => {
      void fetchBook()
        .then((next) => {
          if (stop) return
          setBook(next)
          clearToast('book')
        })
        .catch(() => {
          if (!stop) toast({ tone: 'error', title: 'The book did not load', body: 'Retrying every few seconds.', key: 'book' })
        })
    }
    load()
    const timer = window.setInterval(load, 4000)
    return () => {
      stop = true
      window.clearInterval(timer)
    }
  }, [toast, clearToast])

  const house = noisePosition()
  const selected =
    selectedId === house.id
      ? house
      : (book.positions.find((position) => position.id === selectedId) ?? book.positions[0] ?? house)
  const nextCandleKey = selected ? `${selected.venue}:${selected.symbol}:${interval}` : ''
  if (candleKey !== nextCandleKey) {
    setCandleKey(nextCandleKey)
    setCandles([])
  }
  const quoteIds = useMemo(() => {
    const ids = [NOISE_QUOTE, ...book.positions.map((position) => `${position.venue}:${position.symbol}`)]
    return [...new Set(ids)].slice(0, 40)
  }, [book.positions])

  const groupedQuotes = useMemo(() => quoteGroups(quoteIds), [quoteIds])

  useEffect(() => {
    return pollQuotes(groupedQuotes.fast, CRYPTO_POLL_MS, setQuotes)
  }, [groupedQuotes.fast])

  useEffect(() => {
    return pollQuotes(groupedQuotes.slow, STOCK_POLL_MS, setQuotes)
  }, [groupedQuotes.slow])

  useEffect(() => {
    if (!selected) return
    let stop = false
    const id = `${selected.venue}:${selected.symbol}`
    const load = () => {
      void fetchCandles(id, interval)
        .then((rows) => {
          if (stop) return
          setCandles(rows)
          setChartError(rows.length ? null : 'No candles for that market.')
        })
        .catch(() => {
          if (!stop) setChartError('The chart did not load.')
        })
    }
    load()
    const timer = window.setInterval(load, candlePollMs(selected.venue, selected.symbol))
    return () => {
      stop = true
      window.clearInterval(timer)
    }
  }, [selected?.id, selected?.symbol, selected?.venue, interval])

  const session = useMemo(() => liveSession(quotes, selected, now), [quotes, selected, now])
  const ribbon = shownSession(selected?.venue, session)

  const bookValue = book.positions.reduce(
    (sum, position) => sum + marketValue(position, quotes[`${position.venue}:${position.symbol}`]?.price),
    0,
  )
  const visibleFills = viewer?.admin
    ? book.fills
    : book.fills.filter((fill) => fill.person.screenName.toLowerCase() === viewer?.screenName.toLowerCase())

  function chooseInterval(next: Interval) {
    setIntervalChoice(next)
    try {
      window.localStorage.setItem(INTERVAL_KEY, next)
    } catch {
      // storage can be blocked; the choice still holds for this visit
    }
  }

  async function refresh() {
    setBook(await fetchBook())
  }

  async function accept() {
    if (accepting) return
    setAccepting(true)
    try {
      const user = await acceptDisclaimer()
      if (user) setViewer(user)
    } catch (error: unknown) {
      toast({ tone: 'error', title: 'Could not accept', body: error instanceof Error ? error.message : 'Could not accept the disclaimer.' })
    } finally {
      setAccepting(false)
    }
  }

  const stack = <ToastStack toasts={toasts} onDismiss={dismissToast} />

  if (!sessionLoaded) {
    return (
      <div className="app app-sheet">
        {stack}
        <main className="sheet">
          <p className="value-label">Nasdaq for Xitter</p>
          <h1>Loading</h1>
        </main>
      </div>
    )
  }

  if (!viewer) {
    return (
      <div className="app app-sheet">
        {stack}
        <main className="sheet">
          <p className="value-label">Nasdaq for Xitter</p>
          <h1>Log in</h1>
          <p className="hint login-copy">
            Log in with Xitter to see the market. First time here? After signing in you'll accept the disclaimer at nqfx.embie.tech,
            then you can invest.
          </p>
          <a className="invest login-link" href="/api/oauth/start">
            Log in with Xitter
          </a>
        </main>
      </div>
    )
  }

  if (!viewer.compliant) {
    return (
      <div className="app app-sheet">
        {stack}
        <main className="sheet">
          <p className="value-label">Nasdaq for Xitter</p>
          <h1>Disclaimer</h1>
          <p className="hint login-copy">
            NQFX is a simulated market. All money in it — Equicoins and Cash — is play money: you cannot buy it, and you cannot cash it
            out. Nothing here is real money, financial advice, or a chance to win anything of value.
          </p>
          <p className="hint login-copy">
            Real company names and prices are shown for simulation only; NQFX is not affiliated with or endorsed by any of them.
            Access may be restricted if we detect harmful patterns in usage. Full text at{' '}
            <a href="/disclaimer">nqfx.embie.tech/disclaimer</a>.
          </p>
          <p className="hint login-copy">
            By accepting, you confirm you understand this is a game and agree to the disclaimer and terms.
          </p>
          <button type="button" className="invest login-link" disabled={accepting} onClick={() => void accept()}>
            {accepting ? 'Accepting…' : 'I accept the disclaimer'}
          </button>
        </main>
      </div>
    )
  }

  async function trade(orderId: string, request: OrderRequest): Promise<OrderOutcome> {
    const outcome = await placeOrder(orderId, request)
    if (outcome.ok) {
      const venue: Venue =
        request.side === 'buy'
          ? ((request.id.split(':')[0] as Venue | undefined) ?? 'stock')
          : (book.positions.find((position) => position.id === request.positionId)?.venue ?? 'stock')
      toast(outcome.fill ? fillToast(outcome.fill, venue) : { tone: 'success', title: 'Order done', body: outcome.message })
      try {
        await refresh()
      } catch {
        // the book poll retries
      }
    }
    return outcome
  }

  async function withdrawCash(amount: number) {
    const result = await withdrawFor(amount)
    setWithdrawOpen(false)
    toast({
      tone: 'success',
      title: 'Withdrawal sent',
      headline: `${formatUsd(result.cents / 100)} → @${result.screenName}`,
      body: result.short ? 'The desk was short, so the rest is still in Cash.' : 'Equicoins are on their way to your Xitter account.',
    })
    try {
      await refresh()
    } catch {
      // the book poll retries
    }
  }

  return (
    <div className={view === 'discover' ? 'app app-board' : 'app app-sheet app-desk'}>
      {stack}
      <div className="chrome">
        <header className="topbar">
          <p className="mark">
            <span className="mark-text">Nasdaq for Xitter</span>
          </p>
          <nav>
            <button type="button" aria-current={view === 'discover' ? 'page' : undefined} onClick={() => setView('discover')}>
              Discover
            </button>
            <button type="button" aria-current={view === 'portfolio' ? 'page' : undefined} onClick={() => setView('portfolio')}>
              Portfolio
            </button>
          </nav>
          <SessionRibbon id={ribbon.id} label={ribbon.label} title={ribbon.title} now={now} />
          <TickerTape
            positions={[house, ...book.positions]}
            quotes={quotes}
            onSelect={(position) => {
              setSelectedId(position.id)
              setView('discover')
            }}
          />
          <div className="snap">
            <p>
              <span>Book</span>
              <strong>{formatUsd(bookValue)}</strong>
            </p>
            <p>
              <span>Cash</span>
              <strong>{formatUsd(book.nqfxCents / 100)}</strong>
            </p>
            <button type="button" className="launch-open" onClick={() => setWithdrawOpen(true)}>
              Withdraw
            </button>
            <button type="button" className="launch-open launch-primary" onClick={() => setLaunchOpen(true)}>
              Launch a stock
            </button>
            <button
              type="button"
              className="text-btn account-btn"
              title="Log out"
              onClick={() => {
                void logout().then(() => {
                  setViewer(null)
                  setLaunchOpen(false)
                  setWithdrawOpen(false)
                })
              }}
            >
              @{viewer.screenName}
            </button>
          </div>
        </header>
        {!book.durable ? <p className="hint durable">This deploy has no database, so positions will not stick. Set POSTGRES_URL.</p> : null}
      </div>
      {viewer && launchOpen ? (
        <LaunchForm
          nqfxCents={book.nqfxCents}
          onClose={() => setLaunchOpen(false)}
          onLaunched={() => {
            setLaunchOpen(false)
            void refresh()
          }}
        />
      ) : null}
      {viewer && withdrawOpen ? (
        <WithdrawForm nqfxCents={book.nqfxCents} onClose={() => setWithdrawOpen(false)} onWithdraw={withdrawCash} />
      ) : null}
      {view === 'discover' ? (
        <Discover
          house={house}
          positions={book.positions}
          quotes={quotes}
          viewer={viewer}
          desks={book.desks}
          selected={selected}
          onSelect={(position: Position) => setSelectedId(position.id)}
          candles={candles}
          chartError={chartError}
          interval={interval}
          onInterval={chooseInterval}
          cashCents={book.nqfxCents}
          onOrder={trade}
          dock={
            <Blotter
              positions={book.positions}
              fills={visibleFills}
              quotes={quotes}
              selectedId={selected?.id ?? null}
              onSelect={(position: Position) => setSelectedId(position.id)}
            />
          }
          onLogoSaved={() => {
            if (!quoteIds.length) return
            void fetchQuotes(quoteIds).then((rows) => {
              setQuotes((current) => {
                const next = { ...current }
                for (const row of rows) next[row.id] = row
                return next
              })
            })
          }}
        />
      ) : (
        <Portfolio
          viewer={viewer}
          positions={book.positions}
          fills={visibleFills}
          quotes={quotes}
          desks={book.desks}
          nqfxCents={book.nqfxCents}
          onWithdraw={() => setWithdrawOpen(true)}
          onClose={async (position, cash) => {
            try {
              const result = await closeFor(position.id, cash)
              if (result.cash && result.screenName && typeof result.cents === 'number') {
                toast({
                  tone: 'success',
                  title: 'Position closed',
                  headline: `${position.label} · ${formatUsd(result.cents / 100)} → @${result.screenName}`,
                  body: 'Paid out in Equicoins on Xitter.',
                })
              } else {
                toast({ tone: 'info', title: 'Position closed', headline: position.label, body: 'Closed without sending Equicoins.' })
              }
            } catch (error: unknown) {
              toast({ tone: 'error', title: "Couldn't close", body: error instanceof Error ? error.message : 'Could not close.' })
              return
            }
            try {
              await refresh()
            } catch {
              // the book poll retries
            }
          }}
          onSellToCash={async (position) => {
            // A whole-position sale cannot fill twice: a repeat finds the position already closed.
            const outcome = await trade(newOrderId(), { side: 'sell', positionId: position.id })
            if (!outcome.ok) toast({ tone: 'error', title: "Couldn't sell", body: outcome.message })
          }}
          onOpened={() => {
            void refresh()
          }}
        />
      )}
    </div>
  )
}
