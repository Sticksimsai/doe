import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useWallet } from '@solana/wallet-adapter-react';
import { useWalletModal } from '@solana/wallet-adapter-react-ui';
import { api, ago, qty, short, sol, solscan, usd, signAndSend } from '../api';
import * as D from '../disposable';
import type { Doe, Balances } from '../disposable';
import { Cipher, Copy, DoeCard, DoeSetup, Num, Out, Thumb, useDoes, useToast } from '../ui';

function DoePanel({ d, main, needMain }: { d: Doe; main: string | null; needMain: () => void }) {
  const { signTransaction } = useWallet();
  const toast = useToast();
  const [bal, setBal] = useState<Balances | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sure, setSure] = useState(false);
  const [backup, setBackup] = useState(false);
  const [load$, setLoad$] = useState('');
  const load = useCallback(() => D.balances(d.address).then(setBal).catch(() => {}), [d.address]);
  useEffect(() => { load(); const t = setInterval(load, 20_000); return () => clearInterval(t); }, [load]);

  async function run(label: string, fn: () => Promise<void>, done: string) {
    if (!main) return needMain();
    setBusy(label); setMsg(null);
    try { await fn(); setMsg({ ok: true, text: done }); toast({ kind: 'ok', title: d.label, body: done }); } catch (e: any) { setMsg({ ok: false, text: e.message }); toast({ kind: 'bad', title: d.label, body: e.message }); } finally { setBusy(''); load(); }
  }
  const everything = () => run('all', async () => {
    const b = await D.balances(d.address);
    if (b.tokens.length || b.emptyAccounts > 0) await D.sweep(d, main!, 'tokens');
    await D.sweep(d, main!, 'sol');
  }, 'Everything was sent to your main wallet.');
  const addSol = () => run('load', async () => {
    const n = Number(load$); if (!(n > 0)) throw new Error('Enter an amount of SOL.');
    if (!signTransaction) throw new Error('Connect your main wallet first.');
    const f = await api<{ txs: string[] }>('/api/fund/build', { owner: main, disposable: d.address, sol: n });
    await signAndSend(f.txs, signTransaction, { kind: 'fund' }); setLoad$('');
  }, 'SOL loaded.');
  const worth = bal ? bal.sol * bal.solUsd + bal.tokens.reduce((s, t) => s + (t.valueUsd || 0), 0) : null;
  const empty = !!bal && !bal.tokens.length && bal.sol < 0.0005;

  return (
    <div className="card dw">
      <div className="dw-card"><DoeCard label={d.label} address={d.address} sol={bal?.sol ?? null} ghost={false} /></div>
      <div className="dw-top">
        <div><b>{d.label}</b><code title={d.address}>{short(d.address, 7)}</code></div>
        <span className={d.backedUp ? 'tag ok' : 'tag warn'}>{d.backedUp ? 'Backed up' : 'Not backed up'}</span>
      </div>
      <div className="dw-bals">
        <div><span>SOL</span><b>{bal ? <Num value={sol(bal.sol)} /> : '…'}</b></div>
        <div><span>Coins held</span><b>{bal ? bal.tokens.length : '…'}</b></div>
        <div><span>Worth about</span><b>{worth === null ? '…' : <Num value={usd(worth, worth >= 100 ? 0 : 2)} />}</b></div>
      </div>
      {!!bal?.tokens.length && (
        <ul className="dw-tokens">
          {bal.tokens.map((t) => (
            <li key={t.mint}>
              <Thumb src={t.image} name={t.symbol || t.name} />
              <div><b>{t.name || short(t.mint)}</b><small>{qty(t.amount)} {t.symbol ? `$${t.symbol}` : ''}{t.valueUsd ? ` · ${usd(t.valueUsd)}` : ''}</small></div>
              <Link to={`/coin/${t.mint}`} className="link">Sell</Link>
              <button className="link" disabled={!!busy} onClick={() => run(t.mint, () => D.sweep(d, main!, 'token', t.mint), 'Sent to your main wallet.')}>{busy === t.mint ? 'Sending…' : 'Send to main'}</button>
            </li>
          ))}
        </ul>
      )}
      <div className="dw-actions">
        <div className="row" style={{ gap: 6 }}>
          <input style={{ width: 104, height: 36 }} inputMode="decimal" placeholder="SOL" value={load$} onChange={(e) => setLoad$(e.target.value.replace(/[^0-9.]/g, ''))} />
          <button className="btn sm" disabled={!!busy || !load$} onClick={addSol}>{busy === 'load' ? 'Approve…' : 'Load'}</button>
        </div>
        <button className="btn sm" disabled={!!busy || !bal || bal.sol < 0.0001} onClick={() => run('sol', () => D.sweep(d, main!, 'sol'), 'SOL sent to your main wallet.')}>{busy === 'sol' ? 'Sending…' : 'Withdraw SOL'}</button>
        <button className="btn sm" disabled={!!busy || !bal || empty} onClick={everything}>{busy === 'all' ? 'Sending…' : 'Withdraw everything'}</button>
      </div>
      {msg && <p className={msg.ok ? 'msg ok' : 'msg'}>{msg.text}</p>}
      <div className="dw-foot">
        <span className="small muted">Made {ago(d.createdAt)}</span>
        <Copy text={d.address}>Copy address</Copy>
        <button className="link" onClick={() => setBackup(true)}>Back up</button>
        <a className="link out" href={solscan(d.address)} target="_blank" rel="noreferrer">Solscan <Out /></a>
        <button className="link rm" onClick={() => (sure ? D.remove(d.address) : setSure(true))} onBlur={() => setSure(false)}>{sure ? (empty ? 'Click again to bin it' : 'Not empty. Click again to bin it anyway') : 'Bin this Doe'}</button>
      </div>
      {backup && <DoeSetup existing={d} close={() => setBackup(false)} />}
    </div>
  );
}

