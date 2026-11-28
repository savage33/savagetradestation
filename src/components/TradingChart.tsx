import React, { useEffect, useRef, useState } from 'react';
import {
  createChart,
  CandlestickSeries,
  LineSeries,
  AreaSeries,
  HistogramSeries,
  createSeriesMarkers,
  ColorType,
  CrosshairMode,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
  type SeriesMarker,
  type Time,
} from 'lightweight-charts';
import type { Candle, ChartDrawing, ChartType, IndicatorId } from '../types/trading';
import {
  calcATR,
  calcBollinger,
  calcEMA,
  calcMACD,
  calcRSI,
  calcSMA,
  calcVWAP,
  type ScriptRunResult,
} from '../lib/indicators';

interface TradingChartProps {
  candles: Candle[];
  symbol: string;
  precision: number;
  chartType: ChartType;
  indicators: IndicatorId[];
  drawings: ChartDrawing[];
  scriptResult: ScriptRunResult | null;
  theme: 'dark' | 'light';
  upColor: string;
  downColor: string;
  showGrid: boolean;
  drawingMode: boolean;
  onAddDrawing: (price: number) => void;
}

export const TradingChart: React.FC<TradingChartProps> = ({
  candles,
  symbol,
  precision,
  chartType,
  indicators,
  drawings,
  scriptResult,
  theme,
  upColor,
  downColor,
  showGrid,
  drawingMode,
  onAddDrawing,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    rsi?: number;
  } | null>(null);

  const drawingModeRef = useRef(drawingMode);
  drawingModeRef.current = drawingMode;
  const onAddDrawingRef = useRef(onAddDrawing);
  onAddDrawingRef.current = onAddDrawing;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isDark = theme === 'dark';
    const bgColor = isDark ? '#0D131F' : '#FFFFFF';
    const textColor = isDark ? '#94A3B8' : '#475569';
    const gridColor = showGrid
      ? isDark
        ? 'rgba(148, 163, 184, 0.07)'
        : 'rgba(15, 23, 42, 0.06)'
      : 'transparent';
    const borderColor = isDark ? '#1E293B' : '#E2E8F0';

    const chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: bgColor },
        textColor,
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: isDark ? 'rgba(56, 189, 248, 0.4)' : 'rgba(14, 165, 233, 0.5)', width: 1, style: 2 },
        horzLine: { color: isDark ? 'rgba(56, 189, 248, 0.4)' : 'rgba(14, 165, 233, 0.5)', width: 1, style: 2 },
      },
      rightPriceScale: {
        borderColor,
        scaleMargins: { top: 0.08, bottom: 0.2 },
      },
      timeScale: {
        borderColor,
        timeVisible: true,
        secondsVisible: false,
      },
    });
    chartRef.current = chart;

    if (candles.length === 0) {
      return () => {
        chart.remove();
        chartRef.current = null;
      };
    }

    // 1. Primary Price Series
    let mainSeries: ISeriesApi<'Candlestick' | 'Line' | 'Area'>;
    const priceFormat = {
      type: 'price' as const,
      precision,
      minMove: Number((10 ** -precision).toFixed(precision)),
    };

    if (chartType === 'line') {
      mainSeries = chart.addSeries(LineSeries, {
        color: '#38BDF8',
        lineWidth: 2,
        priceFormat,
      });
      mainSeries.setData(candles.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    } else if (chartType === 'area') {
      mainSeries = chart.addSeries(AreaSeries, {
        lineColor: '#38BDF8',
        topColor: 'rgba(56, 189, 248, 0.28)',
        bottomColor: 'rgba(56, 189, 248, 0.02)',
        lineWidth: 2,
        priceFormat,
      });
      mainSeries.setData(candles.map((c) => ({ time: c.time as UTCTimestamp, value: c.close })));
    } else {
      const isHollow = chartType === 'hollow';
      mainSeries = chart.addSeries(CandlestickSeries, {
        upColor: isHollow ? 'transparent' : upColor,
        downColor,
        borderUpColor: upColor,
        borderDownColor: downColor,
        wickUpColor: upColor,
        wickDownColor: downColor,
        priceFormat,
      });
      mainSeries.setData(
        candles.map((c) => ({
          time: c.time as UTCTimestamp,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
        }))
      );
    }

    // 2. Volume Histogram on Pane 0 bottom overlay
    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });
    volSeries.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)',
      }))
    );

    // 3. Saved Horizontal Support/Resistance Lines
    for (const d of drawings) {
      if (d.type === 'horizontal_line') {
        mainSeries.createPriceLine({
          price: d.price,
          color: d.color || '#F59E0B',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: d.label || 'Seviye',
        });
      }
    }

    // 4. Main Overlay Indicators
    const addOverlayLine = (points: Array<{ time: number; value: number }>, color: string, title: string, lineWidth = 1.5) => {
      if (points.length === 0) return;
      const s = chart.addSeries(LineSeries, {
        color,
        lineWidth: lineWidth as 1 | 2 | 3 | 4,
        priceLineVisible: false,
        lastValueVisible: false,
        title,
      });
      s.setData(points.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
    };

    if (indicators.includes('SMA20')) addOverlayLine(calcSMA(candles, 20), '#38BDF8', 'SMA20');
    if (indicators.includes('SMA50')) addOverlayLine(calcSMA(candles, 50), '#A855F7', 'SMA50');
    if (indicators.includes('EMA12')) addOverlayLine(calcEMA(candles, 12), '#F59E0B', 'EMA12');
    if (indicators.includes('EMA26')) addOverlayLine(calcEMA(candles, 26), '#EC4899', 'EMA26');
    if (indicators.includes('VWAP')) addOverlayLine(calcVWAP(candles), '#14B8A6', 'VWAP');
    if (indicators.includes('BB')) {
      const bb = calcBollinger(candles, 20, 2);
      addOverlayLine(bb.upper, 'rgba(56, 189, 248, 0.7)', 'BB Upper', 1);
      addOverlayLine(bb.middle, 'rgba(148, 163, 184, 0.6)', 'BB Mid', 1);
      addOverlayLine(bb.lower, 'rgba(56, 189, 248, 0.7)', 'BB Lower', 1);
    }

    // 5. Custom Script Plots & Buy/Sell Markers
    if (scriptResult && !scriptResult.error) {
      for (const p of scriptResult.plots) {
        addOverlayLine(p.points, p.color, p.name, 2);
      }
      if (scriptResult.signals.length > 0) {
        const markers: SeriesMarker<Time>[] = scriptResult.signals.map((sig) => ({
          time: sig.time as UTCTimestamp,
          position: sig.type === 'BUY' ? 'belowBar' : 'aboveBar',
          color: sig.type === 'BUY' ? '#10B981' : '#EF4444',
          shape: sig.type === 'BUY' ? 'arrowUp' : 'arrowDown',
          text: sig.label,
        }));
        createSeriesMarkers(mainSeries, markers);
      }
    }

    // 6. Oscillator Sub-Panes (RSI, MACD, ATR)
    let nextPane = 1;
    const rsiData = calcRSI(candles, 14);
    const rsiMap = new Map(rsiData.map((p) => [p.time, p.value]));

    if (indicators.includes('RSI') && rsiData.length > 0) {
      const rsiSeries = chart.addSeries(
        LineSeries,
        {
          color: '#A855F7',
          lineWidth: 2,
          title: 'RSI (14)',
          priceLineVisible: false,
        },
        nextPane
      );
      rsiSeries.setData(rsiData.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      rsiSeries.createPriceLine({ price: 70, color: 'rgba(239, 68, 68, 0.45)', lineStyle: 2, lineWidth: 1, axisLabelVisible: false, title: '70' });
      rsiSeries.createPriceLine({ price: 30, color: 'rgba(16, 185, 129, 0.45)', lineStyle: 2, lineWidth: 1, axisLabelVisible: false, title: '30' });
      nextPane++;
    }

    if (indicators.includes('MACD')) {
      const macdData = calcMACD(candles, 12, 26, 9);
      if (macdData.length > 0) {
        const histSeries = chart.addSeries(
          HistogramSeries,
          { title: 'MACD Hist', priceLineVisible: false },
          nextPane
        );
        histSeries.setData(
          macdData.map((p) => ({
            time: p.time as UTCTimestamp,
            value: p.histogram,
            color: p.histogram >= 0 ? 'rgba(16, 185, 129, 0.6)' : 'rgba(239, 68, 68, 0.6)',
          }))
        );
        const macdLine = chart.addSeries(LineSeries, { color: '#38BDF8', lineWidth: 1, title: 'MACD', priceLineVisible: false }, nextPane);
        macdLine.setData(macdData.map((p) => ({ time: p.time as UTCTimestamp, value: p.macd })));
        const sigLine = chart.addSeries(LineSeries, { color: '#F59E0B', lineWidth: 1, title: 'Signal', priceLineVisible: false }, nextPane);
        sigLine.setData(macdData.map((p) => ({ time: p.time as UTCTimestamp, value: p.signal })));
        nextPane++;
      }
    }

    if (indicators.includes('ATR')) {
      const atrData = calcATR(candles, 14);
      if (atrData.length > 0) {
        const atrSeries = chart.addSeries(LineSeries, { color: '#14B8A6', lineWidth: 1, title: 'ATR (14)', priceLineVisible: false }, nextPane);
        atrSeries.setData(atrData.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
        nextPane++;
      }
    }

    // Crosshair hover OHLCV readout
    const candleMap = new Map(candles.map((c) => [c.time, c]));
    chart.subscribeCrosshairMove((param) => {
      if (!param.time) {
        const last = candles[candles.length - 1];
        if (last) setHoverInfo({ ...last, rsi: rsiMap.get(last.time) });
        return;
      }
      const c = candleMap.get(Number(param.time));
      if (c) setHoverInfo({ ...c, rsi: rsiMap.get(c.time) });
    });

    // Click to place Horizontal Support/Resistance line
    chart.subscribeClick((param) => {
      if (!drawingModeRef.current || !param.point) return;
      const price = mainSeries.coordinateToPrice(param.point.y);
      if (price !== null && Number.isFinite(price)) {
        onAddDrawingRef.current(Number(price.toFixed(precision)));
      }
    });

    const last = candles[candles.length - 1];
    if (last) setHoverInfo({ ...last, rsi: rsiMap.get(last.time) });

    chart.timeScale().fitContent();

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
        }
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, [candles, chartType, indicators, drawings, scriptResult, theme, upColor, downColor, showGrid, precision]);

  const fmt = (n?: number) => (n !== undefined ? n.toFixed(precision) : '-');
  const isUp = hoverInfo ? hoverInfo.close >= hoverInfo.open : true;

  return (
    <div className="relative w-full h-full min-h-[440px]">
      {hoverInfo && (
        <div className="pointer-events-none absolute top-2.5 left-3 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums bg-white/85 dark:bg-[#0D131F]/85 backdrop-blur-sm px-2.5 py-1 rounded-md border border-slate-200/70 dark:border-slate-800/80">
          <span className="font-semibold text-slate-900 dark:text-slate-100">{symbol}</span>
          <span className="text-slate-500">
            O <span className={isUp ? 'text-emerald-500' : 'text-rose-500'}>{fmt(hoverInfo.open)}</span>
          </span>
          <span className="text-slate-500">
            H <span className={isUp ? 'text-emerald-500' : 'text-rose-500'}>{fmt(hoverInfo.high)}</span>
          </span>
          <span className="text-slate-500">
            L <span className={isUp ? 'text-emerald-500' : 'text-rose-500'}>{fmt(hoverInfo.low)}</span>
          </span>
          <span className="text-slate-500">
            C <span className={isUp ? 'text-emerald-500' : 'text-rose-500'}>{fmt(hoverInfo.close)}</span>
          </span>
          <span className="text-slate-500">
            Vol <span className="text-slate-700 dark:text-slate-300">{hoverInfo.volume.toLocaleString()}</span>
          </span>
          {hoverInfo.rsi !== undefined && (
            <span className="text-purple-500">RSI {hoverInfo.rsi.toFixed(1)}</span>
          )}
        </div>
      )}

      {drawingMode && (
        <div className="pointer-events-none absolute top-2.5 right-16 z-10 text-xs font-medium text-amber-500 bg-amber-500/10 border border-amber-500/30 px-2.5 py-1 rounded-md">
          Fiyat seviyesi eklemek için grafik üzerinde tıklayın
        </div>
      )}

      <div
        ref={containerRef}
        className={`w-full h-full ${drawingMode ? 'cursor-crosshair' : ''}`}
      />
    </div>
  );
};
