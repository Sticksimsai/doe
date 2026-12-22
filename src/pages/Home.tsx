import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ago, isAddress } from '../api';
import { useActiveDoe, DoeSetup, Cipher, Enc, Relay, Reveal, Tilt, DoeCard, WaveField } from '../ui';
import { useConfig } from '../main';
import { TokCard, useTokens } from './Tokens';


export default function Home() {
  const nav = useNavigate();
  const cfg = useConfig();
  const { doe } = useActiveDoe();
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const { data: toks, fresh: newOnes } = useTokens();
  const [setup, setSetup] = useState(false);
  const go = (e?: React.FormEvent) => {
    e?.preventDefault();
    const m = q.trim().match(/[1-9A-HJ-NP-Za-km-z]{32,44}/)?.[0]; // accepts a bare address or a pump.fun link
    if (!m || !isAddress(m)) return setErr('Paste a coin address or a pump.fun link.');
    nav(`/coin/${m}`);
  };

  return (
    <div className="wrap">
      <section className="hero">
        <WaveField />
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
          <div><div className="n">02 / act</div><h3>The Doe acts</h3><p>It launches the coin or makes the trade on Pump.fun, signs it itself, and holds what it buys. Nothing more to approve.</p></div>
          <div><div className="n">03 / discard</div><h3>Withdraw, discard</h3><p>Sell, send the SOL back to your main wallet, and bin the Doe. Make a fresh one for the next coin.</p></div>
        </div>
      </Reveal>

      <Reveal as="section" className="sec" >
        <div className="sec-head" id="coins">
          <div><span className="label">// 02 · launched here</span><h2>Launched <mark>with Doe</mark></h2><p>Coins created from a disposable wallet on this site. The creator on record is a Doe.</p></div>
          <Link to="/tokens" className="btn">All tokens{toks ? ` · ${toks.counts.launched + toks.counts.wire}` : ''} →</Link>
        </div>
        {!toks ? <div className="empty">Loading…</div> : toks.launched.length ? (
          <div className="tk-grid home">{toks.launched.slice(0, 8).map((c, i) => <TokCard key={c.mint} c={c} i={i} isNew={newOnes.has(c.mint)} />)}</div>
        ) : (
          <div className="empty">Nothing launched from a Doe yet. <Link to="/launch">Be the first</Link>, or <Link to="/tokens">browse new coins on Pump.fun</Link>.</div>
        )}
        {!!toks?.fresh.length && (
          <Link to="/tokens" className="wire-strip">
            <span className="live"><i />On the wire</span>
            <div>{toks.fresh.slice(0, 6).map((c) => <span key={c.mint}><b>${c.symbol}</b> {ago(c.createdAt)}</span>)}</div>
            <em>See every token →</em>
          </Link>
        )}
      </Reveal>

      <Reveal as="section" className="sec zec">
        <div className="sec-head" id="zec">
          <div><span className="label">// 03 · zcash pairing</span><h2>Pair your coin <mark>with Zcash</mark></h2><p>Pick ZEC as the pair when you launch. The coin trades against Zcash on Pump.fun, and what it pays out is paid in Zcash.</p></div>
          <Link to="/launch?pair=zec" className="btn primary">Launch a ZEC pair →</Link>
        </div>
        <div className="zecflow card"><i className="tick tl" /><i className="tick tr" /><i className="tick bl" /><i className="tick br" />
          <div className="zf"><span>01 · created by</span><b>A Doe</b><em>your wallet is not on the coin</em></div>
          <i className="zarrow" />
          <div className="zf"><span>02 · trades against</span><b>$ZEC</b><em>on Pump.fun, in public</em></div>
          <i className="zarrow" />
          <div className="zf"><span>03 · pays out in</span><b>$ZEC</b><em>holder rewards or creator fee</em></div>
          <i className="zarrow dash" />
          <div className="zf shield"><span>04 · your own step</span><b>Shielded <Enc n={6} /></b><em>bridge out to Zcash, then shield</em></div>
        </div>
        <div className="two" style={{ marginTop: 14 }}>
          <Tilt className="card fact pop-in" max={5}><b>What you get</b><p>A coin whose creator on record is a disposable wallet, and whose rewards or fees arrive in ZEC. ZEC is the one asset here you can later move into a shielded Zcash address, where amounts and addresses are encrypted.</p></Tilt>
          <Tilt className="card fact no pop-in" max={5}><b>What stays public</b><p>Everything on Solana. ZEC here is a bridged token, so the launch, each trade, each payout and the bridge out can all be seen. Shielding happens on Zcash, in your own wallet. Doe does not do it and is not a mixer.</p></Tilt>
        </div>
      </Reveal>

      <Reveal as="section" className="sec">
        <div className="sec-head"><div><span className="label">// 04 · the fine print</span><h2>What it does, <mark>and does not</mark></h2><p>Doe is a safety tool. It is plain about its limits.</p></div></div>
        <div className="two">
          <Tilt className="card fact pop-in" max={5}><b>It keeps your main wallet out of it</b><p>Your main wallet never signs a trade or an approval, so a bad coin or a fake site has nothing to reach. Only what you loaded into the Doe is ever exposed.</p></Tilt>
          <Tilt className="card fact pop-in" max={5}><b>It keeps you off the coin's record</b><p>The launch or trade is recorded under the Doe's address. Anyone looking at the coin sees the disposable wallet, not yours.</p></Tilt>
          <Tilt className="card fact no pop-in" max={5}><b>It does not make you anonymous</b><p>The SOL you send to a Doe is a public transfer. Anyone who looks at the Doe can see which wallet loaded it.</p></Tilt>
          <Tilt className="card fact no pop-in" max={5}><b>It does not guard the Doe itself</b><p>The key sits in this browser. If this device is compromised, what is in the Doe can be taken. Keep small amounts in it and back it up.</p></Tilt>
        </div>
        <p className="small muted" style={{ marginTop: 14 }}>Doe takes {cfg ? (cfg.feeBps / 100).toFixed(1) : '0.2'}% of each trade, paid from the disposable wallet. Pump.fun's own fees apply as usual.</p>
      </Reveal>
      {setup && <DoeSetup close={() => setSetup(false)} />}
    </div>
  );
}
