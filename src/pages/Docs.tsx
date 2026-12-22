import { Link } from 'react-router-dom';
import { useConfig } from '../main';
import { Cipher } from '../ui';

const S: [string, string][] = [['what', 'What Doe is'], ['buy', 'Buying and selling'], ['launch', 'Launching'], ['keys', 'Keys and backups'], ['fees', 'Fees'], ['privacy', 'Privacy, plainly'], ['zec', 'Pairing with Zcash'], ['limits', 'Limits']];

export default function Docs() {
  const cfg = useConfig();
  const fee = cfg ? (cfg.feeBps / 100).toFixed(1) : '0.2';
  return (
    <div className="wrap page">
      <div className="page-head"><div><span className="label">The manual</span><h1><Cipher text="How it works" once /></h1><p>Everything Doe does, in plain words, including what it cannot do.</p></div></div>
      <div className="docs">
        <aside>{S.map(([id, t]) => <a key={id} href={`#${id}`}>{t}</a>)}</aside>
        <div>
          <section id="what">
            <h2>What Doe is</h2>
            <p>Doe is a way to launch and trade Pump.fun coins without your main wallet ever touching one. It works like a disposable card: you load a throwaway wallet with SOL, and the throwaway does the spending.</p>
            <p>We call each throwaway wallet a Doe. It is made in your browser, it signs its own trades, and it holds the coins it buys. When you are done you withdraw and bin it.</p>
          </section>
          <section id="buy">
            <h2>Buying and selling</h2>
            <ul>
              <li><b>Find a coin.</b> Paste its address or its pump.fun link, or pick one from the list on the <Link to="/">front page</Link>.</li>
              <li><b>Buy.</b> Enter an amount in SOL. If the Doe is short, your main wallet is asked to send the difference as a plain SOL transfer. Then the Doe buys on Pump.fun by itself, with nothing more to approve.</li>
              <li><b>Sell.</b> Choose a share of what the Doe holds. The Doe sells and keeps the SOL until you withdraw it.</li>
              <li><b>Withdraw.</b> On <Link to="/wallets">My Does</Link>, send SOL or coins to your main wallet, or everything at once. Withdrawing everything also closes the Doe's empty accounts and returns that SOL.</li>
            </ul>
            <p>Coins that have graduated from the Pump.fun curve are traded on the pool they moved to.</p>
          </section>
          <section id="launch">
            <h2>Launching</h2>
            <p>The <Link to="/launch">launch page</Link> creates a real Pump.fun coin. The Doe is the creator on record, and it can make the first buy in the same transaction as the launch.</p>
            <ul>
              <li><b>Cost.</b> The Doe needs a little SOL for Pump.fun's creation cost and network fees, plus whatever first buy you choose.</li>
              <li><b>Creator fees.</b> Pump.fun pays creator fees to the wallet that launched the coin. That is the Doe, so keep its backup for as long as the coin matters to you.</li>
              <li><b>Links.</b> The X, Telegram and website links you enter are written into the coin's metadata at launch. Add them then, because most trading terminals read a new coin once.</li>
            </ul>
          </section>
          <section id="keys">
            <h2>Keys and backups</h2>
            <ul>
              <li><b>Where the key lives.</b> In this browser, and nowhere else. Doe's server builds unsigned transactions and relays signed ones. It never sees a Doe's key.</li>
              <li><b>Backup is required.</b> Before a Doe can be used you download a backup file. Without it, clearing your browser data or changing device loses whatever the Doe holds.</li>
              <li><b>Restoring.</b> On <Link to="/wallets">My Does</Link>, restore from the backup file or paste the private key. The file also imports into Phantom or Solflare.</li>
              <li><b>Binning.</b> Removing a Doe deletes its key from this browser. Withdraw first.</li>
            </ul>
          </section>
          <section id="fees">
            <h2>Fees</h2>
            <ul>
              <li><b>Doe.</b> {fee}% of each trade, sent from the disposable wallet after the trade lands. If that payment fails, your trade still stands.</li>
              <li><b>Pump.fun.</b> Its usual trading fee applies, as it would on pump.fun itself.</li>
              <li><b>Transaction builder.</b> Trades are built through PumpPortal, which takes its own small fee inside the trade.</li>
              <li><b>Network.</b> Solana's network fee, and a small one-off deposit the first time a wallet holds a new coin. That deposit comes back when the account is closed.</li>
            </ul>
          </section>
          <section id="privacy">
            <h2>Privacy, plainly</h2>
            <p>Doe keeps your main wallet away from coins. That is a safety benefit: a bad coin, a malicious approval or a fake site can only reach what is in the Doe.</p>
            <p>It also means the coin's history shows the Doe's address, not yours. But the SOL you send to a Doe is an ordinary public transfer. Anyone who looks up the Doe can see which wallet loaded it, and where its withdrawals go. Doe does not make you anonymous and should not be used as if it does.</p>
          </section>
          <section id="zec">
            <h2>Pairing with Zcash</h2>
            <p>A coin on Pump.fun trades against one other token, its pair. On the launch form you can pick ZEC. The ZEC used here is Zcash bridged to Solana, one of the tokens Pump.fun lists for pairing.</p>
            <ul>
              <li>The coin is priced in ZEC and its curve holds ZEC. People buying on Doe still pay in SOL; it is swapped into ZEC on the way in and back on the way out.</li>
              <li>With holder rewards on, holders are paid in ZEC. With them off, the creator fee builds up in ZEC for the wallet that launched the coin.</li>
              <li>On Solana this ZEC is an ordinary public token. The launch, every trade and every payout can be seen by anyone, exactly as with a SOL pair.</li>
              <li>ZEC becomes private only on Zcash itself, in a shielded address, where amounts and addresses are encrypted. To get there you bridge the ZEC out of Solana and shield it in a Zcash wallet. The bridge out is public. What happens after shielding is not.</li>
            </ul>
            <p>Doe does not bridge or shield anything for you, does not hide who launched or traded, and is not a mixer. Pairing with ZEC decides what the coin pays in. What you do with that ZEC afterwards is your own step, on Zcash.</p>
          </section>
          <section id="limits">
            <h2>Limits</h2>
            <ul>
              <li>If this device or browser is compromised, what is inside a Doe can be taken. Keep small amounts in it.</li>
              <li>Prices shown are estimates. New coins move fast and a trade can fail if the price moves too far before it lands. Nothing is lost beyond the network fee when that happens.</li>
              <li>Most new coins go to zero. Doe protects your wallet, not your trade.</li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
