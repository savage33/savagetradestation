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
  type IPriceLine,
  type ISeriesApi,
  type Logical,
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
  scriptResult?: ScriptRunResult | null;
  scriptResults?: ScriptRunResult[];
  theme: 'dark' | 'light';
  upColor: string;
  downColor: string;
  showGrid: boolean;
  activeTool: DrawingTool;
  drawingColor: string;
  orderLevels?: { sl?: number; tp?: number };
  selectedDrawingId?: string | null;
  focusRequest?: { id: string; nonce: number } | null;
  onSelectDrawing?: (id: string | null) => void;
  onAddDrawing: (drawing: ChartDrawing) => void;
  onUpdateDrawing: (drawing: ChartDrawing) => void;
  onDeleteDrawing: (id: string) => void;
  onQuickTradeClick: (side: 'BUY' | 'SELL') => void;
}

interface PxPoint {
  x: number;
  y: number;
}

interface ScreenShape {
  id: string;
  type: ChartDrawing['type'];
  coords: PxPoint[];
  color: string;
  label?: string;
}

type DragSession =
  | {
      kind: 'move';
      id: string;
      startPx: PxPoint;
      origCoords: PxPoint[];
      origDrawing: ChartDrawing;
    }
  | {
      kind: 'resize_point';
      id: string;
      pointIndex: number;
      origCoords: PxPoint[];
      origDrawing: ChartDrawing;
    }
  | {
      kind: 'resize_rect';
      id: string;
      fixedCorner: PxPoint;
      origDrawing: ChartDrawing;
    }
  | {
      kind: 'resize_circle';
      id: string;
      centerPx: PxPoint;
      origDrawing: ChartDrawing;
    }
  | {
      kind: 'resize_pen';
      id: string;
      anchorCorner: PxPoint;
      origDragCorner: PxPoint;
      origCoords: PxPoint[];
      origDrawing: ChartDrawing;
    }
  | {
      kind: 'move_hline';
      id: string;
      origDrawing: ChartDrawing;
    };

