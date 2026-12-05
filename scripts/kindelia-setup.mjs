// One-time setup of Doe's curve, after the Kindelia program is deployed:
//   1. makes the program's Book (if it is not made yet)
//   2. keeps kindelia/doe_curve.nb in the Book
//   3. prints the CURVE_ENTRY to set on Render (with KINDELIA_PROGRAM_ID)
//
//   RPC_URL=https://... KINDELIA_PROGRAM_ID=<program> node scripts/kindelia-setup.mjs ~/.config/solana/id.json
//
// The keypair pays about 0.03 SOL of rent for the Book and the curve's file. It needs no other role.
import fs from 'node:fs';
import { Connection, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, ComputeBudgetProgram } from '@solana/web3.js';
import * as K from '../server/curve.js';

const SYSTEM = new PublicKey('11111111111111111111111111111111');
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };

export async function setup(connection, payer, send, log = console.log) {
  const P = K.PROGRAM_ID;
  if (!P) throw new Error('Set KINDELIA_PROGRAM_ID');
  const ix = (data, extra = []) => new TransactionInstruction({ programId: P, data, keys: [
    { pubkey: payer.publicKey, isSigner: true, isWritable: true }, { pubkey: K.bookPda(), isSigner: false, isWritable: true },
    { pubkey: SYSTEM, isSigner: false, isWritable: false }, ...extra] });
  const tx = async (ixs) => {
    const { blockhash } = await connection.getLatestBlockhash('confirmed');
    const msg = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: blockhash, instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ComputeBudgetProgram.requestHeapFrame({ bytes: 256 * 1024 }), ...ixs] }).compileToLegacyMessage();
    const t = new VersionedTransaction(msg); t.sign([payer]);
    return send(t);
  };
  let book = await connection.getAccountInfo(K.bookPda());
  if (!book) { log('Making the Book'); await tx([ix(Buffer.from([0]))]); book = await connection.getAccountInfo(K.bookPda()); }
  const next = Number(book.data.readBigUInt64LE(1)), files = book.data.readUInt32LE(9);
  const text = Buffer.from(K.curveSource(), 'utf8');
  const buffer = { pubkey: K.bufferPda(payer.publicKey), isSigner: false, isWritable: true };
  log(`Uploading the curve (${text.length} bytes)`);
  if (await connection.getAccountInfo(buffer.pubkey)) await tx([ix(Buffer.from([6]), [buffer])]);
  for (let off = 0; off < text.length; off += 800) await tx([ix(Buffer.concat([Buffer.from([2]), u32(off), text.subarray(off, off + 800)]), [buffer])]);
  log('Keeping it in the Book');
  await tx([ix(Buffer.from([4]), [buffer, { pubkey: K.filePda(files), isSigner: false, isWritable: true }])]);
  return next;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const keyfile = process.argv[2];
  if (!keyfile || !process.env.RPC_URL) { console.error('RPC_URL=... KINDELIA_PROGRAM_ID=... node scripts/kindelia-setup.mjs <keypair.json>'); process.exit(2); }
  const payer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(keyfile, 'utf8'))));
  const connection = new Connection(process.env.RPC_URL, 'confirmed');
  const send = async (t) => {
    const sig = await connection.sendRawTransaction(t.serialize());
    const r = await connection.confirmTransaction(sig, 'confirmed');
    if (r.value.err) throw new Error(`${sig} failed: ${JSON.stringify(r.value.err)}`);
    return sig;
  };
  const entry = await setup(connection, payer, send);
  console.log(`\nDone. On Render, set:\n  KINDELIA_PROGRAM_ID=${K.PROGRAM_ID.toBase58()}\n  CURVE_ENTRY=${entry}`);
}
