import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useWallet } from '@solana/wallet-adapter-react';
import { useWalletModal } from '@solana/wallet-adapter-react-ui';
import { api, compact, price, qty, short, sol, solscan, usd, signAndSend, type CoinInfo } from '../api';
import * as D from '../disposable';
import type { Balances } from '../disposable';
import { Cipher, Copy, DoeSetup, Num, Out, Relay, Thumb, ensureFunded, useActiveDoe, useToast } from '../ui';
import { useConfig } from '../main';
import Chart from '../chart';

const BUFFER = 0.01; // SOL kept aside for the coin's token account and network fees

export default function Coin() {
  const { mint = '' } = useParams();
  const cfg = useConfig();
  const toast = useToast();
  const { publicKey, signTransaction } = useWallet();
  const { setVisible } = useWalletModal();
  const { all, doe, pick } = useActiveDoe();
  const [coin, setCoin] = useState<CoinInfo | null>(null);
  const [gone, setGone] = useState('');
  const [bal, setBal] = useState<Balances | null>(null);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('');
  const [pct, setPct] = useState(100);
  const [slip, setSlipRaw] = useState(() => { try { const v = Number(localStorage.getItem('doe.slippage')); return [10, 25, 50].includes(v) ? v : 25; } catch { return 25; } });
  const setSlip = (v: number) => { setSlipRaw(v); try { localStorage.setItem('doe.slippage', String(v)); } catch {} };
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [setup, setSetup] = useState(false);

  const load = useCallback(() => api<CoinInfo>(`/api/coin/${mint}`).then((c) => { setCoin(c); setGone(''); }).catch((e) => setGone(e.message)), [mint]);
  useEffect(() => { setCoin(null); load(); const t = setInterval(load, 10_000); return () => clearInterval(t); }, [load]);
  const loadBal = useCallback(() => { if (doe) D.balances(doe.address).then(setBal).catch(() => {}); else setBal(null); }, [doe?.address]);
  useEffect(() => { setBal(null); loadBal(); const t = setInterval(loadBal, 15_000); return () => clearInterval(t); }, [loadBal]);

  const held = bal?.tokens.find((t) => t.mint === mint)?.amount || 0;
  const a = Number(amount) || 0;
  const feePct = (cfg?.feeBps ?? 0) / 100;
  const ready = !!doe && doe.backedUp;

  // A trade is one transaction for a SOL-paired coin and two for a token-paired one (a swap either side of it).
  // Returns the signature of the leg that moved SOL, which is what Doe's fee is worked out from.
  async function run(body: Record<string, unknown>, solLeg: 'first' | 'last') {
    type Built = { txs: string[]; next?: Record<string, unknown>; step?: string };
    let b = await api<Built>('/api/trade/build', body), sig = '';
    for (let i = 0; i < 3; i++) {
      if (b.step) setStep(`${b.step}, nothing to approve`);
      if (b.txs.length) { const r = await signAndSend(b.txs, D.signer(doe!), { kind: 'trade', mint }); if (solLeg === 'last' || !sig) sig = r.signature; }
      if (!b.next) break;
      b = await api<Built>('/api/trade/build', { ...body, ...b.next });
    }
    return sig;
  }

  async function trade() {
    if (!ready) return setSetup(true);
    setBusy(true); setMsg(null);
    try {
      if (side === 'buy') {
        if (!(a > 0)) throw new Error('Enter an amount in SOL.');
        setStep('Checking the disposable wallet');
        await ensureFunded(doe!, a + (coin?.engine === 'curve' ? 0.004 : a * feePct / 100) + BUFFER, { publicKey: publicKey?.toBase58() || null, sign: signTransaction, connect: () => setVisible(true) }, setStep);
        setStep(`Buying from ${doe!.label}, nothing to approve`);
        await D.payFee(doe!, await run({ owner: doe!.address, mint, side: 'buy', amount: a, slippage: slip }, 'first'));
        setMsg({ ok: true, text: `Bought $${coin?.symbol || 'coin'}. It is held by ${doe!.label}.` }); setAmount('');
        toast({ kind: 'ok', title: `Bought $${coin?.symbol || 'coin'}`, body: `${a} SOL, signed by ${doe!.label}` });
      } else {
        if (!(held > 0)) throw new Error('This disposable wallet does not hold any of this coin.');
        setStep('Checking the disposable wallet');
        await ensureFunded(doe!, 0, { publicKey: publicKey?.toBase58() || null, sign: signTransaction, connect: () => setVisible(true) }, setStep);
        setStep(`Selling from ${doe!.label}, nothing to approve`);
        await D.payFee(doe!, await run({ owner: doe!.address, mint, side: 'sell', percent: pct, slippage: slip }, 'last'));
        setMsg({ ok: true, text: `Sold ${pct}% of your $${coin?.symbol || 'coin'}. The SOL is in ${doe!.label}.` });
        toast({ kind: 'ok', title: `Sold ${pct}% of $${coin?.symbol || 'coin'}`, body: `The SOL is in ${doe!.label}` });
      }
    } catch (e: any) { setMsg({ ok: false, text: e.message }); toast({ kind: 'bad', title: 'Trade not made', body: e.message }); }
    finally { setBusy(false); setStep(''); loadBal(); load(); }
  }

  if (gone && !coin) return <div className="wrap page"><h2>No coin on file</h2><p className="muted" style={{ margin: '12px 0 20px' }}>{gone}. Check the address and try again.</p><Link to="/" className="btn">Back</Link></div>;
  if (!coin) return <div className="wrap page"><p className="muted">Pulling the file…</p></div>;
  const label = side === 'buy' ? `Buy $${coin.symbol || 'coin'}` : `Sell ${pct}% of $${coin.symbol || 'coin'}`;

  return (
    <div className="wrap page">
      <div className="coin-grid">
        <section>
          <div className="coin-head">
            <Thumb src={coin.image} name={coin.symbol || coin.name} />
            <div style={{ minWidth: 0 }}>
              <h1><Cipher text={coin.name} once /></h1>
              <div className="sub">
                <span>${coin.symbol}</span>
                <span className={coin.onCurve ? 'tag hl' : 'tag'}>{coin.onCurve ? (coin.engine === 'curve' ? 'On the Doe curve' : 'On the Pump.fun curve') : coin.graduated ? (coin.engine === 'curve' ? 'Curve complete' : 'Graduated') : coin.dex || 'Listed'}</span>
                {coin.viaDoe && <span className="tag ok">Launched with Doe</span>}
                {coin.holderRewards && <span className="tag ok">Holder rewards</span>}
                {coin.quoteSymbol && coin.quoteSymbol !== 'SOL' && <span className="tag">Paired with ${coin.quoteSymbol}</span>}
                <Copy text={coin.mint}>{short(coin.mint, 5)}</Copy>
                {coin.engine !== 'curve' && <a className="link out" href={`https://pump.fun/coin/${coin.mint}`} target="_blank" rel="noreferrer">Pump.fun <Out /></a>}
                {coin.engine === 'curve' && coin.curve && <a className="link out" href={solscan(coin.curve)} target="_blank" rel="noreferrer">Curve contract <Out /></a>}
                <a className="link out" href={solscan(coin.mint, 'token')} target="_blank" rel="noreferrer">Solscan <Out /></a>
              </div>
            </div>
          </div>
          {!coin.isPump && coin.engine !== 'curve' && <p className="msg" style={{ marginTop: 14 }}>This does not look like a Pump.fun coin. Trading it from here may not work.</p>}
          <div className="stats">
            <div><span>Market cap</span><b><Num value={compact(coin.marketCap)} /></b></div>
            <div><span>Price</span><b><Num value={price(coin.priceUsd)} /></b></div>
            <div><span>24h volume</span><b><Num value={compact(coin.volume24h)} /></b></div>
            <div><span>24h change</span><b className={coin.change24h === null ? '' : coin.change24h >= 0 ? 'up' : 'down'}>{coin.change24h === null ? '—' : `${coin.change24h >= 0 ? '+' : ''}${coin.change24h.toFixed(1)}%`}</b></div>
          </div>
          {coin.onCurve && coin.progress !== null && (<>
            <div className="row between small" style={{ marginBottom: 6 }}><span className="label">Bonding curve</span><span className="mono">{Math.round(coin.progress * 100)}% {coin.engine === 'curve' ? 'of the curve sold' : 'to graduation'}</span></div>
            <div className="prog"><i style={{ width: `${Math.round(coin.progress * 100)}%` }} /></div>
          </>)}
          <Chart mint={coin.mint} live={coin.priceUsd} />
          {coin.description && <p className="muted" style={{ marginTop: 16, maxWidth: 680 }}>{coin.description}</p>}
        </section>

        <aside className="card trade">
          <div className="tabs" role="tablist">
            <button className={side === 'buy' ? 'on' : ''} onClick={() => { setSide('buy'); setMsg(null); }}>Buy</button>
            <button className={side === 'sell' ? 'on' : ''} onClick={() => { setSide('sell'); setMsg(null); }}>Sell</button>
          </div>
          {doe ? (
            <div className="who">
              <div className="row between">
                <span className="label">Trading as</span>
                {all.length > 1
                  ? <select value={doe.address} onChange={(e) => pick(e.target.value)} style={{ width: 'auto' }}>{all.map((d) => <option key={d.address} value={d.address}>{d.label} · {short(d.address)}</option>)}</select>
                  : <b className="mono" style={{ fontSize: 13 }}>{doe.label} · {short(doe.address)}</b>}
              </div>
              <div className="row between"><span className="muted">Holds</span><span className="mono" style={{ fontSize: 12.5 }}>{bal ? `${sol(bal.sol)} SOL · ${qty(held)} $${coin.symbol}` : '…'}</span></div>
              <div className="row between"><Link to="/wallets" className="link">Manage</Link>{!doe.backedUp && <button className="link" onClick={() => setSetup(true)}>Back it up to use it</button>}</div>
            </div>
          ) : (
            <div className="who"><p className="small muted">Trades here are made by a disposable wallet, not your main one. Create a Doe to start.</p></div>
          )}

          {side === 'buy' ? (<>
            <label className="field"><span>You pay</span>
              <div className="amount"><input inputMode="decimal" placeholder="0.0" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} /><span>SOL</span></div>
            </label>
            <div className="presets">{['0.1', '0.5', '1', '2'].map((p) => <button key={p} className={amount === p ? 'on' : ''} onClick={() => setAmount(p)}>{p}</button>)}</div>
            <div className="est">
              <div><span>You get about</span><b>{a && coin.priceSol ? `${qty(a / coin.priceSol)} $${coin.symbol}` : '—'}</b></div>
              <div><span>Worth</span><b>{a && coin.solUsd ? usd(a * coin.solUsd) : '—'}</b></div>
              <div><span>Doe fee</span><b>{feePct ? `${feePct.toFixed(1)}%${a ? ` · ${sol(a * feePct / 100, 4)} SOL` : ''}` : 'none'}</b></div>
            </div>
          </>) : (<>
            <label className="field"><span>You sell</span>
              <div className="amount"><input readOnly value={held ? qty(held * pct / 100) : '0'} /><span>${coin.symbol}</span></div>
            </label>
            <div className="presets">{[25, 50, 75, 100].map((p) => <button key={p} className={pct === p ? 'on' : ''} onClick={() => setPct(p)}>{p}%</button>)}</div>
            <div className="est">
              <div><span>You get about</span><b>{held && coin.priceSol ? `${sol(held * pct / 100 * coin.priceSol)} SOL` : '—'}</b></div>
              <div><span>Doe fee</span><b>{feePct ? `${feePct.toFixed(1)}%` : 'none'}</b></div>
            </div>
          </>)}

          <div className="slip"><span>Slippage</span>{[10, 25, 50].map((v) => <button key={v} className={slip === v ? 'on' : ''} onClick={() => setSlip(v)}>{v}%</button>)}</div>
          <button className="btn primary full" disabled={busy || (ready && side === 'buy' && !a) || (ready && side === 'sell' && !held)} onClick={trade}>
            {busy ? 'Working…' : !doe ? 'Create a Doe to trade' : !doe.backedUp ? 'Back up your Doe to trade' : label}
          </button>
          {(busy || msg?.ok) && <Relay compact stage={msg?.ok && !busy ? 3 : /Approve/.test(step) ? 1 : /Buying|Selling/.test(step) ? 2 : 1} doeLabel={doe?.label} venue={coin.engine === 'curve' ? 'Doe curve' : 'Pump.fun'} />}
          {step && <p className="step-line"><i className="dot" />{step}</p>}
          {msg && <p className={msg.ok ? 'msg ok' : 'msg'}>{msg.text}</p>}
          <p className="small muted" style={{ marginTop: 14 }}>{coin.engine === 'curve' ? 'Estimates ignore price impact. The trade gets at least the curve\'s price less your slippage, or it does not happen.' : 'Estimates ignore price impact and Pump.fun\'s own fee.'} Your main wallet is only asked to sign when the Doe needs more SOL.</p>
        </aside>
      </div>
      {setup && <DoeSetup existing={doe && !doe.backedUp ? doe : null} close={() => setSetup(false)} onReady={(d) => pick(d.address)} />}
    </div>
  );
}
