// Pump.fun's own SDK, for what PumpPortal does not cover: holder-rewards coins and coins paired with something other than SOL.
import { createRequire } from 'module';
import { PublicKey, Transaction, ComputeBudgetProgram, VersionedTransaction, TransactionMessage } from '@solana/web3.js';
const require = createRequire(import.meta.url);
const sdk = require('@pump-fun/pump-sdk');
export const BN = require('bn.js');
export const { OnlinePumpSdk, PUMP_SDK, getBuyTokenAmountFromSolAmount, getBuyV3TokenAmountFromQuoteAmount, getSellSolAmountFromTokenAmount } = sdk;
export const SOL_MINT = new PublicKey('So11111111111111111111111111111111111111112');
export const PUMP_MINT = new PublicKey('pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn');
export const USDC_MINT = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
export const isSol = (m) => !m || m.equals(SOL_MINT) || m.equals(PublicKey.default);

/** Run instructions against the chain without sending them. Signatures are not checked. */
export async function simulate(connection, payer, ixs) {
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: ixs }).compileToLegacyMessage();
  const r = await connection.simulateTransaction(new VersionedTransaction(msg), { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
  return { err: r.value.err, units: r.value.unitsConsumed, logs: (r.value.logs || []).slice(-14) };
}
export async function unsigned(connection, payer, ixs, units = 500_000, micro = 200_000) {
  const { blockhash } = await connection.getLatestBlockhash('confirmed');
  const tx = new Transaction().add(ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: micro }), ...ixs);
  tx.feePayer = payer; tx.recentBlockhash = blockhash;
  return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
}
