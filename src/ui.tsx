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
  const toast = useToast();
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
          <button className="btn primary full" disabled={!saved || !agree} onClick={() => { D.markBackedUp(d.address); setPhase('ready'); toast({ kind: 'ok', title: `${d.label} is ready`, body: 'Backed up and good to use' }); }}>Continue</button>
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

/* ── depth: tilt, the floating card, the field, toasts ── */
/** Tilts its child toward the pointer in 3D and tracks the pointer for a moving sheen. */
export function Tilt({ children, className = '', max = 9, as: Tag = 'div', ...rest }: { children: React.ReactNode; className?: string; max?: number; as?: any; [k: string]: any }) {
  const ref = useRef<HTMLElement>(null);
  const move = (e: React.PointerEvent) => {
    const el = ref.current; if (!el || still() || e.pointerType === 'touch') return;
    const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    el.style.setProperty('--ry', `${(x - 0.5) * 2 * max}deg`); el.style.setProperty('--rx', `${(0.5 - y) * 2 * max}deg`);
    el.style.setProperty('--px', `${x * 100}%`); el.style.setProperty('--py', `${y * 100}%`);
  };
  const leave = () => { const el = ref.current; if (!el) return; el.style.setProperty('--ry', '0deg'); el.style.setProperty('--rx', '0deg'); };
  return <Tag ref={ref} className={`tilt ${className}`} onPointerMove={move} onPointerLeave={leave} {...rest}>{children}</Tag>;
}

/** The disposable card: a Doe drawn as a payment card that floats, tilts and ghosts between two states. */
export function DoeCard({ label = 'Doe 01', address, sol: bal, big = false, ghost = true }: { label?: string; address?: string | null; sol?: number | null; big?: boolean; ghost?: boolean }) {
  const a = address || '';
  return (
    <Tilt className={`dcard-wrap ${big ? 'big' : ''}`} max={big ? 14 : 10}>
      {ghost && <div className="dcard ghost" aria-hidden="true" />}
      <div className="dcard">
        <div className="dcard-holo" />
        <div className="dcard-top"><span className="dcard-chip"><i /><i /><i /></span><span className="dcard-brand"><img src="/logo-96.png?v=2" width="26" height="26" alt="" />DOE</span></div>
        <div className="dcard-num">{a ? <>{a.slice(0, 4)} <Enc n={4} group={0} /> <Enc n={4} group={0} /> {a.slice(-4)}</> : <><Enc n={4} group={0} /> <Enc n={4} group={0} /> <Enc n={4} group={0} /> <Enc n={4} group={0} /></>}</div>
        <div className="dcard-row">
          <div><span>Holder</span><b>{label}</b></div>
          <div><span>Loaded</span><b>{bal === undefined || bal === null ? 'on demand' : `${bal.toFixed(3)} SOL`}</b></div>
          <div><span>Valid</span><b>until binned</b></div>
        </div>
      </div>
    </Tilt>
  );
}

