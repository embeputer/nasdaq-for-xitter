import { useEffect, useState } from 'react'
import { cardFileName, renderCard, type ShareCard } from '../lib/shareCard'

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
  const [status, setStatus] = useState<string | null>(null)
  const card = cards[kind]

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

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

  const ready = image && image.kind === kind ? image : null
  const fileName = card ? cardFileName(card) : 'nqfx.png'
  const file = ready ? new File([ready.blob], fileName, { type: 'image/png' }) : null
  const canShare = Boolean(file && typeof navigator !== 'undefined' && navigator.canShare?.({ files: [file] }))
  const canCopy = typeof window !== 'undefined' && 'ClipboardItem' in window && Boolean(navigator.clipboard?.write)

  async function copy() {
    if (!ready) return
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': ready.blob })])
      setStatus('Copied. Paste it into a post.')
    } catch {
      setStatus("Couldn't copy here. Download it instead.")
    }
  }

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
                    setStatus(null)
                  }}
                >
                  {KIND_LABEL[item]}
                </button>
              ))}
            </div>
          ) : null}
          <button type="button" className="toast-x" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </header>
        <div className={`share-preview share-${kind}`}>
          {ready ? (
            <img src={ready.url} alt={card ? `${KIND_LABEL[kind]} card: ${card.title}` : ''} />
          ) : (
            <p className="hint">{failed ?? 'Drawing…'}</p>
          )}
        </div>
        <div className="share-actions">
          {canCopy ? (
            <button type="button" className="invest" disabled={!ready} onClick={() => void copy()}>
              Copy image
            </button>
          ) : null}
          {ready ? (
            <a className={canCopy ? 'share-secondary' : 'invest'} href={ready.url} download={fileName}>
              Download
            </a>
          ) : null}
          {canShare ? (
            <button type="button" className="share-secondary" onClick={() => void share()}>
              Share…
            </button>
          ) : null}
        </div>
        {status ? (
          <p className="share-status" role="status">
            {status}
          </p>
        ) : null}
      </div>
    </div>
  )
}
