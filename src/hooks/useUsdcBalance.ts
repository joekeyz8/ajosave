"use client";

import { useCallback, useEffect, useState } from "react";

export const USDC_BALANCE_POLL_MS = 60_000;
const STELLAR_PUBLIC_KEY_RE = /^G[A-Z2-7]{55}$/;

interface BalanceResult {
  key: string;
  balance: string;
  hasTrustline: boolean;
}

export interface UseUsdcBalanceReturn {
  balance: string | null;
  hasTrustline: boolean | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

/**
 * Fetches the USDC balance for a Stellar account via /api/stellar/balance.
 * Refreshes every 60 s and on demand via `refresh()`.
 * Data from a previous key is never returned for the current key.
 */
export function useUsdcBalance(publicKey: string | null | undefined): UseUsdcBalanceReturn {
  const [result, setResult] = useState<BalanceResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const id = setInterval(refresh, USDC_BALANCE_POLL_MS);
    return () => clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    if (!publicKey || !STELLAR_PUBLIC_KEY_RE.test(publicKey)) {
      setResult(null);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    fetch(`/api/stellar/balance?publicKey=${encodeURIComponent(publicKey)}`)
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (json.success) {
          setResult({ key: publicKey, balance: json.data.balance, hasTrustline: json.data.hasTrustline });
          setError(null);
        } else {
          setError(json.error ?? "Could not load balance");
        }
      })
      .catch(() => {
        if (!cancelled) setError("Could not load balance");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [publicKey, tick]);

  const current = result && result.key === publicKey ? result : null;

  return {
    balance: current?.balance ?? null,
    hasTrustline: current?.hasTrustline ?? null,
    loading,
    error,
    refresh,
  };
}
