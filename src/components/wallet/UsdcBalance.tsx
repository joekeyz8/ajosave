"use client";

import Link from "next/link";
import { useUsdcBalance } from "@/hooks/useUsdcBalance";
import styles from "./UsdcBalance.module.css";

interface Props {
  publicKey: string;
  /** Balance (USDC) below which the "Add funds" CTA is shown. */
  lowBalanceThreshold?: number;
}

const networkLabel =
  process.env.NEXT_PUBLIC_STELLAR_NETWORK === "mainnet" ? "Mainnet" : "Testnet";

/**
 * USDC balance for a Stellar account, with manual refresh, a low-balance
 * "Add funds" CTA, and a warning when the account has no USDC trustline.
 */
export function UsdcBalance({ publicKey, lowBalanceThreshold = 10 }: Props) {
  const { balance, hasTrustline, loading, error, refresh } = useUsdcBalance(publicKey);

  const amount = balance === null ? null : Number(balance);
  const isLow = amount !== null && amount < lowBalanceThreshold;

  return (
    <div className={styles.container}>
      <div className={styles.row}>
        <span className={styles.label}>USDC balance ({networkLabel})</span>
        {error ? (
          <span className={styles.error} role="alert">
            {error}
          </span>
        ) : amount === null ? (
          <span className={styles.muted}>{loading ? "Loading…" : "—"}</span>
        ) : (
          <strong className={styles.amount}>{amount.toFixed(2)} USDC</strong>
        )}
        <button
          type="button"
          className="btn btn--secondary btn--sm"
          onClick={refresh}
          disabled={loading}
          aria-label="Refresh USDC balance"
        >
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {isLow && (
        <div className={styles.lowBalance} role="status">
          <span>Your balance is below {lowBalanceThreshold} USDC.</span>
          <Link href="/circles" className="btn btn--primary btn--sm">
            Add funds
          </Link>
        </div>
      )}

      {hasTrustline === false && (
        <div role="alert" className={styles.trustline}>
          ⚠️ <strong>Missing USDC Trustline:</strong> This Stellar account does not have a USDC trustline. Payouts will fail. Please add a USDC trustline via your wallet.
        </div>
      )}
    </div>
  );
}