const ago = (ms: number) => { const s = Math.max(0, (Date.now() - ms) / 1000); return s < 90 ? 'a minute ago' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`; };
/** A Doe drawn as an ID on a case file: the censored subject, what it holds, and a strip unique to its address. */
export function DoeId({ label, address, sol: bal, createdAt, n = 1 }: { label: string; address: string; sol?: number | null; createdAt?: number; n?: number }) {
  const bars = Array.from(address.slice(0, 34)).map((ch) => 1 + (ch.charCodeAt(0) % 4));
  return (
    <Tilt className="did" max={8}>
      <div className="did-holo" />
      <div className="did-top"><span>Doe · disposable wallet</span><span>N° {String(n).padStart(4, '0')}</span></div>
      <div className="did-body">
        <div className="did-mug"><img src="/logo-512.png?v=2" alt="" /><i className="c1" /><i className="c2" /><i className="c3" /><i className="c4" /><u /><em>Unidentified</em></div>
        <dl>
          <dt>Name</dt><dd>{label}</dd>
          <dt>Wallet</dt><dd>{address.slice(0, 4)}…{address.slice(-4)}</dd>
          <dt>Issued</dt><dd>{createdAt ? ago(createdAt) : 'in your browser'}</dd>
          <dt>Holds</dt><dd className="hl">{bal === undefined || bal === null ? '…' : `${bal.toFixed(3)} SOL`}</dd>
          <dt>Expires</dt><dd>when binned</dd>
        </dl>
      </div>
      <div className="did-foot"><span className="did-bars">{bars.map((w, i) => <i key={i} style={{ width: w }} />)}</span><span className="did-mrz">{address.slice(0, 14).toUpperCase()}&lt;&lt;DOE&lt;&lt;JOHN&lt;&lt;</span></div>
    </Tilt>
  );
}

/** Picks which Doe to use. A list in the site's own style, in place of the browser's dropdown. */
export function DoePicker({ all, value, onPick, small = false }: { all: Doe[]; value?: string | null; onPick: (address: string) => void; small?: boolean }) {
  const [open, setOpen] = useState(false), [at, setAt] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const cur = all.find((d) => d.address === value) || all[0];
  useEffect(() => {
    if (!open) return;
    setAt(Math.max(0, all.findIndex((d) => d.address === cur?.address)));
    const out = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', out); return () => document.removeEventListener('mousedown', out);
  }, [open]);
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') return setOpen(false);
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); return setOpen(true); }
    if (!open) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => (i + 1) % all.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => (i - 1 + all.length) % all.length); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(all[at].address); setOpen(false); }
  };
  if (!cur) return null;
  const a = (x: string) => `${x.slice(0, 4)}…${x.slice(-4)}`;
  return (
    <div className={`dpick ${small ? 'sm' : ''} ${open ? 'open' : ''}`} ref={ref} onKeyDown={key}>
      <button type="button" className="dpick-btn" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>{cur.label}</b><span>{a(cur.address)}</span>{!cur.backedUp && <em>not backed up</em>}
        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
      </button>
      {open && <div className="dpick-list" role="listbox">
        {all.map((d, i) => (
          <button type="button" key={d.address} role="option" aria-selected={d.address === cur.address} className={`${d.address === cur.address ? 'on' : ''} ${i === at ? 'at' : ''}`}
            onMouseEnter={() => setAt(i)} onClick={() => { onPick(d.address); setOpen(false); }}>
            <i /><b>{d.label}</b>{!d.backedUp && <em>not backed up</em>}<span>{a(d.address)}</span>
          </button>
        ))}
      </div>}
    </div>
  );
}

/** A lattice of points lit by two drifting waves that interfere: the "quantum" backdrop of the hero. */
export function WaveField() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const ctx = c.getContext('2d'); if (!ctx) return;
    let raf = 0, w = 0, h = 0, on = true;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const size = () => { const r = c.getBoundingClientRect(); w = r.width; h = r.height; c.width = w * dpr; c.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    size(); const ro = new ResizeObserver(size); ro.observe(c);
    const io = new IntersectionObserver(([e]) => { on = e.isIntersecting; }); io.observe(c);
    const draw = (t: number) => {
      raf = requestAnimationFrame(draw);
      if (!on || document.hidden) return;
      ctx.clearRect(0, 0, w, h);
      const gap = 26, T = t / 1000;
      const ax = w * (0.68 + 0.08 * Math.sin(T * 0.21)), ay = h * (0.42 + 0.1 * Math.cos(T * 0.17));
      const bx = w * (0.3 + 0.1 * Math.cos(T * 0.13)), by = h * (0.7 + 0.08 * Math.sin(T * 0.19));
      for (let y = gap / 2; y < h; y += gap) for (let x = gap / 2; x < w; x += gap) {
        const d1 = Math.hypot(x - ax, y - ay), d2 = Math.hypot(x - bx, y - by);
        const v = (Math.sin(d1 / 34 - T * 1.5) + Math.sin(d2 / 34 - T * 1.2)) / 2; // two waves, summed
        const k = Math.max(0, v);
        const fade = Math.max(0, 1 - Math.min(d1, d2) / (w * 0.62));
        const r = 0.7 + k * 1.9;
        ctx.fillStyle = `rgba(157,255,200,${(0.05 + k * 0.5) * fade})`;
        ctx.beginPath(); ctx.arc(x, y - k * 3, r, 0, 6.283); ctx.fill();
      }
    };
    if (still()) draw(0), cancelAnimationFrame(raf); else raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); };
  }, []);
  return <canvas ref={ref} className="wavefield" aria-hidden="true" />;
}

/* toasts: small cards that pop up for things that really happened */
type Toast = { id: number; kind: 'ok' | 'bad' | 'info'; title: string; body?: string };
const ToastCtx = React.createContext<(t: Omit<Toast, 'id'>) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [list, setList] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setList((l) => [...l.slice(-3), { ...t, id }]);
    window.setTimeout(() => setList((l) => l.filter((x) => x.id !== id)), 5200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      {createPortal(
        <div className="toasts" aria-live="polite">
          {list.map((t) => (
            <div key={t.id} className={`toast ${t.kind}`} onClick={() => setList((l) => l.filter((x) => x.id !== t.id))}>
              <i className="toast-mark" /><div><b>{t.title}</b>{t.body && <span>{t.body}</span>}</div><i className="toast-bar" />
            </div>
          ))}
        </div>, document.body)}
    </ToastCtx.Provider>
  );
}
