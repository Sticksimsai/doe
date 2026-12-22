// The public build log shown at /log. Newest first. Add an entry at the top whenever something ships, breaks or gets fixed.
// kind: 'fix' a bug that was live and is now fixed · 'ship' something new · 'open' not done, or built but not proven with real money.
export type LogEntry = { at: string; kind: 'fix' | 'ship' | 'open'; title: string; body: string };

export const LOG: LogEntry[] = [
  { at: '2026-12-22 23:20', kind: 'open', title: 'Pair a coin with Zcash', body: 'ZEC bridged to Solana is one of the tokens Pump.fun lists for pairing. It now has its own button on the launch form and a section on the home page that says what it does: rewards or fees arrive in ZEC, and everything on Solana stays public. Shielding is something you do yourself on Zcash. A real launch on a ZEC pair has not been seen yet.' },
  { at: '2026-12-05 16:55', kind: 'open', title: 'Coins pair with $DOE by default', body: 'New launches are paired with the main token unless you pick another. Because $DOE is itself a Pump.fun coin, the step that turns SOL into it now goes through Pump.fun. Creating a coin on this pair checks out in simulation. A real launch and a real trade on it have not been seen yet.' },
  { at: '2026-12-05 15:50', kind: 'ship', title: 'First coin with a doe address', body: 'Anonymous Inu launched with an address ending in doe. That is the first real one, so the feature is proven.' },
  { at: '2026-12-05 14:20', kind: 'ship', title: 'Community suggestions', body: 'A box on this page where anyone can add an idea and vote others up. The most wanted sit at the top. Plain text, three a day.' },
  { at: '2026-12-05 14:10', kind: 'ship', title: 'This page', body: 'The bugs and fixes were already going out as posts. Now they are on the site too, in one place, including what is not done.' },
  { at: '2026-12-05 12:19', kind: 'fix', title: 'Launch form named the wrong wallet', body: 'With holder rewards off, the form said the creator fee goes to the Doe even when you were launching from your own wallet. It now names the right one and says the fee has to be collected.' },
  { at: '2026-12-05 12:12', kind: 'ship', title: 'Doe picker in the site\'s own style', body: 'Choosing a Doe on the coin and launch pages used the browser\'s dropdown, which opened in the system\'s look. Replaced with one list that matches the rest of the site and flags any Doe that is not backed up.' },
  { at: '2026-12-05 12:05', kind: 'ship', title: 'Flywheel dashboard', body: 'A page for the flywheel: what the next round would buy, who receives, and a record of every round with its transactions.' },
  { at: '2026-12-05 11:58', kind: 'ship', title: '1% creator fee on token pairs', body: 'New coins paired with a token carry a 1% creator fee, the most Pump.fun allows. With holder rewards on, it goes to holders. Coins paired with SOL stay on Pump.fun\'s standard rate, which is their rule.' },
  { at: '2026-12-05 11:51', kind: 'open', title: 'Flywheel: built, switched off', body: 'Half the main token\'s creator fee buys the busiest coins launched here and sends them to the main token\'s holders. Planning a round works on live data. Collecting, buying and sending have not been run with real money.' },
  { at: '2026-12-05 11:18', kind: 'ship', title: 'Ten doe addresses kept ready', body: 'Finding an address that ends in doe takes about 195,000 tries. The site now keeps ten ready and refills as they are used, so a launch does not wait.' },
  { at: '2026-12-05 11:13', kind: 'ship', title: 'Coin addresses end in doe', body: 'Coins launched here get an address ending in doe, the way Pump.fun\'s own end in pump. If none is ready and the search times out, the launch goes ahead with a normal address.' },
  { at: '2026-12-05 10:58', kind: 'ship', title: 'Each Doe drawn as an ID', body: 'My Does showed a bank card. It now shows a case-file ID: the censored figure, the wallet, when it was made, what it holds.' },
  { at: '2026-12-05 10:07', kind: 'fix', title: 'Graduation bar read 46% at 17%', body: 'The bar counted tokens sold. The first tokens on a curve are the cheapest, so that number ran far ahead of the money. It now shows what has been raised against what the curve needs, with the amounts.' },
  { at: '2026-12-05 07:56', kind: 'fix', title: 'Launch with a first buy said "Something went wrong"', body: 'On a SOL pair, creating the coin and buying in one transaction came out too large to send. It now uses a lookup table to fit, and falls back to create-then-buy if it still does not.' },
  { at: '2026-12-05 07:50', kind: 'fix', title: 'Coins not paired with SOL were valued wrongly', body: 'A Doe holding a coin paired with another token showed the wrong SOL value. Values now come from the dollar price.' },
  { at: '2026-12-05 07:47', kind: 'ship', title: 'Launch from a Doe or your own wallet', body: 'A switch on the launch page. Also: coins launched here show first on the home page, and there is a page for all tokens.' },
  { at: '2026-12-05 07:40', kind: 'ship', title: 'Live positions on My Does', body: 'Every coin a Doe holds with what was paid, what it is worth and the profit or loss, and buttons to sell 25%, 50% or all.' },
  { at: '2026-12-05 06:18', kind: 'open', title: 'Launch and first buy in one transaction', body: 'Built for token pairs and SOL pairs. The size and the simulation check out. A real launch on this path has not been seen to land yet.' },
  { at: '2026-12-04 21:18', kind: 'ship', title: 'Holder rewards and pairing', body: 'Launches default to holder rewards on and a $PUMP pair, with any token Pump.fun lists as an option. The website link is locked to the coin\'s own page.' },
  { at: '2026-12-04 21:03', kind: 'fix', title: '"The price moved too far"', body: 'Trades on fast coins failed at the default tolerance. There is now a slippage choice on the trade panel, 25% unless you change it.' },
  { at: '2026-12-04 21:00', kind: 'fix', title: 'Trades failed right after loading a Doe', body: 'The trade was built a fraction of a second after the load was sent, before it had landed, and Pump.fun refused it. The site now waits for the load to confirm.' },
  { at: '2026-12-04 20:39', kind: 'ship', title: 'Own charts', body: 'The embedded third-party chart is gone. Charts are drawn here, from the first trade, with six timeframes.' },
  { at: '2026-12-04 20:33', kind: 'fix', title: 'Fine print section was blank', body: 'The cards in "The fine print" stayed invisible after scrolling into view.' },
  { at: '2026-12-04 15:06', kind: 'ship', title: 'First version', body: 'Make a disposable wallet in the browser, load it, trade and launch Pump.fun coins from it, sweep it back.' },
];

// What is not built or not proven. Kept here so the list is public and comes off only when it is true.
export const TODO: { title: string; state: string }[] = [
  { title: 'Withdraw a Doe to any address', state: 'not started' },
  { title: 'Load a Doe without connecting, as a first option', state: 'not started' },
  { title: 'Private funding', state: 'not started' },
  { title: 'Trading token-paired coins', state: 'built, not tested with real money' },
  { title: 'Selling from the My Does list', state: 'built, not tested with real money' },
];
