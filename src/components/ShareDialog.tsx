import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { CARD_SIZE, cardFileName, renderCard, type ShareCard } from '../lib/shareCard'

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
      // Cmd/Ctrl+C copies the image unless the person is copying selected text.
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
          <h2 id="share-title">Share</h2>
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
                {KIND_LABEL[item]}
              </button>
            ))}
          </div>
          <button type="button" className="share-x" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="share-stage">
          <div
            className="share-frame"
            style={{ aspectRatio: `${size.width} / ${size.height}`, '--ratio': size.width / size.height } as CSSProperties}
          >
            {ready ? (
              <img src={ready.url} alt={card ? `${KIND_LABEL[kind]} card: ${card.title}` : ''} />
            ) : failed ? (
              <p className="share-failed">{failed}</p>
            ) : null}
          </div>
        </div>
        <div className="share-actions">
          <p className="share-note">{copied === 'failed' ? "Couldn't copy here. Download it instead." : 'Paste it into a post on Xitter.'}</p>
          {canShare ? (
            <button type="button" className="share-secondary" onClick={() => void share()}>
              Share…
            </button>
          ) : null}
          {ready ? (
            <a className={canCopy ? 'share-secondary' : 'share-primary'} href={ready.url} download={fileName}>
              Download
            </a>
          ) : (
            <span className="share-secondary" aria-disabled="true">
              Download
            </span>
          )}
          {canCopy ? (
            <button type="button" className="share-primary" disabled={!ready} onClick={() => void copy()}>
              {copied === 'ok' ? 'Copied' : 'Copy image'}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
