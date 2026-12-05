// Doe's curve end to end, on LiteSVM: the server's own builders (server/curve.js) and the setup script, against
// the real program (kindelia/kindelia_solana.so) with Token-2022. Nothing touches a real network.
//
//   npm i --no-save litesvm@1 @solana/kit && node scripts/curve-e2e.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Keypair, PublicKey, VersionedTransaction } from '@solana/web3.js';

const svmMod = await import('litesvm'), kit = await import('@solana/kit');
const { LiteSVM, FailedTransactionMetadata } = svmMod;
const programKp = Keypair.generate();
process.env.KINDELIA_PROGRAM_ID = programKp.publicKey.toBase58();
process.env.CURVE_ENTRY = '3'; // the first file kept in a fresh Book
const K = await import('../server/curve.js');
const { setup } = await import('./kindelia-setup.mjs');

const svm = new LiteSVM().withSigverify(false);
svm.addProgram(kit.address(programKp.publicKey.toBase58()), fs.readFileSync(new URL('../kindelia/kindelia_solana.so', import.meta.url)));
const decode = kit.getTransactionDecoder();
const addr = (p) => kit.address(p.toBase58());

// A Connection, as much of it as Doe's builders use.
const connection = {
  async getAccountInfo(p) {
    const a = svm.getAccount(addr(p));
    return a.exists ? { data: Buffer.from(a.data), lamports: Number(a.lamports), owner: new PublicKey(a.programAddress) } : null;
  },
  async getBalance(p) { return Number(svm.getBalance(addr(p)) ?? 0); },
  async getLatestBlockhash() { return { blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0 }; },
  async simulateTransaction(tx) {
    const r = svm.simulateTransaction(decode.decode(tx.serialize()));
    const meta = r instanceof FailedTransactionMetadata ? r.meta() : r.meta();
    return { value: { err: r instanceof FailedTransactionMetadata ? String(r.err()) : null, logs: meta.logs(), unitsConsumed: Number(meta.computeUnitsConsumed()) } };
  },
};
const send = async (t) => {
  const r = svm.sendTransaction(decode.decode(t.serialize()));

  if (r instanceof FailedTransactionMetadata) throw new Error(r.meta().logs().filter((l) => /kindelia|failed/.test(l)).join('\n') || r.toString());
  return Number(r.computeUnitsConsumed());
};
/** Signs an unsigned transaction from the server with the Doe, as the browser does, and sends it. */
const signSend = (b64, kp) => { const t = VersionedTransaction.deserialize(Buffer.from(b64, 'base64')); t.sign([kp]); return send(t); };
const tokens = async (owner, mint) => Number(await K.held(connection, owner, new PublicKey(mint))) / 1e6;

const admin = Keypair.generate(), doe = Keypair.generate(), fee = Keypair.generate();
for (const k of [admin, doe, fee]) svm.airdrop(addr(k.publicKey), kit.lamports(20_000_000_000n));

const entry = await setup(connection, admin, send, () => {});
assert.equal(entry, 3);
console.log('setup: the Book made, the curve kept at @3');

// Launch with a 1 SOL first buy: write, then run.
const coin = K.newCoin(doe.publicKey);
const writes = await K.launchWrite(connection, { owner: doe.publicKey, coin, feeWallet: fee.publicKey, bps: 20,
  name: 'Jane Doe', symbol: 'JANE', uri: 'https://johndoe.fun/meta/' + coin.mint + '.json', devLamports: 1_000_000_000n, minOut: 30_000_000n });
for (const w of writes) await signSend(w, doe);
const cuLaunch = await signSend(await K.launchRun(connection, { owner: doe.publicKey, coin, feeWallet: fee.publicKey }), doe);
assert.equal(await tokens(doe.publicKey, coin.mint), 34_545_906);
let c = await K.readCurve(connection, coin.addr);
assert.equal(c.sold, 34_545_906n);
assert.equal(c.feeWallet, fee.publicKey.toBase58());
console.log(`launch: ${coin.mint}, first buy 34,545,906 JANE, ${cuLaunch} CU`);

// Buy 2 SOL, with the quote the server gives.
const q = K.quoteBuy(c, 2_000_000_000n);
const cuBuy = await signSend(await K.buyTx(connection, { owner: doe.publicKey, coin, lamports: 2_000_000_000n, minOut: q.out * 75n / 100n }), doe);
assert.equal(await tokens(doe.publicKey, coin.mint), 34_545_906 + Number(q.out));
console.log(`buy: 2 SOL → ${q.out} JANE as quoted, ${cuBuy} CU`);

// Sell 10M, with the quote; check the SOL that comes back.
c = await K.readCurve(connection, coin.addr);
const s = K.quoteSell(c, 10_000_000n), before = await connection.getBalance(doe.publicKey);
const sellTx = await K.sellTx(connection, { owner: doe.publicKey, coin, tokens: 10_000_000n, minPay: s.pay * 75n / 100n });
const cuSell = await signSend(sellTx, doe);
const after = await connection.getBalance(doe.publicKey);
const netFee = VersionedTransaction.deserialize(Buffer.from(sellTx, 'base64')); // the network fee: 5000 + priority
assert.ok(Math.abs(after - before - Number(s.pay)) < 200_000, `paid ${after - before}, quoted ${s.pay}`);
console.log(`sell: 10M JANE → ${s.pay} lamports as quoted, ${cuSell} CU`);

// Slippage: a buy that wants more than the curve gives is refused before it is signed.
await assert.rejects(K.buyTx(connection, { owner: doe.publicKey, coin, lamports: 100_000_000n, minOut: 10n ** 12n }), /slippage|curve refused/);
console.log('slippage: refused at build time, nothing signed');

// Another Doe buys; the fee wallet has 0.2% of every trade.
const other = Keypair.generate(); svm.airdrop(addr(other.publicKey), kit.lamports(5_000_000_000n));
await signSend(await K.buyTx(connection, { owner: other.publicKey, coin, lamports: 500_000_000n, minOut: 1n }), other);
assert.ok(await tokens(other.publicKey, coin.mint) > 0);
const feeGot = (await connection.getBalance(fee.publicKey)) - 20_000_000_000;
console.log(`fees: ${feeGot} lamports to the fee wallet`);
assert.ok(feeGot > 0.002 * (1 + 2 + 0.5) * 1e9 * 0.99);
void netFee;
console.log('\nall good');
