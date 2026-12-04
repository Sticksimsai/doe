import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useWallet, Wallet } from '@solana/wallet-adapter-react';
import { WalletReadyState } from '@solana/wallet-adapter-base';
import { WalletModalContext } from '@solana/wallet-adapter-react-ui';
import * as D from './disposable';
import type { Doe } from './disposable';
import { api, short, signAndSend, type Signer } from './api';

export const Out = () => <svg viewBox="0 0 16 16" width="11" height="11" aria-hidden><path d="M5 11l6-6M6 5h5v5" stroke="currentColor" strokeWidth="1.5" fill="none" /></svg>;
export function Thumb({ src, name }: { src?: string | null; name?: string | null }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  return src && !bad ? <img src={src} alt="" loading="lazy" onError={() => setBad(true)} /> : <span className="ph">{(name || '?').trim()[0]?.toUpperCase() || '?'}</span>;
}
export function Copy({ text, children }: { text: string; children?: React.ReactNode }) {
  const [done, setDone] = useState(false);
  return <button className="link" onClick={() => { navigator.clipboard?.writeText(text); setDone(true); setTimeout(() => setDone(false), 1400); }}>{done ? 'Copied' : children || 'Copy'}</button>;
}

function Modal({ title, close, children, foot }: { title: string; close: () => void; children: React.ReactNode; foot?: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [close]);
  return createPortal(
    <div className="modal" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-head"><span>{title}</span><button onClick={close} aria-label="Close">×</button></div>
        {children}
        {foot && <div className="sheet-foot">{foot}</div>}
      </div>
    </div>, document.body);
}

/* ── main wallet: connect ── */
const GET = [['Phantom', 'https://phantom.app/download'], ['Solflare', 'https://solflare.com/download'], ['Backpack', 'https://backpack.app/download']];
export function ConnectProvider({ children }: { children: React.ReactNode }) {
  const [visible, setVisible] = useState(false);
  return <WalletModalContext.Provider value={{ visible, setVisible }}>{children}{visible && <ConnectModal close={() => setVisible(false)} />}</WalletModalContext.Provider>;
}
function ConnectModal({ close }: { close: () => void }) {
  const { wallets, wallet, select, connect, connected } = useWallet();
  const [picked, setPicked] = useState<Wallet | null>(null);
  const [err, setErr] = useState('');
  const ready = useMemo(() => wallets.filter((w) => w.readyState === WalletReadyState.Installed || w.readyState === WalletReadyState.Loadable), [wallets]);
  useEffect(() => {
    if (!picked) return;
    const a = picked.adapter;
    if (a.connected) { close(); return; }
    const ok = () => close();
    const bad = () => { setErr('The request was closed or declined.'); setPicked(null); };
    a.on('connect', ok); a.on('error', bad);
    return () => { a.off('connect', ok); a.off('error', bad); };
  }, [picked, close]);
  const pick = (w: Wallet) => { setErr(''); setPicked(w); if (wallet?.adapter.name === w.adapter.name) { if (!connected) connect().catch(() => {}); } else select(w.adapter.name); };
  return (
    <Modal title="Connect your main wallet" close={close} foot="Connecting only shares your address. On Doe your main wallet signs plain SOL transfers and nothing else.">
      <div className="sheet-body">
        {picked ? (<>
          <h3>Approve in {picked.adapter.name}</h3>
          <p>{picked.adapter.name} has opened a request. Press Connect there to continue.</p>
          <button className="link" onClick={() => setPicked(null)}>Use a different wallet</button>
        </>) : (<>
          <h3>Pick a wallet</h3>
          {err && <p className="msg" style={{ marginTop: 0 }}>{err}</p>}
          {ready.length ? (
            <div className="wl">{ready.map((w) => <button key={w.adapter.name} onClick={() => pick(w)}><img src={w.adapter.icon} alt="" /><span>{w.adapter.name}</span><em>Detected</em></button>)}</div>
          ) : (<>
            <p>No Solana wallet found in this browser. Install one, then reload this page.</p>
            <div className="wl">{GET.map(([n, u]) => <a key={n} href={u} target="_blank" rel="noreferrer"><span>{n}</span><em>Install</em></a>)}</div>
          </>)}
        </>)}
      </div>
    </Modal>
  );
}
export function ConnectButton() {
  const { publicKey, wallet, connecting, disconnect } = useWallet();
  const { setVisible } = useContext(WalletModalContext);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away); return () => document.removeEventListener('mousedown', away);
  }, [open]);
  if (!publicKey) return <button className="btn cbtn" onClick={() => setVisible(true)} disabled={connecting}>{connecting ? 'Connecting' : <><span className="long">Connect wallet</span><span className="short">Connect</span></>}</button>;
  const addr = publicKey.toBase58();
  return (
    <div className="cbtn-wrap" ref={box}>
      <button className="btn cbtn" onClick={() => setOpen((o) => !o)}>{wallet && <img src={wallet.adapter.icon} alt="" />}{short(addr)}</button>
      {open && (
        <div className="cbtn-menu" onClick={() => setOpen(false)}>
          <Link to="/wallets">My Does</Link>
          <button onClick={() => navigator.clipboard?.writeText(addr)}>Copy address</button>
          <button onClick={() => setVisible(true)}>Change wallet</button>
          <button onClick={() => disconnect().catch(() => {})}>Disconnect</button>
        </div>
      )}
    </div>
  );
}

