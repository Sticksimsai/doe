import { useEffect, useMemo, useRef, useState } from 'react';
import { api, compact, price } from './api';

type Bar = { t: number; o: number; h: number; l: number; c: number; v: number };
type Data = { tf: string; sec: number; supply: number; bars: Bar[]; source: string };
const TFS = ['1m', '5m', '15m', '1h', '4h', '1d'];

/** Doe's own price chart: candles or a line, by price or market cap. No third-party embed. */
export default function Chart({ mint, live }: { mint: string; live?: number }) {
  const [tf, setTf] = useState('5m');
  const [mode, setMode] = useState<'candles' | 'line'>('candles');
  const [unit, setUnit] = useState<'mcap' | 'price'>('mcap');
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [W, setW] = useState(760);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let off = false;
    setData(null); setFailed(false);
    const load = () => api<Data>(`/api/chart/${mint}?tf=${tf}`).then((d) => { if (!off) { setData(d); setFailed(false); } }).catch(() => { if (!off) setFailed(true); });
    load(); const t = setInterval(load, 15_000);
    return () => { off = true; clearInterval(t); };
  }, [mint, tf]);

  useEffect(() => {
    const el = box.current; if (!el || !('ResizeObserver' in window)) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el); return () => ro.disconnect();
  }, []);

  // The newest candle follows the live price between refreshes.
  const bars = useMemo(() => {
    const b = (data?.bars || []).slice(-(W < 520 ? 60 : 140)).map((x) => ({ ...x }));
    const last = b[b.length - 1];
    if (last && live && live > 0 && Date.now() - last.t < (data!.sec * 1000) * 2) { last.c = live; last.h = Math.max(last.h, live); last.l = Math.min(last.l, live); }
    return b;
  }, [data, live, W]);

  const head = (
    <div className="chart-head">
      <div className="seg">{TFS.map((l) => <button key={l} className={tf === l ? 'on' : ''} onClick={() => setTf(l)}>{l}</button>)}</div>
      <div className="row" style={{ gap: 8 }}>
        <div className="seg"><button className={unit === 'mcap' ? 'on' : ''} onClick={() => setUnit('mcap')}>Mcap</button><button className={unit === 'price' ? 'on' : ''} onClick={() => setUnit('price')}>Price</button></div>
        <div className="seg"><button className={mode === 'candles' ? 'on' : ''} onClick={() => setMode('candles')}>Candles</button><button className={mode === 'line' ? 'on' : ''} onClick={() => setMode('line')}>Line</button></div>
      </div>
    </div>
  );
  const empty = (text: string) => <div className="chart" ref={box}>{head}<div className="chart-none">{text}</div></div>;
  if (!data) return empty(failed ? 'The chart could not be loaded. It will try again shortly.' : 'Loading chart');
  if (!bars.length) return empty(tf === '5m' || tf === '1m' ? 'No trades to chart yet.' : 'Nothing to show at this size yet. Try a shorter one.');

  const H = W < 520 ? 320 : 400, P = { l: 6, r: 74, t: 14, b: 24 }, VOL = 56;
  const k = unit === 'mcap' ? data.supply : 1;
  const fmt = (v: number) => (unit === 'mcap' ? compact(v) : price(v));
  const val = (p: number) => p * k;
  const rawHi = Math.max(...bars.map((b) => val(b.h))), rawLo = Math.min(...bars.map((b) => val(b.l)));
  const pad = (rawHi - rawLo || rawHi * 0.1) * 0.12, hi = rawHi + pad, lo = Math.max(0, rawLo - pad);
  const plotH = H - P.t - P.b - VOL - 10;
  const slot = (W - P.l - P.r) / Math.max(bars.length, 24);
  const x = (i: number) => P.l + (i + 0.5) * slot;
  const y = (v: number) => P.t + (1 - (v - lo) / (hi - lo || 1)) * plotH;
  const bw = Math.max(1.5, Math.min(14, slot * 0.64));
  const vMax = Math.max(...bars.map((b) => b.v), 1e-9), vTop = H - P.b - VOL;
  const last = bars[bars.length - 1], first = bars[0], cur = hover !== null && bars[hover] ? bars[hover] : last;
  const up = last.c >= first.o, chg = first.o ? ((last.c - first.o) / first.o) * 100 : 0;
  const col = (b: Bar) => (b.c >= b.o ? 'var(--green)' : 'var(--red)');
  const line = bars.map((b, i) => `${i ? 'L' : 'M'} ${x(i).toFixed(1)} ${y(val(b.c)).toFixed(1)}`).join(' ');
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + (hi - lo) * f);
  const tLabel = (t: number) => data.sec >= 86400 ? new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' })
    : new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - r.left - P.l) / slot);
    setHover(i >= 0 && i < bars.length ? i : null);
  };
  const stroke = up ? 'var(--green)' : 'var(--red)';

  return (
    <div className="chart" ref={box}>
      {head}
      <div className="ohlc">
        <span>O <b>{fmt(val(cur.o))}</b></span><span>H <b>{fmt(val(cur.h))}</b></span><span>L <b>{fmt(val(cur.l))}</b></span><span>C <b style={{ color: col(cur) }}>{fmt(val(cur.c))}</b></span>
        <span>Vol <b>{compact(cur.v)}</b></span><span className="when">{tLabel(cur.t)}</span>
        <span className="push" style={{ color: stroke }}>{chg >= 0 ? '+' : ''}{chg.toFixed(1)}% in view</span>
      </div>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="chart-svg" onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        <defs><linearGradient id="doe-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={up ? '#6fe3a4' : '#ff5f56'} stopOpacity=".2" /><stop offset="1" stopColor={up ? '#6fe3a4' : '#ff5f56'} stopOpacity="0" /></linearGradient></defs>
        {ticks.map((v) => <g key={v}><line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,.05)" /><text x={W - P.r + 8} y={y(v) + 4}>{fmt(v)}</text></g>)}
        {mode === 'line' ? (
          <><path d={`${line} L ${x(bars.length - 1)} ${vTop - 10} L ${x(0)} ${vTop - 10} Z`} fill="url(#doe-area)" /><path d={line} fill="none" stroke={stroke} strokeWidth="1.8" strokeLinejoin="round" /></>
        ) : bars.map((b, i) => (
          <g key={b.t}>
            <line x1={x(i)} x2={x(i)} y1={y(val(b.h))} y2={y(val(b.l))} stroke={col(b)} strokeWidth="1.1" />
            <rect x={x(i) - bw / 2} width={bw} y={y(val(Math.max(b.o, b.c)))} height={Math.max(1.5, Math.abs(y(val(b.o)) - y(val(b.c))))} fill={col(b)} />
          </g>
        ))}
        {bars.map((b, i) => <rect key={b.t} x={x(i) - bw / 2} width={bw} y={H - P.b - (b.v / vMax) * VOL} height={Math.max(0, (b.v / vMax) * VOL)} fill={col(b)} opacity=".3" />)}
        <line x1={P.l} x2={W - P.r} y1={vTop - 5} y2={vTop - 5} stroke="rgba(255,255,255,.06)" />
        <line x1={P.l} x2={W - P.r} y1={y(val(last.c))} y2={y(val(last.c))} stroke={col(last)} strokeDasharray="2 3" opacity=".6" />
        <rect x={W - P.r + 2} y={y(val(last.c)) - 9} width={P.r - 4} height={18} fill={col(last)} />
        <text x={W - P.r + 8} y={y(val(last.c)) + 4} className="now">{fmt(val(last.c))}</text>
        {hover !== null && bars[hover] && <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke="rgba(255,255,255,.25)" strokeDasharray="3 3" />}
        {[0, Math.floor(bars.length / 2), bars.length - 1].filter((v, i, a) => a.indexOf(v) === i).map((i) => <text key={i} x={Math.min(Math.max(x(i), 24), W - P.r - 20)} y={H - 6} textAnchor="middle">{tLabel(bars[i].t)}</text>)}
      </svg>
    </div>
  );
}
