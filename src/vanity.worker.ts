// Searches for a coin address that ends in a chosen word. Runs off the main thread, in this browser:
// the key it finds never leaves the device. Each try is a fresh key, so finding one is luck and takes a while.
import { ed25519 } from '@noble/curves/ed25519.js';
import bs58 from 'bs58';

self.onmessage = (e: MessageEvent<{ suffix: string }>) => {
  const { suffix } = e.data;
  const seed = crypto.getRandomValues(new Uint8Array(32)), view = new DataView(seed.buffer);
  let tried = 0;
  const run = () => {
    for (let i = 0; i < 400; i++) {
      // step part of the random seed along; the rest stays unknown to anyone else
      view.setUint32(0, (view.getUint32(0) + 1) >>> 0);
      if (view.getUint32(0) === 0) view.setUint32(4, (view.getUint32(4) + 1) >>> 0);
      if (bs58.encode(ed25519.getPublicKey(seed)).endsWith(suffix)) { (self as any).postMessage({ seed: seed.slice(), tried: tried + i + 1 }); return; }
    }
    tried += 400; (self as any).postMessage({ tried });
    setTimeout(run, 0);
  };
  run();
};