/* ── disposable wallets ── */
export function useDoes() {
  const [all, setAll] = useState<Doe[]>(() => D.list());
  useEffect(() => {
    const sync = () => setAll(D.list());
    const off = D.onChange(sync); window.addEventListener('storage', sync);
    return () => { off(); window.removeEventListener('storage', sync); };
  }, []);
  return all;
}
/** The Doe currently in use, remembered between visits. */
export function useActiveDoe() {
  const all = useDoes();
  const [addr, setAddr] = useState(() => localStorage.getItem('doe.active') || '');
  const doe = all.find((d) => d.address === addr) || all[all.length - 1] || null;
  const pick = useCallback((a: string) => { setAddr(a); try { localStorage.setItem('doe.active', a); } catch {} }, []);
  return { all, doe, pick };
}

/** Create → back up → ready. Backing up is required before a Doe can be used. */
export function DoeSetup({ existing, close, onReady }: { existing?: Doe | null; close: () => void; onReady?: (d: Doe) => void }) {
  const [d, setD] = useState<Doe | null>(existing || null);
  const [phase, setPhase] = useState<'intro' | 'backup' | 'ready'>(existing ? 'backup' : 'intro');
  const [saved, setSaved] = useState(false);
  const [agree, setAgree] = useState(false);
  const [show, setShow] = useState(false);
  const [err, setErr] = useState('');
  const [making, setMaking] = useState(false);
  const make = () => {
    if (!D.storageWorks()) return setErr('This browser is blocking storage (private mode?), so a disposable wallet cannot be kept here.');
    setMaking(true);
    window.setTimeout(() => { try { setD(D.create()); setPhase('backup'); } catch (e: any) { setErr(e.message); } finally { setMaking(false); } }, still() ? 0 : 900);
  };
  const step = phase === 'intro' ? 0 : phase === 'backup' ? 1 : 2;
  return (
    <Modal title="New disposable wallet" close={close} foot="Anyone holding the backup can spend what is in this wallet. Keep it private.">
      <ol className="sheet-steps">{['Create', 'Back up', 'Ready'].map((s, i) => <li key={s} className={i < step ? 'done' : i === step ? 'on' : ''}>{i + 1}. {s}</li>)}</ol>
      <div className="sheet-body" key={phase}>
        {phase === 'intro' && (<>
          <h3>Meet your Doe</h3>
          <p>A Doe is a throwaway wallet made in this browser. It launches and trades for you, so your main wallet never touches a coin.</p>
          <ul className="points">
            <li>Your main wallet only ever sends it plain SOL.</li>
            <li>The most at risk is what you loaded into the Doe.</li>
            <li>Its key stays in this browser. Doe's server never sees it.</li>
          </ul>
          {err && <p className="msg">{err}</p>}
          {making && <div className="keygen"><span className="label">Generating a keypair in this browser</span><Enc n={32} /><i /></div>}
          <button className="btn primary full" disabled={making} onClick={make}>{making ? 'Generating…' : 'Create a Doe'}</button>
        </>)}
        {phase === 'backup' && d && (<>
          <h3>Save the backup</h3>
          <p>This wallet lives in this browser only. Without the backup, clearing browser data or losing this device loses whatever it holds.</p>
          <button className="btn full" onClick={() => { D.downloadBackup(d); setSaved(true); }}>{saved ? 'Backup downloaded' : 'Download backup file'}</button>
          <div style={{ marginTop: 12 }}><button className="link" onClick={() => { setShow((s) => !s); setSaved(true); }}>{show ? 'Hide private key' : 'Or show the private key to copy'}</button></div>
          {show && <code className="key">{D.privateKey(d)}</code>}
          <label className="check"><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /><span>I saved it somewhere safe. I understand nobody can recover it for me.</span></label>
          <button className="btn primary full" disabled={!saved || !agree} onClick={() => { D.markBackedUp(d.address); setPhase('ready'); }}>Continue</button>
        </>)}
        {phase === 'ready' && d && (<>
          <h3>{d.label} is ready</h3>
          <div className="seal"><svg viewBox="0 0 48 48" width="44" height="44"><circle cx="24" cy="24" r="22" /><path d="M14 25l7 7 13-15" pathLength={1} /></svg><span className="mono"><Cipher text={short(d.address, 6)} once /></span></div>
          <p>This is your disposable wallet. Load it with SOL when you buy or launch, and withdraw whenever you like.</p>
          <button className="btn primary full" onClick={() => { onReady?.({ ...d, backedUp: true }); close(); }}>Done</button>
        </>)}
      </div>
    </Modal>
  );
}

