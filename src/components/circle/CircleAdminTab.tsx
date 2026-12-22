"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import type { Circle } from "@/types";
import type { MemberContributionStatus } from "@/server/services/admin.service";
import styles from "./CircleAdminTab.module.css";

interface WaitlistEntry {
  id: string;
  memberId: string;
  displayName: string;
  position: number;
  status: string;
  joinedAt: string;
  notifiedAt?: string | null;
  expiresAt?: string | null;
}

interface Props {
  circle: Circle;
}

type ContribStatus = "confirmed" | "missed" | "pending" | "refund_pending" | "refunded";

function ContribPill({ status }: { status: ContribStatus | undefined }) {
  if (!status) {
    return <span className={`${styles.pill} ${styles.pillNone}`}>—</span>;
  }
  const map: Record<ContribStatus, string> = {
    confirmed: styles.pillConfirmed,
    missed: styles.pillMissed,
    pending: styles.pillPending,
    refund_pending: styles.pillPending,
    refunded: styles.pillNone,
  };
  const labels: Record<ContribStatus, string> = {
    confirmed: "Paid",
    missed: "Missed",
    pending: "Pending",
    refund_pending: "Refund pending",
    refunded: "Refunded",
  };
  return (
    <span className={`${styles.pill} ${map[status]}`}>{labels[status]}</span>
  );
}

