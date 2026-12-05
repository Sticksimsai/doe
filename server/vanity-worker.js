// Searches for addresses that end in a chosen word, off the main thread, and posts each one it finds.
// Asked for a number at a time so it sits idle once the shelf is full.
import { parentPort } from 'node:worker_threads';
import crypto from 'node:crypto';
import bs58 from 'bs58';

parentPort.on('message', ({ suffix, want }) => {
  let found = 0, tried = 0;
  const run = () => {
    for (let i = 0; i < 2000 && found < want; i++) {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
      const pub = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
      tried++;
      if (bs58.encode(pub).endsWith(suffix)) { found++; parentPort.postMessage({ seed: privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32), address: bs58.encode(pub), tried }); }
    }
    if (found < want) setImmediate(run); else parentPort.postMessage({ done: true, tried });
  };
  run();
});
