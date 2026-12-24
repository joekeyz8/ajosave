"use client";

import { useEffect, useState } from "react";
import type { PayoutHistoryRow } from "@/server/services/payout.service";
import { formatDate } from "@/lib/date-formatting";
import { getStellarTxExplorerUrl } from "@/lib/stellar";
import { useLocale } from "next-intl";
import { useDisplayCurrency } from "@/hooks/useDisplayCurrency";
import styles from "./PayoutHistory.module.css";

interface Props {
  circleId: string;
  initialPayouts?: PayoutHistoryRow[];
}

export function PayoutHistory({ circleId, initialPayouts }: Props) {
  const locale = useLocale();
  const { formatUsdc, settlementToken } = useDisplayCurrency();
  const [payouts, setPayouts] = useState<PayoutHistoryRow[] | null>(initialPayouts ?? null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialPayouts) return;
    fetch(`/api/circles/${circleId}/payouts`)
      .then((r) => r.json())
      .then((json) => {
        if (json.success) setPayouts(json.data);
        else setError(json.error);
      })
      .catch(() => setError("Failed to load payout history."));
  }, [circleId, initialPayouts]);

  if (error) return <p className={styles.error}>{error}</p>;

  if (!payouts) {
    return (
      <div className={styles.skeletonWrap}>
        {[1, 2, 3].map((i) => (
          <div key={i} className={`${styles.skeletonRow} skeleton`} />
        ))}
      </div>
    );
  }

  if (payouts.length === 0) {
    return (
      <div className={styles.empty}>
        <span className={styles.emptyIcon} aria-hidden="true">📭</span>
        <p>No payouts have been made yet.</p>
        <p className={styles.emptyHint}>Payouts appear here once each cycle completes.</p>
      </div>
    );
  }

  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Cycle</th>
            <th>Recipient</th>
            <th>Amount ({settlementToken})</th>
            <th>Date</th>
            <th>Tx Hash</th>
          </tr>
        </thead>
        <tbody>
          {payouts.map((p) => (
            <tr key={p.id}>
              <td>{p.cycleNumber}</td>
              <td>{p.recipientName}</td>
              <td>{formatUsdc(p.amountUsdc, locale)}</td>
              <td>{formatDate(new Date(p.paidAt), locale)}</td>
              <td>
                {p.txHash ? (
                  <a
                    href={getStellarTxExplorerUrl(p.txHash)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.txLink}
                    title={p.txHash}
                  >
                    View on Stellar
                  </a>
                ) : (
                  <span className={styles.txMissing}>—</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
