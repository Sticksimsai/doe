// Doe's own bonding curve, on Kindelia's NanoBend VM on Solana (github.com/Sticksimsai/kindelia, solana/).
// Each coin is a curve contract (kindelia/doe_curve.nb) with its own Token-2022 mint, which only that contract
// can mint or burn. Buys and sells are NanoBend bodies the disposable wallet signs; Doe's fee is paid by the
// contract itself. Off until KINDELIA_PROGRAM_ID and CURVE_ENTRY are set.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } from '@solana/web3.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let PROGRAM = null;
try { if (process.env.KINDELIA_PROGRAM_ID) PROGRAM = new PublicKey(process.env.KINDELIA_PROGRAM_ID); } catch { console.error('KINDELIA_PROGRAM_ID is not a valid address'); }
export const CURVE_ENTRY = process.env.CURVE_ENTRY ? Number(process.env.CURVE_ENTRY) : null; // the curve file's first Book entry
export const ENABLED = !!PROGRAM && Number.isInteger(CURVE_ENTRY);
export const PROGRAM_ID = PROGRAM;
const INIT = () => CURVE_ENTRY + 14, MAIN = () => CURVE_ENTRY + 27; // init and main, by their place in doe_curve.nb

export const TOKEN_2022 = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
export const ATA_PROGRAM = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const SYSTEM = new PublicKey('11111111111111111111111111111111');
export const DECIMALS = 6;
export const SUPPLY = 1_000_000_000; // the market cap is priced on this, as on Pump.fun
const WORK = 1n << 22n;

// ── Addresses ─────────────────────────────────────────────────────────
const sha3 = (b) => crypto.createHash('sha3-256').update(b).digest();
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt.asUintN(64, BigInt(n))); return b; };
const pda = (...seeds) => PublicKey.findProgramAddressSync(seeds, PROGRAM)[0];
export const bookPda = () => pda(Buffer.from('book'));
export const filePda = (n) => pda(Buffer.from('file'), u32(n));
export const contractPda = (addr) => pda(Buffer.from('contract'), addr);
export const mintPda = (addr) => pda(Buffer.from('mint'), addr);
export const bufferPda = (owner) => pda(Buffer.from('buffer'), owner.toBuffer());
export const ata = (owner, mint) => PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_2022.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];
/** A contract's Kindelia address: SHA3-256(maker | salt). */
export const contractAddress = (maker, salt) => sha3(Buffer.concat([maker.toBuffer(), u64(salt)]));

// ── NanoBend text ─────────────────────────────────────────────────────
const words = (h) => [0, 8, 16, 24].map((i) => h.readBigUInt64LE(i));
const hashText = (h) => `(${words(h).join(', ')})`;
const dataText = (ns) => ns.reduceRight((rest, n) => `+(${n}, ${rest})`, '-$');
const HEAD = 'main : S & @0 & U64 & U64 & @1 → (S & @1) | (@2 & S) = λ! λ{\n';
const oneAction = (actn) => `S = ⊤ | ⊤;\n${HEAD}  -: λ$ λ-x. +(${actn}, +$);\n  +: λ$ λ-x. -(-$, -$);\n};\n`;
function packStr(out, s) {
  const b = Buffer.from(s, 'utf8'); out.push(BigInt(b.length));
  for (let i = 0; i < b.length; i += 8) { const c = Buffer.alloc(8); b.copy(c, 0, i, i + 8); out.push(c.readBigUInt64LE(0)); }
}
/** Make the curve, have it create its token, and (if `dev` > 0) buy `dev` lamports of it, all in one transaction. */
function launchBody({ salt, addr, feeWallet, bps, name, symbol, uri, dev, minOut }) {
  const meta = [BigInt(DECIMALS)]; packStr(meta, name); packStr(meta, symbol); packStr(meta, uri);
  const cfg = [...words(feeWallet.toBuffer()), BigInt(bps)];
  const buy = dev > 0n ? `+(++-(${hashText(addr)}, ${dev}, ${dataText([0n, minOut])}), +++$)` : '-(-$, -$)';
  return `S = ⊤ | ⊤ | ⊤ | ⊤;\n${HEAD}  -: λ$ λ-x. +(+-(${MAIN()}, ${INIT()}, ${salt}, ${dataText(cfg)}), +-$);\n`
    + `  +: λ{\n    -: λ$ λ-x. +(++-(${hashText(addr)}, 0, ${dataText(meta)}), ++-$);\n`
    + `    +: λ{ -: λ$ λ-x. ${buy}; +: λ$ λ-x. -(-$, -$); };\n  };\n};\n`;
}

