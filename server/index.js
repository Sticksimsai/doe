// Doe: a launchpad for Pump.fun coins where a disposable wallet does the launching and trading.
// The server never holds a key. It builds unsigned transactions, relays signed ones, and reads public data.
import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { Worker } from 'node:worker_threads';
import bs58 from 'bs58';
import * as P from './pump.js';
import { Connection, PublicKey, Keypair, Transaction, SystemProgram, VersionedTransaction, ComputeBudgetProgram, AddressLookupTableAccount } from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, createCloseAccountInstruction,
} from '@solana/spl-token';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 10000);
const RPC_URL = process.env.RPC_URL || 'https://api.mainnet-beta.solana.com';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', '.data');
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const PINATA_JWT = process.env.PINATA_JWT || '';
// Doe's own fee: a plain SOL transfer from the disposable wallet after each trade. Off until FEE_WALLET is set.
const FEE_BPS = Math.min(100, Math.max(0, Number(process.env.FEE_BPS ?? 20)));
let FEE_WALLET = null;
try { if (process.env.FEE_WALLET) FEE_WALLET = new PublicKey(process.env.FEE_WALLET); } catch { console.error('FEE_WALLET is not a valid address'); }

const PUMP_PROGRAM = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');
const WSOL = 'So11111111111111111111111111111111111111112';
const PUMPPORTAL = 'https://pumpportal.fun/api/trade-local';
const SOL_LOW = 0.006 * 1e9;        // below this a disposable wallet is topped up for fees and account rent
const SOL_TOPUP = 0.012 * 1e9;

const connection = new Connection(RPC_URL, 'confirmed');
const pumpSdk = new P.OnlinePumpSdk(connection);
fs.mkdirSync(path.join(DATA_DIR, 'media'), { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'db.json');
let db = { coins: {}, feesCharged: 0 };
try { db = { ...db, ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) }; } catch {}
let saveTimer = null;
const save = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => fs.writeFile(DB_FILE, JSON.stringify(db), () => {}), 300); };
// Coins taken off the site's own lists. They are ordinary Pump.fun coins and still exist; they just are not shown as launched here.
const DELISTED = new Set(['BoUiGsPeNicWpa9BQBDBjnypHnTDMzVTtowZgCk7GWUM', ...(process.env.HIDDEN_MINTS || '').split(',').map((x) => x.trim()).filter(Boolean)]);
for (const m of DELISTED) if (db.coins?.[m]) { db.coins[m].live = false; db.coins[m].delisted = true; }

function httpErr(status, message) { const e = new Error(message); e.status = status; return e; }
const pk = (s, name = 'address') => { try { return new PublicKey(String(s)); } catch { throw httpErr(400, `Invalid ${name}`); } };
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  if (!e.status || e.status >= 500) console.error(req.path, e?.message || e);
  res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong. Try again.' });
});
const baseUrl = (req) => PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
const getJson = async (url, ms = 8000, init = {}) => {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { accept: 'application/json' }, ...init });
  if (!r.ok) throw new Error(`${r.status} from ${new URL(url).host}`);
  return r.json();
};
const cached = (ttl) => { const m = new Map(); return async (key, fn) => {
  const hit = m.get(key); if (hit && Date.now() - hit.at < ttl) return hit.v;
  const v = await fn(); m.set(key, { at: Date.now(), v }); if (m.size > 3000) m.delete(m.keys().next().value); return v;
}; };
async function legacyTx(tx, feePayer, priority = true) {
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  if (priority) tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }));
  tx.feePayer = feePayer; tx.recentBlockhash = blockhash;
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
}

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '2mb' }));
app.get('/healthz', (_q, r) => r.send('ok'));

// ── Market data ───────────────────────────────────────────────────────
const solCache = cached(60_000), dexCache = cached(12_000), metaCache = cached(6 * 3600_000), curveCache = cached(5_000);
const solUsd = () => solCache('sol', async () => {
  const d = await getJson(`https://api.dexscreener.com/latest/dex/tokens/${WSOL}`);
  const p = (d.pairs || []).filter((x) => x.chainId === 'solana' && x.baseToken?.address === WSOL && /USDC|USDT/.test(x.quoteToken?.symbol || ''))
    .sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0];
  return Number(p?.priceUsd) || 0;
}).catch(() => 0);

// Name, ticker and picture of any token, from the RPC's asset index when it has one (Helius does).
const tokenMeta = (mint) => metaCache(mint, async () => {
  const known = db.coins[mint] || feed.find((c) => c.mint === mint);
  try {
    const r = await getJson(RPC_URL, 6000, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAsset', params: { id: mint } }) });
    const c = r?.result?.content;
    if (c?.metadata?.name) return { name: c.metadata.name, symbol: c.metadata.symbol || '', image: c.links?.image || c.files?.[0]?.uri || known?.image || '', description: c.metadata.description || '' };
  } catch {}
  if (known) return { name: known.name, symbol: known.symbol, image: known.image || '', description: known.description || '' };
  return null;
});

// What a coin can be paired with: SOL, USDC and the tokens Pump.fun lists, with names and prices from the RPC's asset index.
// The token a new coin is paired with unless the creator picks another: the site's own main token.
const DEFAULT_QUOTE = (process.env.DEFAULT_QUOTE || 'iiCzmr7iMXEFk3XquMfNbieoasJhSyByMWexBo9Hdoe').trim();
const quotesCache = cached(15 * 60_000);
const quoteList = () => quotesCache('all', async () => {
  const list = await pumpSdk.fetchSupportedQuoteMints();
  const ids = list.map((q) => q.mint.toBase58()), info = {};
  try {
    const r = await getJson(RPC_URL, 12_000, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAssetBatch', params: { ids } }) });
    for (const a of r?.result || []) if (a?.id) info[a.id] = a;
  } catch (e) { console.error('quotes meta', e?.message || e); }
  const ZEC = 'A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS'; // Zcash bridged to Solana, kept near the top of the list
  const rank = (m) => (m === P.PUMP_MINT.toBase58() ? 0 : m === WSOL ? 1 : m === P.USDC_MINT.toBase58() ? 2 : m === ZEC ? 3 : 4);
  const out = list.map((q) => {
    const m = q.mint.toBase58(), a = info[m], ti = a?.token_info || {};
    const sym = m === WSOL ? 'SOL' : (ti.symbol || a?.content?.metadata?.symbol || '').slice(0, 14);
    return { mint: m, symbol: sym || m.slice(0, 4), name: m === WSOL ? 'Solana' : (a?.content?.metadata?.name || sym || m.slice(0, 8)).slice(0, 40),
      image: m === WSOL ? '' : (a?.content?.links?.image || ''), decimals: m === WSOL ? 9 : (ti.decimals ?? null), priceUsd: Number(ti.price_info?.price_per_token) || 0, known: !!sym };
  }).filter((q) => q.known || rank(q.mint) < 4).sort((x, y) => rank(x.mint) - rank(y.mint) || x.symbol.localeCompare(y.symbol));
  // the default pair is a Pump.fun coin, not one of the listed tokens, so it is added by hand at the top
  if (DEFAULT_QUOTE && !out.some((q) => q.mint === DEFAULT_QUOTE)) {
    const i = await coinInfo(DEFAULT_QUOTE).catch(() => null);
    if (i) out.unshift({ mint: DEFAULT_QUOTE, symbol: i.symbol || 'DOE', name: i.name || 'John Doe', image: i.image || '', decimals: 6, priceUsd: i.priceUsd || 0, known: true });
  } else if (DEFAULT_QUOTE) out.sort((x, y) => (y.mint === DEFAULT_QUOTE) - (x.mint === DEFAULT_QUOTE));
  return out;
});
const quoteInfo = async (mint) => {
  if (mint === WSOL) return { mint, symbol: 'SOL', name: 'Solana', decimals: 9, priceUsd: await solUsd() };
  const hit = (await quoteList().catch(() => [])).find((q) => q.mint === mint);
  let priceUsd = hit?.priceUsd || 0, decimals = hit?.decimals;
  if (!priceUsd) { const d = await dexToken(mint); priceUsd = Number(d?.priceUsd) || 0; }
  if (decimals === null || decimals === undefined) decimals = (await connection.getTokenSupply(new PublicKey(mint)).catch(() => null))?.value?.decimals ?? 6;
  return { mint, symbol: hit?.symbol || mint.slice(0, 4), name: hit?.name || '', decimals, priceUsd };
};
const dexTokCache = cached(30_000);
const dexToken = (mint) => dexTokCache(mint, async () => {
  const d = await getJson(`https://api.dexscreener.com/latest/dex/tokens/${mint}`).catch(() => null);
  return (d?.pairs || []).filter((p) => p.chainId === 'solana' && p.baseToken?.address === mint).sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0] || null;
});

// How far a curve is from graduating, measured by what has been raised against what the curve needs in total.
// Read from the curve's own reserves, so it holds for any pairing token. Tokens sold runs well ahead of this early on,
// because the first tokens are the cheapest: a curve with 46% of its tokens sold has raised about 18% of the total.
const curveProgress = (c, q, vTok, vQuote, realTok) => {
  const raised = Number(c.realQuoteReserves) / 10 ** q.decimals, floor = vTok - realTok;
  if (c.complete) return { progress: 1, raised, target: raised, gradMcapUsd: null };
  if (!(floor > 0) || !(vQuote > 0)) return { progress: null, raised, target: null, gradMcapUsd: null };
  const toGo = vQuote * realTok / floor, target = raised + toGo;
  const gradPrice = (vQuote + toGo) / floor, supply = Number(c.tokenTotalSupply) / 1e6 || 1e9;
  return { progress: target > 0 ? Math.min(1, Math.max(0, raised / target)) : 0, raised, target, gradMcapUsd: gradPrice * supply * q.priceUsd };
};

// The Pump.fun bonding curve account for a coin: what it is paired with, its price and how far it is from graduating.
const curveOf = (mint) => curveCache(mint, async () => {
  const [pda] = PublicKey.findProgramAddressSync([Buffer.from('bonding-curve'), new PublicKey(mint).toBuffer()], PUMP_PROGRAM);
  const acc = await connection.getAccountInfo(pda);
  if (!acc || acc.data.length < 49) return null;
  const c = P.PUMP_SDK.decodeBondingCurveNullable(acc); if (!c) return null;
  const quote = P.isSol(c.quoteMint) ? WSOL : c.quoteMint.toBase58(), q = await quoteInfo(quote), sol = await solUsd();
  const vTok = Number(c.virtualTokenReserves) / 1e6, vQuote = Number(c.virtualQuoteReserves) / 10 ** q.decimals, realTok = Number(c.realTokenReserves) / 1e6;
  const priceQuote = vTok ? vQuote / vTok : 0, priceUsd = priceQuote * q.priceUsd;
  return { pda: pda.toBase58(), quote, quoteSymbol: q.symbol, quoteDecimals: q.decimals, quoteUsd: q.priceUsd, holderRewards: !!c.isHolderReward, priceQuote, priceUsd,
    priceSol: quote === WSOL ? priceQuote : (sol ? priceUsd / sol : 0), supply: Number(c.tokenTotalSupply) / 1e6 || 1e9, realUsd: (Number(c.realQuoteReserves) / 10 ** q.decimals) * q.priceUsd,
    complete: c.complete, ...curveProgress(c, q, vTok, vQuote, realTok) };
}).catch((e) => { console.error('curve', mint, e?.message || e); return null; });

const coinInfo = (mint) => dexCache(mint, async () => {
  const [dex, curve, meta, sol] = await Promise.all([
    getJson(`https://api.dexscreener.com/latest/dex/tokens/${mint}`).catch(() => null), curveOf(mint), tokenMeta(mint), solUsd(),
  ]);
  const pair = (dex?.pairs || []).filter((p) => p.chainId === 'solana' && p.baseToken?.address === mint).sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0))[0];
  if (!pair && !curve && !meta) return null;
  const priceSol = curve && !curve.complete ? curve.priceSol : Number(pair?.priceNative) || curve?.priceSol || 0;
  const priceUsd = (curve && !curve.complete && curve.priceUsd) || Number(pair?.priceUsd) || priceSol * sol;
  const own = db.coins[mint];
  return {
    mint, name: meta?.name || pair?.baseToken?.name || 'Unknown coin', symbol: meta?.symbol || pair?.baseToken?.symbol || '',
    image: meta?.image || pair?.info?.imageUrl || '', description: meta?.description || '',
    priceSol, priceUsd, marketCap: Number(pair?.marketCap || pair?.fdv) || priceUsd * (curve?.supply || 1e9),
    liquidityUsd: pair?.liquidity?.usd || (curve ? curve.realUsd * 2 : 0), volume24h: pair?.volume?.h24 || 0, change24h: pair?.priceChange?.h24 ?? null,
    pair: pair?.pairAddress || null, dex: pair?.dexId || (curve ? 'pumpfun' : null),
    onCurve: !!curve && !curve.complete, graduated: !!curve?.complete, progress: curve?.progress ?? null,
    raised: curve?.raised ?? null, raiseTarget: curve?.target ?? null, gradMcapUsd: curve?.gradMcapUsd ?? null,
    quote: curve?.quote || (pair?.quoteToken?.address ?? WSOL), quoteSymbol: curve?.quoteSymbol || pair?.quoteToken?.symbol || 'SOL', holderRewards: !!curve?.holderRewards,
    isPump: !!curve || /pump/i.test(pair?.dexId || '') || mint.endsWith('pump'), viaDoe: !!own?.live, createdAt: own?.createdAt || pair?.pairCreatedAt || null, solUsd: sol,
  };
});

