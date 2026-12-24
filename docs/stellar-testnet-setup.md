# Stellar Testnet Setup Guide for QA Testers

This guide walks QA testers through setting up a Stellar **testnet** environment so you can test contribution and payout flows in the app. No prior blockchain or developer experience is required.

> **Important:** Testnet is a practice network. Testnet XLM and USDC have **no real value** and cannot be exchanged for real money. Never use real funds or a mainnet wallet for testing.

---

## What You'll Need

- A computer with Chrome, Firefox, or Brave
- About 15 minutes
- Access to the app's test environment (ask your team lead for the URL)

---

## Step 1: Install the Freighter Wallet Extension

Freighter is a browser wallet for Stellar. We'll use it to hold your testnet account.

1. Open the [Freighter website](https://www.freighter.app/) in Chrome, Firefox, or Brave.
2. Click **Install** and follow the link to your browser's extension store.
3. Click **Add to Browser** and confirm the installation.
4. Pin the Freighter extension to your toolbar so it's easy to find.

**Screenshot:** _[Screenshot: Freighter install page with the "Add to Browser" button highlighted]_

---

## Step 2: Create a New Freighter Wallet

1. Click the Freighter icon in your browser toolbar.
2. Click **Create a new wallet**.
3. Create a password and store it somewhere safe. This password only unlocks the extension on your computer.
4. Freighter will show you a **12-word recovery phrase**. Write it down and keep it private. **Never share this phrase with anyone** — not even a teammate.
5. Confirm the recovery phrase when prompted.
6. Your wallet is now created. You'll see an account address starting with `G...`.

> **Tip:** You can create a separate wallet just for QA testing so your test account stays separate from anything else.

**Screenshot:** _[Screenshot: Freighter "Create a new wallet" screen]_
**Screenshot:** _[Screenshot: Freighter recovery phrase screen with the words blurred/redacted]_

---

## Step 3: Switch Freighter to Testnet

By default, Freighter may be set to the public (mainnet) network. Switch it to testnet:

1. Open Freighter.
2. Click the **network selector** at the top of the wallet (it usually shows "Mainnet" or "Public").
3. Select **Testnet**.
4. Confirm the network indicator now shows **Testnet**.

**Screenshot:** _[Screenshot: Freighter network dropdown with "Testnet" selected]_

> **Note:** If you don't see a network selector, make sure Freighter is up to date. You can also enable testnet in Freighter's settings.

---

## Step 4: Fund Your Testnet Account

A new testnet account starts with **zero balance**. You need testnet XLM (for transaction fees) and testnet USDC (for contribution and payout flows).

### Option A: Use the in-app "Fund Testnet" button (recommended)

When the app is running against testnet, it includes a **FundTestnetButton** that funds your account automatically.

1. Open the app in your browser (make sure it's the test environment URL).
2. Connect your Freighter wallet (see [Step 6](#step-6-connect-your-wallet-to-the-app)).
3. Look for the **Fund Testnet** button on the dashboard or wallet page.
4. Click **Fund Testnet**. The app will request testnet XLM and USDC for your account.
5. Wait a few seconds. Your Freighter balance should update to show testnet XLM and USDC.

**How it works (for reference):** The button calls the app's `/api/stellar/faucet` endpoint, which funds your account with testnet XLM and USDC. This endpoint is only available when the app is configured with `NEXT_PUBLIC_STELLAR_NETWORK=testnet`. If the button is missing or returns an error, confirm with your team lead that the test environment is configured for testnet.

**Screenshot:** _[Screenshot: App dashboard with the "Fund Testnet" button highlighted]_
**Screenshot:** _[Screenshot: Freighter showing the funded testnet XLM and USDC balances]_

### Option B: Fund manually with Friendbot (fallback)

If the in-app button isn't available, you can fund testnet XLM manually:

1. Copy your wallet address from Freighter (it starts with `G...`).
2. Open the [Stellar Friendbot](https://friendbot.stellar.org/) page.
3. Paste your address and click **Get test lumens**.
4. Wait a few seconds and refresh Freighter — you should see testnet XLM.

> **Note:** Friendbot only gives testnet XLM, not USDC. To get testnet USDC, use the in-app **Fund Testnet** button (Option A) or ask your team lead for the testnet USDC issuer details.

**Screenshot:** _[Screenshot: Friendbot page with an address pasted in]_

---

## Step 5: Get Testnet USDC

Testnet USDC is needed to test contribution and payout flows.

- **Preferred:** Use the in-app **Fund Testnet** button (Step 4, Option A). It funds both XLM and USDC in one click.
- **If you already have XLM but no USDC:** Ask your team lead for the testnet USDC issuer address and trustline instructions, or use the app's faucet again.

Once funded, open Freighter and confirm you see a **USDC** balance alongside your XLM balance.

**Screenshot:** _[Screenshot: Freighter asset list showing testnet XLM and USDC]_

---

## Step 6: Connect Your Wallet to the App

1. Open the app's test environment URL in your browser.
2. Click **Connect Wallet** (usually in the top-right corner).
3. Freighter will pop up asking for permission to connect. Review the request and click **Approve**.
4. Your wallet address should now appear in the app header.
5. Confirm the app shows your testnet balances.

**Screenshot:** _[Screenshot: App "Connect Wallet" button]_
**Screenshot:** _[Screenshot: Freighter connection approval popup]_
**Screenshot:** _[Screenshot: App header showing the connected wallet address]_

---

## Step 7: Test Contribution and Payout Flows

You're now ready to test:

1. **Contribution flow:** Follow the app's contribution steps. Approve the transaction in Freighter when prompted. Confirm the transaction appears in your Freighter activity and the app updates.
2. **Payout flow:** Trigger a payout (or ask your team lead how payouts are initiated in the test environment). Approve the transaction in Freighter and confirm the USDC balance changes.

> **Tip:** Keep a note of your starting balances so you can verify changes after each test.

**Screenshot:** _[Screenshot: Freighter transaction approval popup during a contribution]_
**Screenshot:** _[Screenshot: App confirmation screen after a successful contribution]_

---

## Troubleshooting

| Problem | What to try |
| --- | --- |
| **Freighter doesn't appear in my toolbar** | Click the puzzle-piece icon in your browser toolbar and pin Freighter. |
| **The "Fund Testnet" button is missing** | Confirm with your team lead that the test environment has `NEXT_PUBLIC_STELLAR_NETWORK=testnet` set. Try refreshing the page. |
| **"Fund Testnet" returns an error** | Wait a minute and try again. If it still fails, use Friendbot for XLM (Step 4, Option B) and ask your team lead about USDC. |
| **My balance is still zero after funding** | Refresh Freighter (close and reopen the extension). Make sure Freighter is set to **Testnet**, not Mainnet. |
| **The app says "wrong network"** | Switch Freighter to **Testnet** (Step 3) and reconnect. |
| **I don't see USDC in Freighter** | USDC requires a trustline. Use the in-app **Fund Testnet** button, or ask your team lead for the testnet USDC issuer and trustline steps. |
| **Transaction fails with "insufficient balance"** | You may be low on testnet XLM (needed for fees). Fund again with the **Fund Testnet** button or Friendbot. |
| **I lost my recovery phrase** | Create a new Freighter wallet (Step 2) and fund it again. Testnet accounts have no real value, so nothing is lost. |
| **The app won't connect to my wallet** | Make sure Freighter is unlocked, set to Testnet, and that you approved the connection request. Try refreshing the app. |

---

## Review Checklist

- [ ] Guide covers: creating a Freighter wallet, funding on testnet, getting testnet USDC, connecting to the app
- [ ] Screenshots included for each step
- [ ] `FundTestnetButton` in the UI is documented
- [ ] Guide reviewed by a non-developer QA tester

**Reviewer sign-off:** _[Name of non-developer QA tester]_ — _[Date reviewed]_

---

## Quick Reference

| Item | Value |
| --- | --- |
| Wallet extension | [Freighter](https://www.freighter.app/) |
| Network | Testnet |
| In-app funding | **Fund Testnet** button → `/api/stellar/faucet` |
| Manual XLM funding | [Stellar Friendbot](https://friendbot.stellar.org/) |
| Required app config | `NEXT_PUBLIC_STELLAR_NETWORK=testnet` |
| Assets needed | Testnet XLM (fees) + Testnet USDC (flows) |