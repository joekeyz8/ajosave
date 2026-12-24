"use client";

import { useState, useEffect, useCallback, lazy, Suspense } from "react";
import type { AdminCircleRow, AdminPayoutRow } from "@/server/services/admin.service";
import type { Dispute } from "@/types";
import type { SupportTicketSlaRow } from "@/server/services/support.service";
import { DisputeList } from "./DisputeList";
import { ConnectionStatus } from "@/components/ui/ConnectionStatus";
import { usePolling } from "@/hooks/usePolling";
import styles from "./admin.module.css";

const LazyCirclesTable = lazy(() => import("./CirclesTable").then((mod) => ({ default: mod.CirclesTable })));
const LazyPayoutsTable = lazy(() => import("./PayoutsTable").then((mod) => ({ default: mod.PayoutsTable })));
const LazyAnalyticsDashboard = lazy(() => import("./AnalyticsDashboard").then((mod) => ({ default: mod.AnalyticsDashboard })));

type Tab = "circles" | "payouts" | "disputes" | "support" | "users" | "templates" | "analytics";

interface AdminTemplate {
  id: string;
  name: string;
  description: string | null;
  version: number;
  status: "pending" | "approved" | "rejected" | "deprecated";
  createdBy: string | null;
  usageCount: number;
  createdAt: string;
}

interface PlatformStats {
  totalCircles: number;
  activeCircles: number;
  totalUsers: number;
  totalSavedUsdc: string;
  openDisputes: number;
}

interface FeeBumpStats {
  totalFeeBumps: number;
  totalAdditionalFee: string;
  byReason: { reason: string; count: number; totalAdditionalFee: string }[];
}

interface AdminUser {
  id: string;
  displayName: string;
  phone: string;
  email: string | null;
  role: string;
  reputationScore: number;
  createdAt: string;
}