// ---- Addresses ending in "doe", kept ready -------------------------------------------------------------------------
// Coins launched here get an address that ends in "doe". Finding one takes about 195,000 tries, so a shelf of them is
// kept ready and topped up in the background as they are handed out. The key behind an address is only good for
// creating the coin at it, once: it controls nothing afterwards. Each is given to one launch and then forgotten.
const VANITY = 'doe', SHELF = 10;
db.vanity = (db.vanity || []).filter((v) => v?.seed && String(v.address || '').endsWith(VANITY));
let grinding = false;
function restock() {
  const want = SHELF - db.vanity.length;
  if (grinding || want <= 0) return;
  grinding = true;
  try {
    const w = new Worker(new URL('./vanity-worker.js', import.meta.url));
    const end = () => { if (!grinding) return; grinding = false; w.terminate(); setTimeout(restock, 1000); };
    w.on('message', (m) => {
      if (m.done) return end();
      try {
        const kp = Keypair.fromSeed(Uint8Array.from(m.seed));
        if (kp.publicKey.toBase58() === m.address && m.address.endsWith(VANITY) && db.vanity.length < SHELF) { db.vanity.push({ seed: Buffer.from(m.seed).toString('base64'), address: m.address }); save(); }
      } catch { /* skip a bad one */ }
    });
    w.on('error', (e) => { console.error('vanity', e?.message || e); grinding = false; setTimeout(restock, 30_000); });
    w.postMessage({ suffix: VANITY, want });
  } catch (e) { grinding = false; console.error('vanity', e?.message || e); }
}
restock();
const vanityTaken = new Map(); // per visitor, so one person cannot empty the shelf
app.get('/api/vanity', (_q, res) => res.json({ suffix: VANITY, ready: db.vanity.length }));
app.post('/api/vanity/take', wrap(async (req, res) => {
  const who = req.ip || 'x', now = Date.now(), mine = (vanityTaken.get(who) || []).filter((t) => now - t < 3600_000);
  if (mine.length >= 5) return res.status(429).json({ error: 'Too many launches started from here in the last hour.' });
  const v = db.vanity.shift();
  if (!v) { restock(); return res.status(503).json({ error: 'None ready right now.' }); }
  mine.push(now); vanityTaken.set(who, mine); save(); restock();
  res.set('cache-control', 'no-store').json({ seed: v.seed, address: v.address, left: db.vanity.length });
}));

