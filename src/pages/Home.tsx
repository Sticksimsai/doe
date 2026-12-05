import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ago, compact, isAddress, short, venue, type FeedCoin } from '../api';
import { Thumb, useActiveDoe, DoeSetup, Cipher, Enc, Relay, Reveal, Tilt, DoeCard, WaveField } from '../ui';
import { useConfig } from '../main';

type Feed = { solUsd: number; launched: (FeedCoin & { creator: string })[]; fresh: FeedCoin[] };

export default function Home() {
  const nav = useNavigate();
  const cfg = useConfig();
  const { doe } = useActiveDoe();
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const [feed, setFeed] = useState<Feed | null>(null);
  const [tab, setTab] = useState<'fresh' | 'doe'>('fresh');
  const [setup, setSetup] = useState(false);
  useEffect(() => { const load = () => api<Feed>('/api/feed').then(setFeed).catch(() => {}); load(); const t = setInterval(load, 6000); return () => clearInterval(t); }, []);
  const go = (e?: React.FormEvent) => {
    e?.preventDefault();
    const m = q.trim().match(/[1-9A-HJ-NP-Za-km-z]{32,44}/)?.[0]; // accepts a bare address or a pump.fun link
    if (!m || !isAddress(m)) return setErr(curve ? 'Paste a coin address.' : 'Paste a coin address or a pump.fun link.');
    nav(`/coin/${m}`);
  };
  const list = tab === 'fresh' ? feed?.fresh : feed?.launched;
  const curve = cfg?.engine === 'curve';

  return (
    <div className="wrap">
      <section className="hero">
        <WaveField />
        <div>
          <h1><span className="l">Your wallet</span><span className="l">was <Cipher text="never" delay={700} hold={2600} /></span><span className="l">here.</span></h1>
          <p className="lede">Doe launches and trades {curve ? 'coins on its own curve' : 'Pump.fun coins'} through a <b>disposable wallet</b> made in your browser. Your main wallet signs one plain SOL transfer, and nothing else.</p>
          <form className="hero-go" onSubmit={go}>
            <input value={q} onChange={(e) => { setQ(e.target.value); setErr(''); }} placeholder={curve ? 'Paste a coin address' : 'Paste a coin address or pump.fun link'} aria-label="Coin address" />
            <button className="btn primary" type="submit">Trade it</button>
          </form>
          {err && <p className="msg">{err}</p>}
          <div className="hero-links">
            <Link to="/launch" className="link">Launch a coin</Link>
            {doe ? <Link to="/wallets" className="link">Open {doe.label}</Link> : <button className="link" onClick={() => setSetup(true)}>Create your first Doe</button>}
            <Link to="/how" className="link">How it works</Link>
          </div>
        </div>
        <div className="stage" aria-hidden="true">
          <svg className="orbits" viewBox="0 0 520 520">
            <ellipse cx="260" cy="260" rx="250" ry="92" className="o1" /><ellipse cx="260" cy="260" rx="250" ry="92" className="o2" /><ellipse cx="260" cy="260" rx="250" ry="92" className="o3" />
            <circle r="5" className="e1"><animateMotion dur="7s" repeatCount="indefinite" path="M10,260 a250,92 0 1,0 500,0 a250,92 0 1,0 -500,0" /></circle>
            <circle r="4" className="e2"><animateMotion dur="11s" repeatCount="indefinite" path="M510,260 a250,92 0 1,1 -500,0 a250,92 0 1,1 500,0" /></circle>
          </svg>
          <DoeCard big label={doe?.label || 'Doe 01'} address={doe?.address} />
          <div className="pop p1"><i className="pip" /><div><b>Loaded 0.5 SOL</b><span>one plain transfer</span></div></div>
          <div className="pop p2"><i className="pip" /><div><b>Bought $JANE</b><span>signed by the Doe</span></div></div>
          <div className="pop p3"><i className="pip" /><div><b>Main wallet</b><span><Enc n={10} group={0} /> · untouched</span></div></div>
          <div className="state-chip"><span>state</span><b><Cipher text="unobserved" hold={3000} delay={1200} /></b></div>
        </div>
      </section>

      <Reveal as="section" className="sec how">
        <div className="sec-head"><div><span className="label">// 01 · the relay</span><h2>One transfer in. <mark>Nothing else out.</mark></h2><p>Your main wallet and the coin never meet. A disposable wallet stands between them and does the signing.</p></div></div>
        <div className="card relay-card"><i className="tick tl" /><i className="tick tr" /><i className="tick bl" /><i className="tick br" /><Relay doeLabel={doe?.label || 'Your Doe'} /></div>
        <div className="steps">
          <div><div className="n">01 / load</div><h3>Load a Doe</h3><p>Your main wallet sends plain SOL to a throwaway wallet made in your browser. That transfer is the only thing it signs.</p></div>
          <div><div className="n">02 / act</div><h3>The Doe acts</h3><p>It launches the coin or makes the trade on {venue(cfg)}, signs it itself, and holds what it buys. Nothing more to approve.</p></div>
          <div><div className="n">03 / discard</div><h3>Withdraw, discard</h3><p>Sell, send the SOL back to your main wallet, and bin the Doe. Make a fresh one for the next coin.</p></div>
        </div>
      </Reveal>

      <Reveal as="section" className="sec" >
        <div className="sec-head" id="coins">
          <div><span className="label">// 02 · live feed</span><h2>On the wire</h2><p>{curve ? 'Coins launched on the Doe curve, newest first.' : 'Coins as they appear on Pump.fun, and the ones launched from a Doe.'} Tap any to trade it from a disposable wallet.</p></div>
          <div className="tabs" role="tablist">
            <button role="tab" className={tab === 'fresh' ? 'on' : ''} onClick={() => setTab('fresh')}>New on {venue(cfg)}</button>
            <button role="tab" className={tab === 'doe' ? 'on' : ''} onClick={() => setTab('doe')}>Launched with Doe {feed ? `(${feed.launched.length})` : ''}</button>
          </div>
        </div>
        {!!feed?.fresh.length && tab === 'fresh' && (
          <div className="feat">
            {feed.fresh.slice(0, 4).map((c, i) => (
              <Tilt as={Link} to={`/coin/${c.mint}`} className="feat-card" key={c.mint} style={{ animationDelay: `${i * 70}ms` }}>
                <div className="feat-img"><Thumb src={c.image} name={c.symbol || c.name} /><span className="tag hl">{ago(c.createdAt)}</span></div>
                <div className="feat-body"><b>{c.name}</b><small>${c.symbol}</small>
                  <div className="feat-foot"><span>{c.marketCapSol ? compact(c.marketCapSol * feed.solUsd) : 'new'}</span><em>Trade from a Doe →</em></div>
                </div>
              </Tilt>
            ))}
          </div>
        )}
        <div className="coins">
          {!feed && <div className="empty">Loading…</div>}
          {feed && !list?.length && <div className="empty">{tab === 'fresh' ? `Waiting for the next coin on ${venue(cfg)}…` : <>Nothing launched from a Doe yet. <Link to="/launch">Be the first</Link>.</>}</div>}
          {(tab === 'fresh' ? list?.slice(4, 14) : list?.slice(0, 14))?.map((c) => (
            <Link to={`/coin/${c.mint}`} className="coin-row" key={c.mint}>
              <Thumb src={c.image} name={c.symbol || c.name} />
              <div style={{ minWidth: 0 }}><b>{c.name}</b><small>${c.symbol} · {short(c.mint)}</small></div>
              <span className="num hide-s">{c.marketCapSol && feed ? compact(c.marketCapSol * feed.solUsd) : '—'}</span>
              <span className="num hide-s">{ago(c.createdAt)}</span>
              <span className="go">Trade →</span>
            </Link>
          ))}
        </div>
      </Reveal>

      <Reveal as="section" className="sec">
        <div className="sec-head"><div><span className="label">// 03 · the fine print</span><h2>What it does, <mark>and does not</mark></h2><p>Doe is a safety tool. It is plain about its limits.</p></div></div>
        <div className="two">
          <Tilt className="card fact pop-in" max={5}><b>It keeps your main wallet out of it</b><p>Your main wallet never signs a trade or an approval, so a bad coin or a fake site has nothing to reach. Only what you loaded into the Doe is ever exposed.</p></Tilt>
          <Tilt className="card fact pop-in" max={5}><b>It keeps you off the coin's record</b><p>The launch or trade is recorded under the Doe's address. Anyone looking at the coin sees the disposable wallet, not yours.</p></Tilt>
          <Tilt className="card fact no pop-in" max={5}><b>It does not make you anonymous</b><p>The SOL you send to a Doe is a public transfer. Anyone who looks at the Doe can see which wallet loaded it.</p></Tilt>
          <Tilt className="card fact no pop-in" max={5}><b>It does not guard the Doe itself</b><p>The key sits in this browser. If this device is compromised, what is in the Doe can be taken. Keep small amounts in it and back it up.</p></Tilt>
        </div>
        <p className="small muted" style={{ marginTop: 14 }}>Doe takes {cfg ? (cfg.feeBps / 100).toFixed(1) : '0.2'}% of each trade, {curve ? 'paid by the curve contract inside the trade. There is no other fee.' : <>paid from the disposable wallet. Pump.fun's own fees apply as usual.</>}</p>
      </Reveal>
      {setup && <DoeSetup close={() => setSetup(false)} />}
    </div>
  );
}
