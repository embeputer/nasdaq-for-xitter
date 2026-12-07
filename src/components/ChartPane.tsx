import { ColorType, createChart, CandlestickSeries, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts'
import { useEffect, useRef } from 'react'
import type { Candle, Quote } from '../types'

export function chartScaleAction(fittedId: string | null, seriesId: string, count: number): 'fit' | 'keep' | 'wait' {
  if (fittedId === seriesId) return 'keep'
  return count > 0 ? 'fit' : 'wait'
}

export function ChartPane({ candles, quote, seriesId }: { candles: Candle[]; quote: Quote | null; seriesId: string }) {
  const host = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const fittedId = useRef<string | null>(null)

  useEffect(() => {
    const node = host.current
    if (!node) return
    const chart = createChart(node, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#0b0e13' },
        textColor: '#7b8594',
        fontSize: 11,
        fontFamily: '"Geist Mono Variable", ui-monospace, "SF Mono", Menlo, Consolas, monospace',
      },
      grid: {
        vertLines: { color: '#141922' },
        horzLines: { color: '#141922' },
      },
      rightPriceScale: { borderColor: '#1c2330' },
      timeScale: { borderColor: '#1c2330', timeVisible: true, secondsVisible: false },
      crosshair: {
        vertLine: { color: '#3a4456', labelBackgroundColor: '#1c2330' },
        horzLine: { color: '#3a4456', labelBackgroundColor: '#1c2330' },
      },
    })
    const series = chart.addSeries(CandlestickSeries, {
      upColor: '#1fcf8f',
      downColor: '#f0475c',
      borderVisible: false,
      wickUpColor: '#1fcf8f',
      wickDownColor: '#f0475c',
      priceLineColor: '#7b8594',
    })
    chartRef.current = chart
    seriesRef.current = series
    return () => {
      chart.remove()
      chartRef.current = null
      seriesRef.current = null
    }
  }, [])

  useEffect(() => {
    const series = seriesRef.current
    const chart = chartRef.current
    if (!series || !chart) return
    const action = chartScaleAction(fittedId.current, seriesId, candles.length)
    const range = action === 'keep' ? chart.timeScale().getVisibleLogicalRange() : null
    series.setData(
      candles.map((candle) => ({
        time: candle.time as UTCTimestamp,
        open: candle.open,
        high: candle.high,
        low: candle.low,
        close: candle.close,
      })),
    )
    if (action === 'fit') {
      chart.timeScale().fitContent()
      fittedId.current = seriesId
      return
    }
    if (range && range.from <= range.to) chart.timeScale().setVisibleLogicalRange(range)
  }, [candles, seriesId])

  useEffect(() => {
    const series = seriesRef.current
    const last = candles.at(-1)
    if (!series || !quote || !last) return
    series.update({
      time: last.time as UTCTimestamp,
      open: last.open,
      high: Math.max(last.high, quote.price),
      low: Math.min(last.low, quote.price),
      close: quote.price,
    })
  }, [candles, quote])

  return <div className="chart" ref={host} />
}