export function CircleAdminTab({ circle }: Props) {
  const [members, setMembers] = useState<MemberContributionStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Remove member confirmation state
  const [removeTarget, setRemoveTarget] = useState<MemberContributionStatus | null>(null);
  const [removing, setRemoving] = useState(false);

  // Payout trigger confirmation state
  const [payoutConfirmOpen, setPayoutConfirmOpen] = useState(false);
  const [payoutLoading, setPayoutLoading] = useState(false);

  // Waitlist management state
  const [waitlist, setWaitlist] = useState<WaitlistEntry[]>([]);
  const [waitlistLoading, setWaitlistLoading] = useState(true);
  const [waitlistError, setWaitlistError] = useState<string | null>(null);
  const [waitlistSuccess, setWaitlistSuccess] = useState<string | null>(null);
  const [waitlistBusyId, setWaitlistBusyId] = useState<string | null>(null);
  const [waitlistRemoveTarget, setWaitlistRemoveTarget] = useState<WaitlistEntry | null>(null);
  const [waitlistRemoving, setWaitlistRemoving] = useState(false);

  const fetchMembers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/circles/${circle.id}/members`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      setMembers(json.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load members");
    } finally {
      setLoading(false);
    }
  }, [circle.id]);

  const fetchWaitlist = useCallback(async () => {
    setWaitlistLoading(true);
    setWaitlistError(null);
    try {
      const res = await fetch(`/api/admin/circles/${circle.id}/waitlist`);
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      const entries: WaitlistEntry[] = Array.isArray(json.data) ? json.data : [];
      setWaitlist([...entries].sort((a, b) => a.position - b.position));
    } catch (err) {
      setWaitlistError(err instanceof Error ? err.message : "Failed to load waitlist");
    } finally {
      setWaitlistLoading(false);
    }
  }, [circle.id]);

  useEffect(() => {
    fetchMembers();
  }, [fetchMembers]);

  useEffect(() => {
    fetchWaitlist();
  }, [fetchWaitlist]);

  // Derive the cycle numbers present across all members
  const cycleNumbers = Array.from(
    new Set(members.flatMap((m) => m.contributions.map((c) => c.cycleNumber)))
  ).sort((a, b) => a - b);

  // ── Remove member ──────────────────────────────────────────────────────────
  const handleRemoveConfirm = async () => {
    if (!removeTarget) return;
    setRemoving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(
        `/api/admin/circles/${circle.id}/members/${removeTarget.memberId}`,
        { method: "DELETE" }
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      setSuccessMsg(`${removeTarget.displayName} has been removed from the circle.`);
      setRemoveTarget(null);
      await fetchMembers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove member");
    } finally {
      setRemoving(false);
    }
  };

  // ── Manual payout trigger ──────────────────────────────────────────────────
  const handlePayoutConfirm = async () => {
    setPayoutLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/admin/circles/${circle.id}/payout`, { method: "POST" });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      setSuccessMsg(
        `Payout for cycle ${json.data.cycleNumber} triggered. Tx: ${json.data.txHash}`
      );
      setPayoutConfirmOpen(false);
      await fetchMembers();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Payout failed");
      setPayoutConfirmOpen(false);
    } finally {
      setPayoutLoading(false);
    }
  };

  // ── Waitlist management ────────────────────────────────────────────────────
  const handleWaitlistMove = async (entry: WaitlistEntry, direction: "up" | "down") => {
    const sorted = [...waitlist].sort((a, b) => a.position - b.position);
    const index = sorted.findIndex((e) => e.id === entry.id);
    const swapIndex = direction === "up" ? index - 1 : index + 1;
    if (index < 0 || swapIndex < 0 || swapIndex >= sorted.length) return;
    const neighbor = sorted[swapIndex];

    setWaitlistBusyId(entry.id);
    setWaitlistError(null);
    setWaitlistSuccess(null);
    try {
      // Swap priorities: give the moved entry the neighbor's position and vice versa.
      const res = await fetch(`/api/admin/circles/${circle.id}/waitlist/${entry.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ position: neighbor.position }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);

      const res2 = await fetch(`/api/admin/circles/${circle.id}/waitlist/${neighbor.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ position: entry.position }),
      });
      const json2 = await res2.json();
      if (!json2.success) throw new Error(json2.error);

      setWaitlistSuccess(
        `${entry.displayName} moved ${direction === "up" ? "up" : "down"} in the waitlist.`
      );
      await fetchWaitlist();
    } catch (err) {
      setWaitlistError(
        err instanceof Error ? err.message : "Failed to reorder waitlist"
      );
    } finally {
      setWaitlistBusyId(null);
    }
  };

  const handleWaitlistRemoveConfirm = async () => {
    if (!waitlistRemoveTarget) return;
    setWaitlistRemoving(true);
    setWaitlistError(null);
    setWaitlistSuccess(null);
    try {
      const res = await fetch(
        `/api/admin/circles/${circle.id}/waitlist/${waitlistRemoveTarget.id}`,
        { method: "DELETE" }
      );
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      setWaitlistSuccess(
        `${waitlistRemoveTarget.displayName} has been removed from the waitlist.`
      );
      setWaitlistRemoveTarget(null);
      await fetchWaitlist();
    } catch (err) {
      setWaitlistError(
        err instanceof Error ? err.message : "Failed to remove from waitlist"
      );
    } finally {
      setWaitlistRemoving(false);
    }
  };

  const nextRecipient = members.find(
    (m) => m.position === circle.currentCycle && !m.hasReceivedPayout
  );

  return (
    <div className={styles.container}>
      {/* ── Feedback ── */}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {successMsg && (
        <p className={styles.success} role="status">
          {successMsg}
        </p>
      )}

      {/* ── Manual payout trigger ── */}
      {circle.status === "active" && (
        <div className={styles.payoutSection}>
          <div className={styles.payoutInfo}>
            <p className={styles.payoutInfoTitle}>Manual Payout Trigger</p>
            <p className={styles.payoutInfoSub}>
              {nextRecipient
                ? `Next recipient: ${nextRecipient.displayName} — Cycle ${circle.currentCycle}`
                : "No eligible recipient found for the current cycle."}
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            disabled={!nextRecipient}
            onClick={() => setPayoutConfirmOpen(true)}
          >
            Trigger Payout
          </Button>
        </div>
      )}

      {/* ── Member contribution table ── */}
      <div className={styles.toolbar}>
        <span className={styles.toolbarTitle}>
          Members &amp; Contribution Status
        </span>
        <Button variant="ghost" size="sm" onClick={fetchMembers} disabled={loading}>
          Refresh
        </Button>
      </div>

      {loading ? (
        <p className={styles.loading}>Loading…</p>
      ) : members.length === 0 ? (
        <p className={styles.empty}>No members found.</p>
      ) : (
        <div className={styles.tableWrapper}>
          <table className={styles.table} aria-label="Member contribution status">
            <thead>
              <tr>
                <th scope="col">Position</th>
                <th scope="col">Member</th>
                {cycleNumbers.map((n) => (
                  <th key={n} scope="col">
                    Cycle {n}
                  </th>
                ))}
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const contribByCycle = new Map(
                  m.contributions.map((c) => [c.cycleNumber, c.status as ContribStatus])
                );
                return (
                  <tr key={m.memberId}>
                    <td>{m.position ?? "—"}</td>
                    <td>
                      <div className={styles.memberCell}>
                        <span className={styles.memberName}>{m.displayName}</span>
                        {m.hasReceivedPayout && (
                          <span className={styles.paidBadge}>Paid out ✓</span>
                        )}
                      </div>
                    </td>
                    {cycleNumbers.map((n) => (
                      <td key={n}>
                        <ContribPill status={contribByCycle.get(n)} />
                      </td>
                    ))}
                    <td>
                      <Button
                        variant="outline"
                        size="sm"
                        className={styles.removeBtn}
                        onClick={() => setRemoveTarget(m)}
                        aria-label={`Remove ${m.displayName} from circle`}
                      >
                        Remove
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Waitlist management ── */}
      <div className={styles.toolbar}>
        <span className={styles.toolbarTitle}>Waitlist</span>
        <Button
          variant="ghost"
          size="sm"
          onClick={fetchWaitlist}
          disabled={waitlistLoading}
        >
          Refresh
        </Button>
      </div>

      {waitlistError && (
        <p className={styles.error} role="alert">
          {waitlistError}
        </p>
      )}
      {waitlistSuccess && (
        <p className={styles.success} role="status">
          {waitlistSuccess}
        </p>
      )}

      {waitlistLoading ? (
        <p className={styles.loading}>Loading waitlist…</p>
      ) : waitlist.length === 0 ? (
        <p className={styles.empty}>No one is on the waitlist.</p>
      ) : (
        <div className={styles.tableWrapper}>
          <table className={styles.table} aria-label="Circle waitlist">
            <thead>
              <tr>
                <th scope="col">Position</th>
                <th scope="col">Member</th>
                <th scope="col">Status</th>
                <th scope="col">Actions</th>
              </tr>
            </thead>
            <tbody>
              {[...waitlist]
                .sort((a, b) => a.position - b.position)
                .map((entry, idx, arr) => (
                  <tr key={entry.id}>
                    <td>{entry.position}</td>
                    <td>
                      <span className={styles.memberName}>{entry.displayName}</span>
                    </td>
                    <td>{entry.status}</td>
                    <td>
                      <div className={styles.memberCell}>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={idx === 0 || waitlistBusyId === entry.id}
                          onClick={() => handleWaitlistMove(entry, "up")}
                          aria-label={`Move ${entry.displayName} up in waitlist`}
                        >
                          ↑
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={
                            idx === arr.length - 1 || waitlistBusyId === entry.id
                          }
                          onClick={() => handleWaitlistMove(entry, "down")}
                          aria-label={`Move ${entry.displayName} down in waitlist`}
                        >
                          ↓
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className={styles.removeBtn}
                          onClick={() => setWaitlistRemoveTarget(entry)}
                          aria-label={`Remove ${entry.displayName} from waitlist`}
                        >
                          Remove
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Remove from waitlist confirmation ── */}
      <ConfirmModal
        open={!!waitlistRemoveTarget}
        title="Remove from Waitlist"
        message={
          waitlistRemoveTarget
            ? `Remove ${waitlistRemoveTarget.displayName} from the waitlist? They will lose their place in the queue.`
            : ""
        }
        confirmLabel="Remove"
        cancelLabel="Cancel"
        loading={waitlistRemoving}
        onConfirm={handleWaitlistRemoveConfirm}
        onCancel={() => setWaitlistRemoveTarget(null)}
      />

      {/* ── Remove member confirmation ── */}
      <ConfirmModal
        open={!!removeTarget}
        title="Remove Member"
        message={
          removeTarget
            ? `Remove ${removeTarget.displayName} from this circle? This action is logged and cannot be undone.`
            : ""
        }
        confirmLabel="Remove"
        cancelLabel="Cancel"
        loading={removing}
        onConfirm={handleRemoveConfirm}
        onCancel={() => setRemoveTarget(null)}
      />

      {/* ── Payout trigger confirmation ── */}
      <ConfirmModal
        open={payoutConfirmOpen}
        title="Trigger Manual Payout"
        message={
          nextRecipient
            ? `Manually trigger the cycle ${circle.currentCycle} payout to ${nextRecipient.displayName}? This will execute a real Stellar transaction.`
            : "Trigger payout for the current cycle?"
        }
        confirmLabel="Trigger Payout"
        cancelLabel="Cancel"
        loading={payoutLoading}
        onConfirm={handlePayoutConfirm}
        onCancel={() => setPayoutConfirmOpen(false)}
      />
    </div>
  );
}
