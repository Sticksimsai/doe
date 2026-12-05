import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ago, compact, isAddress, short, usd } from '../api';
import { Cipher, Enc, Thumb, Tilt } from '../ui';

export type Tok = { mint: string; name: string; symbol: string; image: string; createdAt: number; viaDoe: boolean; marketCapUsd: number; creator?: string;
  change24h?: number | null; volume24h?: number; progress?: number | null; graduated?: boolean; holderRewards?: boolean; quoteSymbol?: string };
export type TokData = { solUsd: number; launched: Tok[]; fresh: Tok[]; counts: { launched: number; wire: number } };

/** Polls the token list and remembers which coins arrived since the last poll, so they can be flagged as new. */
export function useTokens(every = 6000) {
  const [data, setData] = useState<TokData | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  useEffect(() => {
    const load = () => api<TokData>('/api/tokens').then((d) => {
      const all = [...d.launched, ...d.fresh].map((c) => c.mint);
      if (seen.current) { const n = new Set(all.filter((m) => !seen.current!.has(m))); if (n.size) { setFresh(n); window.setTimeout(() => setFresh(new Set()), 5000); } }
      seen.current = new Set(all); setData(d);
    }).catch(() => {});
    load(); const t = setInterval(load, every); return () => clearInterval(t);
  }, [every]);
  return { data, fresh };
}

/** One coin as a file card: picture desaturated until you hover, creator shown as a Doe or blanked out. */
export function TokCard({ c, isNew, i = 0 }: { c: Tok; isNew?: boolean; i?: number }) {
  return (
    <Tilt as={Link} to={`/coin/${c.mint}`} className={`tk ${c.viaDoe ? 'own' : ''} ${isNew ? 'new' : ''}`} max={6} style={{ animationDelay: `${Math.min(i, 14) * 45}ms` }}>
      <div className="tk-img"><Thumb src={c.image} name={c.symbol || c.name} /><i className="tk-scan" />
        <div className="tk-tags">{c.viaDoe && <span className="tag solid">Doe</span>}{c.holderRewards && <span className="tag ok">Holder rewards</span>}{c.graduated && <span className="tag">Graduated</span>}{isNew && <span className="tag hl">New</span>}</div>
      </div>
      <div className="tk-body">
        <b>{c.name}</b><small>${c.symbol}{c.quoteSymbol && c.quoteSymbol !== 'SOL' ? ` / ${c.quoteSymbol}` : ''} · {ago(c.createdAt)}</small>
        <div className="tk-kv">
          <div><span>Mcap</span><b>{c.marketCapUsd ? compact(c.marketCapUsd) : 'new'}</b></div>
          <div><span>{c.viaDoe ? '24h' : 'Address'}</span><b className={c.viaDoe && c.change24h ? (c.change24h > 0 ? 'up' : 'down') : ''}>{c.viaDoe ? (c.change24h === null || c.change24h === undefined ? '—' : `${c.change24h > 0 ? '+' : ''}${c.change24h.toFixed(1)}%`) : short(c.mint)}</b></div>
        </div>
        <div className="tk-who"><span>Creator</span>{c.viaDoe && c.creator ? <b>Doe · {short(c.creator)}</b> : <b className="redact" aria-label="not known">████ ████</b>}</div>
        {c.viaDoe && c.progress !== null && c.progress !== undefined && !c.graduated && <div className="tk-bar"><i style={{ width: `${Math.max(2, c.progress * 100)}%` }} /></div>}
      </div>
    </Tilt>
  );
}

