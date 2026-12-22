import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useWallet } from '@solana/wallet-adapter-react';
import { useWalletModal } from '@solana/wallet-adapter-react-ui';
import { useVanityMint } from '../vanity';
import { api, short, sol, signAndSend, usd } from '../api';
import * as D from '../disposable';
import { Cipher, DoePicker, DoeSetup, Enc, Relay, Thumb, ensureFunded, useActiveDoe, useToast } from '../ui';
import { useConfig } from '../main';

const LAUNCH_COST = 0.035; // SOL set aside for Pump.fun's creation cost, accounts and network fees

type Quote = { mint: string; symbol: string; name: string; image: string };
export const ZEC_MINT = 'A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS'; // Zcash bridged to Solana, one of the tokens Pump.fun lists for pairing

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
  const [from, setFrom] = useState<'doe' | 'main'>('doe'); // which wallet creates the coin
  const [picking, setPicking] = useState(false);
  const [find, setFind] = useState('');
  const vanity = useVanityMint();
  const [params] = useSearchParams();
  const wantZec = (params.get('pair') || '').toLowerCase() === 'zec'; // /launch?pair=zec opens with Zcash picked
  useEffect(() => { api<{ default: string; quotes: Quote[] }>('/api/quotes').then((r) => { setQuotes(r.quotes); setQuote((q) => q || (wantZec && r.quotes.some((x) => x.mint === ZEC_MINT) ? ZEC_MINT : r.default)); }).catch(() => {}); }, []);
  const pair = quotes.find((q) => q.mint === quote);
  const isZec = quote === ZEC_MINT;
  // the pairs most people want, one tap away: the site's default, Zcash, SOL and USDC
  const quick = useMemo(() => { const pickSym = (sym: string) => quotes.find((q) => q.symbol === sym); return [quotes[0], quotes.find((q) => q.mint === ZEC_MINT), pickSym('SOL'), pickSym('USDC')].filter((q, i, a): q is Quote => !!q && a.indexOf(q) === i); }, [quotes]);
  const shown = useMemo(() => { const k = find.trim().toLowerCase(); return (k ? quotes.filter((q) => q.symbol.toLowerCase().includes(k) || q.name.toLowerCase().includes(k) || q.mint === find.trim()) : quotes).slice(0, 60); }, [quotes, find]);
  const [img, setImg] = useState<{ url: string; id: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState('');
  const [err, setErr] = useState('');
  const [setup, setSetup] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const dev = Math.max(0, Number(f.devBuy) || 0);
  const need = dev + LAUNCH_COST;
  const missing = [!f.name.trim() && 'a name', !f.symbol.trim() && 'a ticker', !img && 'an image'].filter(Boolean) as string[];
  const mainAddr = publicKey?.toBase58() || null, useMain = from === 'main';
  const ready = useMain ? !!mainAddr && !!signTransaction : !!doe && doe.backedUp;
  const who = useMain ? 'your wallet' : doe?.label || 'the Doe';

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
    if (!ready) return useMain ? setVisible(true) : setSetup(true);
    setBusy(true); setErr('');
    try {
      // The wallet that creates the coin: a Doe (signs silently) or the connected wallet (asks you to approve each step).
      const actor = useMain ? mainAddr! : doe!.address, sign = useMain ? signTransaction! : D.signer(doe!);
      const approve = useMain ? 'approve it in your wallet' : 'nothing to approve';
      if (!useMain) {
        setStep('Checking the disposable wallet');
        await ensureFunded(doe!, need, { publicKey: mainAddr, sign: signTransaction, connect: () => setVisible(true) }, setStep);
      }
      // the new coin's address, made here and used once: one ending in "doe" if the search has found it
      if (!vanity.ready) setStep('Finding an address that ends in doe');
      const { mint } = await vanity.take();
      setStep('Preparing the coin');
      const body = { owner: actor, mint: mint.publicKey.toBase58(), ...f, imageId: img!.id, devBuy: dev, quote: quote || undefined, holderReward: rewards };
      type Built = { txs: string[]; next?: Record<string, unknown>; then?: Record<string, unknown> | null; step?: string };
      let b = await api<Built>('/api/launch/build', body), swapSig = '';
      // A first buy on a token pair takes one or two steps before the launch (a one-time setup for the pair, then a swap
      // into the pairing token). What each step returns is carried into the next request.
      let carry: Record<string, unknown> = {};
      for (let i = 0; b.next && i < 4; i++) {
        setStep(`${b.step || 'Preparing the first buy'}${useMain ? ', approve it in your wallet' : ''}`);
        const sent = await signAndSend(b.txs, sign, { kind: 'trade' });
        if ((b.next as any).expected) swapSig = sent.signature;
        carry = { ...carry, ...b.next };
        setStep('Preparing the coin');
        b = await api<Built>('/api/launch/build', { ...body, ...carry });
      }
      setStep(`Launching from ${who}, ${approve}`);
      // a connected wallet signs first, then the coin's own key is added
      const sending = signAndSend(b.txs, useMain ? [sign, D.keySigner(mint)] : [D.keySigner(mint), sign], { kind: 'launch', mint: mint.publicKey.toBase58() });
      vanity.spent();
      const r = await sending;
      if (b.then) { // fallback when create and buy would not fit together: the first buy goes in right behind the launch
        setStep('Making your first buy');
        try {
          const buy = await api<Built>('/api/trade/build', { owner: actor, mint: mint.publicKey.toBase58(), side: 'buy', amount: dev, slippage: 25, ...b.then });
          await signAndSend(buy.txs, sign, { kind: 'trade', mint: mint.publicKey.toBase58() });
        } catch (e: any) { toast({ kind: 'bad', title: 'The coin is live, but the first buy did not go through', body: `${e.message} What was swapped for it is still in ${who}.` }); }
      }
      if (dev > 0) {
        if (!useMain) await D.payFee(doe!, swapSig || r.signature);
        else try { const fee = await api<{ txs: string[] }>('/api/fee/build', { owner: actor, signature: swapSig || r.signature }); if (fee.txs.length) await signAndSend(fee.txs, sign, { kind: 'fee' }); } catch { /* the launch already went through */ }
      }
      nav(`/coin/${mint.publicKey.toBase58()}`);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); setStep(''); }
  }

  return (
    <div className="wrap page">
      <div className="page-head">
        <div><span className="label">New file</span><h1><Cipher text="Launch a coin" once /></h1><p>A real Pump.fun coin, created by a disposable wallet. The creator on record is the Doe, not you.</p></div>
      </div>
      <div className="launch-grid">
        <div className="form">
          <fieldset>
            <legend>Launch from</legend>
            <div className="fromsw" role="tablist">
              <button type="button" role="tab" className={!useMain ? 'on' : ''} onClick={() => setFrom('doe')}><b>A Doe</b><small>Disposable wallet. It is the creator on record and signs everything for you.</small></button>
              <button type="button" role="tab" className={useMain ? 'on' : ''} onClick={() => setFrom('main')}><b>My connected wallet</b><small>{mainAddr ? short(mainAddr) : 'Not connected'}. It is the creator on record and you approve each step.</small></button>
            </div>
            {!useMain && (
              <div className="fromrow">
                {all.length ? <DoePicker all={all} value={doe?.address} onPick={pick} /> : <span className="small muted">No Doe in this browser yet.</span>}
                <button type="button" className="btn sm" onClick={() => setSetup(true)}>New Doe</button>
              </div>
            )}
            {useMain && <p className="msg warn" style={{ marginTop: 12 }}>This puts your own wallet on the coin's record as its creator, and it signs the launch. Use a Doe if you want to keep it out.{!mainAddr && <> <button type="button" className="link" onClick={() => setVisible(true)}>Connect a wallet</button></>}</p>}
          </fieldset>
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
          <fieldset>
            <legend>2 · Pairing and rewards</legend>
            <button type="button" className={`switch ${rewards ? 'on' : ''}`} onClick={() => setRewards(!rewards)} aria-pressed={rewards}>
              <i /><span><b>Holder rewards</b><small>{rewards ? 'On. The fee that would go to the creator is paid out to holders by Pump.fun. This cannot be changed after launch.' : `Off. The creator fee builds up for ${useMain ? 'your connected wallet' : 'the Doe that launches the coin'}, to collect on Pump.fun. This cannot be changed after launch.`}</small></span>
            </button>
            <div className="field" style={{ marginTop: 14 }}><span>Paired with</span>
              <button type="button" className="pairbtn" onClick={() => setPicking(!picking)}>
                <Thumb src={pair?.image} name={pair?.symbol || '?'} /><b>${pair?.symbol || '…'}</b><em>{pair?.name || 'Loading the list'}</em><u>{picking ? 'Close' : 'Change'}</u>
              </button>
            </div>
            {quick.length > 1 && <div className="quickpair">{quick.map((q) => <button type="button" key={q.mint} className={q.mint === quote ? 'on' : ''} onClick={() => { setQuote(q.mint); setPicking(false); }}>${q.symbol}{q.mint === ZEC_MINT && <i>Zcash</i>}</button>)}</div>}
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
            {isZec && <p className="msg zecnote"><b>Paired with Zcash.</b> {rewards ? 'Holder rewards are paid in ZEC.' : 'The creator fee builds up in ZEC.'} On Solana this ZEC is a public token like any other, so the launch and every trade stay visible. ZEC only becomes private after you bridge it out to Zcash and shield it in a Zcash wallet. That step is yours, and Doe does not do it for you. <Link to="/how#zec">What this does and does not do</Link></p>}
          </fieldset>
          <fieldset>
            <legend>3 · Links</legend>
            <div className="form">
              <div className="pair" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <label className="field"><span>X (optional)</span><input value={f.twitter} onChange={set('twitter')} placeholder="x.com/yourcoin, or a tweet link" /></label>
                <label className="field"><span>Telegram (optional)</span><input value={f.telegram} onChange={set('telegram')} placeholder="t.me/yourcoin" /></label>
              </div>
              <div className="field"><span>Website</span><div className="locked"><b>{location.host}/coin/…</b><em>Locked to the coin's page here</em></div></div>
            </div>
          </fieldset>
          <fieldset>
            <legend>4 · First buy (optional)</legend>
            <p className="small muted" style={{ marginBottom: 12 }}>Buy some of your own coin as it launches, before anyone else can.{pair && pair.symbol !== 'SOL' ? ` Entered in SOL: the Doe swaps it into $${pair.symbol} first, then creates the coin and buys in one transaction, so nobody can get in ahead of you.` : ''}</p>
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
            <div><span>Creator on record</span><b>{useMain ? (mainAddr ? `Your wallet · ${short(mainAddr)}` : 'your wallet') : doe ? `${doe.label} · ${short(doe.address)}` : 'a new Doe'}</b></div>
            <div><span>Your main wallet</span><b>{useMain ? 'on the record' : <Enc n={12} />}</b></div>
            <div><span>Coin address</span><b>{vanity.address ? <>{vanity.address.slice(0, 4)}…{vanity.address.slice(-7, -3)}<span style={{ color: 'var(--hl)' }}>doe</span></> : vanity.shelf ? <>ends in <span style={{ color: 'var(--hl)' }}>doe</span> · ready</> : vanity.failed ? 'random' : <span className="muted">finding …doe · {Math.round(vanity.progress * 100)}%</span>}</b></div>
            <div><span>Venue</span><b>Pump.fun</b></div>
            <div><span>Paired with</span><b>${pair?.symbol || '…'}</b></div>
            <div><span>Holder rewards</span><b>{rewards ? 'on' : 'off'}</b></div>
            <div><span>First buy</span><b>{dev ? `${sol(dev)} SOL` : 'none'}</b></div>
            <div><span>{useMain ? 'Your wallet needs' : 'The Doe needs'}</span><b>{sol(need)} SOL{cfg?.solUsd ? ` · ${usd(need * cfg.solUsd)}` : ''}</b></div>
          </div>
          <button className="btn primary full" style={{ marginTop: 18 }} disabled={busy || uploading || (ready && missing.length > 0)} onClick={launch}>
            {busy ? 'Working…' : useMain ? (!mainAddr ? 'Connect a wallet to launch' : missing.length ? `Add ${missing.join(', ')}` : 'Launch from my wallet') : !doe ? 'Create a Doe to launch' : !doe.backedUp ? 'Back up your Doe to launch' : missing.length ? `Add ${missing.join(', ')}` : `Launch from ${doe.label}`}
          </button>
          {busy && <Relay compact stage={/Approve/.test(step) ? 1 : /Launching/.test(step) ? 2 : 1} doeLabel={useMain ? 'Your wallet' : doe?.label} />}
          {step && <p className="step-line"><i className="dot" />{step}</p>}
          {err && <p className="msg">{err}</p>}
          <p className="small muted" style={{ marginTop: 14 }}>{useMain ? 'Your wallet pays for the launch directly and asks you to approve each step.' : 'If the Doe is short of SOL, your main wallet is asked to send the difference first.'} {rewards ? 'With holder rewards on there is no creator fee to collect.' : 'Creator fees from Pump.fun are paid to the Doe, so keep its backup.'} <Link to="/how">How it works</Link></p>
        </aside>
      </div>
      {setup && <DoeSetup existing={!all.length || (doe && doe.backedUp) ? null : doe} close={() => setSetup(false)} onReady={(d) => pick(d.address)} />}
    </div>
  );
}
