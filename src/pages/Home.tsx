import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, ago, compact, isAddress, short, type FeedCoin } from '../api';
import { Thumb, useActiveDoe, DoeSetup, Cipher, Enc, Relay, Reveal } from '../ui';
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
    if (!m || !isAddress(m)) return setErr('Paste a coin address or a pump.fun link.');
    nav(`/coin/${m}`);
  };
  const list = tab === 'fresh' ? feed?.fresh : feed?.launched;

  return (
    <div className="wrap">
      <section className="hero">
        <div>
          <h1><span className="l">Your wallet</span><span className="l">was <Cipher text="never" delay={700} hold={2600} /></span><span className="l">here.</span></h1>
          <p className="lede">Doe launches and trades Pump.fun coins through a <b>disposable wallet</b> made in your browser. Your main wallet signs one plain SOL transfer, and nothing else.</p>
          <form className="hero-go" onSubmit={go}>
            <input value={q} onChange={(e) => { setQ(e.target.value); setErr(''); }} placeholder="Paste a coin address or pump.fun link" aria-label="Coin address" />
            <button className="btn primary" type="submit">Trade it</button>
          </form>
          {err && <p className="msg">{err}</p>}
          <div className="hero-links">
            <Link to="/launch" className="link">Launch a coin</Link>
            {doe ? <Link to="/wallets" className="link">Open {doe.label}</Link> : <button className="link" onClick={() => setSetup(true)}>Create your first Doe</button>}
            <Link to="/how" className="link">How it works</Link>
          </div>
        </div>
        <div className="dossier" aria-hidden="true"><i className="tick tl" /><i className="tick tr" /><i className="tick bl" /><i className="tick br" />
          <div className="dossier-top"><div><span className="label">Record of trade</span><b>Doe, J.</b></div><span className="tag hl">Encrypted view</span></div>
          <dl>
            <div><dt>Buyer on record</dt><dd>{doe ? short(doe.address, 5) : '8pZPu…kcbbx'}</dd></div>
            <div><dt>Main wallet</dt><dd className="hidden"><Enc n={16} /></dd></div>
            <div><dt>Signed by main wallet</dt><dd>1 SOL transfer</dd></div>
            <div><dt>Approvals given to coins</dt><dd>0</dd></div>
            <div><dt>Keys held by Doe</dt><dd>0</dd></div>
          </dl>
          <span className="stamp">Out of reach</span>
          <p className="dossier-foot">The coin's contract only ever meets the disposable wallet.</p>
        </div>
      </section>

      <Reveal as="section" className="sec how">
        <div className="sec-head"><div><span className="label">// 01 · the relay</span><h2>One transfer in. <mark>Nothing else out.</mark></h2><p>Your main wallet and the coin never meet. A disposable wallet stands between them and does the signing.</p></div></div>
        <div className="card relay-card"><i className="tick tl" /><i className="tick tr" /><i className="tick bl" /><i className="tick br" /><Relay doeLabel={doe?.label || 'Your Doe'} /></div>
        <div className="steps">
          <div><div className="n">01 / load</div><h3>Load a Doe</h3><p>Your main wallet sends plain SOL to a throwaway wallet made in your browser. That transfer is the only thing it signs.</p></div>
          <div><div className="n">02 / act</div><h3>The Doe acts</h3><p>It launches the coin or makes the trade on Pump.fun, signs it itself, and holds what it buys. Nothing more to approve.</p></div>
          <div><div className="n">03 / discard</div><h3>Withdraw, discard</h3><p>Sell, send the SOL back to your main wallet, and bin the Doe. Make a fresh one for the next coin.</p></div>
        </div>
      </Reveal>

      <Reveal as="section" className="sec" >
        <div className="sec-head" id="coins">
          <div><span className="label">// 02 · live feed</span><h2>On the wire</h2><p>Coins as they appear on Pump.fun, and the ones launched from a Doe. Tap any to trade it from a disposable wallet.</p></div>
          <div className="tabs" role="tablist">
            <button role="tab" className={tab === 'fresh' ? 'on' : ''} onClick={() => setTab('fresh')}>New on Pump.fun</button>
            <button role="tab" className={tab === 'doe' ? 'on' : ''} onClick={() => setTab('doe')}>Launched with Doe {feed ? `(${feed.launched.length})` : ''}</button>
          </div>
        </div>
        <div className="coins">
          {!feed && <div className="empty">Loading…</div>}
          {feed && !list?.length && <div className="empty">{tab === 'fresh' ? 'Waiting for the next coin on Pump.fun…' : <>Nothing launched from a Doe yet. <Link to="/launch">Be the first</Link>.</>}</div>}
          {list?.slice(0, 14).map((c) => (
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
          <div className="card fact"><b>It keeps your main wallet out of it</b><p>Your main wallet never signs a trade or an approval, so a bad coin or a fake site has nothing to reach. Only what you loaded into the Doe is ever exposed.</p></div>
          <div className="card fact"><b>It keeps you off the coin's record</b><p>The launch or trade is recorded under the Doe's address. Anyone looking at the coin sees the disposable wallet, not yours.</p></div>
          <div className="card fact no"><b>It does not make you anonymous</b><p>The SOL you send to a Doe is a public transfer. Anyone who looks at the Doe can see which wallet loaded it.</p></div>
          <div className="card fact no"><b>It does not guard the Doe itself</b><p>The key sits in this browser. If this device is compromised, what is in the Doe can be taken. Keep small amounts in it and back it up.</p></div>
        </div>
        <p className="small muted" style={{ marginTop: 14 }}>Doe takes {cfg ? (cfg.feeBps / 100).toFixed(1) : '0.2'}% of each trade, paid from the disposable wallet. Pump.fun's own fees apply as usual.</p>
      </Reveal>
      {setup && <DoeSetup close={() => setSetup(false)} />}
    </div>
  );
}