export default function Tokens() {
  const nav = useNavigate();
  const { data, fresh } = useTokens();
  const [tab, setTab] = useState<'all' | 'doe' | 'wire'>('all');
  const [sort, setSort] = useState<'new' | 'mcap'>('new');
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    if (!data) return [];
    let l = tab === 'doe' ? data.launched : tab === 'wire' ? data.fresh : [...data.launched, ...data.fresh];
    const k = q.trim().toLowerCase();
    if (k) l = l.filter((c) => c.name.toLowerCase().includes(k) || c.symbol.toLowerCase().includes(k) || c.mint.toLowerCase() === k);
    return [...l].sort((a, b) => (sort === 'mcap' ? b.marketCapUsd - a.marketCapUsd : b.createdAt - a.createdAt)).slice(0, 60);
  }, [data, tab, sort, q]);
  const wire = useMemo(() => (data ? [...data.launched, ...data.fresh].sort((a, b) => b.createdAt - a.createdAt).slice(0, 12) : []), [data]);
  const go = (e: React.FormEvent) => { e.preventDefault(); const m = q.trim().match(/[1-9A-HJ-NP-Za-km-z]{32,44}/)?.[0]; if (m && isAddress(m)) nav(`/coin/${m}`); };
  const newest = wire[0];

  return (
    <div className="wrap page">
      <div className="page-head">
        <div><span className="label">// the wire · live</span><h1><Cipher text="All tokens" once /></h1><p>Every coin launched from a Doe, and new coins as they appear on Pump.fun. Open any of them to trade it from a disposable wallet.</p></div>
        <Link to="/launch" className="btn primary">Launch a coin</Link>
      </div>

      <div className="tk-stats">
        <div><span>Launched with Doe</span><b>{data ? data.counts.launched : <Enc n={3} group={0} />}</b><small>creator on record: a Doe</small></div>
        <div><span>On the wire</span><b>{data ? data.counts.wire : <Enc n={3} group={0} />}</b><small>new Pump.fun coins tracked</small></div>
        <div><span>Latest file</span><b>{newest ? ago(newest.createdAt) : <Enc n={4} group={0} />}</b><small>{newest ? `$${newest.symbol}` : 'listening'}</small></div>
        <div><span>SOL</span><b>{data ? usd(data.solUsd) : <Enc n={5} group={0} />}</b><small>live</small></div>
      </div>

      <div className="tk-layout">
        <div>
          <div className="tk-bar-top">
            <div className="tabs" role="tablist">
              <button role="tab" className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>All</button>
              <button role="tab" className={tab === 'doe' ? 'on' : ''} onClick={() => setTab('doe')}>Launched with Doe{data ? ` (${data.counts.launched})` : ''}</button>
              <button role="tab" className={tab === 'wire' ? 'on' : ''} onClick={() => setTab('wire')}>New on Pump.fun</button>
            </div>
            <div className="seg"><button className={sort === 'new' ? 'on' : ''} onClick={() => setSort('new')}>Newest</button><button className={sort === 'mcap' ? 'on' : ''} onClick={() => setSort('mcap')}>Market cap</button></div>
          </div>
          <form className="tk-find" onSubmit={go}><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or ticker, or paste a coin address and press enter" aria-label="Search tokens" /></form>
          {!data ? <div className="empty">Decrypting the wire…</div> : !list.length ? <div className="empty">{tab === 'doe' && !q ? <>Nothing launched from a Doe yet. <Link to="/launch">Be the first</Link>.</> : 'Nothing matches that.'}</div> : (
            <div className="tk-grid">{list.map((c, i) => <TokCard key={c.mint} c={c} i={i} isNew={fresh.has(c.mint)} />)}</div>
          )}
        </div>
        <aside className="tk-wire card">
          <div className="tk-wire-head"><span className="live"><i />Live wire</span><span className="small muted">newest first</span></div>
          <ul>{wire.map((c) => (
            <li key={c.mint} className={fresh.has(c.mint) ? 'new' : ''}><Link to={`/coin/${c.mint}`}>
              <time>{ago(c.createdAt)}</time><b>${c.symbol}</b><span>{c.name}</span>{c.viaDoe ? <em>Doe</em> : null}
            </Link></li>
          ))}{!wire.length && <li className="muted small" style={{ padding: 14 }}>Listening…</li>}</ul>
          <p className="small muted" style={{ padding: '12px 14px 14px', borderTop: '1px dashed var(--line-2)' }}>Creators of coins not launched here are left blank. Doe only knows the wallets that launched through it.</p>
        </aside>
      </div>
    </div>
  );
}