/** Makes sure a Doe holds `needSol`. If it is short, the main wallet signs one plain SOL transfer for the difference. */
export async function ensureFunded(doe: Doe, needSol: number, main: { publicKey: string | null; sign?: Signer; connect: () => void }, say: (s: string) => void) {
  const bal = await D.balances(doe.address);
  const short$ = Math.max(0, needSol - bal.sol);
  if (short$ <= 0.000001 && bal.sol >= 0.006) return true;
  if (!main.publicKey || !main.sign) { main.connect(); throw new Error('Connect your main wallet to load the disposable wallet.'); }
  const f = await api<{ txs: string[]; sol: number }>('/api/fund/build', { owner: main.publicKey, disposable: doe.address, sol: Math.ceil(short$ * 1e6) / 1e6 });
  if (!f.txs.length) return true;
  say(`Approve sending ${f.sol.toFixed(3)} SOL to your disposable wallet`);
  await signAndSend(f.txs, main.sign, { kind: 'fund' });
  return true;
}

/* ── ciphertext ── */
const HEX = '0123456789abcdef';
const GLYPHS = '0123456789abcdef#%&$@*+=/<>';
const pickOf = (set: string) => set[(Math.random() * set.length) | 0];
const still = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/** A run of hex that never stops changing: something that stays hidden. */
export function Enc({ n = 12, dim = false, group = 4 }: { n?: number; dim?: boolean; group?: number }) {
  const make = () => Array.from({ length: n }, () => pickOf(HEX));
  const [c, setC] = useState<string[]>(make);
  useEffect(() => {
    if (still()) return;
    const t = setInterval(() => { if (!document.hidden) setC((x) => x.map((ch) => (Math.random() < 0.22 ? pickOf(HEX) : ch))); }, 110);
    return () => clearInterval(t);
  }, [n]);
  const text = c.map((ch, i) => (group && i && i % group === 0 ? ' ' + ch : ch)).join('');
  return <span className={dim ? 'enc dim' : 'enc'} aria-hidden="true">{text}</span>;
}

/** A word that decrypts into place, holds, then encrypts again. `once` stops after the first reveal. */
export function Cipher({ text, delay = 0, hold = 3600, once = false }: { text: string; delay?: number; hold?: number; once?: boolean }) {
  const n = text.length;
  const [open, setOpen] = useState<boolean[]>(() => Array(n).fill(false));
  const [chars, setChars] = useState<string[]>(() => Array.from({ length: n }, () => pickOf(GLYPHS)));
  useEffect(() => {
    setOpen(Array(n).fill(false));
    if (still()) { setOpen(Array(n).fill(true)); return; }
    const per = Math.min(110, 700 / Math.max(1, n));
    const IN = 220 + n * per, OUT = n * 60 + 900, LOOP = IN + hold + OUT;
    const t0 = performance.now() + delay; let last = '';
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const t = performance.now() - t0;
      if (t < 0) { setChars((c) => c.map((x) => (Math.random() < 0.5 ? pickOf(GLYPHS) : x))); return; }
      const p = once ? Math.min(t, IN + 1) : t % LOOP;
      const next = Array.from({ length: n }, (_, i) => (text[i] === ' ' ? true : p < IN ? p > 220 + i * per : p < IN + hold ? true : p - IN - hold < i * 60));
      const key = next.join();
      if (key !== last) { last = key; setOpen(next); }
      if (next.includes(false)) setChars((c) => c.map((x) => (Math.random() < 0.45 ? pickOf(GLYPHS) : x)));
      else if (once) window.clearInterval(id);
    }, 55);
    return () => window.clearInterval(id);
  }, [text, delay, hold, once]);
  return (
    <span className="cipher" aria-label={text}>
      {text.split('').map((ch, i) => ch === ' ' ? <span key={i}> </span> : (
        <span key={i} className={open[i] ? 'cl on' : 'cl'} aria-hidden="true"><span className="cl-real">{ch}</span><span className="cl-code">{chars[i]}</span></span>
      ))}
    </span>
  );
}

