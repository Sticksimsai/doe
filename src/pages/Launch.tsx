import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Keypair } from '@solana/web3.js';
import { useWallet } from '@solana/wallet-adapter-react';
import { useWalletModal } from '@solana/wallet-adapter-react-ui';
import { api, short, sol, signAndSend, usd } from '../api';
import * as D from '../disposable';
import { Cipher, DoeSetup, Enc, Relay, Thumb, ensureFunded, useActiveDoe, useToast } from '../ui';
import { useConfig } from '../main';

const LAUNCH_COST = 0.035; // SOL set aside for Pump.fun's creation cost, accounts and network fees
const CURVE_COST = 0.02;   // on Doe's curve: the contract, the mint and the token account, and network fees

type Quote = { mint: string; symbol: string; name: string; image: string };

export default function Launch() {
  const nav = useNavigate();
  const cfg = useConfig();
  const toast = useToast();
  const { publicKey, signTransaction } = useWallet();
  const { setVisible } = useWalletModal();
  const { all, doe, pick } = useActiveDoe();
  const [f, setF] = useState({ name: '', symbol: '', description: '', twitter: '', telegram: '', devBuy: '' });
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [quote, setQuote] = useState('');
  const [rewards, setRewards] = useState(true);
  const [picking, setPicking] = useState(false);
  const [find, setFind] = useState('');
  useEffect(() => { api<{ default: string; quotes: Quote[] }>('/api/quotes').then((r) => { setQuotes(r.quotes); setQuote((q) => q || r.default); }).catch(() => {}); }, []);
  const pair = quotes.find((q) => q.mint === quote);
  const shown = useMemo(() => { const k = find.trim().toLowerCase(); return (k ? quotes.filter((q) => q.symbol.toLowerCase().includes(k) || q.name.toLowerCase().includes(k) || q.mint === find.trim()) : quotes).slice(0, 60); }, [quotes, find]);
  const [img, setImg] = useState<{ url: string; id: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState('');
  const [err, setErr] = useState('');
  const [setup, setSetup] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const curve = cfg?.engine === 'curve';
  const dev = Math.max(0, Number(f.devBuy) || 0);
  const need = dev + (curve ? CURVE_COST : LAUNCH_COST);
  const missing = [!f.name.trim() && 'a name', !f.symbol.trim() && 'a ticker', !img && 'an image'].filter(Boolean) as string[];
  const ready = !!doe && doe.backedUp;

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0]; e.target.value = '';
    if (!picked) return;
    setUploading(true); setErr('');
    try {
      const body = new FormData(); body.append('file', picked);
      const r = await fetch('/api/upload', { method: 'POST', body });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'The image could not be uploaded. Try again.');
      setImg(j);
    } catch (e: any) { setErr(e.message); } finally { setUploading(false); }
  }

  async function launch() {
    if (!ready) return setSetup(true);
    setBusy(true); setErr('');
    try {
      setStep('Checking the disposable wallet');
      await ensureFunded(doe!, need, { publicKey: publicKey?.toBase58() || null, sign: signTransaction, connect: () => setVisible(true) }, setStep);
      if (curve) {
        // Doe's curve: the launch is written into the Doe's upload buffer, then run. The coin's address comes from its
        // curve contract, so there is no key to make here. Doe's fee is paid inside the curve.
        setStep('Preparing the coin');
        const body = { owner: doe!.address, ...f, imageId: img!.id, devBuy: dev };
        type CurveBuilt = { txs: string[]; mint: string; next?: Record<string, unknown>; step?: string };
        let b = await api<CurveBuilt>('/api/launch/build', body);
        for (let i = 0; b.next && i < 3; i++) {
          setStep(`${b.step || 'Preparing the coin'}, nothing to approve`);
          await signAndSend(b.txs, D.signer(doe!), { kind: 'write' });
          b = await api<CurveBuilt>('/api/launch/build', { ...body, ...b.next });
        }
        setStep(`Launching from ${doe!.label}, nothing to approve`);
        await signAndSend(b.txs, D.signer(doe!), { kind: 'launch', mint: b.mint });
        nav(`/coin/${b.mint}`);
        return;
      }
      const mint = Keypair.generate(); // the new coin's address, made here and used once
      setStep('Preparing the coin');
      const body = { owner: doe!.address, mint: mint.publicKey.toBase58(), ...f, imageId: img!.id, devBuy: dev, quote: quote || undefined, holderReward: rewards };
      type Built = { txs: string[]; next?: Record<string, unknown>; then?: Record<string, unknown> | null; step?: string };
      let b = await api<Built>('/api/launch/build', body), swapSig = '';
      // A first buy on a token pair takes one or two steps before the launch (a one-time setup for the pair, then a swap
      // into the pairing token). The Doe signs each; what each step returns is carried into the next request.
      let carry: Record<string, unknown> = {};
      for (let i = 0; b.next && i < 4; i++) {
        setStep(b.step || 'Preparing the first buy');
        const sent = await signAndSend(b.txs, D.signer(doe!), { kind: 'trade' });
        if ((b.next as any).expected) swapSig = sent.signature;
        carry = { ...carry, ...b.next };
        setStep('Preparing the coin');
        b = await api<Built>('/api/launch/build', { ...body, ...carry });
      }
      setStep(`Launching from ${doe!.label}, nothing to approve`);
      const r = await signAndSend(b.txs, [D.keySigner(mint), D.signer(doe!)], { kind: 'launch', mint: mint.publicKey.toBase58() });
      if (b.then) { // token pair: the first buy goes in right behind the launch
        setStep('Making your first buy');
        try {
          const buy = await api<Built>('/api/trade/build', { owner: doe!.address, mint: mint.publicKey.toBase58(), side: 'buy', amount: dev, slippage: 25, ...b.then });
          await signAndSend(buy.txs, D.signer(doe!), { kind: 'trade', mint: mint.publicKey.toBase58() });
        } catch (e: any) { toast({ kind: 'bad', title: 'The coin is live, but the first buy did not go through', body: `${e.message} What was swapped for it is still in ${doe!.label}.` }); }
      }
      if (dev > 0) await D.payFee(doe!, swapSig || r.signature);
      nav(`/coin/${mint.publicKey.toBase58()}`);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); setStep(''); }
  }

  return (
    <div className="wrap page">
      <div className="page-head">
        <div><span className="label">New file</span><h1><Cipher text="Launch a coin" once /></h1><p>{curve ? 'A real Solana token on Doe\'s own bonding curve, created by a disposable wallet. The creator on record is the Doe, not you.' : 'A real Pump.fun coin, created by a disposable wallet. The creator on record is the Doe, not you.'}</p></div>
      </div>
      <div className="launch-grid">
        <div className="form">
          <fieldset>
            <legend>1 · The coin</legend>
            <div className="form-top">
              <button type="button" className="drop" onClick={() => file.current?.click()}>
                {img ? <img src={img.url} alt="" /> : uploading ? 'Uploading…' : <>Add image<br />PNG, JPG, GIF</>}
              </button>
              <input ref={file} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={onFile} />
              <div className="form">
                <div className="pair">
                  <label className="field"><span>Name</span><input value={f.name} onChange={set('name')} maxLength={32} placeholder="Jane Doe" /></label>
                  <label className="field"><span>Ticker</span><input value={f.symbol} onChange={(e) => setF({ ...f, symbol: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} maxLength={10} placeholder="JANE" /></label>
                </div>
                <label className="field"><span>Description (optional)</span><textarea value={f.description} onChange={set('description')} maxLength={500} placeholder="What is it?" /></label>
              </div>
            </div>
          </fieldset>
          {!curve && <fieldset>
            <legend>2 · Pairing and rewards</legend>
            <button type="button" className={`switch ${rewards ? 'on' : ''}`} onClick={() => setRewards(!rewards)} aria-pressed={rewards}>
              <i /><span><b>Holder rewards</b><small>{rewards ? 'On. The fee that would go to the creator is paid out to holders by Pump.fun. This cannot be changed after launch.' : 'Off. The creator fee is paid to the Doe that launches the coin.'}</small></span>
            </button>
            <div className="field" style={{ marginTop: 14 }}><span>Paired with</span>
              <button type="button" className="pairbtn" onClick={() => setPicking(!picking)}>
                <Thumb src={pair?.image} name={pair?.symbol || '?'} /><b>${pair?.symbol || '…'}</b><em>{pair?.name || 'Loading the list'}</em><u>{picking ? 'Close' : 'Change'}</u>
              </button>
            </div>
            {picking && (
              <div className="pairlist">
                <input autoFocus value={find} onChange={(e) => setFind(e.target.value)} placeholder={`Search ${quotes.length} listed tokens`} />
                <div>{shown.map((q) => (
                  <button type="button" key={q.mint} className={q.mint === quote ? 'on' : ''} onClick={() => { setQuote(q.mint); setPicking(false); setFind(''); }}>
                    <Thumb src={q.image} name={q.symbol} /><b>${q.symbol}</b><em>{q.name}</em>
                  </button>
                ))}{!shown.length && <p className="small muted" style={{ padding: 12 }}>Nothing listed matches that.</p>}</div>
              </div>
            )}
            <p className="small muted" style={{ marginTop: 10 }}>The coin trades against this token on Pump.fun{rewards ? ', and holder rewards are paid in it' : ''}. Buyers on Doe still pay in SOL.</p>
          </fieldset>}
          <fieldset>
            <legend>{curve ? '2' : '3'} · Links</legend>
            <div className="form">
              <div className="pair" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <label className="field"><span>X (optional)</span><input value={f.twitter} onChange={set('twitter')} placeholder="x.com/yourcoin, or a tweet link" /></label>
                <label className="field"><span>Telegram (optional)</span><input value={f.telegram} onChange={set('telegram')} placeholder="t.me/yourcoin" /></label>
              </div>
              <div className="field"><span>Website</span><div className="locked"><b>{location.host}/coin/…</b><em>Locked to the coin's page here</em></div></div>
            </div>
          </fieldset>
          <fieldset>
            <legend>{curve ? '3' : '4'} · First buy (optional)</legend>
            <p className="small muted" style={{ marginBottom: 12 }}>Buy some of your own coin as it launches, before anyone else can.{curve ? ' The curve is made, its token created and your buy made in one transaction, so nobody can get in ahead of you.' : ''}{!curve && pair && pair.symbol !== 'SOL' ? ` Entered in SOL: the Doe swaps it into $${pair.symbol} first, then creates the coin and buys in one transaction, so nobody can get in ahead of you.` : ''}</p>
            <div className="amount"><input inputMode="decimal" placeholder="0" value={f.devBuy} onChange={(e) => setF({ ...f, devBuy: e.target.value.replace(/[^0-9.]/g, '') })} /><span>SOL</span></div>
            <div className="presets">{['0', '0.5', '1', '3'].map((p) => <button key={p} className={(f.devBuy || '0') === p ? 'on' : ''} onClick={() => setF({ ...f, devBuy: p === '0' ? '' : p })}>{p === '0' ? 'None' : p}</button>)}</div>
          </fieldset>
        </div>

        <aside className="card file">
          <span className="label">Launch file</span>
          <div className="file-prev">
            <Thumb src={img?.url} name={f.symbol || f.name} />
            <div style={{ minWidth: 0 }}><b>{f.name || 'Unnamed'}</b><span className="mono small muted">${f.symbol || 'TICKER'}</span></div>
          </div>
          <div className="kv">
            <div><span>Creator on record</span><b>{doe ? `${doe.label} · ${short(doe.address)}` : 'a new Doe'}</b></div>
            <div><span>Your main wallet</span><b><Enc n={12} /></b></div>
            <div><span>Venue</span><b>{curve ? 'Doe curve' : 'Pump.fun'}</b></div>
            <div><span>Paired with</span><b>{curve ? 'SOL' : `$${pair?.symbol || '…'}`}</b></div>
            {!curve && <div><span>Holder rewards</span><b>{rewards ? 'on' : 'off'}</b></div>}
            {curve && <div><span>Token</span><b>Token-2022, 6 decimals</b></div>}
            <div><span>First buy</span><b>{dev ? `${sol(dev)} SOL` : 'none'}</b></div>
            <div><span>The Doe needs</span><b>{sol(need)} SOL{cfg?.solUsd ? ` · ${usd(need * cfg.solUsd)}` : ''}</b></div>
          </div>
          {all.length > 1 && doe && (
            <label className="field" style={{ marginTop: 14 }}><span>Launch from</span>
              <select value={doe.address} onChange={(e) => pick(e.target.value)}>{all.map((d) => <option key={d.address} value={d.address}>{d.label} · {short(d.address)}</option>)}</select>
            </label>
          )}
          <button className="btn primary full" style={{ marginTop: 18 }} disabled={busy || uploading || (ready && missing.length > 0)} onClick={launch}>
            {busy ? 'Working…' : !doe ? 'Create a Doe to launch' : !doe.backedUp ? 'Back up your Doe to launch' : missing.length ? `Add ${missing.join(', ')}` : 'Launch from a Doe'}
          </button>
          {busy && <Relay compact stage={/Approve/.test(step) ? 1 : /Launching/.test(step) ? 2 : 1} doeLabel={doe?.label} venue={curve ? 'Doe curve' : 'Pump.fun'} />}
          {step && <p className="step-line"><i className="dot" />{step}</p>}
          {err && <p className="msg">{err}</p>}
          <p className="small muted" style={{ marginTop: 14 }}>If the Doe is short of SOL, your main wallet is asked to send the difference first. {curve ? 'The coin\'s mint belongs to its curve contract: nobody, Doe included, can mint more than the curve sells.' : rewards ? 'With holder rewards on there is no creator fee to collect.' : 'Creator fees from Pump.fun are paid to the Doe, so keep its backup.'} <Link to="/how">How it works</Link></p>
        </aside>
      </div>
      {setup && <DoeSetup existing={doe && !doe.backedUp ? doe : null} close={() => setSetup(false)} onReady={(d) => pick(d.address)} />}
    </div>
  );
}
