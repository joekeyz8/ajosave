"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import type { Circle } from "@/types";
import type { MemberContributionStatus } from "@/server/services/admin.service";
import { StreakBadge } from "@/components/member/StreakBadge";
import styles from "./CircleAdminTab.module.css";

interface Props {
  circle: Circle;
}

type ContribStatus = "confirmed" | "missed" | "pending" | "refund_pending" | "refunded";

type PauseReason = "dispute" | "admin_review" | "maintenance" | "other";

const PAUSE_REASON_OPTIONS: { value: PauseReason; label: string }[] = [
  { value: "dispute", label: "Dispute" },
  { value: "admin_review", label: "Admin review" },
  { value: "maintenance", label: "Maintenance" },
  { value: "other", label: "Other" },
];

interface CircleEvent {
  id: string;
  type: string;
  reason?: string | null;
  note?: string | null;
  createdAt: string;
}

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

  // Pause / resume state
  const [circleStatus, setCircleStatus] = useState(circle.status);
  const [pauseModalOpen, setPauseModalOpen] = useState(false);
  const [pauseReason, setPauseReason] = useState<PauseReason | "">("");
  const [pauseNote, setPauseNote] = useState("");
  const [pauseLoading, setPauseLoading] = useState(false);
  const [resumeLoading, setResumeLoading] = useState(false);
  const [events, setEvents] = useState<CircleEvent[]>([]);
======>>> REPLACE

<<<<<<< SEARCH
  useEffect(() => {
    fetchMembers();
  }, [fetchMembers]);
=======
  useEffect(() => {
    fetchMembers();
  }, [fetchMembers]);

  const fetchCircleState = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/circles/${circle.id}`);
      const json = await res.json();
      if (json.success && json.data) {
        setCircleStatus(json.data.status ?? circle.status);
        if (Array.isArray(json.data.events)) {
          setEvents(json.data.events);
        }
      }
    } catch {
      // Non-fatal: keep existing state if refresh fails
    }
  }, [circle.id, circle.status]);

  useEffect(() => {
    setCircleStatus(circle.status);
  }, [circle.status]);

  useEffect(() => {
    fetchCircleState();
  }, [fetchCircleState]);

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

  useEffect(() => {
    fetchMembers();
  }, [fetchMembers]);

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

  // ── Pause circle ───────────────────────────────────────────────────────────
  const handlePauseConfirm = async () => {
    if (!pauseReason) return;
    setPauseLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/admin/circles/${circle.id}/pause`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: pauseReason,
          note: pauseNote.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      setCircleStatus("paused");
      setSuccessMsg("Circle paused. All members have been notified.");
      setPauseModalOpen(false);
      setPauseReason("");
      setPauseNote("");
      await Promise.all([fetchMembers(), fetchCircleState()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to pause circle");
    } finally {
      setPauseLoading(false);
    }
  };

  // ── Resume circle ──────────────────────────────────────────────────────────
  const handleResume = async () => {
    setResumeLoading(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await fetch(`/api/admin/circles/${circle.id}/resume`, {
        method: "POST",
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      setCircleStatus("active");
      setSuccessMsg("Circle resumed. All members have been notified.");
      await Promise.all([fetchMembers(), fetchCircleState()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to resume circle");
    } finally {
      setResumeLoading(false);
    }
  };

  const nextRecipient = members.find(
    (m) => m.position === circle.currentCycle && !m.hasReceivedPayout
  );

  const pauseResumeEvents = events.filter(
    (e) => e.type === "circle_paused" || e.type === "circle_resumed"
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

      {/* ── Pause / resume controls ── */}
      {circleStatus === "active" && (
        <div className={styles.payoutSection}>
          <div className={styles.payoutInfo}>
            <p className={styles.payoutInfoTitle}>Pause Circle</p>
            <p className={styles.payoutInfoSub}>
              Temporarily pause contributions and payouts. All members will be notified.
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPauseModalOpen(true)}
          >
            Pause Circle
          </Button>
        </div>
      )}
      {circleStatus === "paused" && (
        <div className={styles.payoutSection}>
          <div className={styles.payoutInfo}>
            <p className={styles.payoutInfoTitle}>Circle Paused</p>
            <p className={styles.payoutInfoSub}>
              This circle is currently paused. Resume it to reactivate contributions and payouts.
            </p>
          </div>
          <Button
            variant="primary"
            size="sm"
            loading={resumeLoading}
            onClick={handleResume}
          >
            Resume Circle
          </Button>
        </div>
      )}

      {/* ── Manual payout trigger ── */}
      {circleStatus === "active" && (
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

      {/* ── Pause / resume timeline ── */}
      {pauseResumeEvents.length > 0 && (
        <div className={styles.toolbar}>
          <span className={styles.toolbarTitle}>Circle Timeline</span>
        </div>
      )}
      {pauseResumeEvents.length > 0 && (
        <ul className={styles.timeline} aria-label="Circle pause and resume events">
          {pauseResumeEvents.map((e) => (
            <li key={e.id} className={styles.timelineItem}>
              <span className={styles.timelineType}>
                {e.type === "circle_paused" ? "Paused" : "Resumed"}
              </span>
              {e.reason && <span className={styles.timelineReason}>{e.reason}</span>}
              {e.note && <span className={styles.timelineNote}>{e.note}</span>}
              <span className={styles.timelineDate}>
                {new Date(e.createdAt).toLocaleString()}
              </span>
            </li>
          ))}
        </ul>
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
                <th scope="col">Streak</th>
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
                    <td>
                      <StreakBadge
                        streak={m.contributionStreak ?? 0}
                        badges={m.streakBadges ?? []}
                      />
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

      {/* ── Pause circle modal ── */}
      {pauseModalOpen && (
        <div
          className={styles.modalOverlay}
          role="dialog"
          aria-modal="true"
          aria-labelledby="pause-circle-title"
        >
          <div className={styles.modal}>
            <h3 id="pause-circle-title" className={styles.modalTitle}>
              Pause Circle
            </h3>
            <p className={styles.modalMessage}>
              Pausing will halt contributions and payouts. All members will be notified with the reason.
            </p>
            <label className={styles.fieldLabel} htmlFor="pause-reason">
              Reason <span aria-hidden="true">*</span>
            </label>
            <select
              id="pause-reason"
              className={styles.select}
              value={pauseReason}
              onChange={(e) => setPauseReason(e.target.value as PauseReason | "")}
              required
            >
              <option value="">Select a reason…</option>
              {PAUSE_REASON_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <label className={styles.fieldLabel} htmlFor="pause-note">
              Additional details (optional)
            </label>
            <textarea
              id="pause-note"
              className={styles.textarea}
              value={pauseNote}
              onChange={(e) => setPauseNote(e.target.value)}
              rows={3}
              maxLength={500}
              placeholder="Add any context for members…"
            />
            <div className={styles.modalActions}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setPauseModalOpen(false);
                  setPauseReason("");
                  setPauseNote("");
                }}
                disabled={pauseLoading}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={pauseLoading}
                disabled={!pauseReason}
                onClick={handlePauseConfirm}
              >
                Pause Circle
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
