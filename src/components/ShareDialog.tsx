import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { CARD_SIZE, SCALE, cardFileName, renderCard, type ShareCard } from '../lib/shareCard'

export type ShareKind = ShareCard['kind']

const KIND_LABEL: Record<ShareKind, string> = { position: 'Position', chart: 'Chart' }

/** Shows a share card as an image, with copy, download and the system share sheet. */
export function ShareDialog({
  cards,
  initial,
  onClose,
}: {
  cards: Partial<Record<ShareKind, ShareCard>>
  initial: ShareKind
  onClose: () => void
}) {
  const kinds = (['position', 'chart'] as const).filter((kind) => cards[kind])
  const [kind, setKind] = useState<ShareKind>(cards[initial] ? initial : (kinds[0] ?? initial))
  const [image, setImage] = useState<{ kind: ShareKind; blob: Blob; url: string } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null)
  const copiedTimer = useRef(0)
  const card = cards[kind]
  const size = CARD_SIZE[kind]
  const ready = image && image.kind === kind ? image : null
  const fileName = card ? cardFileName(card) : 'nqfx.png'
  const file = ready ? new File([ready.blob], fileName, { type: 'image/png' }) : null
  const canShare = Boolean(file && typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] }))
  const canCopy = typeof window !== 'undefined' && 'ClipboardItem' in window && Boolean(navigator.clipboard?.write)
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
  const ticker = card?.title.split(' - ')[0] ?? ''

  const copy = useCallback(async () => {
    if (!ready) return
    window.clearTimeout(copiedTimer.current)
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': ready.blob })])
      setCopied('ok')
    } catch {
      setCopied('failed')
    }
    copiedTimer.current = window.setTimeout(() => setCopied(null), 2000)
  }, [ready])

  useEffect(() => () => window.clearTimeout(copiedTimer.current), [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
      // ⌘C / Ctrl+C copies the image unless the person is copying selected text.
      const selected = window.getSelection()?.toString()
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c' && !selected && canCopy) {
        event.preventDefault()
        void copy()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, copy, canCopy])

  useEffect(() => {
    if (!card) return
    let stale = false
    let url = ''
    renderCard(card)
      .then((blob) => {
        if (stale) return
        url = URL.createObjectURL(blob)
        setImage({ kind: card.kind, blob, url })
        setFailed(null)
      })
      .catch((error: unknown) => {
        if (!stale) setFailed(error instanceof Error ? error.message : 'Could not make the image.')
      })
    return () => {
      stale = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [card])

  async function share() {
    if (!file) return
    try {
      await navigator.share({ files: [file] })
    } catch {
      // Closing the share sheet lands here too; nothing to report.
    }
  }

  return (
    <div className="toast-scrim share-scrim" onMouseDown={onClose}>
      <div
        className="share-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="share-head">
          <div className="share-heading">
            <h2 id="share-title">Share {ticker}</h2>
            <p>
              {size.width * SCALE} × {size.height * SCALE} · PNG
            </p>
          </div>
          {kinds.length > 1 ? (
            <div className="share-kinds" role="tablist" aria-label="Card">
              {kinds.map((item) => (
                <button
                  key={item}
                  type="button"
                  role="tab"
                  aria-selected={item === kind}
                  onClick={() => {
                    setKind(item)
                    setCopied(null)
                  }}
                >
                  {item === 'position' ? <PositionGlyph /> : <ChartGlyph />}
                  {KIND_LABEL[item]}
                </button>
              ))}
            </div>
          ) : null}
          <button type="button" className="share-x" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
              <path d="M2.5 2.5l7 7m0-7l-7 7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className="share-stage">
          <div className="share-frame" style={{ aspectRatio: `${size.width} / ${size.height}`, '--ratio': size.width / size.height } as CSSProperties}>
            {ready ? (
              <img key={ready.url} src={ready.url} alt={card ? `${KIND_LABEL[kind]} card: ${card.title}` : ''} />
            ) : failed ? (
              <p className="share-failed">{failed}</p>
            ) : (
              <span className="share-skeleton" aria-label="Drawing the card" />
            )}
          </div>
        </div>
        <div className="share-actions">
          {canCopy ? (
            <button
              type="button"
              className={`share-primary${copied === 'ok' ? ' done' : ''}`}
              disabled={!ready}
              onClick={() => void copy()}
            >
              {copied === 'ok' ? <CheckGlyph /> : <CopyGlyph />}
              {copied === 'ok' ? 'Copied' : copied === 'failed' ? "Couldn't copy" : 'Copy image'}
            </button>
          ) : null}
          {ready ? (
            <a className={canCopy ? 'share-secondary' : 'share-primary'} href={ready.url} download={fileName}>
              <DownloadGlyph />
              Download
            </a>
          ) : (
            <span className="share-secondary" aria-disabled="true">
              <DownloadGlyph />
              Download
            </span>
          )}
          {canShare ? (
            <button type="button" className="share-secondary" onClick={() => void share()}>
              <ShareGlyph />
              Share…
            </button>
          ) : null}
        </div>
        <p className="share-hint">
          {canCopy ? (
            <>
              <kbd>{mac ? '⌘' : 'Ctrl'}</kbd>
              <kbd>C</kbd> copies it. Paste it into a post on Xitter.
            </>
          ) : (
            'Download it, then attach it to a post on Xitter.'
          )}
        </p>
      </div>
    </div>
  )
}

function Glyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

const CopyGlyph = () => <Glyph d="M5.5 5.5V3.25c0-.41.34-.75.75-.75h6.5c.41 0 .75.34.75.75v6.5c0 .41-.34.75-.75.75H10.5M3.25 5.5h6.5c.41 0 .75.34.75.75v6.5c0 .41-.34.75-.75.75h-6.5a.75.75 0 0 1-.75-.75v-6.5c0-.41.34-.75.75-.75z" />
const CheckGlyph = () => <Glyph d="M3.5 8.5l3 3 6-7" />
const DownloadGlyph = () => <Glyph d="M8 2.5v8M4.75 7.5 8 10.75l3.25-3.25M3 13.5h10" />
const ShareGlyph = () => <Glyph d="M8 1.5v8.5M4.75 4.75 8 1.5l3.25 3.25M3 8.5v5h10v-5" />
const PositionGlyph = () => <Glyph d="M2.5 13.5h11M4.5 11V8M8 11V4.5M11.5 11V6.5" />
const ChartGlyph = () => <Glyph d="M2.5 11.5l3.5-4 3 2.5 4.5-6" />