/** Faint field of shifting hex behind every page. */
export function CipherField() {
  const COLS = 170, ROWS = 46;
  const [rows, setRows] = useState<string[]>(() => Array.from({ length: ROWS }, () => Array.from({ length: COLS }, () => pickOf(HEX)).join('')));
  useEffect(() => {
    if (still()) return;
    const t = setInterval(() => {
      if (document.hidden) return;
      setRows((r) => { const next = r.slice(); for (let k = 0; k < 5; k++) { const y = (Math.random() * ROWS) | 0, x = (Math.random() * (COLS - 8)) | 0; next[y] = next[y].slice(0, x) + Array.from({ length: 8 }, () => pickOf(HEX)).join('') + next[y].slice(x + 8); } return next; });
    }, 160);
    return () => clearInterval(t);
  }, []);
  return <div className="field-bg" aria-hidden="true"><pre>{rows.join('\n')}</pre></div>;
}

/* ── motion ── */
/** Fades and lifts its children in the first time they scroll into view. */
export function Reveal({ children, delay = 0, as: Tag = 'div', className = '' }: { children: React.ReactNode; delay?: number; as?: any; className?: string }) {
  const ref = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    if (still() || !('IntersectionObserver' in window)) { setSeen(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect(); } }, { threshold: 0.12 });
    io.observe(el); return () => io.disconnect();
  }, []);
  return <Tag ref={ref} className={`reveal ${seen ? 'in' : ''} ${className}`} style={{ transitionDelay: `${delay}ms` }}>{children}</Tag>;
}

/** A figure that scrambles briefly whenever it changes. */
export function Num({ value }: { value: string }) {
  const [shown, setShown] = useState(value);
  const prev = useRef(value);
  useEffect(() => {
    if (prev.current === value || still()) { setShown(value); prev.current = value; return; }
    prev.current = value;
    let i = 0;
    const t = setInterval(() => {
      i++;
      if (i > 7) { setShown(value); clearInterval(t); return; }
      setShown(value.replace(/[0-9]/g, (d, idx) => (idx < (i / 7) * value.length ? d : String((Math.random() * 10) | 0))));
    }, 45);
    return () => clearInterval(t);
  }, [value]);
  return <span className="num-s">{shown}</span>;
}

/** Cards light up under the pointer. One listener for the whole page. */
export function useSpotlight() {
  useEffect(() => {
    if (still()) return;
    const move = (e: PointerEvent) => {
      const el = (e.target as HTMLElement).closest?.('.card, .dossier, .steps > div, fieldset') as HTMLElement | null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => window.removeEventListener('pointermove', move);
  }, []);
}

/** Main wallet → Doe → Pump.fun, drawn as it happens. `stage` 0 idle loop, 1 loading the Doe, 2 the Doe acting, 3 done. */
export function Relay({ stage = 0, compact = false, doeLabel = 'Doe' }: { stage?: 0 | 1 | 2 | 3; compact?: boolean; doeLabel?: string }) {
  const [auto, setAuto] = useState(1);
  useEffect(() => { if (stage !== 0 || still()) return; const t = setInterval(() => setAuto((a) => (a % 3) + 1), 2600); return () => clearInterval(t); }, [stage]);
  const s = stage || auto;
  return (
    <div className={`relay s${s} ${compact ? 'compact' : ''}`} aria-hidden="true">
      <div className={`r-node ${s >= 1 ? 'lit' : ''}`}><span className="r-k">Main wallet</span><Enc n={compact ? 6 : 8} group={0} /><em>signs one transfer</em></div>
      <div className={`r-wire ${s === 1 ? 'run' : s > 1 ? 'done' : ''}`}><i /><i /><i /><span>SOL</span></div>
      <div className={`r-node mid ${s >= 2 ? 'lit' : ''}`}><span className="r-k">{doeLabel}</span><b>disposable</b><em>signs the trade</em></div>
      <div className={`r-wire ${s === 2 ? 'run' : s > 2 ? 'done' : ''}`}><i /><i /><i /><span>trade</span></div>
      <div className={`r-node ${s >= 3 ? 'lit' : ''}`}><span className="r-k">Pump.fun</span><b>the coin</b><em>never meets your wallet</em></div>
      <div className="r-wall"><span>your main wallet stays behind this line</span></div>
    </div>
  );
}
