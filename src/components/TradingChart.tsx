import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import type { Candle, ChartDrawing, ChartType, DrawingPoint, DrawingTool, IndicatorId } from '../types/trading';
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
  livePrice: number;
  chartType: ChartType;
  indicators: IndicatorId[];
  drawings: ChartDrawing[];
  scriptResult: ScriptRunResult | null;
  theme: 'dark' | 'light';
  upColor: string;
  downColor: string;
  showGrid: boolean;
  activeTool: DrawingTool;
  drawingColor: string;
  orderLevels?: { sl?: number; tp?: number };
  onAddDrawing: (drawing: ChartDrawing) => void;
  onQuickTradeClick: (side: 'BUY' | 'SELL') => void;
}

interface ScreenShape {
  id: string;
  type: ChartDrawing['type'];
  coords: Array<{ x: number; y: number }>;
  color: string;
  label?: string;
}

export const TradingChart: React.FC<TradingChartProps> = ({
  candles,
  symbol,
  precision,
  livePrice,
  chartType,
  indicators,
  drawings,
  scriptResult,
  theme,
  upColor,
  downColor,
  showGrid,
  activeTool,
  drawingColor,
  orderLevels,
  onAddDrawing,
  onQuickTradeClick,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<'Candlestick' | 'Line' | 'Area'> | null>(null);

  const [hoverInfo, setHoverInfo] = useState<{
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    rsi?: number;
  } | null>(null);

  const [draftPoints, setDraftPoints] = useState<DrawingPoint[]>([]);
  const [cursorPx, setCursorPx] = useState<{ x: number; y: number } | null>(null);
  const [screenShapes, setScreenShapes] = useState<ScreenShape[]>([]);
  const [textModalPoint, setTextModalPoint] = useState<DrawingPoint | null>(null);
  const [textDraft, setTextDraft] = useState('');

  const activeToolRef = useRef(activeTool);
  activeToolRef.current = activeTool;
  const drawingColorRef = useRef(drawingColor);
  drawingColorRef.current = drawingColor;
  const draftPointsRef = useRef(draftPoints);
  draftPointsRef.current = draftPoints;
  const candlesRef = useRef(candles);
  candlesRef.current = candles;
  const drawingsRef = useRef(drawings);
  drawingsRef.current = drawings;

  useEffect(() => {
    setDraftPoints([]);
    setTextModalPoint(null);
  }, [activeTool, symbol]);

  // Convert (time, price) anchored geometric drawings into live pixel coordinates
  const recomputeOverlayCoords = useCallback(() => {
    const chart = chartRef.current;
    const series = mainSeriesRef.current;
    const cs = candlesRef.current;
    if (!chart || !series || cs.length === 0) {
      setScreenShapes([]);
      return;
    }
    const ts = chart.timeScale();
    const stepSec = cs.length > 1 ? Math.max(60, cs[1].time - cs[0].time) : 3600;
    const firstCandle = cs[0];

    const toCoord = (pt: DrawingPoint): { x: number; y: number } | null => {
      let x: number | null = ts.timeToCoordinate(pt.time as UTCTimestamp) as number | null;
      if (x === null && firstCandle) {
        // Interpolate coordinate if time is slightly outside bar timestamps
        const x0 = ts.timeToCoordinate(firstCandle.time as UTCTimestamp);
        const lastCandle = cs[cs.length - 1];
        const xN = ts.timeToCoordinate(lastCandle.time as UTCTimestamp);
        if (x0 !== null && xN !== null && lastCandle.time > firstCandle.time) {
          const ratio = (pt.time - firstCandle.time) / (lastCandle.time - firstCandle.time);
          x = Number(x0) + ratio * (Number(xN) - Number(x0));
        } else {
          const barOffset = (pt.time - firstCandle.time) / stepSec;
          const x1 = cs.length > 1 ? ts.timeToCoordinate(cs[1].time as UTCTimestamp) : null;
          if (x0 !== null && x1 !== null) {
            x = Number(x0) + barOffset * (Number(x1) - Number(x0));
          }
        }
      }
      const y = series.priceToCoordinate(pt.price);
      if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { x: Number(x), y: Number(y) };
    };

    const mapped: ScreenShape[] = [];
    for (const d of drawingsRef.current) {
      if (d.type === 'horizontal_line') continue; // Rendered natively by priceLine
      const pts = d.points || [];
      const coords: Array<{ x: number; y: number }> = [];
      let valid = true;
      for (const p of pts) {
        const c = toCoord(p);
        if (!c) {
          valid = false;
          break;
        }
        coords.push(c);
      }
      if (valid && coords.length > 0) {
        mapped.push({ id: d.id, type: d.type, coords, color: d.color, label: d.label });
      }
    }
    setScreenShapes(mapped);
  }, []);

  useEffect(() => {
    recomputeOverlayCoords();
  }, [drawings, candles, recomputeOverlayCoords]);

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
        mainSeriesRef.current = null;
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
      mainSeries = chart.addSeries(LineSeries, { color: '#38BDF8', lineWidth: 2, priceFormat });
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
    mainSeriesRef.current = mainSeries;

    // 2. Volume Histogram
    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });
    chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    volSeries.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)',
      }))
    );

    // 3. Horizontal Price Lines + Active Order SL/TP Levels
    for (const d of drawings) {
      if (d.type === 'horizontal_line') {
        const linePrice = d.points?.[0]?.price ?? d.price;
        if (linePrice !== undefined) {
          mainSeries.createPriceLine({
            price: linePrice,
            color: d.color || '#F59E0B',
            lineWidth: 1,
            lineStyle: 2,
            axisLabelVisible: true,
            title: d.label || 'Seviye',
          });
        }
      }
    }
    if (orderLevels?.sl && Number.isFinite(orderLevels.sl)) {
      mainSeries.createPriceLine({
        price: orderLevels.sl,
        color: '#EF4444',
        lineWidth: 1,
        lineStyle: 1,
        axisLabelVisible: true,
        title: 'SL',
      });
    }
    if (orderLevels?.tp && Number.isFinite(orderLevels.tp)) {
      mainSeries.createPriceLine({
        price: orderLevels.tp,
        color: '#10B981',
        lineWidth: 1,
        lineStyle: 1,
        axisLabelVisible: true,
        title: 'TP',
      });
    }

    // 4. Overlay Technical Indicators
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

    // 5. Custom Python/JS Script Plots & Buy/Sell Markers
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

    // 6. Oscillator Sub-Panes
    let nextPane = 1;
    const rsiData = calcRSI(candles, 14);
    const rsiMap = new Map(rsiData.map((p) => [p.time, p.value]));

    if (indicators.includes('RSI') && rsiData.length > 0) {
      const rsiSeries = chart.addSeries(
        LineSeries,
        { color: '#A855F7', lineWidth: 2, title: 'RSI (14)', priceLineVisible: false },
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
        const histSeries = chart.addSeries(HistogramSeries, { title: 'MACD Hist', priceLineVisible: false }, nextPane);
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

    // Hover OHLCV + Rubber-band draft cursor tracking
    const candleMap = new Map(candles.map((c) => [c.time, c]));
    chart.subscribeCrosshairMove((param) => {
      if (param.point) setCursorPx({ x: param.point.x, y: param.point.y });
      if (!param.time) {
        const last = candles[candles.length - 1];
        if (last) setHoverInfo({ ...last, rsi: rsiMap.get(last.time) });
        return;
      }
      const c = candleMap.get(Number(param.time));
      if (c) setHoverInfo({ ...c, rsi: rsiMap.get(c.time) });
    });

    // Multi-click Geometric Drawing Tool Handler
    chart.subscribeClick((param) => {
      const tool = activeToolRef.current;
      if (tool === 'cursor' || !param.point) return;

      const price = mainSeries.coordinateToPrice(param.point.y);
      if (price === null || !Number.isFinite(price)) return;

      let timeNum = param.time ? Number(param.time) : undefined;
      if (timeNum === undefined) {
        const t = chart.timeScale().coordinateToTime(param.point.x);
        if (t !== null) timeNum = Number(t);
        else timeNum = candles[candles.length - 1]?.time ?? Math.floor(Date.now() / 1000);
      }

      const pt: DrawingPoint = { time: timeNum, price: Number(price.toFixed(precision)) };
      const col = drawingColorRef.current;

      if (tool === 'horizontal_line') {
        onAddDrawing({
          id: `drw_${Date.now()}`,
          type: 'horizontal_line',
          points: [pt],
          color: col,
          label: `${pt.price}`,
        });
        return;
      }

      if (tool === 'text') {
        setTextModalPoint(pt);
        return;
      }

      const nextDraft = [...draftPointsRef.current, pt];
      const requiredCount = tool === 'triangle' ? 3 : 2;
      if (nextDraft.length >= requiredCount) {
        onAddDrawing({
          id: `drw_${Date.now()}`,
          type: tool,
          points: nextDraft,
          color: col,
        });
        setDraftPoints([]);
      } else {
        setDraftPoints(nextDraft);
      }
    });

    // Keep SVG geometric shapes synced with chart pan & zoom
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      requestAnimationFrame(recomputeOverlayCoords);
    });

    const last = candles[candles.length - 1];
    if (last) setHoverInfo({ ...last, rsi: rsiMap.get(last.time) });

    chart.timeScale().fitContent();
    requestAnimationFrame(recomputeOverlayCoords);

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
          requestAnimationFrame(recomputeOverlayCoords);
        }
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
    };
  }, [candles, chartType, indicators, drawings, scriptResult, theme, upColor, downColor, showGrid, precision, orderLevels, onAddDrawing, recomputeOverlayCoords]);

  // Convert active draft points into pixel coords for live rubber-band drawing preview
  const draftCoords = draftPoints
    .map((pt) => {
      const x = chartRef.current?.timeScale().timeToCoordinate(pt.time as UTCTimestamp);
      const y = mainSeriesRef.current?.priceToCoordinate(pt.price);
      if (x == null || y == null) return null;
      return { x: Number(x), y: Number(y) };
    })
    .filter((p): p is { x: number; y: number } => p !== null);

  const fmt = (n?: number) => (n !== undefined ? n.toFixed(precision) : '-');
  const isUp = hoverInfo ? hoverInfo.close >= hoverInfo.open : true;

  const toolHints: Record<DrawingTool, string> = {
    cursor: '',
    horizontal_line: 'Yatay çizgi için grafikte 1 noktaya tıklayın',
    trend_line: `Trend çizgisi: ${draftPoints.length}/2 nokta seçin`,
    rectangle: `Dikdörtgen: ${draftPoints.length}/2 köşe seçin`,
    triangle: `Üçgen: ${draftPoints.length}/3 köşe seçin`,
    circle: `Daire: ${draftPoints.length === 0 ? 'Merkez noktasını seçin' : 'Yarıçap noktasını seçin'}`,
    text: 'Metin etiketi eklemek için grafikte tıklayın',
  };

  return (
    <div className="relative w-full h-full min-h-[480px] select-none">
      {/* OHLCV Info + TradingView-style Quick Spread Buy/Sell Box */}
      <div className="pointer-events-none absolute top-2.5 left-3 z-20 flex flex-col gap-1.5">
        {hoverInfo && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono tabular-nums bg-white/85 dark:bg-[#0D131F]/85 backdrop-blur-sm px-2.5 py-1 rounded-md border border-slate-200/70 dark:border-slate-800/80">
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

        {/* TradingView-style Quick Sell / Buy Spread Buttons */}
        <div className="pointer-events-auto inline-flex items-center gap-1 self-start">
          <button
            type="button"
            onClick={() => onQuickTradeClick('SELL')}
            className="flex flex-col items-start px-2.5 py-1 rounded-md border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 text-rose-500 transition-colors"
          >
            <span className="text-[11px] font-mono font-semibold tabular-nums">
              {livePrice.toFixed(precision)}
            </span>
            <span className="text-[9px] font-bold tracking-wide">SAT</span>
          </button>
          <button
            type="button"
            onClick={() => onQuickTradeClick('BUY')}
            className="flex flex-col items-start px-2.5 py-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-500 transition-colors"
          >
            <span className="text-[11px] font-mono font-semibold tabular-nums">
              {(livePrice * 1.0002).toFixed(precision)}
            </span>
            <span className="text-[9px] font-bold tracking-wide">AL</span>
          </button>
        </div>
      </div>

      {activeTool !== 'cursor' && (
        <div className="pointer-events-none absolute top-2.5 right-16 z-20 text-xs font-medium text-sky-500 bg-sky-500/10 border border-sky-500/30 px-2.5 py-1 rounded-md">
          {toolHints[activeTool]}
        </div>
      )}

      {/* Synchronized SVG Geometric Shapes Layer */}
      <svg className="pointer-events-none absolute inset-0 z-10 w-full h-full overflow-hidden">
        {screenShapes.map((shape) => {
          if (shape.type === 'trend_line' && shape.coords.length === 2) {
            const [a, b] = shape.coords;
            return (
              <g key={shape.id}>
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={shape.color} strokeWidth={2} />
                <circle cx={a.x} cy={a.y} r={3.5} fill={shape.color} />
                <circle cx={b.x} cy={b.y} r={3.5} fill={shape.color} />
              </g>
            );
          }
          if (shape.type === 'rectangle' && shape.coords.length === 2) {
            const [a, b] = shape.coords;
            const x = Math.min(a.x, b.x);
            const y = Math.min(a.y, b.y);
            const w = Math.abs(b.x - a.x);
            const h = Math.abs(b.y - a.y);
            return (
              <rect
                key={shape.id}
                x={x}
                y={y}
                width={w}
                height={h}
                fill={shape.color}
                fillOpacity={0.14}
                stroke={shape.color}
                strokeWidth={1.75}
              />
            );
          }
          if (shape.type === 'triangle' && shape.coords.length === 3) {
            const ptsStr = shape.coords.map((p) => `${p.x},${p.y}`).join(' ');
            return (
              <polygon
                key={shape.id}
                points={ptsStr}
                fill={shape.color}
                fillOpacity={0.14}
                stroke={shape.color}
                strokeWidth={1.75}
              />
            );
          }
          if (shape.type === 'circle' && shape.coords.length === 2) {
            const [c, edge] = shape.coords;
            const r = Math.hypot(edge.x - c.x, edge.y - c.y);
            return (
              <circle
                key={shape.id}
                cx={c.x}
                cy={c.y}
                r={r}
                fill={shape.color}
                fillOpacity={0.12}
                stroke={shape.color}
                strokeWidth={1.75}
              />
            );
          }
          if (shape.type === 'text' && shape.coords.length >= 1) {
            const [p] = shape.coords;
            return (
              <g key={shape.id}>
                <circle cx={p.x} cy={p.y} r={3} fill={shape.color} />
                <text
                  x={p.x + 8}
                  y={p.y + 4}
                  fill={shape.color}
                  fontSize="12"
                  fontWeight="600"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                >
                  {shape.label || 'Not'}
                </text>
              </g>
            );
          }
          return null;
        })}

        {/* Live Rubber-Band Preview while clicking */}
        {draftCoords.length > 0 && cursorPx && (
          <g opacity={0.85}>
            {activeTool === 'trend_line' && (
              <line
                x1={draftCoords[0].x}
                y1={draftCoords[0].y}
                x2={cursorPx.x}
                y2={cursorPx.y}
                stroke={drawingColor}
                strokeWidth={1.75}
                strokeDasharray="4 4"
              />
            )}
            {activeTool === 'rectangle' && (
              <rect
                x={Math.min(draftCoords[0].x, cursorPx.x)}
                y={Math.min(draftCoords[0].y, cursorPx.y)}
                width={Math.abs(cursorPx.x - draftCoords[0].x)}
                height={Math.abs(cursorPx.y - draftCoords[0].y)}
                fill={drawingColor}
                fillOpacity={0.1}
                stroke={drawingColor}
                strokeWidth={1.5}
                strokeDasharray="4 4"
              />
            )}
            {activeTool === 'circle' && (
              <circle
                cx={draftCoords[0].x}
                cy={draftCoords[0].y}
                r={Math.hypot(cursorPx.x - draftCoords[0].x, cursorPx.y - draftCoords[0].y)}
                fill={drawingColor}
                fillOpacity={0.1}
                stroke={drawingColor}
                strokeWidth={1.5}
                strokeDasharray="4 4"
              />
            )}
            {activeTool === 'triangle' && (
              <polyline
                points={[...draftCoords, cursorPx].map((p) => `${p.x},${p.y}`).join(' ')}
                fill="none"
                stroke={drawingColor}
                strokeWidth={1.5}
                strokeDasharray="4 4"
              />
            )}
          </g>
        )}
      </svg>

      {/* Inline Text Annotation Prompt */}
      {textModalPoint && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (textDraft.trim()) {
              onAddDrawing({
                id: `drw_${Date.now()}`,
                type: 'text',
                points: [textModalPoint],
                color: drawingColor,
                label: textDraft.trim().slice(0, 40),
              });
            }
            setTextDraft('');
            setTextModalPoint(null);
          }}
          className="absolute top-14 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg p-2 shadow-xl"
        >
          <input
            autoFocus
            type="text"
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            placeholder="Grafik notu yazın..."
            className="px-2.5 py-1 text-xs rounded border border-slate-300 dark:border-slate-700 bg-transparent focus:outline-none"
          />
          <button type="submit" className="px-2.5 py-1 text-xs font-medium rounded bg-sky-600 text-white">
            Ekle
          </button>
          <button
            type="button"
            onClick={() => setTextModalPoint(null)}
            className="px-2 py-1 text-xs text-slate-500"
          >
            İptal
          </button>
        </form>
      )}

      <div
        ref={containerRef}
        className={`w-full h-full ${activeTool !== 'cursor' ? 'cursor-crosshair' : ''}`}
      />
    </div>
  );
};
