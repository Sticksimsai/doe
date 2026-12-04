import '@fontsource/anton/400.css';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-mono/500.css';
import './styles.css';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Routes, Route, NavLink, Link, useLocation } from 'react-router-dom';
import { ConnectionProvider, WalletProvider } from '@solana/wallet-adapter-react';
import { api, type Config } from './api';
import { ConnectProvider, ConnectButton, CipherField, Enc, useSpotlight, ToastProvider } from './ui';
import { compact, type FeedCoin } from './api';
import Home from './pages/Home';
import Coin from './pages/Coin';
import Launch from './pages/Launch';
import Wallets from './pages/Wallets';
import Docs from './pages/Docs';

const Cfg = createContext<Config | null>(null);
export const useConfig = () => useContext(Cfg);
// The mark: a default profile picture with its eyes behind a strip of ciphertext that keeps changing.
export const Mark = ({ size = 32 }: { size?: number }) => (
  <svg className="mark" viewBox="0 0 512 512" width={size} height={size} aria-hidden="true">
    <defs><clipPath id="mk"><rect width="512" height="512" rx="116" /></clipPath><linearGradient id="mkg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c2ffdc" /><stop offset="1" stopColor="#7fe8b0" /></linearGradient></defs>
    <g clipPath="url(#mk)">
      <rect width="512" height="512" fill="#0a1110" />
      <circle cx="256" cy="203" r="96" fill="url(#mkg)" />
      <path d="M84 512C84 392 160 326 256 326s172 66 172 186z" fill="url(#mkg)" />
      <rect x="124" y="174" width="264" height="58" rx="6" fill="#060808" stroke="#9dffc8" strokeWidth="8" />
      {[[150, 34], [192, 18], [218, 46], [272, 22], [302, 30], [340, 22]].map(([x, w], i) => <rect key={i} className="mark-bit" x={x} y="196" width={w} height="14" fill="#9dffc8" style={{ animationDelay: `${i * -0.37}s` }} />)}
    </g>
  </svg>
);
export const Logo = () => <Link to="/" className="logo" aria-label="Doe"><Mark />DOE</Link>;

function Shell() {
  const [cfg, setCfg] = useState<Config | null>(null);
  const { pathname } = useLocation();
  useEffect(() => { const load = () => api<Config>('/api/config').then(setCfg).catch(() => {}); load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  useSpotlight();
  const [wire, setWire] = useState<FeedCoin[]>([]);
  useEffect(() => { const load = () => api<{ fresh: FeedCoin[] }>('/api/feed').then((f) => setWire(f.fresh.slice(0, 16))).catch(() => {}); load(); const t = setInterval(load, 20_000); return () => clearInterval(t); }, []);
  return (
    <Cfg.Provider value={cfg}>
      <CipherField />
      <header className="nav">
        <div className="wrap">
          <Logo />
          <nav>
            <NavLink to="/" end>Trade</NavLink>
            <NavLink to="/launch">Launch</NavLink>
            <NavLink to="/wallets">My Does</NavLink>
            <NavLink to="/how">How it works</NavLink>
          </nav>
          <ConnectButton />
        </div>
      </header>
      <div className="file-strip"><div className="wrap">
        <span>File <b>Nº {String(cfg?.launches ?? 0).padStart(4, '0')}</b></span>
        <span className="hide-s">Subject <Enc n={8} group={0} /></span>
        <span className="hide-s">Venue <b>Pump.fun · Solana</b></span>
        <span className="push">SOL <b>{cfg?.solUsd ? '$' + cfg.solUsd.toFixed(2) : '…'}</b></span>
        <span>Doe fee <b>{cfg ? (cfg.feeBps / 100).toFixed(1) + '%' : '…'}</b></span>
      </div></div>
      {wire.length > 3 && (
        <div className="wire" aria-label="New coins on Pump.fun"><div className="wire-track">
          {[...wire, ...wire].map((c, i) => <Link key={i} to={`/coin/${c.mint}`}><b>${c.symbol}</b>{c.name}<i>{c.marketCapSol && cfg?.solUsd ? compact(c.marketCapSol * cfg.solUsd) : 'new'}</i></Link>)}
        </div></div>
      )}
      <div className="scan" key={pathname} />
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/coin/:mint" element={<Coin />} />
          <Route path="/launch" element={<Launch />} />
          <Route path="/wallets" element={<Wallets />} />
          <Route path="/how" element={<Docs />} />
          <Route path="*" element={<div className="wrap page"><h2>Nothing on file</h2><p className="muted" style={{ marginTop: 12 }}><Link to="/">Back to the start</Link></p></div>} />
        </Routes>
      </main>
      <footer><div className="wrap">
        <div><Logo /><p>Doe builds transactions and relays them. It never holds your keys or your coins. Disposable wallets limit what a bad coin can reach. They do not make you anonymous.</p></div>
        <nav><Link to="/">Trade</Link><Link to="/launch">Launch</Link><Link to="/wallets">My Does</Link><Link to="/how">How it works</Link></nav>
      </div></footer>
    </Cfg.Provider>
  );
}

const wallets: never[] = []; // Phantom, Solflare, Backpack and the rest register themselves
createRoot(document.getElementById('root')!).render(
  <ConnectionProvider endpoint="https://api.mainnet-beta.solana.com">
    <WalletProvider wallets={wallets} autoConnect>
      <ConnectProvider><ToastProvider><BrowserRouter><Shell /></BrowserRouter></ToastProvider></ConnectProvider>
    </WalletProvider>
  </ConnectionProvider>,
);