export function AdminDashboard() {
  const [tab, setTab] = useState<Tab>("circles");
  const [circles, setCircles] = useState<AdminCircleRow[]>([]);
  const [payouts, setPayouts] = useState<AdminPayoutRow[]>([]);
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [tickets, setTickets] = useState<SupportTicketSlaRow[]>([]);
  const [templates, setTemplates] = useState<AdminTemplate[]>([]);
  const [templateActionId, setTemplateActionId] = useState<string | null>(null);
  const [userSearch, setUserSearch] = useState("");
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [feeBumpStats, setFeeBumpStats] = useState<FeeBumpStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdate, setLastUpdate] = useState<Date | null>(null);
  const [newItemsCount, setNewItemsCount] = useState(0);

  // Fetch functions
  const fetchCircles = useCallback(async () => {
    const res = await fetch("/api/admin/circles");
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
    return json.data as AdminCircleRow[];
  }, []);

  const fetchPayouts = useCallback(async () => {
    const res = await fetch("/api/admin/payouts");
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
    return json.data as AdminPayoutRow[];
  }, []);

  const fetchDisputes = useCallback(async () => {
    const res = await fetch("/api/admin/disputes");
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
    return json.data as Dispute[];
  }, []);

  const fetchTickets = useCallback(async () => {
    const res = await fetch("/api/v1/admin/support/sla");
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
    return json.data as SupportTicketSlaRow[];
  }, []);

  const fetchStats = useCallback(async () => {
    const res = await fetch("/api/admin/stats");
    const json = await res.json();
    if (json.success) setStats(json.data);
  }, []);

  const fetchFeeBumpStats = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/fee-bumps/stats");
      const json = await res.json();
      if (json.success) setFeeBumpStats(json.data);
    } catch {
      // Fee bump stats are non-critical; fail silently.
    }
  }, []);

  const fetchUsers = useCallback(async (search: string) => {
    const url = search ? `/api/admin/users?search=${encodeURIComponent(search)}` : "/api/admin/users";
    const res = await fetch(url);
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
    return json.data as AdminUser[];
  }, []);

  const fetchTemplates = useCallback(async () => {
    const res = await fetch("/api/admin/circle-templates");
    const json = await res.json();
    if (!json.success) throw new Error(json.error);
    return json.data as AdminTemplate[];
  }, []);

  const runTemplateAction = useCallback(
    async (id: string, action: "approve" | "reject" | "deprecate") => {
      setTemplateActionId(id);
      setError(null);
      try {
        const res = await fetch(`/api/admin/circle-templates/${encodeURIComponent(id)}/${action}`, {
          method: "POST",
        });
        const json = await res.json();
        if (!json.success) throw new Error(json.error);
        setTemplates(await fetchTemplates());
      } catch (err) {
        setError(err instanceof Error ? err.message : "Template action failed");
      } finally {
        setTemplateActionId(null);
      }
    },
    [fetchTemplates]
  );

  useEffect(() => {
    fetchStats();
    fetchFeeBumpStats();
  }, [fetchStats, fetchFeeBumpStats]);

  // Polling for circles
  const { isConnected: circlesConnected, error: circlesError } = usePolling({
    fetchFn: fetchCircles,
    interval: 5000,
    enabled: tab === "circles",
    onSuccess: (data) => {
      const prevCount = circles.length;
      if (prevCount > 0 && data.length > prevCount) {
        setNewItemsCount(data.length - prevCount);
        setTimeout(() => setNewItemsCount(0), 3000);
      }
      setCircles(data);
      setLastUpdate(new Date());
      setLoading(false);
    },
    onError: (err) => { setError(err.message); setLoading(false); },
  });

  // Polling for payouts
  const { isConnected: payoutsConnected, error: payoutsError } = usePolling({
    fetchFn: fetchPayouts,
    interval: 5000,
    enabled: tab === "payouts",
    onSuccess: (data) => {
      const prevCount = payouts.length;
      if (prevCount > 0 && data.length > prevCount) {
        setNewItemsCount(data.length - prevCount);
        setTimeout(() => setNewItemsCount(0), 3000);
      }
      setPayouts(data);
      setLastUpdate(new Date());
      setLoading(false);
    },
    onError: (err) => { setError(err.message); setLoading(false); },
  });

  // Polling for disputes
  const { isConnected: disputesConnected, error: disputesError } = usePolling({
    fetchFn: fetchDisputes,
    interval: 10000,
    enabled: tab === "disputes",
    onSuccess: (data) => {
      setDisputes(data);
      setLastUpdate(new Date());
      setLoading(false);
    },
    onError: (err) => { setError(err.message); setLoading(false); },
  });

  // Polling for support tickets (SLA status)
  const { isConnected: supportConnected, error: supportError } = usePolling({
    fetchFn: fetchTickets,
    interval: 30000,
    enabled: tab === "support",
    onSuccess: (data) => {
      setTickets(data);
      setLastUpdate(new Date());
      setLoading(false);
    },
    onError: (err) => { setError(err.message); setLoading(false); },
  });

  // Load users when tab switches to users
  useEffect(() => {
    if (tab !== "users") return;
    setLoading(true);
    fetchUsers(userSearch)
      .then((data) => {
        setUsers(data);
        setLoading(false);
      })
      .catch((err) => {
        setError(err.message);
        setLoading(false);
      });
  }, [tab, userSearch, fetchUsers]);

  // Load circle templates when tab switches to templates
  useEffect(() => {
    if (tab !== "templates") return;
    setLoading(true);
    fetchTemplates()
      .then((data) => {
        setTemplates(data);
        setLoading(false);
      })
      .catch((err) => {
        setError(err.message);
        setLoading(false);
      });
  }, [tab, fetchTemplates]);

  const isConnected =
    tab === "circles" ? circlesConnected :
    tab === "payouts" ? payoutsConnected :
    tab === "disputes" ? disputesConnected :
    tab === "support" ? supportConnected : true;

  const currentError =
    tab === "circles" ? circlesError :
    tab === "payouts" ? payoutsError :
    tab === "disputes" ? disputesError :
    tab === "support" ? supportError : null;

  useEffect(() => {
    if (currentError) {
      setError(currentError.message);
    } else {
      setError(null);
    }
  }, [currentError]);

  return (
    <div className={styles.adminContainer}>
      {/* Platform Stats */}
      {stats && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "var(--space-4)", marginBottom: "var(--space-8)" }}>
          {[
            { label: "Total Circles", value: stats.totalCircles },
            { label: "Active Circles", value: stats.activeCircles },
            { label: "Total Users", value: stats.totalUsers },
            { label: "Total Saved (USDC)", value: parseFloat(stats.totalSavedUsdc).toFixed(2) },
            { label: "Open Disputes", value: stats.openDisputes },
          ].map(({ label, value }) => (
            <div key={label} className="card" style={{ textAlign: "center", padding: "var(--space-4)" }}>
              <div style={{ fontSize: "var(--text-2xl)", fontWeight: "var(--font-bold)", color: "var(--color-brand-primary)" }}>{value}</div>
              <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", marginTop: "var(--space-1)" }}>{label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Fee Bump Statistics */}
      {feeBumpStats && (
        <div className="card" style={{ marginBottom: "var(--space-8)", padding: "var(--space-4)" }}>
          <h2 style={{ fontSize: "var(--text-lg)", fontWeight: "var(--font-bold)", marginBottom: "var(--space-4)" }}>
            Fee Bump Statistics
          </h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: "var(--space-4)", marginBottom: "var(--space-4)" }}>
            <div style={{ textAlign: "center" }}>
              <div style={{ fontSize: "var(--text-2xl)", fontWeight: "var(--font-bold)", color: "var(--color-brand-primary)" }}>
                {feeBumpStats.totalFeeBumps}
              </div>
              <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", marginTop: "var(--space-1)" }}>
                Total Fee Bumps
              </div>
            </div>
            <div style={{ textAlign: "center" }}>
              <div style={{ fontSize: "var(--text-2xl)", fontWeight: "var(--font-bold)", color: "var(--color-brand-primary)" }}>
                {parseFloat(feeBumpStats.totalAdditionalFee).toFixed(2)}
              </div>
              <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", marginTop: "var(--space-1)" }}>
                Additional Fee Absorbed (USDC)
              </div>
            </div>
          </div>
          <p style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)", marginBottom: "var(--space-3)" }}>
            Fee bump costs are absorbed by the platform and never charged to circle members.
          </p>
          {feeBumpStats.byReason.length > 0 && (
            <div className={styles.tableContainer}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Reason</th>
                    <th>Count</th>
                    <th>Additional Fee (USDC)</th>
                  </tr>
                </thead>
                <tbody>
                  {feeBumpStats.byReason.map((row) => (
                    <tr key={row.reason}>
                      <td>{row.reason}</td>
                      <td>{row.count}</td>
                      <td>{parseFloat(row.totalAdditionalFee).toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className={styles.topBar}>
        <div className={styles.tabs} role="tablist" aria-label="Admin sections">
          {(["circles", "payouts", "disputes", "support", "users", "templates", "analytics"] as Tab[]).map((t) => (
            <button
              key={t}
              className={styles.tab}
              role="tab"
              aria-selected={tab === t}
              onClick={() => { setTab(t); setLoading(true); setError(null); }}
            >
              {t === "circles" ? `Circles (${circles.length})` :
               t === "payouts" ? `Payouts (${payouts.length})` :
               t === "disputes" ? `Disputes (${disputes.length})` :
               t === "support" ? `Support (${tickets.filter((x) => x.slaStatus === "breached").length} breached)` :
               t === "users" ? "Users" :
               t === "templates" ? `Templates (${templates.filter((x) => x.status === "pending").length} pending)` :
               "Analytics"}
            </button>
          ))}
        </div>
        <ConnectionStatus isConnected={isConnected} lastUpdate={lastUpdate || undefined} />
      </div>

      {newItemsCount > 0 && (
        <div className={styles.newItemsBanner} role="status" aria-live="polite">
          🎉 {newItemsCount} new {tab === "circles" ? "circle" : "payout"}
          {newItemsCount !== 1 ? "s" : ""} added!
        </div>
      )}

      {error && <div className={styles.error} role="alert">{error}</div>}

      <div className={styles.tableCard}>
        {loading && circles.length === 0 && payouts.length === 0 && disputes.length === 0 && users.length === 0 ? (
          <div className={styles.loadingState}>
            <div className="btn-spinner" />
            <span>Loading admin data...</span>
          </div>
        ) : tab === "analytics" ? (
          <Suspense fallback={<div className={styles.loadingState}><div className="btn-spinner" /><span>Loading analytics...</span></div>}>
            <LazyAnalyticsDashboard />
          </Suspense>
        ) : tab === "circles" ? (
          <Suspense fallback={<div className={styles.loadingState}><div className="btn-spinner" /><span>Loading circles...</span></div>}>
            <LazyCirclesTable circles={circles} />
          </Suspense>
        ) : tab === "payouts" ? (
          <Suspense fallback={<div className={styles.loadingState}><div className="btn-spinner" /><span>Loading payouts...</span></div>}>
            <LazyPayoutsTable payouts={payouts} />
          </Suspense>
        ) : tab === "disputes" ? (
          <DisputeList disputes={disputes} />
        ) : tab === "templates" ? (
          <div role="tabpanel" className={styles.tableContainer}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Version</th>
                  <th>Status</th>
                  <th>Created by</th>
                  <th>Usage</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {templates.map((tpl) => (
                  <tr key={tpl.id}>
                    <td>
                      <div>{tpl.name}</div>
                      {tpl.description && (
                        <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-secondary)" }}>
                          {tpl.description}
                        </div>
                      )}
                    </td>
                    <td>v{tpl.version}</td>
                    <td>{tpl.status}</td>
                    <td>{tpl.createdBy ?? "System"}</td>
                    <td>{tpl.usageCount}</td>
                    <td>
                      <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
                        {tpl.status === "pending" && (
                          <>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={templateActionId === tpl.id}
                              onClick={() => runTemplateAction(tpl.id, "approve")}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={templateActionId === tpl.id}
                              onClick={() => runTemplateAction(tpl.id, "reject")}
                            >
                              Reject
                            </button>
                          </>
                        )}
                        {tpl.status === "approved" && (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={templateActionId === tpl.id}
                            onClick={() => runTemplateAction(tpl.id, "deprecate")}
                          >
                            Deprecate
                          </button>
                        )}
                        {(tpl.status === "rejected" || tpl.status === "deprecated") && (
                          <span style={{ color: "var(--color-text-secondary)" }}>—</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {templates.length === 0 && (
                  <tr><td colSpan={6} style={{ textAlign: "center", color: "var(--color-text-secondary)" }}>No templates found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        ) : tab === "support" ? (
          <div role="tabpanel" className={styles.tableContainer}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Priority</th>
                  <th>Subject</th>
                  <th>Status</th>
                  <th>Assigned to</th>
                  <th>SLA due</th>
                  <th>SLA</th>
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => (
                  <tr key={t.id}>
                    <td>{t.priority}</td>
                    <td>{t.subject}</td>
                    <td>{t.status}</td>
                    <td>{t.assignedTo ?? "Unassigned"}</td>
                    <td>{t.slaDueAt ? new Date(t.slaDueAt).toLocaleString() : "—"}</td>
                    <td>{t.slaStatus.replace("_", " ")}</td>
                  </tr>
                ))}
                {tickets.length === 0 && (
                  <tr><td colSpan={6} style={{ textAlign: "center", color: "var(--color-text-secondary)" }}>No support tickets.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div role="tabpanel">
            <div style={{ marginBottom: "var(--space-4)" }}>
              <input
                type="search"
                placeholder="Search by name, phone, or email…"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                style={{ padding: "var(--space-3)", border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", width: "100%", maxWidth: 400, background: "var(--color-bg)", color: "var(--color-text-primary)", fontSize: "var(--text-sm)" }}
              />
            </div>
            <div className={styles.tableContainer}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Phone</th>
                    <th>Email</th>
                    <th>Role</th>
                    <th>Reputation</th>
                    <th>Joined</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td>{u.displayName}</td>
                      <td>{u.phone}</td>
                      <td>{u.email ?? "—"}</td>
                      <td>{u.role}</td>
                      <td>{u.reputationScore}</td>
                      <td>{new Date(u.createdAt).toLocaleDateString()}</td>
                    </tr>
                  ))}
                  {users.length === 0 && (
                    <tr><td colSpan={6} style={{ textAlign: "center", color: "var(--color-text-secondary)" }}>No users found.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