// ---- Community suggestions ------------------------------------------------------------------------------------------
// Shown on the build log. Anyone can post a short one and vote. Plain text only, no links, a few a day per visitor.
// ADMIN_KEY (if set) lets the owner remove one or mark it planned or shipped.
db.suggestions = db.suggestions || [];
const sugSeen = new Map();
const sugClean = (t) => String(t || '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim();
const sugOut = (ip) => [...db.suggestions].filter((x) => !x.hidden).sort((a, b) => b.votes.length - a.votes.length || b.at - a.at).slice(0, 40)
  .map((x) => ({ id: x.id, text: x.text, at: x.at, votes: x.votes.length, state: x.state || 'open', mine: x.votes.includes(ip) }));
app.get('/api/suggestions', (req, res) => res.json({ list: sugOut(req.ip || 'x'), total: db.suggestions.filter((x) => !x.hidden).length }));
app.post('/api/suggestions', wrap(async (req, res) => {
  const ip = req.ip || 'x', text = sugClean(req.body?.text), now = Date.now();
  if (text.length < 8 || text.length > 140) return res.status(400).json({ error: 'Between 8 and 140 characters.' });
  if (/(https?:|www\.|\.[a-z]{2,6}\b\/|t\.me|discord\.gg|[1-9A-HJ-NP-Za-km-z]{32,})/i.test(text)) return res.status(400).json({ error: 'No links or addresses, just the idea.' });
  const mine = (sugSeen.get(ip) || []).filter((t) => now - t < 86_400_000);
  if (mine.length >= 3) return res.status(429).json({ error: 'Three a day is the limit. Come back tomorrow.' });
  if (db.suggestions.some((x) => !x.hidden && x.text.toLowerCase() === text.toLowerCase())) return res.status(400).json({ error: 'That one is already on the list. Vote for it.' });
  if (db.suggestions.length >= 500) db.suggestions = db.suggestions.sort((a, b) => b.votes.length - a.votes.length || b.at - a.at).slice(0, 400);
  db.suggestions.push({ id: crypto.randomBytes(5).toString('hex'), text, at: now, votes: [ip] });
  mine.push(now); sugSeen.set(ip, mine); save();
  res.json({ list: sugOut(ip), total: db.suggestions.filter((x) => !x.hidden).length });
}));
app.post('/api/suggestions/:id/vote', wrap(async (req, res) => {
  const ip = req.ip || 'x', x = db.suggestions.find((s) => s.id === req.params.id && !s.hidden);
  if (!x) return res.status(404).json({ error: 'Not found' });
  const i = x.votes.indexOf(ip); if (i >= 0) x.votes.splice(i, 1); else x.votes.push(ip);
  save(); res.json({ list: sugOut(ip), total: db.suggestions.filter((s) => !s.hidden).length });
}));
app.post('/api/suggestions/:id/admin', wrap(async (req, res) => {
  if (!process.env.ADMIN_KEY || req.get('x-admin-key') !== process.env.ADMIN_KEY) return res.status(403).json({ error: 'Not allowed' });
  const x = db.suggestions.find((s) => s.id === req.params.id); if (!x) return res.status(404).json({ error: 'Not found' });
  if (req.body?.hide !== undefined) x.hidden = !!req.body.hide;
  if (['open', 'planned', 'shipped'].includes(req.body?.state)) x.state = req.body.state;
  save(); res.json({ ok: true });
}));

app.get('/api/config', wrap(async (_q, res) => res.json({
  feeBps: FEE_WALLET ? FEE_BPS : 0, feeWallet: FEE_WALLET?.toBase58() || null, pinata: !!PINATA_JWT, solUsd: await solUsd(), launches: Object.values(db.coins).filter((c) => c.live).length,
})));
app.get('/api/quotes', wrap(async (_q, res) => res.json({ default: DEFAULT_QUOTE || P.PUMP_MINT.toBase58(), quotes: await quoteList() })));
app.get('/api/coin/:mint', wrap(async (req, res) => {
  const mint = pk(req.params.mint, 'coin address').toBase58();
  const c = await coinInfo(mint);
  if (!c) throw httpErr(404, 'No coin found at that address');
  res.json(c);
}));

// ── Price chart: candles under Doe's own name ──────────────────────────
// Candles come from GeckoTerminal's public API. A coin too new to be indexed there is read
// straight off its bonding curve: each trade moves SOL and tokens through the curve account.
const TF = { '1m': [60, 'minute', 1], '5m': [300, 'minute', 5], '15m': [900, 'minute', 15], '1h': [3600, 'hour', 1], '4h': [14400, 'hour', 4], '1d': [86400, 'day', 1] };
const chartCache = cached(15_000), lastGood = new Map(), curveTrades = new Map();
async function geckoBars(pool, tf) {
  const [, unit, agg] = TF[tf];
  const d = await getJson(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${pool}/ohlcv/${unit}?aggregate=${agg}&limit=300&currency=usd`, 7000);
  return (d?.data?.attributes?.ohlcv_list || []).map(([t, o, h, l, c, v]) => ({ t: t * 1000, o: +o, h: +h, l: +l, c: +c, v: +v }))
    .filter((b) => b.c > 0 && b.o > 0).sort((a, b) => a.t - b.t);
}
async function readCurveTrades(mint) {
  const [pda] = PublicKey.findProgramAddressSync([Buffer.from('bonding-curve'), new PublicKey(mint).toBuffer()], PUMP_PROGRAM);
  const curve = pda.toBase58(), have = curveTrades.get(mint) || { list: [], newest: null };
  const cv = await curveOf(mint), tokQuote = cv && cv.quote !== WSOL ? cv.quote : null; // paired with a token: read that token's movement, not SOL's
  const sigs = (await connection.getSignaturesForAddress(pda, { limit: have.newest ? 60 : 120, ...(have.newest ? { until: have.newest } : {}) })).filter((x) => !x.err);
  const out = [];
  for (let i = 0; i < sigs.length; i += 4) {
    const txs = await Promise.all(sigs.slice(i, i + 4).map((x) => connection.getTransaction(x.signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }).catch(() => null)));
    txs.forEach((tx, k) => {
      if (!tx?.meta) return;
      const keys = [...tx.transaction.message.staticAccountKeys, ...(tx.meta.loadedAddresses?.writable || []), ...(tx.meta.loadedAddresses?.readonly || [])].map((a) => a.toBase58());
      const idx = keys.indexOf(curve); if (idx < 0) return;
      const own = (list) => Number((list || []).find((b) => b.mint === tokQuote && b.owner === curve)?.uiTokenAmount?.uiAmountString || 0);
      const dSol = tokQuote ? own(tx.meta.postTokenBalances) - own(tx.meta.preTokenBalances) : (tx.meta.postBalances[idx] - tx.meta.preBalances[idx]) / 1e9;
      // Tokens that reached or left everyone except the curve. Counting it this way also catches
      // the launch transaction, where the creator's first buy happens as the curve is opened.
      const held = (list) => (list || []).filter((b) => b.mint === mint && b.owner !== curve).reduce((n, b) => n + Number(b.uiTokenAmount?.uiAmountString || 0), 0);
      const dTok = -(held(tx.meta.postTokenBalances) - held(tx.meta.preTokenBalances));
      if (Math.abs(dSol) < 1e-6 || Math.abs(dTok) < 1e-3 || Math.sign(dSol) === Math.sign(dTok)) return; // not a trade: SOL in means tokens out
      out.push({ t: (tx.blockTime || sigs[i + k].blockTime || 0) * 1000, sol: Math.abs(dSol), tokens: Math.abs(dTok) });
    });
  }
  const list = [...have.list, ...out].sort((a, b) => a.t - b.t).slice(-1500);
  curveTrades.set(mint, { list, newest: sigs[0]?.signature || have.newest });
  if (curveTrades.size > 150) curveTrades.delete(curveTrades.keys().next().value);
  return list;
}
function barsFromTrades(trades, sec, solPrice) {
  const ms = sec * 1000, map = new Map(); let prev = 0;
  for (const tr of trades) {
    const p = (tr.sol / tr.tokens) * solPrice, k = Math.floor(tr.t / ms) * ms, b = map.get(k), v = tr.sol * solPrice;
    if (!b) map.set(k, { t: k, o: prev || p, h: Math.max(prev || p, p), l: Math.min(prev || p, p), c: p, v });
    else { b.h = Math.max(b.h, p); b.l = Math.min(b.l, p); b.c = p; b.v += v; }
    prev = p;
  }
  return [...map.values()].slice(-300);
}
app.get('/api/chart/:mint', wrap(async (req, res) => {
  const mint = pk(req.params.mint, 'coin address').toBase58();
  const tf = TF[req.query.tf] ? String(req.query.tf) : '5m', key = `${mint}:${tf}`;
  const out = await chartCache(key, async () => {
    const c = await coinInfo(mint).catch(() => null);
    const supply = c?.priceUsd ? Math.round(c.marketCap / c.priceUsd) || 1e9 : 1e9;
    let bars = [], source = '';
    if (c?.pair) { try { bars = await geckoBars(c.pair, tf); source = 'index'; } catch {} }
    if (bars.length < 2 && c?.isPump && !c.graduated) {
      try { const cv = await curveOf(mint); const own = barsFromTrades(await readCurveTrades(mint), TF[tf][0], cv && cv.quote !== WSOL ? cv.quoteUsd : (c.solUsd || await solUsd())); if (own.length >= bars.length) { bars = own; source = 'chain'; } } catch (e) { console.error('chart', mint, e?.message || e); }
    }
    if (!bars.length && lastGood.has(key)) return lastGood.get(key);
    const v = { tf, sec: TF[tf][0], supply, bars, source };
    if (bars.length) { lastGood.set(key, v); if (lastGood.size > 600) lastGood.delete(lastGood.keys().next().value); }
    return v;
  });
  res.json(out);
}));

// ── New coins on Pump.fun, streamed from PumpPortal ────────────────────
let feed = [];
function listen() {
  let ws; try { ws = new WebSocket('wss://pumpportal.fun/api/data'); } catch { return setTimeout(listen, 15_000); }
  ws.on('open', () => ws.send(JSON.stringify({ method: 'subscribeNewToken' })));
  ws.on('message', (raw) => {
    try {
      const m = JSON.parse(raw.toString());
      if (!m?.mint || !m.name) return;
      const item = { mint: m.mint, name: String(m.name).slice(0, 40), symbol: String(m.symbol || '').slice(0, 14), uri: m.uri || '', image: '', marketCapSol: Number(m.marketCapSol) || 0, creator: m.traderPublicKey || '', createdAt: Date.now() };
      feed = [item, ...feed.filter((c) => c.mint !== item.mint)].slice(0, 80);
      if (/^https?:\/\//.test(item.uri) && pending < 4) { pending++; getJson(item.uri, 5000).then((j) => { item.image = typeof j?.image === 'string' ? j.image : ''; }).catch(() => {}).finally(() => { pending--; }); }
    } catch {}
  });
  const again = () => { try { ws.terminate(); } catch {} setTimeout(listen, 5_000); };
  ws.on('close', again); ws.on('error', () => {});
}
let pending = 0;
if (process.env.NO_FEED !== '1') listen();
app.get('/api/feed', wrap(async (_q, res) => {
  const sol = await solUsd();
  const own = Object.values(db.coins).filter((c) => c.live).sort((a, b) => b.createdAt - a.createdAt).slice(0, 30);
  res.json({ solUsd: sol, launched: own, fresh: feed.slice(0, 40) });
}));

// Everything for the tokens dashboard: coins launched here (with live market data) and the Pump.fun wire.
const tokensCache = cached(8000);
app.get('/api/tokens', wrap(async (_q, res) => res.json(await tokensCache('all', async () => {
  const sol = await solUsd();
  const own = Object.values(db.coins).filter((c) => c.live).sort((a, b) => b.createdAt - a.createdAt);
  const launched = await Promise.all(own.slice(0, 48).map(async (c) => {
    const i = await coinInfo(c.mint).catch(() => null);
    return { mint: c.mint, name: c.name, symbol: c.symbol, image: c.image, createdAt: c.createdAt, creator: c.creator, viaDoe: true,
      marketCapUsd: i?.marketCap || 0, change24h: i?.change24h ?? null, volume24h: i?.volume24h || 0, progress: i?.progress ?? null, graduated: !!i?.graduated,
      holderRewards: c.holderRewards ?? !!i?.holderRewards, quoteSymbol: i?.quoteSymbol || 'SOL' };
  }));
  const mine = new Set(own.map((c) => c.mint));
  const fresh = feed.slice(0, 80).filter((c) => !mine.has(c.mint)).map((c) => ({ mint: c.mint, name: c.name, symbol: c.symbol, image: c.image, createdAt: c.createdAt, viaDoe: false, marketCapUsd: (c.marketCapSol || 0) * sol }));
  return { solUsd: sol, launched, fresh, counts: { launched: own.length, wire: feed.length } };
}))));

// ── Wallet balances (public data) ───────────────────────────────────────
async function tokenAccounts(owner) {
  const lists = await Promise.all([TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map((programId) =>
    connection.getParsedTokenAccountsByOwner(owner, { programId }).then((r) => r.value.map((a) => ({ a, programId }))).catch(() => [])));
  return lists.flat().map(({ a, programId }) => {
    const i = a.account.data.parsed.info;
    return { account: a.pubkey, programId, mint: i.mint, raw: BigInt(i.tokenAmount.amount), decimals: i.tokenAmount.decimals, ui: Number(i.tokenAmount.uiAmountString || 0) };
  });
}
app.get('/api/wallet/:address', wrap(async (req, res) => {
  const owner = pk(req.params.address, 'wallet');
  const [lamports, accs, sol] = await Promise.all([connection.getBalance(owner), tokenAccounts(owner), solUsd()]);
  const held = accs.filter((a) => a.raw > 0n && a.mint !== WSOL);
  const tokens = await Promise.all(held.slice(0, 40).map(async (a) => {
    const c = await coinInfo(a.mint).catch(() => null);
    return { mint: a.mint, amount: a.ui, name: c?.name || null, symbol: c?.symbol || null, image: c?.image || null, valueUsd: c ? a.ui * c.priceUsd : null, valueSol: c && sol ? (a.ui * c.priceUsd) / sol : null, // SOL value from the USD price: a pair's native price is not always in SOL
      priceUsd: c?.priceUsd || 0, change24h: c?.change24h ?? null, isPump: !!c?.isPump, viaDoe: !!c?.viaDoe, quoteSymbol: c?.quoteSymbol || 'SOL' };
  }));
  res.json({ address: owner.toBase58(), sol: lamports / 1e9, solUsd: sol, tokens, emptyAccounts: accs.filter((a) => a.raw === 0n).length });
}));

// ── What a Doe paid for what it holds, worked out from its own history ─────────────
// Every transaction the wallet made is read once and kept. Cost is tracked per token at average cost and follows
// the money through hops: SOL into a pairing token, then the pairing token into a coin, carries the SOL cost along.
const histCache = new Map();
async function doeHistory(owner) {
  const key = owner.toBase58(), have = histCache.get(key) || { newest: null, evs: [] };
  const sigs = (await connection.getSignaturesForAddress(owner, { limit: 150, ...(have.newest ? { until: have.newest } : {}) })).filter((x) => !x.err);
  const evs = [];
  for (let i = 0; i < sigs.length; i += 5) {
    const txs = await Promise.all(sigs.slice(i, i + 5).map((x) => connection.getTransaction(x.signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }).catch(() => null)));
    txs.forEach((tx, k) => {
      if (!tx?.meta) return;
      const keys = [...tx.transaction.message.staticAccountKeys, ...(tx.meta.loadedAddresses?.writable || []), ...(tx.meta.loadedAddresses?.readonly || [])].map((a) => a.toBase58());
      const idx = keys.indexOf(key); if (idx < 0) return;
      const bal = {};
      for (const [list, sign] of [[tx.meta.preTokenBalances, -1], [tx.meta.postTokenBalances, 1]]) for (const b of list || []) if (b.owner === key && b.mint !== WSOL) bal[b.mint] = (bal[b.mint] || 0) + sign * Number(b.uiTokenAmount?.uiAmountString || 0);
      evs.push({ slot: tx.slot, t: (tx.blockTime || sigs[i + k].blockTime || 0) * 1000, dSol: (tx.meta.postBalances[idx] - tx.meta.preBalances[idx]) / 1e9, toks: Object.entries(bal).filter(([, d]) => Math.abs(d) > 1e-12) });
    });
  }
  const all = [...have.evs, ...evs].sort((a, b) => a.slot - b.slot).slice(-600);
  histCache.set(key, { newest: sigs[0]?.signature || have.newest, evs: all });
  if (histCache.size > 400) histCache.delete(histCache.keys().next().value);
  return all;
}
function costBasis(evs) {
  const pos = {}, P_ = (m) => (pos[m] ||= { qty: 0, cost: 0, realized: 0, bought: 0, sold: 0, first: 0 });
  for (const ev of evs) {
    const ins = ev.toks.filter(([, d]) => d > 0), outs = ev.toks.filter(([, d]) => d < 0);
    if (!ins.length && !outs.length) continue; // a load, a withdrawal or a fee: no position changes
    const solOut = ev.dSol < -0.00001 ? -ev.dSol : 0, solIn = ev.dSol > 0.00001 ? ev.dSol : 0;
    let moved = 0;
    for (const [m, d] of outs) {
      const p = P_(m), frac = p.qty > 0 ? Math.min(1, -d / p.qty) : 1, c = p.cost * frac;
      p.cost -= c; p.qty = Math.max(0, p.qty + d); moved += c;
      if (!ins.length && solIn > 0) { p.realized += solIn / outs.length - c; p.sold += solIn / outs.length; } // sold for SOL
    }
    for (const [m, d] of ins) { const p = P_(m); p.qty += d; p.cost += (solOut + moved) / ins.length; if (solOut > 0) p.bought += solOut / ins.length; if (!p.first) p.first = ev.t; }
  }
  return pos;
}
const posCache = cached(8000);
app.get('/api/positions/:address', wrap(async (req, res) => {
  const owner = pk(req.params.address, 'wallet');
  res.json(await posCache(owner.toBase58(), async () => {
    const pos = costBasis(await doeHistory(owner)), out = {};
    let realized = 0;
    for (const [m, p] of Object.entries(pos)) { realized += p.realized; out[m] = { costSol: p.cost, boughtSol: p.bought, soldSol: p.sold, realizedSol: p.realized, paid: p.bought > 0 || p.cost > 0, first: p.first }; }
    return { positions: out, realizedSol: realized, solUsd: await solUsd() };
  }));
}));

// ── Funding: main wallet -> disposable wallet, a plain SOL transfer ─────
app.post('/api/fund/build', wrap(async (req, res) => {
  const from = pk(req.body?.owner, 'wallet'), to = pk(req.body?.disposable, 'disposable wallet');
  if (from.equals(to)) throw httpErr(400, 'That is the same wallet');
  const want = Math.floor(Number(req.body?.sol || 0) * 1e9);
  if (!(want >= 0) || want > 500e9) throw httpErr(400, 'Enter an amount');
  const have = await connection.getBalance(to);
  // enough for the trade, plus fees and account rent if the wallet is running low
  const lamports = want + (have - 0 < SOL_LOW ? SOL_TOPUP - Math.min(have, SOL_TOPUP) : 0);
  if (lamports <= 0) return res.json({ txs: [], sol: 0 });
  const main = await connection.getBalance(from);
  if (main < lamports + 10_000) throw httpErr(400, `Your wallet has ${(main / 1e9).toFixed(3)} SOL, and this needs ${(lamports / 1e9).toFixed(3)} SOL.`);
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports }));
  res.json({ txs: [await legacyTx(tx, from)], sol: lamports / 1e9 });
}));

// ── Trades on Pump.fun, built by PumpPortal and signed by the disposable wallet ──
async function pumpportal(body) {
  // PumpPortal checks the wallet against its own view of the chain, which can trail ours by a second
  // or two. A wallet that was loaded a moment ago can look empty to it, so a refusal is retried.
  let last = '';
  for (let i = 0; i < 5; i++) {
    if (i) await new Promise((ok) => setTimeout(ok, 1500));
    const r = await fetch(PUMPPORTAL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
    if (r.status === 200) {
      const bytes = Buffer.from(await r.arrayBuffer());
      VersionedTransaction.deserialize(bytes); // throws if what came back is not a transaction
      return bytes.toString('base64');
    }
    last = (await r.text().catch(() => '')).slice(0, 200) || String(r.statusText || r.status);
    console.error('pumpportal', r.status, last, body.action, body.mint, body.amount, 'try', i + 1);
    if (r.status !== 400) break;
  }
  if (/bad request/i.test(last)) throw httpErr(502, 'Pump.fun could not build that trade. Check the disposable wallet has enough SOL for it, then try again.');
  throw httpErr(502, `Pump.fun would not build that transaction: ${last}`);
}
// ── Swaps between SOL and whatever a coin is paired with, through Jupiter ───────────────
const JUP_API_KEY = process.env.JUP_API_KEY || '';
const JUP = JUP_API_KEY ? ['https://api.jup.ag/swap/v1'] : ['https://lite-api.jup.ag/swap/v1'];
const jupHead = () => ({ accept: 'application/json', ...(JUP_API_KEY ? { 'x-api-key': JUP_API_KEY } : {}) });
async function jupQuote(inputMint, outputMint, amount, slippageBps = 300) {
  let last;
  for (const base of JUP) {
    try {
      const q = await getJson(`${base}/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}&slippageBps=${slippageBps}&restrictIntermediateTokens=true`, 9000, { headers: jupHead() });
      if (q?.outAmount) return { base, q };
      last = new Error(q?.error || 'no route');
    } catch (e) { last = e; }
  }
  throw last || new Error('no route');
}
async function jupSwap(owner, inputMint, outputMint, amount, slippageBps) {
  const { base, q } = await jupQuote(inputMint, outputMint, amount, slippageBps);
  const r = await getJson(`${base}/swap`, 12_000, { method: 'POST', headers: { 'content-type': 'application/json', ...jupHead() },
    body: JSON.stringify({ quoteResponse: q, userPublicKey: owner.toBase58(), wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true, prioritizationFeeLamports: 300_000 }) });
  if (!r?.swapTransaction) throw new Error(r?.error || 'no swap transaction');
  VersionedTransaction.deserialize(Buffer.from(r.swapTransaction, 'base64'));
  return { tx: r.swapTransaction, out: String(q.outAmount), min: String(q.otherAmountThreshold || q.outAmount) };
}
const RAY = 'https://transaction-v1.raydium.io';
async function raySwap(owner, inputMint, outputMint, amount, slippageBps) {
  const q = await getJson(`${RAY}/compute/swap-base-in?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}&slippageBps=${slippageBps}&txVersion=V0`, 9000);
  if (!q?.success || !q.data?.outputAmount) throw new Error(q?.msg || 'no Raydium route');
  const inSol = inputMint === WSOL, outSol = outputMint === WSOL;
  const acct = async (m) => { const mint = new PublicKey(m); return getAssociatedTokenAddressSync(mint, owner, true, await tokenProgramOf(mint)).toBase58(); };
  const r = await getJson(`${RAY}/transaction/swap-base-in`, 12_000, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ computeUnitPriceMicroLamports: '300000', swapResponse: q, txVersion: 'V0', wallet: owner.toBase58(), wrapSol: inSol, unwrapSol: outSol, ...(inSol ? {} : { inputAccount: await acct(inputMint) }), ...(outSol ? {} : { outputAccount: await acct(outputMint) }) }) });
  const txs = (r?.data || []).map((d) => d.transaction).filter(Boolean);
  if (!r?.success || !txs.length) throw new Error(r?.msg || 'no Raydium transaction');
  txs.forEach((t) => VersionedTransaction.deserialize(Buffer.from(t, 'base64')));
  return { txs, out: String(q.data.outputAmount), min: String(q.data.otherAmountThreshold || q.data.outputAmount) };
}
// Jupiter first (it needs a key from a server), Raydium otherwise.
// SOL to or from a pairing token that is itself a Pump.fun coin (the site's main token is one). Aggregators do not
// route a coin that is still on its curve, so this leg is an ordinary Pump.fun buy or sell.
async function pumpLeg(owner, inputMint, outputMint, amount, slippageBps) {
  const buying = inputMint === WSOL, coin = new PublicKey(buying ? outputMint : inputMint), program = await tokenProgramOf(coin);
  const slippage = Math.max(5, Math.round(slippageBps / 100));
  if (!buying) {
    const dec = (await connection.getTokenSupply(coin)).value.decimals;
    return { txs: [await pumpportal({ publicKey: owner.toBase58(), action: 'sell', mint: coin.toBase58(), amount: Number(amount) / 10 ** dec, denominatedInSol: 'false', slippage, priorityFee: 0.0005, pool: 'auto' })], out: '0', min: '0' };
  }
  let est = null;
  try { // what the buy should return, so the next step spends that and not whatever else the wallet holds
    const st = await pumpSdk.fetchBuyState(coin, owner, program);
    if (!st.bondingCurve.complete) {
      const [global, feeConfig] = await Promise.all([pumpSdk.fetchGlobal(), pumpSdk.fetchFeeConfig()]);
      est = P.getBuyV3TokenAmountFromQuoteAmount({ global, feeConfig, mintSupply: st.bondingCurve.tokenTotalSupply, bondingCurve: st.bondingCurve, amount: new P.BN(String(amount)), curveBaseTokenBalance: st.curveBaseTokenBalance, quoteTransferFee: st.quoteTransferFee });
    }
  } catch { /* estimated from the price below */ }
  if (!est) { const c = await curveOf(coin.toBase58()).catch(() => null), px = c?.priceUsd || Number((await dexToken(coin.toBase58()))?.priceUsd) || 0;
    est = new P.BN(px ? String(Math.floor((Number(amount) / 1e9) * (await solUsd()) / px * 1e6 * 0.98)) : '0'); }
  const min = est.muln(10_000 - Math.min(slippageBps, 5000)).divn(10_000);
  const tx = await pumpportal({ publicKey: owner.toBase58(), action: 'buy', mint: coin.toBase58(), amount: Number(amount) / 1e9, denominatedInSol: 'true', slippage, priorityFee: 0.0005, pool: 'auto' });
  return { txs: [tx], out: est.toString(), min: min.toString() };
}
const isPumpCoin = async (mint) => !!(await curveOf(mint).catch(() => null));
async function swapAny(owner, inputMint, outputMint, amount, slippageBps) {
  const errs = [], other = inputMint === WSOL ? outputMint : outputMint === WSOL ? inputMint : null;
  if (other && await isPumpCoin(other)) { try { return await pumpLeg(owner, inputMint, outputMint, amount, slippageBps); } catch (e) { errs.push('pump: ' + (e?.message || e)); } }
  if (JUP_API_KEY) { try { const j = await jupSwap(owner, inputMint, outputMint, amount, slippageBps); return { txs: [j.tx], out: j.out, min: j.min }; } catch (e) { errs.push('jupiter: ' + (e?.message || e)); } }
  try { return await raySwap(owner, inputMint, outputMint, amount, slippageBps); } catch (e) { errs.push('raydium: ' + (e?.message || e)); }
  if (!JUP_API_KEY) { try { const j = await jupSwap(owner, inputMint, outputMint, amount, slippageBps); return { txs: [j.tx], out: j.out, min: j.min }; } catch (e) { errs.push('jupiter: ' + (e?.message || e)); } }
  console.error('swap', inputMint, outputMint, errs.join(' ; '));
  throw httpErr(502, 'The swap between SOL and the pairing token could not be built right now. Try again in a moment.');
}
const progCache = new Map();
async function tokenProgramOf(mint) {
  const k = mint.toBase58(); if (progCache.has(k)) return progCache.get(k);
  const acc = await connection.getAccountInfo(mint); if (!acc) throw httpErr(404, 'No coin found at that address');
  progCache.set(k, acc.owner); return acc.owner;
}
async function tokenBalance(owner, mint, program) {
  const ata = getAssociatedTokenAddressSync(mint, owner, true, program);
  const r = await connection.getTokenAccountBalance(ata).catch(() => null);
  return new P.BN(r?.value?.amount || '0');
}
async function mustSimulate(owner, ixs, what, tables) {
  const sim = await P.simulate(connection, owner, [ComputeBudgetProgram.setComputeUnitLimit({ units: 900_000 }), ...ixs], tables);
  if (sim.err) { console.error('simulate', what, JSON.stringify(sim.err), sim.logs.slice(-5).join(' | ')); const l = sim.logs.join(' ');
    if (/insufficient (lamports|funds)/i.test(l)) throw httpErr(400, 'Not enough in the disposable wallet for this.');
    if (/slippage|TooMuchSolRequired|TooLittleSolReceived|ExceededSlippage/i.test(l)) throw httpErr(400, 'The price moved more than your slippage allows. Raise the slippage or try again.');
    throw httpErr(502, `Pump.fun would not accept that ${what}. Nothing was sent.`); }
  return Math.min(1_000_000, Math.ceil((sim.units || 400_000) * 1.3) + 20_000);
}

// A coin on its curve that is paired with a token, not SOL. The Doe still pays and is paid in SOL:
// a buy swaps SOL into the pairing token and then buys; a sell sells and then swaps what it got back to SOL.
async function tokenPairTrade({ owner, mint, side, amount, pct, slippage, stage, expected }) {
  const coinProgram = await tokenProgramOf(mint);
  const st = await pumpSdk.fetchBuyState(mint, owner, coinProgram);
  const quote = st.quoteMint, qProg = st.quoteTokenProgram, bps = Math.round(slippage * 100);
  if (side === 'buy') {
    if (stage !== 2) {
      const sw = await swapAny(owner, WSOL, quote.toBase58(), Math.round(amount * 1e9), Math.min(bps, 1000));
      return { txs: sw.txs, next: { stage: 2, expected: sw.min }, step: 'Swapping SOL into the pairing token' };
    }
    const have = await tokenBalance(owner, quote, qProg), want = new P.BN(String(expected || '0'));
    const quoteAmount = want.gtn(0) && want.lt(have) ? want : have;
    if (quoteAmount.lten(0)) throw httpErr(400, 'The swap into the pairing token has not landed yet. Try again in a moment.');
    const [global, feeConfig] = await Promise.all([pumpSdk.fetchGlobal(), pumpSdk.fetchFeeConfig()]);
    const out = P.getBuyV3TokenAmountFromQuoteAmount({ global, feeConfig, mintSupply: st.bondingCurve.tokenTotalSupply, bondingCurve: st.bondingCurve, amount: quoteAmount, curveBaseTokenBalance: st.curveBaseTokenBalance, quoteTransferFee: st.quoteTransferFee });
    const ixs = await P.PUMP_SDK.buyExactQuoteInV3Instructions({ bondingCurve: st.bondingCurve, associatedUserAccountInfo: st.associatedUserAccountInfo, mint, user: owner, amount: out, quoteAmount, slippage, tokenProgram: coinProgram, quoteTokenProgram: qProg });
    const units = await mustSimulate(owner, ixs, 'buy');
    return { txs: [await P.unsigned(connection, owner, ixs, units)], step: 'Buying' };
  }
  if (stage !== 2) {
    const held = await tokenBalance(owner, mint, coinProgram), sell = held.muln(pct).divn(100);
    if (sell.lten(0)) throw httpErr(400, 'The disposable wallet holds none of this coin');
    const [global, feeConfig] = await Promise.all([pumpSdk.fetchGlobal(), pumpSdk.fetchFeeConfig()]);
    const quoteAmount = P.getSellSolAmountFromTokenAmount({ global, feeConfig, mintSupply: st.bondingCurve.tokenTotalSupply, bondingCurve: st.bondingCurve, amount: sell, quoteTransferFee: st.quoteTransferFee });
    const ixs = await P.PUMP_SDK.sellV3Instructions({ bondingCurve: st.bondingCurve, mint, user: owner, amount: sell, quoteAmount, slippage, tokenProgram: coinProgram, quoteTokenProgram: qProg });
    const units = await mustSimulate(owner, ixs, 'sale');
    return { txs: [await P.unsigned(connection, owner, ixs, units)], next: { stage: 2 }, step: 'Selling' };
  }
  const got = await tokenBalance(owner, quote, qProg);
  if (got.lten(0)) return { txs: [] };
  const sw = await swapAny(owner, quote.toBase58(), WSOL, got.toString(), Math.min(bps, 1000));
  return { txs: sw.txs, step: 'Swapping back to SOL' };
}

app.post('/api/trade/build', wrap(async (req, res) => {
  const owner = pk(req.body?.owner, 'wallet'), mint = pk(req.body?.mint, 'coin address');
  const side = req.body?.side === 'sell' ? 'sell' : 'buy';
  const slippage = Math.min(50, Math.max(1, Number(req.body?.slippage) || 25));
  let amount, denominatedInSol;
  if (side === 'buy') {
    amount = Number(req.body?.amount); denominatedInSol = 'true';
    if (!(amount > 0) || amount > 500) throw httpErr(400, 'Enter an amount in SOL');
  } else {
    const pct = Math.min(100, Math.max(1, Math.round(Number(req.body?.percent) || 0)));
    if (!pct) throw httpErr(400, 'Choose how much to sell');
    amount = `${pct}%`; denominatedInSol = 'false';
  }
  const curve = await curveOf(mint.toBase58());
  const stage = Number(req.body?.stage) || 1;
  if ((curve && !curve.complete && curve.quote !== WSOL) || stage === 2) {
    return res.json(await tokenPairTrade({ owner, mint, side, amount: Number(req.body?.amount), pct: Math.min(100, Math.max(1, Math.round(Number(req.body?.percent) || 0))), slippage, stage, expected: req.body?.expected }));
  }
  if (side === 'sell' && !curve) {
    const info = await coinInfo(mint.toBase58()).catch(() => null);
    if (!info?.isPump) { // not a Pump.fun coin: a pairing token left in the Doe. Swap it straight to SOL.
      const held = await tokenBalance(owner, mint, await tokenProgramOf(mint)), out = held.muln(parseInt(amount, 10)).divn(100);
      if (out.lten(0)) throw httpErr(400, 'The disposable wallet holds none of this');
      const sw = await swapAny(owner, mint.toBase58(), WSOL, out.toString(), Math.min(Math.round(slippage * 100), 1000));
      return res.json({ txs: sw.txs, step: 'Swapping to SOL' });
    }
  }
  const tx = await pumpportal({ publicKey: owner.toBase58(), action: side, mint: mint.toBase58(), amount, denominatedInSol, slippage, priorityFee: 0.0005, pool: 'auto' });
  res.json({ txs: [tx] });
}));

// Doe's fee, worked out from what the trade actually moved, so it is right for buys and sells alike.
const charged = new Set();
app.post('/api/fee/build', wrap(async (req, res) => {
  if (!FEE_WALLET || !FEE_BPS) return res.json({ txs: [] });
  const owner = pk(req.body?.owner, 'wallet'); const sig = String(req.body?.signature || '');
  if (!sig || charged.has(sig)) return res.json({ txs: [] });
  let tx = null;
  for (let i = 0; i < 6 && !tx; i++) {
    tx = await connection.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' }).catch(() => null);
    if (!tx) await new Promise((ok) => setTimeout(ok, 900));
  }
  if (!tx?.meta || tx.meta.err) return res.json({ txs: [] });
  const keys = tx.transaction.message.accountKeys.map((a) => (a.pubkey || a).toBase58());
  const i = keys.indexOf(owner.toBase58());
  if (i !== 0) return res.json({ txs: [] });
  const moved = Math.abs(tx.meta.postBalances[0] - tx.meta.preBalances[0] + tx.meta.fee); // SOL spent or received, network fee aside
  const fee = Math.floor(moved * FEE_BPS / 10_000);
  const bal = await connection.getBalance(owner);
  if (fee < 5_000 || bal < fee + 900_000 + 5_000) return res.json({ txs: [] });
  charged.add(sig); if (charged.size > 5000) charged.delete(charged.values().next().value);
  const t = new Transaction().add(SystemProgram.transfer({ fromPubkey: owner, toPubkey: FEE_WALLET, lamports: fee }));
  res.json({ txs: [await legacyTx(t, owner, false)], fee: fee / 1e9 });
}));

// ── Withdraw: disposable wallet -> main wallet ───────────────────────────
app.post('/api/sweep/build', wrap(async (req, res) => {
  const from = pk(req.body?.disposable, 'disposable wallet'), dest = pk(req.body?.to, 'wallet');
  const what = req.body?.what;
  if (from.equals(dest)) throw httpErr(400, 'That is the same wallet');
  if (what === 'sol') {
    // no priority fee, so the network fee is exactly 5000 lamports and the wallet can be emptied to zero
    const lamports = await connection.getBalance(from);
    const keep = Math.max(0, Math.floor(Number(req.body?.keep || 0) * 1e9));
    const send = lamports - 5000 - keep;
    if (send <= 0) throw httpErr(400, 'No SOL to withdraw');
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: from, toPubkey: dest, lamports: send }));
    return res.json({ txs: [await legacyTx(tx, from, false)] });
  }
  const accs = await tokenAccounts(from);
  const want = what === 'token' ? pk(req.body?.mint, 'coin address').toBase58() : null;
  const picked = accs.filter((a) => (want ? a.mint === want : true)).slice(0, 4);
  if (!picked.length || (want && picked.every((a) => a.raw === 0n))) throw httpErr(400, 'Nothing to withdraw');
  const tx = new Transaction();
  for (const a of picked) {
    const m = new PublicKey(a.mint);
    if (a.raw > 0n) {
      const destAta = getAssociatedTokenAddressSync(m, dest, true, a.programId);
      tx.add(createAssociatedTokenAccountIdempotentInstruction(from, destAta, dest, m, a.programId),
        createTransferCheckedInstruction(a.account, m, destAta, from, a.raw, a.decimals, [], a.programId));
    }
    tx.add(createCloseAccountInstruction(a.account, from, from, [], a.programId)); // rent comes back as SOL
  }
  res.json({ txs: [await legacyTx(tx, from)], more: !want && accs.length > picked.length });
}));

// ── Launch a Pump.fun coin from a disposable wallet ──────────────────────
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024 } });
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
// ── Create and first buy in one transaction, for a coin paired with a token ───────────────
// The two together are too large for a plain transaction. A lookup table holds the accounts that are the same
// for every launch on a pair, which brings it under the limit. One table per pair, made once by the first Doe
// that needs it, then frozen: nobody can change or close it, and every later launch on that pair reuses it.
// The creator fee a new coin carries. Pump.fun lets a coin set its own rate only when it is paired with a token (not SOL
// or USDC, where its standard schedule always applies), and only up to a ceiling it sets. Asked for 1%, capped at that ceiling.
const CREATOR_FEE_BPS = Math.max(0, Math.round(Number(process.env.CREATOR_FEE_BPS ?? 100)));
const globalCache = cached(5 * 60_000);
async function creatorFeeFor(solPair, rq) {
  if (solPair || !CREATOR_FEE_BPS || !rq || P.isSol(rq.mint) || rq.mint.equals(P.USDC_MINT)) return 0;
  const g = await globalCache('g', () => pumpSdk.fetchGlobal()).catch(() => null);
  if (!g?.creatorFeeConfigurable) return 0;
  return Math.min(CREATOR_FEE_BPS, Number(g.maxConfigurableCreatorFeeBps?.toString?.() ?? g.maxConfigurableCreatorFeeBps ?? 0));
}
async function createBuyIxs({ mint, owner, name, symbol, uri, holderReward, rq, quoteAmount, solPair }) {
  const [global, feeConfig, quoteControl] = await Promise.all([pumpSdk.fetchGlobal(), pumpSdk.fetchFeeConfig(), pumpSdk.fetchQuoteControl()]);
  const creatorFeeBps = await creatorFeeFor(solPair, rq);
  const base = { mint, name, symbol, uri, creator: owner, user: owner, mayhemMode: false, holderReward, ...(creatorFeeBps ? { creatorFeeBps: new P.BN(creatorFeeBps) } : {}) };
  if (solPair) {
    const amount = P.getBuyTokenAmountFromSolAmount({ global, feeConfig, mintSupply: null, bondingCurve: null, amount: quoteAmount, quoteMint: P.SOL_MINT });
    return P.PUMP_SDK.createV2AndBuyInstructions({ ...base, global, amount, solAmount: quoteAmount });
  }
  const amount = P.getBuyTokenAmountFromSolAmount({ global, feeConfig, mintSupply: null, bondingCurve: null, amount: quoteAmount, quoteMint: rq.mint, quoteControl, ...(creatorFeeBps ? { creatorFeeBps: new P.BN(creatorFeeBps) } : {}), ...(rq.pumpQuote ? { pumpQuote: rq.pumpQuote.curve } : {}) });
  return P.PUMP_SDK.createV2AndBuyV2Instructions({ ...base, quoteMint: rq.mint, quoteTokenProgram: rq.quoteTokenProgram, ...(rq.pumpQuote ? { pumpQuote: rq.pumpQuote.accounts } : {}), global, amount, quoteAmount, slippage: 1 });
}
const wantedCache = cached(10 * 60_000);
// The accounts that do not depend on the coin or the wallet: whatever two unrelated launches have in common.
const tableWanted = (rq, solPair) => wantedCache(solPair ? 'SOL' : rq.mint.toBase58(), async () => {
  const sets = [];
  for (const holderReward of [true, false]) for (let i = 0; i < 2; i++) {
    const ixs = await createBuyIxs({ mint: Keypair.generate().publicKey, owner: Keypair.generate().publicKey, name: 'x', symbol: 'X', uri: 'https://x.x/x.json', holderReward, rq, quoteAmount: new P.BN(1_000_000), solPair });
    const top = new Set(ixs.map((ix) => ix.programId.toBase58())); // a program a transaction calls directly cannot come from a table
    sets.push(new Set(ixs.flatMap((ix) => ix.keys.map((k) => k.pubkey.toBase58())).filter((k) => !top.has(k))));
  }
  const both = (a, b) => [...a].filter((k) => b.has(k));
  return [...new Set([...both(sets[0], sets[1]), ...both(sets[2], sets[3])])].sort().slice(0, 24);
});
async function usableTable(address, wanted) {
  if (!address) return null;
  for (let i = 0; i < 8; i++) {
    const r = await connection.getAddressLookupTable(new PublicKey(address)).catch(() => null), t = r?.value;
    if (!t) { if (i > 3) return null; await new Promise((ok) => setTimeout(ok, 500)); continue; }
    const have = new Set(t.state.addresses.map((a) => a.toBase58()));
    if (t.state.authority || !wanted.every((k) => have.has(k)) || String(t.state.deactivationSlot) !== '18446744073709551615') return null; // must be frozen, live and complete
    if ((r.context?.slot ?? Infinity) > t.state.lastExtendedSlot) return t;
    await new Promise((ok) => setTimeout(ok, 450)); // a table can be used from the slot after it was filled
  }
  return null;
}

app.post('/api/upload', upload.single('file'), wrap(async (req, res) => {
  const ext = EXT[req.file?.mimetype];
  if (!ext) throw httpErr(400, 'Use a PNG, JPG, GIF or WebP image under 4 MB');
  const name = `${crypto.randomBytes(12).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(DATA_DIR, 'media', name), req.file.buffer);
  res.json({ url: `${baseUrl(req)}/media/${name}`, id: name });
}));
app.use('/media', (_q, res, next) => { res.set('Access-Control-Allow-Origin', '*'); next(); }, express.static(path.join(DATA_DIR, 'media'), { maxAge: '365d', immutable: true }));
async function pin(blob, filename) {
  const form = new FormData(); form.append('network', 'public'); form.append('file', blob, filename);
  const r = await fetch('https://uploads.pinata.cloud/v3/files', { method: 'POST', headers: { Authorization: `Bearer ${PINATA_JWT}` }, body: form, signal: AbortSignal.timeout(30_000) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.data?.cid) throw httpErr(502, 'Could not store the coin image. Try again.');
  return `https://ipfs.io/ipfs/${j.data.cid}`;
}
const link = (v, hosts) => {
  let u = String(v || '').trim(); if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try { const url = new URL(u); if (hosts && !hosts.includes(url.hostname.replace(/^(www|mobile)\./, ''))) return null; return url.toString().replace(/\/$/, ''); } catch { return null; }
};
app.post('/api/launch/build', wrap(async (req, res) => {
  const b = req.body || {};
  const owner = pk(b.owner, 'wallet'), mint = pk(b.mint, 'coin address');
  const name = String(b.name || '').trim().slice(0, 32), symbol = String(b.symbol || '').trim().toUpperCase().slice(0, 10);
  const description = String(b.description || '').trim().slice(0, 500);
  if (!name || !symbol) throw httpErr(400, 'Give the coin a name and a ticker');
  const id = String(b.imageId || ''); const file = path.join(DATA_DIR, 'media', path.basename(id));
  if (!id || !fs.existsSync(file)) throw httpErr(400, 'Add an image for the coin');
  const twitter = link(b.twitter, ['x.com', 'twitter.com']), telegram = link(b.telegram, ['t.me', 'telegram.me']);
  if (twitter === null) throw httpErr(400, 'The X link must be an x.com link');
  if (telegram === null) throw httpErr(400, 'The Telegram link must be a t.me link');
  const website = `${baseUrl(req)}/coin/${mint.toBase58()}`; // always the coin's page here
  const devBuy = Math.max(0, Number(b.devBuy) || 0);
  if (devBuy > 85) throw httpErr(400, 'The first buy is too large');
  const quote = b.quote ? pk(b.quote, 'pairing token') : new PublicKey(DEFAULT_QUOTE || P.PUMP_MINT), solPair = P.isSol(quote), holderReward = b.holderReward !== false;
  const stage = Number(b.stage) || 1;
  let rq;
  try { rq = await pumpSdk.resolveQuoteMint(solPair ? P.SOL_MINT : quote); } catch (e) { throw httpErr(400, 'Pump.fun does not accept that token as a pair right now. Pick another.'); }
  const bal = await connection.getBalance(owner);
  const need = devBuy + (devBuy > 0 ? 0.045 : 0.035); // a token pair's first buy adds a swap and, once per pair, a small lookup table
  if (stage === 1 && !b.tableTried && bal < need * 1e9) throw httpErr(400, `The disposable wallet needs about ${need.toFixed(3)} SOL for this launch and holds ${(bal / 1e9).toFixed(3)}.`);

  // A first buy on a token pair: make sure the pair has its lookup table, swap SOL into the pairing token,
  // then create the coin and buy in one transaction.
  // A SOL pair's create and first buy fit in a plain transaction only when the name and metadata link are short.
  // When they do not, it takes the same lookup-table route as a token pair.
  let table = null, needTable = devBuy > 0 && !solPair;
  if (devBuy > 0 && solPair) {
    try { await P.unsigned(connection, owner, await createBuyIxs({ mint, owner, name, symbol, uri: `${baseUrl(req)}/meta/${mint.toBase58()}.json`, holderReward, rq, quoteAmount: new P.BN(Math.round(devBuy * 1e9)), solPair: true })); }
    catch (e) { needTable = true; }
  }
  if (needTable) {
    const qk = solPair ? 'SOL' : quote.toBase58(), wanted = await tableWanted(rq, solPair).catch((e) => { console.error('table wanted', e?.message || e); return null; });
    if (wanted) {
      db.alts ||= {};
      table = await usableTable(db.alts[qk], wanted);
      if (!table && b.table) { table = await usableTable(String(b.table), wanted); if (table) { db.alts[qk] = String(b.table); save(); } }
      if (!table && stage === 1 && !b.tableTried) {
        const lt = await P.lookupTableTx(connection, owner, wanted.map((k) => new PublicKey(k)));
        return res.json({ txs: [lt.tx], next: { table: lt.table.toBase58(), tableTried: true }, step: 'Setting up this pair so launch and first buy fit in one transaction (one time only)' });
      }
    }
  }
  if (devBuy > 0 && !solPair) {
    if (stage === 1) {
      let sw;
      try { sw = await swapAny(owner, WSOL, quote.toBase58(), Math.round(devBuy * 1e9), 300); }
      catch (e) { throw httpErr(400, 'A first buy is not available for this pair right now. Set the first buy to none, or pick another pair.'); }
      return res.json({ txs: sw.txs, next: { stage: 2, expected: sw.min }, step: 'Swapping SOL into the pairing token for your first buy' });
    }
  }

  // metadata: on IPFS when a Pinata key is set, otherwise served by this site
  const meta = { name, symbol, description, showName: true, createdOn: 'https://pump.fun', ...(twitter ? { twitter } : {}), ...(telegram ? { telegram } : {}), website };
  let image, uri;
  if (PINATA_JWT) {
    const mime = Object.keys(EXT).find((k) => EXT[k] === id.split('.').pop()) || 'image/png';
    image = await pin(new Blob([fs.readFileSync(file)], { type: mime }), id);
    uri = await pin(new Blob([JSON.stringify({ ...meta, image })], { type: 'application/json' }), 'metadata.json');
  } else {
    image = `${baseUrl(req)}/media/${path.basename(id)}`;
    uri = `${baseUrl(req)}/meta/${mint.toBase58()}.json`;
  }
  db.coins[mint.toBase58()] = { mint: mint.toBase58(), name, symbol, description, image, twitter, telegram, website, creator: owner.toBase58(), createdAt: Date.now(), live: false,
    quote: solPair ? WSOL : quote.toBase58(), holderRewards: holderReward, meta: { ...meta, image } };
  save();

  const creatorFeeBps = await creatorFeeFor(solPair, rq);
  const base = { mint, name, symbol, uri, creator: owner, user: owner, mayhemMode: false, holderReward, ...(creatorFeeBps ? { creatorFeeBps: new P.BN(creatorFeeBps) } : {}),
    ...(solPair ? {} : { quoteMint: rq.mint, quoteTokenProgram: rq.quoteTokenProgram, ...(rq.pumpQuote ? { pumpQuote: rq.pumpQuote.accounts } : {}) }) };
  // SOL pair: the coin is created and the first buy made in one transaction. Token pair: both will not fit in one,
  // so the coin is created here and the first buy follows straight after, paid with what the swap brought in.
  let ixs, then = null;
  const later = solPair ? {} : { stage: 2, expected: String(b.expected || '') }; // if create and buy cannot go together: buy straight after
  if (devBuy > 0 && solPair && !needTable) {
    ixs = await createBuyIxs({ mint, owner, name, symbol, uri, holderReward, rq, quoteAmount: new P.BN(Math.round(devBuy * 1e9)), solPair: true });
  } else if (devBuy > 0 && table) {
    // create and buy together, reading the fixed accounts from the pair's lookup table
    let quoteAmount;
    if (solPair) quoteAmount = new P.BN(Math.round(devBuy * 1e9));
    else {
      const have = await tokenBalance(owner, quote, rq.quoteTokenProgram), want = new P.BN(String(b.expected || '0'));
      quoteAmount = (want.gtn(0) && want.lt(have) ? want : have).muln(98).divn(100); // the cost cap sits just above this, inside what the wallet holds
      if (quoteAmount.lten(0)) throw httpErr(400, 'The swap for your first buy has not landed yet. Try again in a moment.');
    }
    try {
      const both = await createBuyIxs({ mint, owner, name, symbol, uri, holderReward, rq, quoteAmount, solPair });
      const probe = await P.unsignedV0(connection, owner, both, [table]);
      if (probe.size > 1232) throw new Error(`still ${probe.size} bytes`);
      const units = await mustSimulate(owner, both, 'launch', [table]);
      return res.json({ txs: [(await P.unsignedV0(connection, owner, both, [table], units)).tx], uri, then: null, atomic: true });
    } catch (e) {
      if (e?.status === 400) throw e; // not enough funds, or slippage: say so
      console.error('launch: one-transaction path failed, falling back', e?.message || e);
    }
    ixs = [await P.PUMP_SDK.createV2Instruction(base)]; then = later;
  } else {
    ixs = [await P.PUMP_SDK.createV2Instruction(base)];
    if (devBuy > 0) then = later;
  }
  let units;
  try { units = await mustSimulate(owner, ixs, 'launch'); await P.unsigned(connection, owner, ixs, units, 400_000); }
  catch (e) {
    if (e?.status) throw e;
    console.error('launch: did not fit, creating without the first buy', e?.message || e);
    ixs = [await P.PUMP_SDK.createV2Instruction(base)]; if (devBuy > 0) then = later;
    units = await mustSimulate(owner, ixs, 'launch');
  }
  res.json({ txs: [await P.unsigned(connection, owner, ixs, units, 400_000)], uri, then });
}));

app.get('/meta/:file', (req, res) => {
  const c = db.coins[String(req.params.file).replace(/\.json$/, '')];
  if (!c?.meta) return res.status(404).json({ error: 'not found' });
  res.set({ 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=60' }).json(c.meta);
});

// ── Relay a signed transaction ───────────────────────────────────────────
// Plain counts of what the site has done, kept from the day counting was added. No addresses are stored.
db.stats = { since: Date.now(), does: 0, sent: 0, trades: 0, launches: 0, ...(db.stats || {}) };
app.post('/api/stats/doe', (_q, res) => { db.stats.does++; save(); res.json({ ok: true }); });
app.get('/api/stats', (_q, res) => res.json({ ...db.stats, coins: Object.values(db.coins).filter((c) => c.live).length }));
app.post('/api/send', wrap(async (req, res) => {
  const raw = Buffer.from(String(req.body?.tx || ''), 'base64');
  if (raw.length < 64) throw httpErr(400, 'No transaction');
  let sig;
  try { sig = await connection.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 5 }); }
  catch (e) {
    const logs = (e.logs || []).join(' '), m = String(e.message || '');
    if (/slippage|TooMuchSolRequired|TooLittleSolReceived|0x1772|0x1773/i.test(logs + m)) { console.error('send: slippage', m.slice(0, 160), logs.slice(-300)); throw httpErr(400, 'The price moved more than your slippage allows before the trade landed. Raise the slippage or try again.'); }
    if (/insufficient (lamports|funds)/i.test(logs + m)) throw httpErr(400, 'Not enough SOL in the wallet for this.');
    if (/Blockhash not found|block height exceeded/i.test(m)) throw httpErr(400, 'That took too long to sign. Try again.');
    throw httpErr(400, 'The network rejected the transaction: ' + m.replace(/\s+/g, ' ').slice(0, 180));
  }
  // Wait for it to land by asking for its status, so whatever is built next sees the result.
  let conf = null;
  for (let i = 0; i < 40 && !conf; i++) {
    await new Promise((ok) => setTimeout(ok, i < 6 ? 400 : 800));
    const st = (await connection.getSignatureStatuses([sig]).catch(() => null))?.value?.[0];
    if (st && (st.err || st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) conf = { value: { err: st.err } };
  }
  if (conf?.value?.err) throw httpErr(400, 'The transaction failed on-chain. Nothing was taken beyond the network fee.');
  const mint = req.body?.kind === 'launch' && db.coins[req.body?.mint];
  if (mint && conf && !mint.delisted) { mint.live = true; mint.launchTx = sig; save(); }
  if (conf && !conf.value?.err) { db.stats.sent++; if (req.body?.kind === 'launch') db.stats.launches++; else if (req.body?.kind === 'buy' || req.body?.kind === 'sell' || req.body?.kind === 'trade') db.stats.trades++; save(); }
  res.json({ signature: sig, confirmed: !!conf });
}));

// ── Read-only checks: build a transaction and simulate it, never send ──────────────
// ---- The flywheel ---------------------------------------------------------------------------------------------------
// Part of the main token's creator fee is spent buying the busiest coins launched here, and what it buys is sent to the
// main token's larger holders. It runs from one wallet, which must be the main token's creator so the fee lands in it.
// Off unless FLYWHEEL_MINT and FLYWHEEL_SECRET are set, and it only plans (sends nothing) until FLYWHEEL_LIVE=1.
const FW = {
  mint: process.env.FLYWHEEL_MINT || '', live: process.env.FLYWHEEL_LIVE === '1',
  share: Math.min(1, Math.max(0, Number(process.env.FLYWHEEL_SHARE ?? 0.5))),       // of each fee claim, spent on buys
  everyMin: Math.max(10, Number(process.env.FLYWHEEL_EVERY_MIN) || 60),
  minSol: Math.max(0.02, Number(process.env.FLYWHEEL_MIN_SOL) || 0.1),              // smallest round worth running
  top: Math.min(8, Math.max(1, Number(process.env.FLYWHEEL_TOP) || 3)),             // coins bought each round
  minAgeMin: Math.max(0, Number(process.env.FLYWHEEL_MIN_AGE_MIN ?? 60)),           // a coin must be this old to be bought
  minHold: Math.max(1, Number(process.env.FLYWHEEL_MIN_HOLD) || 1_000_000),         // main tokens a wallet needs to receive
  maxHolders: Math.min(200, Math.max(1, Number(process.env.FLYWHEEL_MAX_HOLDERS) || 50)),
};
let fwKey = null;
try {
  const raw = (process.env.FLYWHEEL_SECRET || '').trim();
  if (raw) fwKey = Keypair.fromSecretKey(raw.startsWith('[') ? Uint8Array.from(JSON.parse(raw)) : bs58.decode(raw));
} catch { console.error('flywheel: FLYWHEEL_SECRET is not a valid key'); }
db.flywheel = { budget: 0, claimed: 0, spent: 0, rounds: [], ...(db.flywheel || {}) };
const RENT_ATA = 0.00204, LAM = 1e9;

// Wallets that hold the main token, largest first. Pools, curves and other program-owned accounts are left out.
async function fwHolders(mint, skip = []) {
  const by = new Map(); let source = 'das';
  try {
    for (let page = 1; page <= 5; page++) {
      const r = await getJson(RPC_URL, 15_000, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTokenAccounts', params: { mint, limit: 1000, page } }) });
      const list = r?.result?.token_accounts; if (!Array.isArray(list)) throw new Error('no das');
      for (const a of list) by.set(a.owner, (by.get(a.owner) || 0) + Number(a.amount || 0));
      if (list.length < 1000) break;
    }
  } catch {
    source = 'largest'; by.clear();
    const top = (await connection.getTokenLargestAccounts(new PublicKey(mint))).value;
    const infos = await connection.getMultipleParsedAccounts(top.map((t) => t.address));
    top.forEach((t, i) => { const o = infos.value[i]?.data?.parsed?.info?.owner; if (o) by.set(o, (by.get(o) || 0) + Number(t.amount)); });
  }
  const dec = (await connection.getTokenSupply(new PublicKey(mint))).value.decimals, min = FW.minHold * 10 ** dec;
  const list = [...by.entries()].filter(([o, a]) => a >= min && !skip.includes(o) && PublicKey.isOnCurve(new PublicKey(o).toBytes()))
    .sort((a, b) => b[1] - a[1]).slice(0, FW.maxHolders).map(([owner, amount]) => ({ owner, amount }));
  const total = list.reduce((n, h) => n + h.amount, 0);
  return { source, decimals: dec, seen: by.size, total, list: list.map((h) => ({ ...h, share: total ? h.amount / total : 0 })) };
}

// The coins a round buys: launched here, live, old enough, paired with SOL, ranked by the last day's volume.
async function fwPicks(mainMint) {
  const now = Date.now(), own = Object.values(db.coins).filter((c) => c.live && c.mint !== mainMint && now - c.createdAt >= FW.minAgeMin * 60_000);
  const infos = (await Promise.all(own.map((c) => coinInfo(c.mint).catch(() => null)))).filter(Boolean)
    .filter((i) => i.volume24h > 0 && (i.quote === WSOL || i.graduated));
  return infos.sort((a, b) => b.volume24h - a.volume24h).slice(0, FW.top).map((i) => ({ mint: i.mint, symbol: i.symbol, volume24h: i.volume24h, marketCap: i.marketCap }));
}

async function fwSend(b64) {
  const raw = Buffer.from(b64, 'base64'); let out;
  try { const tx = VersionedTransaction.deserialize(raw); tx.sign([fwKey]); out = tx.serialize(); }
  catch { const tx = Transaction.from(raw); tx.partialSign(fwKey); out = tx.serialize(); }
  const sig = await connection.sendRawTransaction(out, { skipPreflight: false, maxRetries: 5 });
  for (let i = 0; i < 45; i++) {
    await new Promise((ok) => setTimeout(ok, i < 6 ? 400 : 900));
    const st = (await connection.getSignatureStatuses([sig]).catch(() => null))?.value?.[0];
    if (st?.err) throw new Error('failed on-chain');
    if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) return sig;
  }
  throw new Error('not confirmed in time');
}

// Sends everything the flywheel wallet holds of one coin to the holders, in proportion to what each holds.
async function fwDistribute(mint, holders, dry) {
  const m = new PublicKey(mint), program = await tokenProgramOf(m), have = await tokenBalance(fwKey.publicKey, m, program);
  if (have.lten(0) || !holders.list.length) return null;
  const dec = (await connection.getTokenSupply(m)).value.decimals, from = getAssociatedTokenAddressSync(m, fwKey.publicKey, true, program);
  const rows = holders.list.map((h) => ({ owner: new PublicKey(h.owner), amount: BigInt(have.toString()) * BigInt(Math.round(h.share * 1e9)) / 1_000_000_000n }))
    .filter((r) => r.amount > 0n).map((r) => ({ ...r, ata: getAssociatedTokenAddressSync(m, r.owner, true, program) }));
  const exists = []; for (let i = 0; i < rows.length; i += 90) exists.push(...(await connection.getMultipleAccountsInfo(rows.slice(i, i + 90).map((r) => r.ata))).map(Boolean));
  const opened = exists.filter((x) => !x).length, out = { mint, tokens: Number(have.toString()) / 10 ** dec, recipients: rows.length, opened, sigs: [] };
  if (dry) return out;
  for (let i = 0; i < rows.length; i += 5) {
    const ixs = rows.slice(i, i + 5).flatMap((r) => [
      createAssociatedTokenAccountIdempotentInstruction(fwKey.publicKey, r.ata, r.owner, m, program),
      createTransferCheckedInstruction(from, m, r.ata, fwKey.publicKey, r.amount, dec, [], program)]);
    try { out.sigs.push(await fwSend(await P.unsigned(connection, fwKey.publicKey, ixs, 260_000, 150_000))); }
    catch (e) { out.error = String(e?.message || e).slice(0, 140); break; } // whatever is left goes out next round
  }
  return out;
}

let fwBusy = false;
async function flywheelRound({ mint = FW.mint, dry = !FW.live } = {}) {
  if (!mint) throw new Error('No main token set');
  if (!dry && !fwKey) throw new Error('No flywheel wallet set');
  if (fwBusy) throw new Error('A round is already running');
  fwBusy = true;
  const round = { at: Date.now(), dry, claimed: 0, buys: [], drops: [], note: '' };
  try {
    const wallet = fwKey?.publicKey || null;
    // 1. collect the creator fee and set this round's share of it aside
    const vault = wallet ? Number((await pumpSdk.getCreatorVaultBalanceBothPrograms(wallet)).toString()) / LAM : 0;
    if (vault >= 0.01) {
      if (!dry) {
        const ixs = await pumpSdk.collectCoinCreatorFeeInstructions(wallet, wallet);
        round.claimTx = await fwSend(await P.unsigned(connection, wallet, ixs, 300_000, 150_000));
        db.flywheel.claimed += vault; db.flywheel.budget += vault * FW.share; save();
      }
      round.claimed = vault;
    }
    const budget = dry ? db.flywheel.budget + vault * FW.share : db.flywheel.budget;
    // 2. who receives, and what gets bought
    const holders = await fwHolders(mint, wallet ? [wallet.toBase58()] : []), picks = await fwPicks(mint);
    round.holders = holders.list.length; round.budget = budget;
    const rent = holders.list.length * picks.length * RENT_ATA, buySol = budget - rent - 0.01;
    if (!holders.list.length) round.note = 'No holders above the minimum yet.';
    else if (!picks.length) round.note = 'No coin launched here qualifies yet.';
    else if (buySol < FW.minSol) round.note = `Waiting for more fees: ${budget.toFixed(3)} SOL set aside, a round needs ${(FW.minSol + rent + 0.01).toFixed(3)}.`;
    else {
      // 3. buy each pick with an equal part
      const per = Math.floor((buySol / picks.length) * 1e4) / 1e4;
      for (const pick of picks) {
        const b = { ...pick, sol: per };
        if (!dry) {
          try {
            b.tx = await fwSend(await pumpportal({ publicKey: wallet.toBase58(), action: 'buy', mint: pick.mint, amount: per, denominatedInSol: 'true', slippage: 15, priorityFee: 0.0005, pool: 'auto' }));
            db.flywheel.budget -= per; db.flywheel.spent += per; save();
          } catch (e) { b.error = String(e?.message || e).slice(0, 140); }
        }
        round.buys.push(b);
      }
    }
    // 4. send out everything the wallet holds of any coin launched here (this also finishes a round that was cut short)
    if (wallet && holders.list.length) {
      for (const c of Object.values(db.coins).filter((x) => x.live && x.mint !== mint)) {
        const d = await fwDistribute(c.mint, holders, dry).catch((e) => ({ mint: c.mint, error: String(e?.message || e).slice(0, 140) }));
        if (!d) continue;
        if (!dry && d.opened) { db.flywheel.budget = Math.max(0, db.flywheel.budget - d.opened * RENT_ATA); save(); }
        round.drops.push({ ...d, symbol: c.symbol });
      }
    }
  } catch (e) { round.note = `Stopped: ${String(e?.message || e).slice(0, 160)}`; }
  finally { fwBusy = false; }
  if (!dry && (round.claimed || round.buys.length || round.drops.length)) { db.flywheel.rounds.unshift(round); db.flywheel.rounds = db.flywheel.rounds.slice(0, 200); save(); }
  return round;
}
if (FW.mint && fwKey) {
  console.log(`flywheel: ${FW.live ? 'LIVE' : 'planning only'} · wallet ${fwKey.publicKey.toBase58()} · every ${FW.everyMin} min`);
  if (FW.live) setInterval(() => { fwLast = Date.now(); return flywheelRound().then((r) => console.log('flywheel round', JSON.stringify(r).slice(0, 600))).catch((e) => console.error('flywheel', e?.message || e)); }, FW.everyMin * 60_000);
}
const fwLive = cached(60_000), fwSlow = cached(5 * 60_000);
let fwLast = Date.now();
app.get('/api/flywheel', wrap(async (_q, res) => {
  const wallet = fwKey?.publicKey.toBase58() || null;
  const [vault, picks, holders] = await Promise.all([
    wallet ? fwLive('vault', () => pumpSdk.getCreatorVaultBalanceBothPrograms(fwKey.publicKey).then((b) => Number(b.toString()) / LAM)).catch(() => null) : null,
    fwLive('picks', async () => { // what the next round would buy, with a picture and the share each gets
      const p = await fwPicks(FW.mint);
      return p.map((x) => ({ ...x, name: db.coins[x.mint]?.name || x.symbol, image: db.coins[x.mint]?.image || '' }));
    }).catch(() => []),
    FW.mint ? fwSlow('holders', () => fwHolders(FW.mint, wallet ? [wallet] : []).then((h) => ({ count: h.list.length, seen: h.seen, top: h.list.slice(0, 6).map((x) => ({ owner: x.owner, share: x.share })) }))).catch(() => null) : null,
  ]);
  const candidates = Object.values(db.coins).filter((c) => c.live && c.mint !== FW.mint).length;
  res.json({ on: !!(FW.mint && fwKey), live: FW.live, mint: FW.mint || null, wallet, share: FW.share, everyMin: FW.everyMin, top: FW.top, minHold: FW.minHold, maxHolders: FW.maxHolders, minAgeMin: FW.minAgeMin, minSol: FW.minSol,
    waiting: vault, budget: db.flywheel.budget, claimed: db.flywheel.claimed, spent: db.flywheel.spent, picks, holders, candidates, solUsd: await solUsd().catch(() => 0),
    nextAt: FW.mint && fwKey && FW.live ? fwLast + FW.everyMin * 60_000 : null, rounds: db.flywheel.rounds.slice(0, 40) });
}));

const diag = (fn) => async (req, res) => { try { res.json(await fn(req.query)); } catch (e) { res.json({ threw: String(e?.message || e).slice(0, 600), name: e?.name }); } };
app.get('/api/diag/quotes', diag(async () => {
  const list = await pumpSdk.fetchSupportedQuoteMints();
  const by = {}; for (const q of list) by[q.source] = (by[q.source] || 0) + 1;
  return { count: list.length, by, hasPump: list.some((q) => q.mint.equals(P.PUMP_MINT)), first: list.slice(0, 12).map((q) => ({ mint: q.mint.toBase58(), source: q.source, ivq: q.initialVirtualQuoteReserves.toString() })) };
}));
app.get('/api/diag/route', diag(async (q) => {
  const hops = await pumpSdk.resolveMultiHopRoute(String(q.path).split(',').map((x) => new PublicKey(x)), q.side === 'sell' ? 'sell' : 'buy');
  const out = { hops: hops.map((h) => ({ venue: h.venue, base: h.baseMint.toBase58(), quote: h.quoteMint.toBase58() })) };
  if (q.payer && q.amount) { try { out.amountOut = (await pumpSdk.simulateMultiHopSwap({ user: new PublicKey(q.payer), hops, side: q.side === 'sell' ? 'sell' : 'buy', amountIn: new P.BN(String(q.amount)) })).toString(); } catch (e) { out.simThrew = String(e?.message || e).slice(0, 500); } }
  return out;
}));
app.get('/api/diag/create', diag(async (q) => {
  const payer = new PublicKey(q.payer), mint = Keypair.generate().publicKey, quote = q.quote ? new PublicKey(q.quote) : P.SOL_MINT;
  const r = await pumpSdk.resolveQuoteMint(quote);
  const base = { mint, name: 'Diag', symbol: 'DIAG', uri: 'https://example.com/m.json', creator: payer, user: payer, mayhemMode: false, holderReward: q.hr !== '0', ...(q.fee ? { creatorFeeBps: new P.BN(String(q.fee)) } : {}),
    ...(P.isSol(quote) ? {} : { quoteMint: r.mint, quoteTokenProgram: r.quoteTokenProgram, ...(r.pumpQuote ? { pumpQuote: r.pumpQuote.accounts } : {}) }) };
  let ixs;
  if (q.buy) {
    const [global, feeConfig, quoteControl] = await Promise.all([pumpSdk.fetchGlobal(), pumpSdk.fetchFeeConfig(), pumpSdk.fetchQuoteControl()]);
    const quoteAmount = new P.BN(String(q.buy));
    const amount = P.getBuyTokenAmountFromSolAmount({ global, feeConfig, mintSupply: null, bondingCurve: null, amount: quoteAmount, quoteMint: P.isSol(quote) ? P.SOL_MINT : r.mint, quoteControl, ...(r.pumpQuote ? { pumpQuote: r.pumpQuote.curve } : {}) });
    ixs = q.v1 ? await P.PUMP_SDK.createV2AndBuyInstructions({ ...base, global, amount, solAmount: quoteAmount }) : await P.PUMP_SDK.createV2AndBuyV2Instructions({ ...base, global, amount, quoteAmount, slippage: 10 });
  } else ixs = [await P.PUMP_SDK.createV2Instruction(base)];
  let size = null; try { size = Buffer.from(await P.unsigned(connection, payer, ixs), 'base64').length; } catch (e) { size = String(e?.message || e).slice(0, 80); }
  if (typeof size !== 'number' || size > 1232) return { size, ixs: ixs.length, accounts: ixs.map((i) => i.keys.length) };
  const sim = await P.simulate(connection, payer, [ComputeBudgetProgram.setComputeUnitLimit({ units: 600_000 }), ...ixs]);
  return { source: r.source, decimals: r.decimals, program: r.quoteTokenProgram.toBase58(), ixs: ixs.length, ...sim };
}));
app.get('/api/diag/jup', diag(async (q) => {
  const sw = await jupSwap(new PublicKey(q.payer), q.in || WSOL, q.out, String(q.amount || 10000000), 300);
  const sim = await connection.simulateTransaction(VersionedTransaction.deserialize(Buffer.from(sw.tx, 'base64')), { sigVerify: false, replaceRecentBlockhash: true });
  return { out: sw.out, min: sw.min, err: sim.value.err, logs: (sim.value.logs || []).slice(-4) };
}));
app.get('/api/diag/ray', diag(async (q) => {
  const sw = await raySwap(new PublicKey(q.payer), q.in || WSOL, q.out, String(q.amount || 10000000), 300);
  const sims = [];
  for (const t of sw.txs) { const r = await connection.simulateTransaction(VersionedTransaction.deserialize(Buffer.from(t, 'base64')), { sigVerify: false, replaceRecentBlockhash: true }); sims.push({ err: r.value.err, logs: (r.value.logs || []).slice(-3) }); }
  return { out: sw.out, min: sw.min, n: sw.txs.length, sims };
}));
app.get('/api/diag/atomic', diag(async (q) => {
  const payer = new PublicKey(q.payer), quote = new PublicKey(q.quote || P.PUMP_MINT), rq = await pumpSdk.resolveQuoteMint(quote);
  const wanted = await tableWanted(rq), table = await usableTable(q.table || (db.alts || {})[quote.toBase58()], wanted);
  const out = { wanted: wanted.length, table: !!table, saved: (db.alts || {})[quote.toBase58()] || null };
  const ixs = await createBuyIxs({ mint: Keypair.generate().publicKey, owner: payer, name: 'Diag', symbol: 'DIAG', uri: 'https://example.com/m.json', holderReward: q.hr !== '0', rq, quoteAmount: new P.BN(String(q.buy || 1000000)) });
  out.accounts = new Set(ixs.flatMap((ix) => ix.keys.map((k) => k.pubkey.toBase58()))).size;
  { const fake = new AddressLookupTableAccount({ key: Keypair.generate().publicKey, state: { addresses: wanted.map((k) => new PublicKey(k)), authority: undefined, deactivationSlot: BigInt('18446744073709551615'), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0 } }); try { out.sizeWithTable = (await P.unsignedV0(connection, payer, ixs, [fake])).size; } catch (e) { out.sizeWithTable = String(e?.message || e).slice(0, 120); } }
  if (q.mk) { const lt = await P.lookupTableTx(connection, payer, wanted.map((k) => new PublicKey(k))); out.tableTxSize = Buffer.from(lt.tx, 'base64').length; out.tableSim = await connection.simulateTransaction(Transaction.from(Buffer.from(lt.tx, 'base64'))).then((r) => ({ err: r.value.err, logs: (r.value.logs || []).slice(-3) })).catch((e) => String(e?.message || e).slice(0, 200)); }
  if (table) { out.size = (await P.unsignedV0(connection, payer, ixs, [table])).size; out.sim = await P.simulate(connection, payer, [ComputeBudgetProgram.setComputeUnitLimit({ units: 900_000 }), ...ixs], [table]); }
  return out;
}));
app.get('/api/diag/flywheel', diag(async (q) => { const mint = String(q.mint || FW.mint); return { config: { ...FW }, wallet: fwKey?.publicKey.toBase58() || null, holders: await fwHolders(mint).then((h) => ({ ...h, list: h.list.slice(0, 8), count: h.list.length })), picks: await fwPicks(mint), plan: await flywheelRound({ mint, dry: true }) }; }));
app.get('/api/diag/global', diag(async () => { const g = await pumpSdk.fetchGlobal(); const n = (v) => v?.toString?.() ?? v; return { creatorFeeConfigurable: g.creatorFeeConfigurable, maxConfigurableCreatorFeeBps: n(g.maxConfigurableCreatorFeeBps), creatorFeeBasisPoints: n(g.creatorFeeBasisPoints), feeBasisPoints: n(g.feeBasisPoints), isHolderRewardEnabled: g.isHolderRewardEnabled, asked: CREATOR_FEE_BPS }; }));
app.get('/api/diag/leg', diag(async (q) => { const owner = new PublicKey(q.payer), coin = String(q.coin || DEFAULT_QUOTE); const buy = await swapAny(owner, WSOL, coin, String(q.amount || 50000000), 1500); const tx = VersionedTransaction.deserialize(Buffer.from(buy.txs[0], 'base64')); const sim = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true }); return { out: buy.out, min: buy.min, err: sim.value.err, logs: (sim.value.logs || []).slice(-4), quotes: (await quoteList()).slice(0, 3).map((x) => ({ mint: x.mint, symbol: x.symbol, name: x.name })) }; }));
app.get('/api/diag/usage', diag(async () => {
  const start = Date.UTC(2026, 11, 4, 15, 0) / 1000; let before, all = [], done = false;
  for (let p = 0; p < 8 && !done; p++) {
    const page = await connection.getSignaturesForAddress(FEE_WALLET, { limit: 1000, ...(before ? { before } : {}) });
    if (!page.length) break;
    for (const x of page) { if ((x.blockTime || 0) < start) { done = true; break; } all.push(x); }
    before = page[page.length - 1].signature;
  }
  const ok = all.filter((x) => !x.err), payers = new Map(); let read = 0, viaPump = 0;
  for (let i = 0; i < Math.min(ok.length, 300); i += 20) {
    const txs = await connection.getParsedTransactions(ok.slice(i, i + 20).map((x) => x.signature), { maxSupportedTransactionVersion: 0 }).catch(() => []);
    for (const t of txs) { if (!t) continue; read++; const keys = t.transaction.message.accountKeys.map((k) => k.pubkey.toBase58()); payers.set(keys[0], (payers.get(keys[0]) || 0) + 1); if (keys.some((k) => k === PUMP_PROGRAM.toBase58() || k.startsWith('pAMM'))) viaPump++; }
  }
  const days = {}; for (const x of ok) { const d = new Date(x.blockTime * 1000).toISOString().slice(0, 10); days[d] = (days[d] || 0) + 1; }
  return { feeWallet: FEE_WALLET.toBase58(), sinceUtc: '2026-12-04 15:00', feePayingTx: ok.length, failed: all.length - ok.length, byDay: days, sampled: read, uniqueWalletsInSample: payers.size, pumpTxInSample: viaPump, counters: db.stats, coinsListed: Object.values(db.coins).filter((c) => c.live).length, coinsEver: Object.keys(db.coins).length };
}));
app.get('/api/diag/portal', diag(async (q) => {
  const r = await fetch(PUMPPORTAL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ publicKey: q.payer, action: q.side || 'buy', mint: q.mint, amount: q.side === 'sell' ? '100%' : Number(q.sol || 0.01), denominatedInSol: q.side === 'sell' ? 'false' : 'true', slippage: 25, priorityFee: 0.0005, pool: q.pool || 'auto' }) });
  if (r.status !== 200) return { status: r.status, body: (await r.text()).slice(0, 200) };
  const tx = VersionedTransaction.deserialize(Buffer.from(await r.arrayBuffer()));
  const sim = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
  return { status: 200, err: sim.value.err, logs: (sim.value.logs || []).slice(-10) };
}));

// ── The site itself ──────────────────────────────────────────────────────
const dist = path.join(__dirname, '..', 'dist');
app.use(express.static(dist, { index: false, maxAge: '1h' }));
app.use((req, res, next) => (req.method === 'GET' && !req.path.startsWith('/api/') ? res.sendFile(path.join(dist, 'index.html')) : next()));
app.use((_q, res) => res.status(404).json({ error: 'Not found' }));
app.listen(PORT, () => console.log(`doe on :${PORT} · fee ${FEE_WALLET ? FEE_BPS / 100 + '% to ' + FEE_WALLET.toBase58() : 'off'} · metadata on ${PINATA_JWT ? 'IPFS' : 'this site'}`));