// ── Instructions ─────────────────────────────────────────────────────
const metaW = (pubkey) => ({ pubkey, isSigner: false, isWritable: true });
const metaR = (pubkey) => ({ pubkey, isSigner: false, isWritable: false });
function ix(payer, data, extra = []) {
  return new TransactionInstruction({ programId: PROGRAM, data, keys: [
    { pubkey: payer, isSigner: true, isWritable: true }, metaW(bookPda()), metaR(SYSTEM), ...extra] });
}
const runIx = (payer, body, extra) => ix(payer, Buffer.concat([Buffer.from([1]), u64(WORK), Buffer.from(body, 'utf8')]), extra);
const writeIx = (payer, off, bytes) => ix(payer, Buffer.concat([Buffer.from([2]), u32(off), bytes]), [metaW(bufferPda(payer))]);
const runBufferIx = (payer, extra) => ix(payer, Buffer.concat([Buffer.from([3]), u64(WORK)]), [metaW(bufferPda(payer)), ...extra]);
const closeBufferIx = (payer) => ix(payer, Buffer.from([6]), [metaW(bufferPda(payer))]);

// ── Reading ──────────────────────────────────────────────────────────
/** A stored NanoBend value: '$', a BigInt, [a, b] for a pair, { s: 0|1, v } for a sign. */
export function decodeValue(b) {
  let at = 0;
  const read = () => {
    const tag = b[at++];
    if (tag === 0) return '$';
    if (tag === 1) { const n = b.readBigUInt64LE(at); at += 8; return n; }
    if (tag === 2) { const x = read(); return [x, read()]; }
    if (tag === 3 || tag === 4) return { s: tag - 3, v: read() };
    throw new Error('bad value');
  };
  return read();
}
let bookCache = { at: 0, v: null };
async function book(connection) {
  if (bookCache.v && Date.now() - bookCache.at < 60_000) return bookCache.v;
  const a = await connection.getAccountInfo(bookPda());
  if (!a) throw Object.assign(new Error('The Kindelia program is not set up yet'), { status: 503 });
  const d = a.data, files = d.readUInt32LE(9), firsts = [];
  for (let i = 0; i < files; i++) firsts.push(Number(d.readBigUInt64LE(13 + 8 * i)));
  bookCache = { at: Date.now(), v: { next: Number(d.readBigUInt64LE(1)), firsts } };
  return bookCache.v;
}
async function curveFile(connection) {
  const { firsts } = await book(connection);
  let f = -1; for (let i = 0; i < firsts.length; i++) if (firsts[i] <= CURVE_ENTRY) f = i;
  if (f < 0) throw Object.assign(new Error('The curve is not deployed yet'), { status: 503 });
  return filePda(f);
}

/** A curve's state: virtual reserves, sold, cap, fee; and the SOL it holds. */
export async function readCurve(connection, addrHex) {
  const addr = Buffer.from(addrHex, 'hex');
  const acc = await connection.getAccountInfo(contractPda(addr));
  if (!acc || acc.data[0] !== 3) return null;
  const coin = acc.data.readBigUInt64LE(41), stat = decodeValue(acc.data.subarray(49));
  // Ready is the second of S's constructors: +-cur. Other states only last inside a transaction.
  let cur = null, fresh = false;
  if (stat.s === 0) fresh = true; else if (stat.v.s === 0) cur = stat.v.v;
  if (!cur) return { fresh, coin };
  const [vS, [vT, [k, [sold, [cap, [[w0, [w1, [w2, w3]]], bps]]]]]] = cur;
  const fee = Buffer.concat([w0, w1, w2, w3].map(u64));
  return { vS, vT, k, sold, cap, bps, feeWallet: new PublicKey(fee).toBase58(), coin, complete: sold >= cap,
    priceSol: (Number(vS) * 1000 / 1e9) / Number(vT), progress: Math.min(1, Number(sold) / Number(cap)), realSol: Number(coin) / 1e9 };
}
const cdiv = (a, b) => (a + b - 1n) / b;
/** Whole tokens a buy of `lamports` gets, as the contract works it out. */
export function quoteBuy(c, lamports) {
  const fee = lamports * c.bps / 10000n, ns = c.vS + (lamports - fee) / 1000n, out = c.vT - cdiv(c.k, ns);
  return { out, fee, over: c.sold + out > c.cap };
}
/** Lamports a sale of `tokens` whole tokens pays, after the fee. */
export function quoteSell(c, tokens) {
  const lam = (c.vS - cdiv(c.k, c.vT + tokens)) * 1000n, fee = lam * c.bps / 10000n;
  return { pay: lam - fee, fee };
}