function downsamplePoints(pts: DrawingPoint[], maxPoints = 80): DrawingPoint[] {
  if (pts.length <= maxPoints) return pts;
  const out: DrawingPoint[] = [pts[0]];
  const step = (pts.length - 1) / (maxPoints - 1);
  for (let i = 1; i < maxPoints - 1; i++) {
    out.push(pts[Math.round(i * step)]);
  }
  out.push(pts[pts.length - 1]);
  return out;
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
  scriptResults,
  theme,
  upColor,
  downColor,
  showGrid,
  activeTool,
  drawingColor,
  orderLevels,
  selectedDrawingId,
  focusRequest,
  onSelectDrawing,
  onAddDrawing,
  onUpdateDrawing,
  onDeleteDrawing,
  onQuickTradeClick,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const mainSeriesRef = useRef<ISeriesApi<'Candlestick' | 'Line' | 'Area'> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const lastViewKeyRef = useRef<string>('');
  const savedRangeRef = useRef<{ viewKey: string; range: { from: Logical; to: Logical } } | null>(null);
  const prevCandlesMetaRef = useRef<{ viewKey: string; count: number; lastTime: number } | null>(null);
  const seriesBundleRef = useRef<{
    volSeries: ISeriesApi<'Histogram'>;
    sma20?: ISeriesApi<'Line'>;
    sma50?: ISeriesApi<'Line'>;
    ema12?: ISeriesApi<'Line'>;
    ema26?: ISeriesApi<'Line'>;
    vwap?: ISeriesApi<'Line'>;
    bbUpper?: ISeriesApi<'Line'>;
    bbMid?: ISeriesApi<'Line'>;
    bbLower?: ISeriesApi<'Line'>;
    rsiSeries?: ISeriesApi<'Line'>;
    macdHist?: ISeriesApi<'Histogram'>;
    macdLine?: ISeriesApi<'Line'>;
    macdSig?: ISeriesApi<'Line'>;
    atrSeries?: ISeriesApi<'Line'>;
  } | null>(null);
  const rsiMapRef = useRef<Map<number, number>>(new Map());
  const candleMapRef = useRef<Map<number, Candle>>(new Map());

  const [hoverInfo, setHoverInfo] = useState<{
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    rsi?: number;
  } | null>(null);

  const [draftPoints, setDraftPoints] = useState<DrawingPoint[]>([]);
  const [penDraftPx, setPenDraftPx] = useState<PxPoint[]>([]);
  const [cursorPx, setCursorPx] = useState<PxPoint | null>(null);
  const [screenShapes, setScreenShapes] = useState<ScreenShape[]>([]);
  const [plotWidth, setPlotWidth] = useState<number>(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [dragPreview, setDragPreview] = useState<ChartDrawing | null>(null);
  const [textModalPoint, setTextModalPoint] = useState<DrawingPoint | null>(null);
  const [textDraft, setTextDraft] = useState('');
  const [cloneBanner, setCloneBanner] = useState<string | null>(null);

  const selectShape = useCallback(
    (id: string | null) => {
      setSelectedId(id);
      onSelectDrawing?.(id);
    },
    [onSelectDrawing]
  );

  useEffect(() => {
    if (selectedDrawingId !== undefined) {
      setSelectedId(selectedDrawingId);
    }
  }, [selectedDrawingId]);

  const dragSessionRef = useRef<DragSession | null>(null);
  const dragPreviewRef = useRef<ChartDrawing | null>(null);
  dragPreviewRef.current = dragPreview;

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
    setPenDraftPx([]);
    setTextModalPoint(null);
  }, [activeTool, symbol]);

  // Delete selected object via Delete/Backspace keyboard shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!selectedId) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        onDeleteDrawing(selectedId);
        selectShape(null);
      } else if (e.key === 'Escape') {
        selectShape(null);
        setDraftPoints([]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, onDeleteDrawing, selectShape]);

  // Continuous logical index mapping from timestamp
  const timeToLogical = useCallback((time: number): number | null => {
    const cs = candlesRef.current;
    if (cs.length === 0) return null;
    const firstTime = cs[0].time;
    const lastTime = cs[cs.length - 1].time;
    const stepSec = cs.length > 1 ? Math.max(1, (lastTime - firstTime) / (cs.length - 1)) : 3600;

    if (time <= firstTime) {
      return (time - firstTime) / stepSec;
    }
    if (time >= lastTime) {
      return cs.length - 1 + (time - lastTime) / stepSec;
    }
    let lo = 0;
    let hi = cs.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (cs[mid].time <= time) lo = mid;
      else hi = mid;
    }
    const span = Math.max(1, cs[hi].time - cs[lo].time);
    return lo + (time - cs[lo].time) / span;
  }, []);

  // Exact bidirectional conversion between (time, price) and chart (x, y) pixels
  const toCoord = useCallback(
    (pt: DrawingPoint): PxPoint | null => {
      const chart = chartRef.current;
      const series = mainSeriesRef.current;
      const logical = timeToLogical(pt.time);
      if (!chart || !series || logical === null) return null;

      const x = chart.timeScale().logicalToCoordinate(logical as Logical);
      const y = series.priceToCoordinate(pt.price);
      if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { x: Number(x), y: Number(y) };
    },
    [timeToLogical]
  );

  const fromCoord = useCallback(
    (x: number, y: number): DrawingPoint | null => {
      const chart = chartRef.current;
      const series = mainSeriesRef.current;
      const cs = candlesRef.current;
      if (!chart || !series || cs.length === 0) return null;

      const ts = chart.timeScale();
      const price = series.coordinateToPrice(y);
      const logical = ts.coordinateToLogical(x);
      if (price === null || logical === null || !Number.isFinite(price) || !Number.isFinite(logical)) return null;

      const l = Number(logical);
      const firstTime = cs[0].time;
      const lastTime = cs[cs.length - 1].time;
      const stepSec = cs.length > 1 ? Math.max(1, (lastTime - firstTime) / (cs.length - 1)) : 3600;

      let time = firstTime;
      if (l <= 0) {
        time = firstTime + l * stepSec;
      } else if (l >= cs.length - 1) {
        time = lastTime + (l - (cs.length - 1)) * stepSec;
      } else {
        const idx = Math.floor(l);
        const frac = l - idx;
        time = cs[idx].time + frac * (cs[idx + 1].time - cs[idx].time);
      }

      const storePrecision = Math.max(precision, 4);
      return {
        time: Math.round(time),
        price: Number(Number(price).toFixed(storePrecision)),
      };
    },
    [precision]
  );

  const recomputeOverlayCoords = useCallback(() => {
    const chart = chartRef.current;
    const series = mainSeriesRef.current;
    const cs = candlesRef.current;
    if (!chart || !series || cs.length === 0) {
      setScreenShapes([]);
      return;
    }

    const paneWidth = chart.paneSize(0)?.width || containerRef.current?.clientWidth || 0;
    if (paneWidth > 0) setPlotWidth(paneWidth);

    const activePreview = dragPreviewRef.current;
    const list = drawingsRef.current.map((d) => (activePreview && activePreview.id === d.id ? activePreview : d));

    const mapped: ScreenShape[] = [];
    for (const d of list) {
      // Horizontal price lines depend purely on priceToCoordinate — never fail on timeframe/time switches
      if (d.type === 'horizontal_line') {
        const linePrice = d.points?.[0]?.price ?? d.price;
        if (linePrice !== undefined) {
          const y = series.priceToCoordinate(linePrice);
          if (y !== null && Number.isFinite(y)) {
            mapped.push({
              id: d.id,
              type: d.type,
              coords: [{ x: 0, y: Number(y) }],
              color: d.color,
              label: d.label,
            });
          }
        }
        continue;
      }

      const pts =
        d.points && d.points.length > 0
          ? d.points
          : d.price !== undefined
          ? [{ time: cs[0].time, price: d.price }]
          : [];
      const coords: PxPoint[] = [];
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
  }, [toCoord]);

  useEffect(() => {
    recomputeOverlayCoords();
  }, [drawings, dragPreview, candles, recomputeOverlayCoords]);

  // Programmatic Focus onto any selected drawing
  const focusOnDrawing = useCallback(
    (drawing: ChartDrawing) => {
      const chart = chartRef.current;
      const cs = candlesRef.current;
      if (!chart || cs.length === 0) return;

      const pts =
        drawing.points && drawing.points.length > 0
          ? drawing.points
          : drawing.price !== undefined
          ? [{ time: drawing.time ?? cs[cs.length - 1].time, price: drawing.price }]
          : [];
      if (pts.length === 0) return;

      const prices = pts.map((p) => p.price);
      let minP = Math.min(...prices);
      let maxP = Math.max(...prices);
      let minTime = Math.min(...pts.map((p) => p.time));
      let maxTime = Math.max(...pts.map((p) => p.time));

      if (drawing.type === 'circle' && pts.length === 2) {
        const dt = Math.abs(pts[1].time - pts[0].time);
        const dp = Math.abs(pts[1].price - pts[0].price);
        minTime = pts[0].time - dt;
        maxTime = pts[0].time + dt;
        minP = pts[0].price - dp;
        maxP = pts[0].price + dp;
      }

      const lMin = timeToLogical(minTime);
      const lMax = timeToLogical(maxTime);
      if (lMin === null || lMax === null) return;

      const rawMinL = Math.min(lMin, lMax);
      const rawMaxL = Math.max(lMin, lMax);
      const spanL = rawMaxL - rawMinL;
      const centerL = (rawMinL + rawMaxL) / 2;

      let targetFromL: number;
      let targetToL: number;

      if (drawing.type === 'horizontal_line') {
        const curRange = chart.timeScale().getVisibleLogicalRange();
        const curFrom = curRange ? Number(curRange.from) : 0;
        const curTo = curRange ? Number(curRange.to) : cs.length - 1;
        const curSpan = Math.max(24, curTo - curFrom);
        if (centerL >= curFrom && centerL <= curTo) {
          targetFromL = curFrom;
          targetToL = curTo;
        } else {
          targetFromL = centerL - curSpan / 2;
          targetToL = centerL + curSpan / 2;
        }
      } else {
        const padL = Math.max(spanL * 0.65, 14);
        targetFromL = centerL - (spanL / 2 + padL);
        targetToL = centerL + (spanL / 2 + padL);
      }

      chart.timeScale().setVisibleLogicalRange({
        from: targetFromL as Logical,
        to: targetToL as Logical,
      });

      // Ensure vertical price scale encloses the shape cleanly
      const startIdx = Math.max(0, Math.floor(targetFromL));
      const endIdx = Math.min(cs.length - 1, Math.ceil(targetToL));
      let cMin = Infinity;
      let cMax = -Infinity;
      for (let i = startIdx; i <= endIdx; i++) {
        if (cs[i].low < cMin) cMin = cs[i].low;
        if (cs[i].high > cMax) cMax = cs[i].high;
      }

      const priceScale = chart.priceScale('right');
      const shapeOutsideCandles =
        !Number.isFinite(cMin) ||
        !Number.isFinite(cMax) ||
        minP < cMin ||
        maxP > cMax;

      if (shapeOutsideCandles) {
        const spanP = maxP - minP;
        const midP = (minP + maxP) / 2;
        const candleSpan = Number.isFinite(cMin) && Number.isFinite(cMax) ? Math.max(0, cMax - cMin) : 0;
        const padP = Math.max(spanP * 0.6, candleSpan * 0.25, Math.abs(midP) * 0.015);
        const vFrom = Number.isFinite(cMin) ? Math.min(minP - padP, cMin) : minP - padP;
        const vTo = Number.isFinite(cMax) ? Math.max(maxP + padP, cMax) : maxP + padP;
        priceScale.setVisibleRange({ from: vFrom, to: vTo });
      } else {
        priceScale.setAutoScale(true);
      }

      requestAnimationFrame(recomputeOverlayCoords);
      setTimeout(recomputeOverlayCoords, 40);
    },
    [recomputeOverlayCoords, timeToLogical]
  );

  useEffect(() => {
    if (!focusRequest) return;
    const target = drawingsRef.current.find((d) => d.id === focusRequest.id);
    if (!target) return;
    selectShape(target.id);
    focusOnDrawing(target);
  }, [focusRequest, focusOnDrawing, selectShape]);

  // Sync Native Price Lines (Horizontal lines & Order SL/TP) without destroying the chart
  const syncPriceLines = useCallback(() => {
    const series = mainSeriesRef.current;
    if (!series) return;
    for (const pl of priceLinesRef.current) {
      try {
        series.removePriceLine(pl);
      } catch {
        // ignore stale price line
      }
    }
    priceLinesRef.current = [];

    const activePreview = dragPreviewRef.current;
    const effectiveDrawings = drawingsRef.current.map((d) =>
      activePreview && activePreview.id === d.id ? activePreview : d
    );

    for (const d of effectiveDrawings) {
      if (d.type === 'horizontal_line') {
        const linePrice = d.points?.[0]?.price ?? d.price;
        if (linePrice !== undefined) {
          const pl = series.createPriceLine({
            price: linePrice,
            color: d.color || '#F59E0B',
            lineWidth: 1,
            lineStyle: 2,
            axisLabelVisible: true,
            title: d.label || `${linePrice.toFixed(precision)}`,
          });
          priceLinesRef.current.push(pl);
        }
      }
    }

    if (orderLevels?.sl && Number.isFinite(orderLevels.sl)) {
      priceLinesRef.current.push(
        series.createPriceLine({
          price: orderLevels.sl,
          color: '#EF4444',
          lineWidth: 1,
          lineStyle: 1,
          axisLabelVisible: true,
          title: 'SL',
        })
      );
    }
    if (orderLevels?.tp && Number.isFinite(orderLevels.tp)) {
      priceLinesRef.current.push(
        series.createPriceLine({
          price: orderLevels.tp,
          color: '#10B981',
          lineWidth: 1,
          lineStyle: 1,
          axisLabelVisible: true,
          title: 'TP',
        })
      );
    }
  }, [orderLevels, precision]);

  useEffect(() => {
    syncPriceLines();
  }, [drawings, dragPreview, orderLevels, syncPriceLines]);

  // Helper: Populate or Incrementally Update All Series Data Without Destroying Chart
  const applyCandlesToChart = useCallback(
    (cs: Candle[], forceFull = false) => {
      const chart = chartRef.current;
      const mainSeries = mainSeriesRef.current;
      const bundle = seriesBundleRef.current;
      if (!chart || !mainSeries || !bundle || cs.length === 0) return;

      const candleStep = cs.length > 1 ? cs[1].time - cs[0].time : 0;
      const viewKey = `${symbol}_${candleStep}`;
      const prev = prevCandlesMetaRef.current;
      const last = cs[cs.length - 1];

      const rsiData = indicators.includes('RSI') ? calcRSI(cs, 14) : [];
      rsiMapRef.current = new Map(rsiData.map((p) => [p.time, p.value]));
      candleMapRef.current = new Map(cs.map((c) => [c.time, c]));

      const canIncremental =
        !forceFull &&
        prev !== null &&
        prev.viewKey === viewKey &&
        prev.count > 0 &&
        ((cs.length === prev.count && last.time === prev.lastTime) ||
          (cs.length === prev.count + 1 && cs[cs.length - 2].time === prev.lastTime));

      if (canIncremental) {
        if (chartType === 'line' || chartType === 'area') {
          (mainSeries as ISeriesApi<'Line' | 'Area'>).update({
            time: last.time as UTCTimestamp,
            value: last.close,
          });
        } else {
          (mainSeries as ISeriesApi<'Candlestick'>).update({
            time: last.time as UTCTimestamp,
            open: last.open,
            high: last.high,
            low: last.low,
            close: last.close,
          });
        }
        bundle.volSeries.update({
          time: last.time as UTCTimestamp,
          value: last.volume,
          color: last.close >= last.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)',
        });
      } else {
        if (chartType === 'line' || chartType === 'area') {
          (mainSeries as ISeriesApi<'Line' | 'Area'>).setData(
            cs.map((c) => ({ time: c.time as UTCTimestamp, value: c.close }))
          );
        } else {
          (mainSeries as ISeriesApi<'Candlestick'>).setData(
            cs.map((c) => ({
              time: c.time as UTCTimestamp,
              open: c.open,
              high: c.high,
              low: c.low,
              close: c.close,
            }))
          );
        }
        bundle.volSeries.setData(
          cs.map((c) => ({
            time: c.time as UTCTimestamp,
            value: c.volume,
            color: c.close >= c.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)',
          }))
        );
      }

      if (bundle.sma20) bundle.sma20.setData(calcSMA(cs, 20).map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      if (bundle.sma50) bundle.sma50.setData(calcSMA(cs, 50).map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      if (bundle.ema12) bundle.ema12.setData(calcEMA(cs, 12).map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      if (bundle.ema26) bundle.ema26.setData(calcEMA(cs, 26).map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      if (bundle.vwap) bundle.vwap.setData(calcVWAP(cs).map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      if (bundle.bbUpper && bundle.bbMid && bundle.bbLower) {
        const bb = calcBollinger(cs, 20, 2);
        bundle.bbUpper.setData(bb.upper.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
        bundle.bbMid.setData(bb.middle.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
        bundle.bbLower.setData(bb.lower.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      }

      if (bundle.rsiSeries && rsiData.length > 0) {
        bundle.rsiSeries.setData(rsiData.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      }
      if (bundle.macdHist && bundle.macdLine && bundle.macdSig) {
        const macdData = calcMACD(cs, 12, 26, 9);
        bundle.macdHist.setData(
          macdData.map((p) => ({
            time: p.time as UTCTimestamp,
            value: p.histogram,
            color: p.histogram >= 0 ? 'rgba(16, 185, 129, 0.6)' : 'rgba(239, 68, 68, 0.6)',
          }))
        );
        bundle.macdLine.setData(macdData.map((p) => ({ time: p.time as UTCTimestamp, value: p.macd })));
        bundle.macdSig.setData(macdData.map((p) => ({ time: p.time as UTCTimestamp, value: p.signal })));
      }
      if (bundle.atrSeries) {
        const atrData = calcATR(cs, 14);
        bundle.atrSeries.setData(atrData.map((p) => ({ time: p.time as UTCTimestamp, value: p.value })));
      }

      if (!canIncremental) {
        if (savedRangeRef.current && savedRangeRef.current.viewKey === viewKey) {
          chart.timeScale().setVisibleLogicalRange(savedRangeRef.current.range);
          savedRangeRef.current = null;
          lastViewKeyRef.current = viewKey;
        } else if (lastViewKeyRef.current !== viewKey) {
          chart.timeScale().fitContent();
          lastViewKeyRef.current = viewKey;
        }
        syncPriceLines();
      }

      prevCandlesMetaRef.current = { viewKey, count: cs.length, lastTime: last.time };
      setHoverInfo((prevHover) => prevHover ?? { ...last, rsi: rsiMapRef.current.get(last.time) });
      requestAnimationFrame(recomputeOverlayCoords);
      if (!canIncremental) setTimeout(recomputeOverlayCoords, 50);
    },
    [chartType, indicators, recomputeOverlayCoords, symbol, syncPriceLines]
  );

  // Structural Lightweight-Charts Lifecycle (never torn down on live candle ticks)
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

    // 1. Primary Price Series
    let mainSeries: ISeriesApi<'Candlestick' | 'Line' | 'Area'>;
    const priceFormat = {
      type: 'price' as const,
      precision,
      minMove: Number((10 ** -precision).toFixed(precision)),
    };

    if (chartType === 'line') {
      mainSeries = chart.addSeries(LineSeries, { color: '#38BDF8', lineWidth: 2, priceFormat });
    } else if (chartType === 'area') {
      mainSeries = chart.addSeries(AreaSeries, {
        lineColor: '#38BDF8',
        topColor: 'rgba(56, 189, 248, 0.28)',
        bottomColor: 'rgba(56, 189, 248, 0.02)',
        lineWidth: 2,
        priceFormat,
      });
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
    }
    mainSeriesRef.current = mainSeries;

    // 2. Volume Histogram
    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });
    chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

    // 3. Overlay Technical Indicator Series
    const makeOverlaySeries = (color: string, title: string, lineWidth = 1.5) =>
      chart.addSeries(LineSeries, {
        color,
        lineWidth: lineWidth as 1 | 2 | 3 | 4,
        priceLineVisible: false,
        lastValueVisible: false,
        title,
      });

    const bundle: NonNullable<typeof seriesBundleRef.current> = { volSeries };
    if (indicators.includes('SMA20')) bundle.sma20 = makeOverlaySeries('#38BDF8', 'SMA20');
    if (indicators.includes('SMA50')) bundle.sma50 = makeOverlaySeries('#A855F7', 'SMA50');
    if (indicators.includes('EMA12')) bundle.ema12 = makeOverlaySeries('#F59E0B', 'EMA12');
    if (indicators.includes('EMA26')) bundle.ema26 = makeOverlaySeries('#EC4899', 'EMA26');
    if (indicators.includes('VWAP')) bundle.vwap = makeOverlaySeries('#14B8A6', 'VWAP');
    if (indicators.includes('BB')) {
      bundle.bbUpper = makeOverlaySeries('rgba(56, 189, 248, 0.7)', 'BB Upper', 1);
      bundle.bbMid = makeOverlaySeries('rgba(148, 163, 184, 0.6)', 'BB Mid', 1);
      bundle.bbLower = makeOverlaySeries('rgba(56, 189, 248, 0.7)', 'BB Lower', 1);
    }

    // 4. Custom Python/JS Script Plots & Buy/Sell Markers (Supports Multiple Active Scripts & Sub-Panes)
    const allScriptResults: ScriptRunResult[] =
      Array.isArray(scriptResults) && scriptResults.length > 0
        ? scriptResults
        : scriptResult
          ? [scriptResult]
          : [];

    const sanitizePlotPoints = (points: { time: number; value: number }[]) => {
      const sorted = [...points]
        .filter((pt) => Number.isFinite(pt.time) && Number.isFinite(pt.value))
        .sort((a, b) => a.time - b.time);
      const deduped: typeof sorted = [];
      for (const pt of sorted) {
        if (deduped.length === 0 || deduped[deduped.length - 1].time !== pt.time) {
          deduped.push(pt);
        }
      }
      return deduped;
    };

    const pendingSubPaneScripts: Array<Array<{ name: string; color: string; deduped: { time: number; value: number }[] }>> = [];

    for (const res of allScriptResults) {
      if (res && !res.error) {
        const subPanePlots: Array<{ name: string; color: string; deduped: { time: number; value: number }[] }> = [];
        for (const p of res.plots) {
          if (p.points.length > 0) {
            const deduped = sanitizePlotPoints(p.points);
            if (deduped.length > 0) {
              if (p.overlay === false) {
                subPanePlots.push({ name: p.name, color: p.color, deduped });
              } else {
                const s = makeOverlaySeries(p.color, p.name, 2);
                s.setData(deduped.map((pt) => ({ time: pt.time as UTCTimestamp, value: pt.value })));
              }
            }
          }
        }
        if (subPanePlots.length > 0) {
          pendingSubPaneScripts.push(subPanePlots);
        }
      }
    }

    const allSignals = allScriptResults.flatMap((r) => (!r?.error ? r?.signals || [] : []));
    if (allSignals.length > 0) {
      const sortedSignals = [...allSignals]
        .filter((sig) => Number.isFinite(sig.time))
        .sort((a, b) => a.time - b.time);
      const markers: SeriesMarker<Time>[] = sortedSignals.map((sig) => ({
        time: sig.time as UTCTimestamp,
        position: sig.type === 'BUY' ? 'belowBar' : 'aboveBar',
        color: sig.type === 'BUY' ? '#10B981' : '#EF4444',
        shape: sig.type === 'BUY' ? 'arrowUp' : 'arrowDown',
        text: sig.label,
      }));
      if (markers.length > 0) {
        createSeriesMarkers(mainSeries, markers);
      }
    }

    // 5. Oscillator Sub-Panes (Built-in + Non-Overlay Scripts)
    let nextPane = 1;
    if (indicators.includes('RSI')) {
      const rsiSeries = chart.addSeries(
        LineSeries,
        { color: '#A855F7', lineWidth: 2, title: 'RSI (14)', priceLineVisible: false },
        nextPane
      );
      rsiSeries.createPriceLine({ price: 70, color: 'rgba(239, 68, 68, 0.45)', lineStyle: 2, lineWidth: 1, axisLabelVisible: false, title: '70' });
      rsiSeries.createPriceLine({ price: 30, color: 'rgba(16, 185, 129, 0.45)', lineStyle: 2, lineWidth: 1, axisLabelVisible: false, title: '30' });
      bundle.rsiSeries = rsiSeries;
      nextPane++;
    }

    if (indicators.includes('MACD')) {
      bundle.macdHist = chart.addSeries(HistogramSeries, { title: 'MACD Hist', priceLineVisible: false }, nextPane);
      bundle.macdLine = chart.addSeries(LineSeries, { color: '#38BDF8', lineWidth: 1, title: 'MACD', priceLineVisible: false }, nextPane);
      bundle.macdSig = chart.addSeries(LineSeries, { color: '#F59E0B', lineWidth: 1, title: 'Signal', priceLineVisible: false }, nextPane);
      nextPane++;
    }

    if (indicators.includes('ATR')) {
      bundle.atrSeries = chart.addSeries(LineSeries, { color: '#14B8A6', lineWidth: 1, title: 'ATR (14)', priceLineVisible: false }, nextPane);
      nextPane++;
    }

    for (const subPlots of pendingSubPaneScripts) {
      const scriptPane = nextPane++;
      subPlots.forEach((sp, idx) => {
        const s = chart.addSeries(
          LineSeries,
          { color: sp.color, lineWidth: 2, title: sp.name, priceLineVisible: false, lastValueVisible: true },
          scriptPane
        );
        s.setData(sp.deduped.map((pt) => ({ time: pt.time as UTCTimestamp, value: pt.value })));
        if (idx === 0) {
          s.createPriceLine({
            price: 0,
            color: 'rgba(148, 163, 184, 0.35)',
            lineStyle: 2,
            lineWidth: 1,
            axisLabelVisible: false,
            title: '0',
          });
        }
      });
    }

    seriesBundleRef.current = bundle;

    // Hover OHLCV + Rubber-band draft cursor tracking
    chart.subscribeCrosshairMove((param) => {
      if (param.point) setCursorPx({ x: param.point.x, y: param.point.y });
      const cs = candlesRef.current;
      if (!param.time) {
        const last = cs[cs.length - 1];
        if (last) setHoverInfo({ ...last, rsi: rsiMapRef.current.get(last.time) });
        return;
      }
      const c = candleMapRef.current.get(Number(param.time));
      if (c) setHoverInfo({ ...c, rsi: rsiMapRef.current.get(c.time) });
    });

    // Multi-click Geometric Drawing Creation
    chart.subscribeClick((param) => {
      const tool = activeToolRef.current;
      if (tool === 'cursor') {
        selectShape(null);
        return;
      }
      if (tool === 'pen' || !param.point) return;

      const pt = fromCoord(param.point.x, param.point.y);
      if (!pt) return;
      const col = drawingColorRef.current;

      if (tool === 'horizontal_line') {
        const newId = `drw_${Date.now()}`;
        onAddDrawing({
          id: newId,
          type: 'horizontal_line',
          points: [pt],
          color: col,
          label: `${pt.price.toFixed(precision)}`,
        });
        selectShape(newId);
        return;
      }

      if (tool === 'text') {
        setTextModalPoint(pt);
        return;
      }

      const nextDraft = [...draftPointsRef.current, pt];
      const requiredCount = tool === 'triangle' ? 3 : 2;
      if (nextDraft.length >= requiredCount) {
        const newId = `drw_${Date.now()}`;
        onAddDrawing({
          id: newId,
          type: tool,
          points: nextDraft,
          color: col,
        });
        setDraftPoints([]);
        selectShape(newId);
      } else {
        setDraftPoints(nextDraft);
      }
    });

    // Keep SVG geometric shapes synced with chart pan & zoom
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      requestAnimationFrame(recomputeOverlayCoords);
    });

    // Populate initial candle data into newly built chart
    if (candlesRef.current.length > 0) {
      applyCandlesToChart(candlesRef.current, true);
    } else {
      syncPriceLines();
    }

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
      const cs = candlesRef.current;
      const step = cs.length > 1 ? cs[1].time - cs[0].time : 0;
      const curRange = chart.timeScale().getVisibleLogicalRange();
      if (curRange && cs.length > 0) {
        savedRangeRef.current = {
          viewKey: `${symbol}_${step}`,
          range: { from: curRange.from, to: curRange.to },
        };
      }
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      mainSeriesRef.current = null;
      seriesBundleRef.current = null;
      prevCandlesMetaRef.current = null;
      priceLinesRef.current = [];
    };
  }, [symbol, chartType, indicators, scriptResult, scriptResults, theme, upColor, downColor, showGrid, precision, onAddDrawing, fromCoord, recomputeOverlayCoords, syncPriceLines, selectShape, applyCandlesToChart]);

  // Incremental Data Sync Effect (live ticks & timeframe switches without destroying chart)
  useEffect(() => {
    if (candles.length === 0) return;
    applyCandlesToChart(candles, false);
  }, [candles, applyCandlesToChart]);

  // Global Mouse Move / Mouse Up Listeners for Dragging, Corner Resizing, and Freehand Pen
  const getLocalPx = (clientX: number, clientY: number): PxPoint => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return { x: clientX, y: clientY };
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  useEffect(() => {
    const onWindowMouseMove = (e: MouseEvent) => {
      const session = dragSessionRef.current;
      if (!session) return;
      const cur = getLocalPx(e.clientX, e.clientY);

      if (session.kind === 'move') {
        const dx = cur.x - session.startPx.x;
        const dy = cur.y - session.startPx.y;
        const nextPts: DrawingPoint[] = [];
        for (const oc of session.origCoords) {
          const p = fromCoord(oc.x + dx, oc.y + dy);
          if (!p) return;
          nextPts.push(p);
        }
        setDragPreview({ ...session.origDrawing, points: nextPts });
      } else if (session.kind === 'move_hline') {
        const p = fromCoord(cur.x, cur.y);
        if (!p) return;
        setDragPreview({
          ...session.origDrawing,
          points: [p],
          price: p.price,
          label: p.price.toFixed(precision),
        });
      } else if (session.kind === 'resize_point') {
        const p = fromCoord(cur.x, cur.y);
        if (!p) return;
        const nextPts = [...session.origDrawing.points];
        nextPts[session.pointIndex] = p;
        setDragPreview({ ...session.origDrawing, points: nextPts });
      } else if (session.kind === 'resize_rect') {
        const pFixed = fromCoord(session.fixedCorner.x, session.fixedCorner.y);
        const pMoved = fromCoord(cur.x, cur.y);
        if (!pFixed || !pMoved) return;
        setDragPreview({ ...session.origDrawing, points: [pFixed, pMoved] });
      } else if (session.kind === 'resize_circle') {
        const pCenter = fromCoord(session.centerPx.x, session.centerPx.y);
        const pEdge = fromCoord(cur.x, cur.y);
        if (!pCenter || !pEdge) return;
        setDragPreview({ ...session.origDrawing, points: [pCenter, pEdge] });
      } else if (session.kind === 'resize_pen') {
        const ax = session.anchorCorner.x;
        const ay = session.anchorCorner.y;
        const spanX = session.origDragCorner.x - ax;
        const spanY = session.origDragCorner.y - ay;
        const scaleX = Math.abs(spanX) > 6 ? (cur.x - ax) / spanX : 1;
        const scaleY = Math.abs(spanY) > 6 ? (cur.y - ay) / spanY : 1;

        const nextPts: DrawingPoint[] = [];
        for (const oc of session.origCoords) {
          const nx = ax + (oc.x - ax) * scaleX;
          const ny = ay + (oc.y - ay) * scaleY;
          const p = fromCoord(nx, ny);
          if (!p) return;
          nextPts.push(p);
        }
        setDragPreview({ ...session.origDrawing, points: nextPts });
      }
    };

    const onWindowMouseUp = () => {
      const session = dragSessionRef.current;
      if (!session) return;
      dragSessionRef.current = null;
      chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
      const committed = dragPreviewRef.current;
      setDragPreview(null);
      if (committed) {
        onUpdateDrawing(committed);
      }
    };

    window.addEventListener('mousemove', onWindowMouseMove);
    window.addEventListener('mouseup', onWindowMouseUp);
    return () => {
      window.removeEventListener('mousemove', onWindowMouseMove);
      window.removeEventListener('mouseup', onWindowMouseUp);
    };
  }, [fromCoord, onUpdateDrawing, precision]);

  const cloneDrawing = useCallback(
    (orig: ChartDrawing) => {
      const cs = candlesRef.current;
      const pts: DrawingPoint[] =
        orig.points && orig.points.length > 0
          ? orig.points
          : orig.price !== undefined
          ? [{ time: orig.time ?? cs[0]?.time ?? Math.floor(Date.now() / 1000), price: orig.price }]
          : [];
      if (pts.length === 0) return;

      const storePrecision = Math.max(precision, 4);
      const refPx = toCoord(pts[0]);
      const offsetX = orig.type === 'horizontal_line' ? 0 : 24;
      const offsetY = orig.type === 'horizontal_line' ? 20 : 18;

      let dt = 0;
      let dp = 0;
      if (refPx) {
        const base = fromCoord(refPx.x, refPx.y);
        const shifted = fromCoord(refPx.x + offsetX, refPx.y + offsetY) || fromCoord(refPx.x - offsetX, refPx.y - offsetY);
        if (base && shifted) {
          dt = orig.type === 'horizontal_line' ? 0 : shifted.time - base.time;
          dp = shifted.price - base.price;
        }
      }

      if (dt === 0 && orig.type !== 'horizontal_line') {
        dt = cs.length > 1 ? Math.round((cs[cs.length - 1].time - cs[0].time) * 0.03) || 3600 : 3600;
      }
      if (dp === 0) {
        const fallbackPrice = pts[0].price || 1;
        dp = -Math.max(10 ** -storePrecision * 5, fallbackPrice * 0.003);
      }

      const clonedPoints: DrawingPoint[] = pts.map((p) => ({
        time: Math.round(p.time + dt),
        price: Number((p.price + dp).toFixed(storePrecision)),
      }));

      const cloneId = `drw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const cloned: ChartDrawing = {
        ...orig,
        id: cloneId,
        points: clonedPoints,
        ...(orig.type === 'horizontal_line'
          ? { price: clonedPoints[0].price, label: clonedPoints[0].price.toFixed(precision) }
          : {}),
      };

      onAddDrawing(cloned);
      selectShape(cloneId);
      setCloneBanner('Şekil klonlandı');
      setTimeout(() => setCloneBanner(null), 1600);
    },
    [fromCoord, onAddDrawing, precision, selectShape, toCoord]
  );

  const startSession = (e: React.MouseEvent, session: DragSession) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    selectShape(session.id);
    dragSessionRef.current = session;
    chartRef.current?.applyOptions({ handleScroll: false, handleScale: false });
  };

  const handleMiddleDelete = (e: React.MouseEvent, id: string) => {
    if (e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
      if (selectedId === id) selectShape(null);
      if (hoveredId === id) setHoveredId(null);
      onDeleteDrawing(id);
    }
  };

  // Freehand Pen Capture Handlers
  const penDrawingRef = useRef(false);
  const handlePenMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || activeTool !== 'pen') return;
    e.preventDefault();
    e.stopPropagation();
    const px = getLocalPx(e.clientX, e.clientY);
    penDrawingRef.current = true;
    setPenDraftPx([px]);
    chartRef.current?.applyOptions({ handleScroll: false, handleScale: false });
  };

  const handlePenMouseMove = (e: React.MouseEvent) => {
    if (!penDrawingRef.current || activeTool !== 'pen') return;
    const px = getLocalPx(e.clientX, e.clientY);
    setPenDraftPx((prev) => {
      const last = prev[prev.length - 1];
      if (!last || Math.hypot(px.x - last.x, px.y - last.y) >= 4) {
        return [...prev, px];
      }
      return prev;
    });
  };

  const handlePenMouseUp = () => {
    if (!penDrawingRef.current) return;
    penDrawingRef.current = false;
    chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
    if (penDraftPx.length >= 2) {
      const converted = penDraftPx
        .map((px) => fromCoord(px.x, px.y))
        .filter((p): p is DrawingPoint => p !== null);
      if (converted.length >= 2) {
        const newId = `drw_${Date.now()}`;
        onAddDrawing({
          id: newId,
          type: 'pen',
          points: downsamplePoints(converted, 80),
          color: drawingColor,
        });
        selectShape(newId);
      }
    }
    setPenDraftPx([]);
  };

  const draftCoords = draftPoints
    .map((pt) => toCoord(pt))
    .filter((p): p is PxPoint => p !== null);

  const fmt = (n?: number) => (n !== undefined ? n.toFixed(precision) : '-');
  const isUp = hoverInfo ? hoverInfo.close >= hoverInfo.open : true;

  const toolHints: Record<DrawingTool, string> = {
    cursor: '',
    pen: 'Kalem: Sol tık basılı tutarak serbest çizim yapın',
    horizontal_line: 'Yatay çizgi: 1 noktaya tıklayın (Orta tık ile sil)',
    trend_line: `Trend çizgisi: ${draftPoints.length}/2 nokta seçin`,
    rectangle: `Dikdörtgen (Orta çizgili): ${draftPoints.length}/2 köşe seçin`,
    triangle: `Üçgen: ${draftPoints.length}/3 köşe seçin`,
    circle: `Daire: ${draftPoints.length === 0 ? 'Merkez noktasını seçin' : 'Yarıçap noktasını seçin'}`,
    text: 'Metin etiketi eklemek için grafikte tıklayın',
  };

  const findDrawingById = (id: string): ChartDrawing | undefined =>
    drawings.find((d) => d.id === id);

  return (
    <div
      ref={wrapperRef}
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      className="relative w-full h-full min-h-[480px] select-none"
    >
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

      {cloneBanner ? (
        <div className="pointer-events-none absolute top-2.5 right-24 z-20 text-xs font-medium text-emerald-500 bg-emerald-500/10 border border-emerald-500/30 px-2.5 py-1 rounded-md">
          {cloneBanner}
        </div>
      ) : activeTool !== 'cursor' ? (
        <div className="pointer-events-none absolute top-2.5 right-24 z-20 text-xs font-medium text-sky-500 bg-sky-500/10 border border-sky-500/30 px-2.5 py-1 rounded-md">
          {toolHints[activeTool]}
        </div>
      ) : selectedId ? (
        <div className="pointer-events-none absolute top-2.5 right-24 z-20 text-[11px] text-slate-500 bg-white/85 dark:bg-slate-900/85 border border-slate-200 dark:border-slate-700 px-2.5 py-1 rounded-md">
          Taşı · Köşelerden boyutlandır · Ctrl+Sol Tık kopyala · Orta tık / Delete sil
        </div>
      ) : null}

      {/* Freehand Pen Capture Surface when Pen Tool is Active */}
      {activeTool === 'pen' && (
        <div
          onMouseDown={handlePenMouseDown}
          onMouseMove={handlePenMouseMove}
          onMouseUp={handlePenMouseUp}
          onMouseLeave={handlePenMouseUp}
          className="absolute inset-0 z-20 cursor-crosshair"
        />
      )}

      {/* Synchronized Interactive SVG Geometric Objects Layer */}
      <svg className="pointer-events-none absolute inset-0 z-10 w-full h-full overflow-hidden">
        {screenShapes.map((shape) => {
          const orig = findDrawingById(shape.id);
          if (!orig) return null;
          const isActive = selectedId === shape.id || hoveredId === shape.id;
          const canEdit = activeTool === 'cursor';

          const forwardCrosshair = (e: React.MouseEvent) => {
            const chart = chartRef.current;
            const series = mainSeriesRef.current;
            const cs = candlesRef.current;
            if (!chart || !series || cs.length === 0) return;
            const px = getLocalPx(e.clientX, e.clientY);
            if (plotWidth > 0 && px.x > plotWidth) return;
            setCursorPx(px);
            const pt = fromCoord(px.x, px.y);
            if (!pt) return;
            let nearest = cs[0];
            let bestDiff = Math.abs(cs[0].time - pt.time);
            for (let i = 1; i < cs.length; i++) {
              const diff = Math.abs(cs[i].time - pt.time);
              if (diff < bestDiff) {
                bestDiff = diff;
                nearest = cs[i];
              }
            }
            try {
              chart.setCrosshairPosition(pt.price, nearest.time as UTCTimestamp, series);
            } catch {
              // ignore out-of-range
            }
          };

          const commonInteractiveProps = {
            className: canEdit ? 'pointer-events-auto cursor-move' : 'pointer-events-auto',
            onMouseEnter: () => setHoveredId(shape.id),
            onMouseMove: forwardCrosshair,
            onMouseLeave: () => setHoveredId((prev) => (prev === shape.id ? null : prev)),
            onAuxClick: (e: React.MouseEvent) => handleMiddleDelete(e, shape.id),
          };

          // 1. Horizontal Line Interactive Hit Strip (stops at plotWidth so right price axis stays unobstructed)
          if (shape.type === 'horizontal_line' && shape.coords.length >= 1) {
            const y = shape.coords[0].y;
            const lineRight = plotWidth > 0 ? plotWidth : '100%';
            return (
              <g key={shape.id}>
                <line
                  x1={0}
                  y1={y}
                  x2={lineRight}
                  y2={y}
                  stroke="transparent"
                  strokeWidth={8}
                  className={canEdit ? 'pointer-events-auto cursor-ns-resize' : 'pointer-events-auto'}
                  onMouseEnter={() => setHoveredId(shape.id)}
                  onMouseMove={forwardCrosshair}
                  onMouseLeave={() => setHoveredId((prev) => (prev === shape.id ? null : prev))}
                  onAuxClick={(e) => handleMiddleDelete(e, shape.id)}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      handleMiddleDelete(e, shape.id);
                      return;
                    }
                    if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      e.stopPropagation();
                      cloneDrawing(orig);
                      return;
                    }
                    if (!canEdit) return;
                    startSession(e, { kind: 'move_hline', id: shape.id, origDrawing: orig });
                  }}
                />
                {isActive && (
                  <line
                    x1={0}
                    y1={y}
                    x2={lineRight}
                    y2={y}
                    stroke={shape.color}
                    strokeWidth={2}
                    strokeOpacity={0.65}
                    className="pointer-events-none"
                  />
                )}
              </g>
            );
          }

          // 2. Trend Line (movable body + 2 corner/endpoint handles)
          if (shape.type === 'trend_line' && shape.coords.length === 2) {
            const [a, b] = shape.coords;
            return (
              <g key={shape.id}>
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={shape.color}
                  strokeWidth={isActive ? 2.5 : 2}
                  className="pointer-events-none"
                />
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke="transparent"
                  strokeWidth={14}
                  {...commonInteractiveProps}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      handleMiddleDelete(e, shape.id);
                      return;
                    }
                    if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      e.stopPropagation();
                      cloneDrawing(orig);
                      return;
                    }
                    if (!canEdit) return;
                    startSession(e, {
                      kind: 'move',
                      id: shape.id,
                      startPx: getLocalPx(e.clientX, e.clientY),
                      origCoords: shape.coords,
                      origDrawing: orig,
                    });
                  }}
                />
                {shape.coords.map((pt, idx) => (
                  <circle
                    key={idx}
                    cx={pt.x}
                    cy={pt.y}
                    r={isActive ? 5.5 : 3.5}
                    fill={isActive ? '#FFFFFF' : shape.color}
                    stroke={shape.color}
                    strokeWidth={2}
                    className={canEdit ? 'pointer-events-auto cursor-grab' : 'pointer-events-auto'}
                    onAuxClick={(e) => handleMiddleDelete(e, shape.id)}
                    onMouseDown={(e) => {
                      if (e.button === 1) {
                        handleMiddleDelete(e, shape.id);
                        return;
                      }
                      if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        e.stopPropagation();
                        cloneDrawing(orig);
                        return;
                      }
                      if (!canEdit) return;
                      startSession(e, {
                        kind: 'resize_point',
                        id: shape.id,
                        pointIndex: idx,
                        origCoords: shape.coords,
                        origDrawing: orig,
                      });
                    }}
                  />
                ))}
              </g>
            );
          }

          // 3. Rectangle (with Horizontal Midline + 4 Corner Resize Handles + Body Drag)
          if (shape.type === 'rectangle' && shape.coords.length === 2) {
            const [a, b] = shape.coords;
            const minX = Math.min(a.x, b.x);
            const maxX = Math.max(a.x, b.x);
            const minY = Math.min(a.y, b.y);
            const maxY = Math.max(a.y, b.y);
            const w = Math.max(2, maxX - minX);
            const h = Math.max(2, maxY - minY);
            const midY = minY + h / 2;

            // Opposite corner anchors for each of the 4 corners
            const corners: Array<{ pt: PxPoint; opposite: PxPoint; cursor: string }> = [
              { pt: { x: minX, y: minY }, opposite: { x: maxX, y: maxY }, cursor: 'cursor-nwse-resize' },
              { pt: { x: maxX, y: minY }, opposite: { x: minX, y: maxY }, cursor: 'cursor-nesw-resize' },
              { pt: { x: maxX, y: maxY }, opposite: { x: minX, y: minY }, cursor: 'cursor-nwse-resize' },
              { pt: { x: minX, y: maxY }, opposite: { x: maxX, y: minY }, cursor: 'cursor-nesw-resize' },
            ];

            return (
              <g key={shape.id}>
                <rect
                  x={minX}
                  y={minY}
                  width={w}
                  height={h}
                  fill={shape.color}
                  fillOpacity={isActive ? 0.2 : 0.14}
                  stroke={shape.color}
                  strokeWidth={isActive ? 2.25 : 1.75}
                  {...commonInteractiveProps}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      handleMiddleDelete(e, shape.id);
                      return;
                    }
                    if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      e.stopPropagation();
                      cloneDrawing(orig);
                      return;
                    }
                    if (!canEdit) return;
                    startSession(e, {
                      kind: 'move',
                      id: shape.id,
                      startPx: getLocalPx(e.clientX, e.clientY),
                      origCoords: shape.coords,
                      origDrawing: orig,
                    });
                  }}
                />
                {/* Rectangle Midline (Orta Çizgi) */}
                <line
                  x1={minX}
                  y1={midY}
                  x2={maxX}
                  y2={midY}
                  stroke={shape.color}
                  strokeWidth={1.25}
                  strokeDasharray="5 4"
                  strokeOpacity={0.9}
                  className="pointer-events-none"
                />
                {/* 4 Corner Handles */}
                {corners.map((c, idx) => (
                  <rect
                    key={idx}
                    x={c.pt.x - 4.5}
                    y={c.pt.y - 4.5}
                    width={9}
                    height={9}
                    rx={1.5}
                    fill="#FFFFFF"
                    stroke={shape.color}
                    strokeWidth={2}
                    opacity={isActive ? 1 : 0.75}
                    className={canEdit ? `pointer-events-auto ${c.cursor}` : 'pointer-events-auto'}
                    onMouseEnter={() => setHoveredId(shape.id)}
                    onAuxClick={(e) => handleMiddleDelete(e, shape.id)}
                    onMouseDown={(e) => {
                      if (e.button === 1) {
                        handleMiddleDelete(e, shape.id);
                        return;
                      }
                      if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        e.stopPropagation();
                        cloneDrawing(orig);
                        return;
                      }
                      if (!canEdit) return;
                      startSession(e, {
                        kind: 'resize_rect',
                        id: shape.id,
                        fixedCorner: c.opposite,
                        origDrawing: orig,
                      });
                    }}
                  />
                ))}
              </g>
            );
          }

          // 4. Triangle (Movable Polygon + 3 Vertex Resize Handles)
          if (shape.type === 'triangle' && shape.coords.length === 3) {
            const ptsStr = shape.coords.map((p) => `${p.x},${p.y}`).join(' ');
            return (
              <g key={shape.id}>
                <polygon
                  points={ptsStr}
                  fill={shape.color}
                  fillOpacity={isActive ? 0.2 : 0.14}
                  stroke={shape.color}
                  strokeWidth={isActive ? 2.25 : 1.75}
                  {...commonInteractiveProps}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      handleMiddleDelete(e, shape.id);
                      return;
                    }
                    if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      e.stopPropagation();
                      cloneDrawing(orig);
                      return;
                    }
                    if (!canEdit) return;
                    startSession(e, {
                      kind: 'move',
                      id: shape.id,
                      startPx: getLocalPx(e.clientX, e.clientY),
                      origCoords: shape.coords,
                      origDrawing: orig,
                    });
                  }}
                />
                {shape.coords.map((pt, idx) => (
                  <circle
                    key={idx}
                    cx={pt.x}
                    cy={pt.y}
                    r={isActive ? 5 : 3.5}
                    fill="#FFFFFF"
                    stroke={shape.color}
                    strokeWidth={2}
                    opacity={isActive ? 1 : 0.75}
                    className={canEdit ? 'pointer-events-auto cursor-grab' : 'pointer-events-auto'}
                    onMouseEnter={() => setHoveredId(shape.id)}
                    onAuxClick={(e) => handleMiddleDelete(e, shape.id)}
                    onMouseDown={(e) => {
                      if (e.button === 1) {
                        handleMiddleDelete(e, shape.id);
                        return;
                      }
                      if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        e.stopPropagation();
                        cloneDrawing(orig);
                        return;
                      }
                      if (!canEdit) return;
                      startSession(e, {
                        kind: 'resize_point',
                        id: shape.id,
                        pointIndex: idx,
                        origCoords: shape.coords,
                        origDrawing: orig,
                      });
                    }}
                  />
                ))}
              </g>
            );
          }

          // 5. Circle (Movable Body + 4 Perimeter Radius Resize Handles)
          if (shape.type === 'circle' && shape.coords.length === 2) {
            const [c, edge] = shape.coords;
            const r = Math.max(4, Math.hypot(edge.x - c.x, edge.y - c.y));
            const perimeterHandles: PxPoint[] = [
              { x: c.x + r, y: c.y },
              { x: c.x - r, y: c.y },
              { x: c.x, y: c.y - r },
              { x: c.x, y: c.y + r },
            ];
            return (
              <g key={shape.id}>
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={r}
                  fill={shape.color}
                  fillOpacity={isActive ? 0.18 : 0.12}
                  stroke={shape.color}
                  strokeWidth={isActive ? 2.25 : 1.75}
                  {...commonInteractiveProps}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      handleMiddleDelete(e, shape.id);
                      return;
                    }
                    if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      e.stopPropagation();
                      cloneDrawing(orig);
                      return;
                    }
                    if (!canEdit) return;
                    startSession(e, {
                      kind: 'move',
                      id: shape.id,
                      startPx: getLocalPx(e.clientX, e.clientY),
                      origCoords: shape.coords,
                      origDrawing: orig,
                    });
                  }}
                />
                {perimeterHandles.map((hp, idx) => (
                  <circle
                    key={idx}
                    cx={hp.x}
                    cy={hp.y}
                    r={isActive ? 4.5 : 3}
                    fill="#FFFFFF"
                    stroke={shape.color}
                    strokeWidth={2}
                    opacity={isActive ? 1 : 0.7}
                    className={canEdit ? 'pointer-events-auto cursor-ew-resize' : 'pointer-events-auto'}
                    onMouseEnter={() => setHoveredId(shape.id)}
                    onAuxClick={(e) => handleMiddleDelete(e, shape.id)}
                    onMouseDown={(e) => {
                      if (e.button === 1) {
                        handleMiddleDelete(e, shape.id);
                        return;
                      }
                      if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        e.stopPropagation();
                        cloneDrawing(orig);
                        return;
                      }
                      if (!canEdit) return;
                      startSession(e, {
                        kind: 'resize_circle',
                        id: shape.id,
                        centerPx: c,
                        origDrawing: orig,
                      });
                    }}
                  />
                ))}
              </g>
            );
          }

          // 6. Freehand Pen Stroke (Movable + Bounding Box 4-Corner Proportional Resizing)
          if (shape.type === 'pen' && shape.coords.length >= 2) {
            const ptsStr = shape.coords.map((p) => `${p.x},${p.y}`).join(' ');
            const xs = shape.coords.map((p) => p.x);
            const ys = shape.coords.map((p) => p.y);
            const minX = Math.min(...xs);
            const maxX = Math.max(...xs);
            const minY = Math.min(...ys);
            const maxY = Math.max(...ys);

            const corners: Array<{ pt: PxPoint; opposite: PxPoint; cursor: string }> = [
              { pt: { x: minX - 4, y: minY - 4 }, opposite: { x: maxX + 4, y: maxY + 4 }, cursor: 'cursor-nwse-resize' },
              { pt: { x: maxX + 4, y: minY - 4 }, opposite: { x: minX - 4, y: maxY + 4 }, cursor: 'cursor-nesw-resize' },
              { pt: { x: maxX + 4, y: maxY + 4 }, opposite: { x: minX - 4, y: minY - 4 }, cursor: 'cursor-nwse-resize' },
              { pt: { x: minX - 4, y: maxY + 4 }, opposite: { x: maxX + 4, y: minY - 4 }, cursor: 'cursor-nesw-resize' },
            ];

            return (
              <g key={shape.id}>
                <polyline
                  points={ptsStr}
                  fill="none"
                  stroke={shape.color}
                  strokeWidth={isActive ? 2.75 : 2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="pointer-events-none"
                />
                <polyline
                  points={ptsStr}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={16}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  {...commonInteractiveProps}
                  onMouseDown={(e) => {
                    if (e.button === 1) {
                      handleMiddleDelete(e, shape.id);
                      return;
                    }
                    if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      e.stopPropagation();
                      cloneDrawing(orig);
                      return;
                    }
                    if (!canEdit) return;
                    startSession(e, {
                      kind: 'move',
                      id: shape.id,
                      startPx: getLocalPx(e.clientX, e.clientY),
                      origCoords: shape.coords,
                      origDrawing: orig,
                    });
                  }}
                />
                {isActive && (
                  <>
                    <rect
                      x={minX - 4}
                      y={minY - 4}
                      width={Math.max(8, maxX - minX + 8)}
                      height={Math.max(8, maxY - minY + 8)}
                      fill="none"
                      stroke={shape.color}
                      strokeWidth={1}
                      strokeDasharray="3 3"
                      className="pointer-events-none"
                    />
                    {corners.map((c, idx) => (
                      <rect
                        key={idx}
                        x={c.pt.x - 4}
                        y={c.pt.y - 4}
                        width={8}
                        height={8}
                        rx={1.5}
                        fill="#FFFFFF"
                        stroke={shape.color}
                        strokeWidth={1.75}
                        className={canEdit ? `pointer-events-auto ${c.cursor}` : 'pointer-events-auto'}
                        onMouseEnter={() => setHoveredId(shape.id)}
                        onAuxClick={(e) => handleMiddleDelete(e, shape.id)}
                        onMouseDown={(e) => {
                          if (e.button === 1) {
                            handleMiddleDelete(e, shape.id);
                            return;
                          }
                          if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
                            e.preventDefault();
                            e.stopPropagation();
                            cloneDrawing(orig);
                            return;
                          }
                          if (!canEdit) return;
                          startSession(e, {
                            kind: 'resize_pen',
                            id: shape.id,
                            anchorCorner: c.opposite,
                            origDragCorner: c.pt,
                            origCoords: shape.coords,
                            origDrawing: orig,
                          });
                        }}
                      />
                    ))}
                  </>
                )}
              </g>
            );
          }

          // 7. Independent Draggable Text Label
          if (shape.type === 'text' && shape.coords.length >= 1) {
            const [p] = shape.coords;
            const labelText = shape.label || 'Not';
            const boxWidth = Math.max(48, labelText.length * 7.5 + 18);
            return (
              <g
                key={shape.id}
                {...commonInteractiveProps}
                onMouseDown={(e) => {
                  if (e.button === 1) {
                    handleMiddleDelete(e, shape.id);
                    return;
                  }
                  if (e.button === 0 && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    e.stopPropagation();
                    cloneDrawing(orig);
                    return;
                  }
                  if (!canEdit) return;
                  startSession(e, {
                    kind: 'move',
                    id: shape.id,
                    startPx: getLocalPx(e.clientX, e.clientY),
                    origCoords: shape.coords,
                    origDrawing: orig,
                  });
                }}
              >
                <rect
                  x={p.x - 4}
                  y={p.y - 13}
                  width={boxWidth}
                  height={24}
                  rx={4}
                  fill={theme === 'dark' ? 'rgba(13, 19, 31, 0.85)' : 'rgba(255, 255, 255, 0.9)'}
                  stroke={shape.color}
                  strokeWidth={isActive ? 1.5 : 0.75}
                  strokeDasharray={isActive ? undefined : '2 2'}
                />
                <text
                  x={p.x + 5}
                  y={p.y + 3}
                  fill={shape.color}
                  fontSize="12"
                  fontWeight="600"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                >
                  {labelText}
                </text>
              </g>
            );
          }

          return null;
        })}

        {/* Live Rubber-Band Preview while Placing Shapes */}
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
              <>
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
                <line
                  x1={Math.min(draftCoords[0].x, cursorPx.x)}
                  y1={(draftCoords[0].y + cursorPx.y) / 2}
                  x2={Math.max(draftCoords[0].x, cursorPx.x)}
                  y2={(draftCoords[0].y + cursorPx.y) / 2}
                  stroke={drawingColor}
                  strokeWidth={1.25}
                  strokeDasharray="4 4"
                />
              </>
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

        {/* Live Pen Stroke Preview */}
        {penDraftPx.length > 1 && (
          <polyline
            points={penDraftPx.map((p) => `${p.x},${p.y}`).join(' ')}
            fill="none"
            stroke={drawingColor}
            strokeWidth={2.25}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>

      {/* Inline Text Annotation Prompt */}
      {textModalPoint && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (textDraft.trim()) {
              const newId = `drw_${Date.now()}`;
              onAddDrawing({
                id: newId,
                type: 'text',
                points: [textModalPoint],
                color: drawingColor,
                label: textDraft.trim().slice(0, 40),
              });
              selectShape(newId);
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
