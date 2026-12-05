# Doe's own curve

Coins launched on Doe can sit on Doe's own bonding curve instead of Pump.fun.
The curve is a contract in NanoBend, the contract language of
[Kindelia](https://github.com/kindelia/kindelia), running on Solana through
the Kindelia port (`kindelia_solana.so`; source in the `solana/` folder of the
Kindelia fork).

- `doe_curve.nb`: the curve contract. Pump.fun's shape (30 SOL and
  1,073,000,000 tokens virtual, 793,100,000 for sale), buys and sells with a
  least-you-accept, and Doe's fee paid by the contract to `FEE_WALLET`.
- Each coin gets its own Token-2022 mint (6 decimals; name, ticker and
  metadata link on the mint). Only that coin's curve can mint or burn it.
- `kindelia_solana.so`: the program, built with `cargo build-sbf --features
  custom-heap`.

Until `KINDELIA_PROGRAM_ID` and `CURVE_ENTRY` are set, Doe keeps launching on
Pump.fun as before. Once both are set, the launch page, the coin pages of
curve coins and the front-page feed use the curve.

## Switching it on

Devnet first: it costs nothing and shows the whole flow.

1. **Deploy the program** (Solana CLI):

   ```sh
   solana config set --url devnet            # later: mainnet-beta
   solana-keygen new -o kindelia-program.json   # its address is the program ID
   solana program deploy kindelia/kindelia_solana.so --program-id kindelia-program.json
   ```

   On mainnet this holds about 2.7 SOL of rent (it comes back if the program
   is ever closed). Keep the upgrade authority (your CLI wallet) safe, or make
   the program immutable once you are happy: `solana program set-upgrade-authority
   <PROGRAM_ID> --final`.

2. **Set up the curve** (makes the program's Book and keeps the curve in it;
   about 0.03 SOL):

   ```sh
   RPC_URL=<your RPC> KINDELIA_PROGRAM_ID=<PROGRAM_ID> node scripts/kindelia-setup.mjs ~/.config/solana/id.json
   ```

   It prints `CURVE_ENTRY`.

3. **On Render**, set `KINDELIA_PROGRAM_ID` and `CURVE_ENTRY` (and make sure
   `RPC_URL` points at the same network), then redeploy.

## Costs and limits

- A launch with a first buy uses about 1.03 M compute units, a buy or a sell
  about 830 k (Solana allows 1.4 M). The transaction's network fee stays
  around 0.00005 SOL at Doe's priority fee.
- A launch takes two signatures from the Doe (the launch is written into its
  upload buffer, then run) and needs about 0.02 SOL beyond the first buy:
  the curve contract, the mint and the token account.
- When a curve sells out, trading on it closes. Moving a coin to a pool is
  not built yet.
- The program and the curve are new and unaudited. Start with small amounts.

## Checking it

```sh
npm i --no-save litesvm@1 @solana/kit && node scripts/curve-e2e.mjs
```

Runs setup, a launch with a first buy, a buy, a sell, a slippage refusal and
a second wallet's buy, with Doe's own server code, on a local Solana VM.