export default function Wallets() {
  const all = useDoes();
  const { publicKey } = useWallet();
  const { setVisible } = useWalletModal();
  const [setup, setSetup] = useState(false);
  const [paste, setPaste] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const main = publicKey?.toBase58() || null;
  const restore = (text: string) => { try { const d = D.restore(text); setMsg(`Restored ${d.label} (${short(d.address, 6)}).`); setPaste(null); } catch (e: any) { setMsg(e.message); } };

  return (
    <div className="wrap page">
      <div className="page-head">
        <div><span className="label">Disposable wallets</span><h1><Cipher text="My Does" once /></h1><p>{main ? <>Withdrawals go to your connected wallet, <span className="mono">{short(main)}</span>.</> : 'Connect your main wallet to load a Doe or withdraw from one.'}</p></div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 16 }}>
          <button className="link" onClick={() => file.current?.click()}>Restore from backup</button>
          <button className="link" onClick={() => setPaste(paste === null ? '' : null)}>Paste a private key</button>
          <input ref={file} type="file" accept="application/json,.json,.txt" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) restore(await f.text()); e.target.value = ''; }} />
          <button className="btn primary" onClick={() => setSetup(true)}>New Doe</button>
        </div>
      </div>
      {paste !== null && (
        <div className="row" style={{ marginBottom: 14 }}>
          <input type="password" placeholder="Private key" value={paste} onChange={(e) => setPaste(e.target.value)} />
          <button className="btn" disabled={!paste} onClick={() => restore(paste)}>Restore</button>
        </div>
      )}
      {msg && <p className="msg ok" style={{ margin: '0 0 14px' }}>{msg}</p>}

      {all.length ? (
        <div className="two">{all.map((d) => <DoePanel key={d.address} d={d} main={main} needMain={() => setVisible(true)} />)}</div>
      ) : (
        <div className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
          <div><h3>No Does in this browser</h3><p className="muted" style={{ marginTop: 8 }}>A Doe is a throwaway wallet that launches and trades for you. Make one here, or when you first buy or launch.</p></div>
          <button className="btn primary" onClick={() => setSetup(true)}>Create a Doe</button>
        </div>
      )}

      <section className="sec">
        <div className="sec-head"><div><h2>Good to know</h2></div></div>
        <div className="three">
          <div className="card soft fact"><b>Back it up</b><p>A Doe lives in this browser. Clear your browser data or change device without the backup, and whatever it holds is gone. The backup file also imports into Phantom or Solflare.</p></div>
          <div className="card soft fact"><b>Keep it small</b><p>Load what you plan to trade, not your savings. If this device is ever compromised, what is in the Doe is what is at risk.</p></div>
          <div className="card soft fact"><b>It is not hidden</b><p>Loading a Doe is a public SOL transfer from your main wallet. Doe keeps your wallet away from coins. It does not hide who you are.</p></div>
        </div>
      </section>
      {setup && <DoeSetup close={() => setSetup(false)} />}
    </div>
  );
}