// ── Building ─────────────────────────────────────────────────────────
const why = (logs) => {
  const l = (logs || []).map((x) => x.match(/kindelia: (.*)/)?.[1]).filter(Boolean).find((x) => !/^(ok|stat|retr|inst|defn)/.test(x));
  if (!l) return null;
  if (/no arm/.test(l)) return 'The curve refused the trade: the price moved past your slippage, or the curve is full.';
  if (/less than|too little|insufficient/i.test(l)) return 'Not enough SOL in the wallet for this.';
  if (/too few tokens/.test(l)) return 'The wallet does not hold that many tokens.';
  return l;
};
async function simulate(connection, payer, ixs) {
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToLegacyMessage();
  const r = await connection.simulateTransaction(new VersionedTransaction(msg), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
  return r.value;
}
const budget = (units) => [ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.requestHeapFrame({ bytes: 256 * 1024 })];
/**
 * An unsigned transaction for `make(extra)`: simulated until the program names no missing account
 * (each "missing account X" is added and tried again), then sized to the compute it used.
 */
async function build(connection, payer, make, extra = [], micro = 50_000) {
  let sim;
  for (let i = 0; i < 16; i++) {
    sim = await simulate(connection, payer, [...budget(1_400_000), make(extra)]);
    const m = (sim.logs || []).join('\n').match(/missing account ([1-9A-HJ-NP-Za-km-z]{32,44})/);
    if (!sim.err || !m) break;
    extra = [...extra, metaW(new PublicKey(m[1]))];
  }
  if (sim.err) throw Object.assign(new Error(why(sim.logs) || 'The transaction would fail. Try again.'), { status: 400, logs: sim.logs });
  const units = Math.min(1_400_000, Math.ceil((sim.unitsConsumed || 1_000_000) * 1.15) + 20_000);
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash,
    instructions: [...budget(units), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: micro }), make(extra)] }).compileToLegacyMessage();
  return Buffer.from(new VersionedTransaction(msg).serialize()).toString('base64');
}
async function unsigned(connection, payer, ixs) {
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }), ...ixs] }).compileToLegacyMessage();
  return Buffer.from(new VersionedTransaction(msg).serialize()).toString('base64');
}
const known = async (connection, owner, addr, feeWallet) => {
  const mint = mintPda(addr);
  return [metaW(await curveFile(connection)), metaW(contractPda(addr)), metaW(mint), metaW(ata(owner, mint)),
    metaR(TOKEN_2022), metaR(ATA_PROGRAM), metaW(new PublicKey(feeWallet))];
};

/** A new coin's addresses, from the Doe that launches it and a salt. */
export function newCoin(owner) {
  const salt = BigInt('0x' + crypto.randomBytes(7).toString('hex'));
  const addr = contractAddress(owner, salt);
  return { salt: salt.toString(), addr: addr.toString('hex'), mint: mintPda(addr).toBase58(), contract: contractPda(addr).toBase58() };
}

/** Launch, step 1: the body goes into the Doe's upload buffer (it is too big for one instruction). */
export async function launchWrite(connection, { owner, coin, feeWallet, bps, name, symbol, uri, devLamports, minOut }) {
  const addr = Buffer.from(coin.addr, 'hex');
  const body = Buffer.from(launchBody({ salt: BigInt(coin.salt), addr, feeWallet, bps: BigInt(bps), name, symbol, uri, dev: BigInt(devLamports), minOut: BigInt(minOut) }), 'utf8');
  const had = await connection.getAccountInfo(bufferPda(owner));
  const txs = [];
  for (let off = 0, first = true; off < body.length; off += 800, first = false) {
    const w = writeIx(owner, off, body.subarray(off, off + 800));
    txs.push(await unsigned(connection, owner, first && had ? [closeBufferIx(owner), w] : [w]));
  }
  return txs;
}
/** Launch, step 2: run what the buffer holds. */
export async function launchRun(connection, { owner, coin, feeWallet }) {
  const addr = Buffer.from(coin.addr, 'hex');
  const extra = await known(connection, owner, addr, feeWallet);
  return build(connection, owner, (x) => runBufferIx(owner, x), extra);
}
export async function buyTx(connection, { owner, coin, lamports, minOut }) {
  const addr = Buffer.from(coin.addr, 'hex'), c = await readCurve(connection, coin.addr);
  if (!c?.vS) throw Object.assign(new Error('This curve is not open'), { status: 400 });
  const body = oneAction(`++-(${hashText(addr)}, ${lamports}, ${dataText([0n, minOut])})`);
  return build(connection, owner, (x) => runIx(owner, body, x), await known(connection, owner, addr, c.feeWallet));
}
export async function sellTx(connection, { owner, coin, tokens, minPay }) {
  const addr = Buffer.from(coin.addr, 'hex'), c = await readCurve(connection, coin.addr);
  if (!c?.vS) throw Object.assign(new Error('This curve is not open'), { status: 400 });
  const body = oneAction(`++-(${hashText(addr)}, 0, ${dataText([1n, tokens, minPay])})`);
  return build(connection, owner, (x) => runIx(owner, body, x), await known(connection, owner, addr, c.feeWallet));
}
/** The raw token amount a wallet holds of a curve coin. */
export async function held(connection, owner, mint) {
  const a = await connection.getAccountInfo(ata(owner, new PublicKey(mint)));
  return a ? a.data.readBigUInt64LE(64) : 0n;
}
/** Whether a transaction went through this program (its fee was paid inside the curve). */
export const ranHere = (keys) => !!PROGRAM && keys.includes(PROGRAM.toBase58());

/** The curve's source, without comments: what is kept on chain. */
export function curveSource() {
  const text = fs.readFileSync(path.join(__dirname, '..', 'kindelia', 'doe_curve.nb'), 'utf8');
  return text.split('\n').map((l) => l.replace(/\/\/.*$/, '')).join(' ').split(/\s+/).filter(Boolean).join(' ');
}
