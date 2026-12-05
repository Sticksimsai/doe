import { Link } from 'react-router-dom';
import { useConfig } from '../main';
import { Cipher } from '../ui';

const S: [string, string][] = [['what', 'What Doe is'], ['buy', 'Buying and selling'], ['launch', 'Launching'], ['curve', 'The Doe curve'], ['keys', 'Keys and backups'], ['fees', 'Fees'], ['privacy', 'Privacy, plainly'], ['limits', 'Limits']];

export default function Docs() {
  const cfg = useConfig();
  const fee = cfg ? (cfg.feeBps / 100).toFixed(1) : '0.2';
  const curve = cfg?.engine === 'curve';
  return (
    <div className="wrap page">
      <div className="page-head"><div><span className="label">The manual</span><h1><Cipher text="How it works" once /></h1><p>Everything Doe does, in plain words, including what it cannot do.</p></div></div>
      <div className="docs">
        <aside>{S.map(([id, t]) => <a key={id} href={`#${id}`}>{t}</a>)}</aside>
        <div>
          <section id="what">
            <h2>What Doe is</h2>
            <p>Doe is a way to launch and trade {curve ? 'coins on its own bonding curve' : 'Pump.fun coins'} without your main wallet ever touching one. It works like a disposable card: you load a throwaway wallet with SOL, and the throwaway does the spending.</p>
            <p>We call each throwaway wallet a Doe. It is made in your browser, it signs its own trades, and it holds the coins it buys. When you are done you withdraw and bin it.</p>
          </section>
          <section id="buy">
            <h2>Buying and selling</h2>
            <ul>
              <li><b>Find a coin.</b> Paste its address{curve ? '' : ' or its pump.fun link'}, or pick one from the list on the <Link to="/">front page</Link>.</li>
              <li><b>Buy.</b> Enter an amount in SOL. If the Doe is short, your main wallet is asked to send the difference as a plain SOL transfer. Then the Doe buys on {curve ? 'the curve' : 'Pump.fun'} by itself, with nothing more to approve.</li>
              <li><b>Sell.</b> Choose a share of what the Doe holds. The Doe sells and keeps the SOL until you withdraw it.</li>
              <li><b>Withdraw.</b> On <Link to="/wallets">My Does</Link>, send SOL or coins to your main wallet, or everything at once. Withdrawing everything also closes the Doe's empty accounts and returns that SOL.</li>
            </ul>
            {!curve && <p>Coins that have graduated from the Pump.fun curve are traded on the pool they moved to.</p>}
          </section>
          <section id="launch">
            <h2>Launching</h2>
            <p>The <Link to="/launch">launch page</Link> creates {curve ? 'a real Solana token on the Doe curve' : 'a real Pump.fun coin'}. The Doe is the creator on record, and it can make the first buy in the same transaction as the launch.</p>
            <ul>
              <li><b>Cost.</b> The Doe needs a little SOL for {curve ? 'the curve contract, the token and network fees' : 'Pump.fun\'s creation cost and network fees'}, plus whatever first buy you choose.</li>
              {!curve && <li><b>Creator fees.</b> Pump.fun pays creator fees to the wallet that launched the coin. That is the Doe, so keep its backup for as long as the coin matters to you.</li>}
              <li><b>Links.</b> The X, Telegram and website links you enter are written into the coin's metadata at launch. Add them then, because most trading terminals read a new coin once.</li>
            </ul>
          </section>
          <section id="curve">
            <h2>The Doe curve</h2>
            <p>Coins launched here sit on Doe's own bonding curve: a contract written in NanoBend, the typed contract language of Kindelia, running on Solana. Each coin has its own curve contract and its own Token-2022 mint, with the name, ticker and image link on the mint itself.</p>
            <ul>
              <li><b>The numbers.</b> The same shape as Pump.fun's curve: 30 SOL and 1,073,000,000 tokens to start, virtually, and 793,100,000 for sale. The price rises as tokens sell and falls as they are sold back.</li>
              <li><b>Who can mint.</b> Only the coin's own curve contract, and only what a buyer pays for. Nobody, Doe included, can mint more or take what the curve holds.</li>
              <li><b>Slippage.</b> Each trade names the least it will accept. If the curve would give less, the trade does not happen and nothing moves.</li>
              <li><b>When the curve is sold out.</b> Trading on the curve closes. Moving the coin to a pool is not built yet.</li>
              <li><b>Unaudited.</b> The curve contract and the program it runs on are new and have not been audited. Trade small.</li>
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
              {curve ? <li><b>Doe.</b> {fee}% of each trade, taken by the curve contract inside the trade. There is no other trading fee.</li> : <>
              <li><b>Doe.</b> {fee}% of each trade, sent from the disposable wallet after the trade lands. If that payment fails, your trade still stands.</li>
              <li><b>Pump.fun.</b> Its usual trading fee applies, as it would on pump.fun itself.</li>
              <li><b>Transaction builder.</b> Trades are built through PumpPortal, which takes its own small fee inside the trade.</li></>}
              <li><b>Network.</b> Solana's network fee, and a small one-off deposit the first time a wallet holds a new coin. That deposit comes back when the account is closed.</li>
            </ul>
          </section>
          <section id="privacy">
            <h2>Privacy, plainly</h2>
            <p>Doe keeps your main wallet away from coins. That is a safety benefit: a bad coin, a malicious approval or a fake site can only reach what is in the Doe.</p>
            <p>It also means the coin's history shows the Doe's address, not yours. But the SOL you send to a Doe is an ordinary public transfer. Anyone who looks up the Doe can see which wallet loaded it, and where its withdrawals go. Doe does not make you anonymous and should not be used as if it does.</p>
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
