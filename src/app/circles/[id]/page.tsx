import { notFound } from "next/navigation";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getCircleById, getMembersByCircle } from "@/server/services/circle.service";
import { getPayoutHistoryByCircle } from "@/server/services/payout.service";
import { getContributionsByCircle } from "@/server/services/contribution.service";
import { CircleStatusBadge } from "@/components/ui/CircleStatusBadge";
import { CopyButton } from "@/components/ui/CopyButton";
import { CircleProgressBar } from "@/components/circle/CircleProgressBar";
import { MemberPayoutList } from "@/components/circle/MemberPayoutList";
import { CircleActions } from "@/components/circle/CircleActions";
import { PayoutCountdown } from "@/components/circle/PayoutCountdown";
import { PayoutHistory } from "@/components/circle/PayoutHistory";
import { ContributionHistory } from "@/components/circle/ContributionHistory";
import { CircleAdminTab } from "@/components/circle/CircleAdminTab";
import { getCurrencySymbol, formatCurrency, SupportedCurrency } from "@/lib/currency";
import { GracePeriodCountdown } from "@/components/circle/GracePeriodCountdown";
import { format } from "date-fns";
import type { Metadata } from "next";
import { LazyCircleChat } from "@/components/circle/LazyCircleChat";
import { CircleWaitlist } from "@/components/circle/CircleWaitlist";
import { CircleCompletionScreen } from "@/components/circle/CircleCompletionScreen";
import { ContributeButton } from "@/components/circle/ContributeButton";
import { DisputeForm } from "@/components/circle/DisputeForm";
import { DisputeTimeline } from "@/components/circle/DisputeTimeline";
import { EarlyExitButton } from "@/components/circle/EarlyExitButton";
import { SectionErrorBoundary } from "@/components/ui/SectionErrorBoundary";
import Link from "next/link";
import styles from "./page.module.css";

.breadcrumb {
  margin-bottom: var(--space-4);
}

.breadcrumbList {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  list-style: none;
  margin: 0;
  padding: 0;
  font-size: var(--text-sm);
  color: var(--color-text-secondary);
}

.breadcrumbItem {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.breadcrumbItem + .breadcrumbItem::before {
  content: "/";
  color: var(--color-text-secondary);
}

.breadcrumbLink {
  color: var(--color-text-secondary);
  text-decoration: none;
}

.breadcrumbLink:hover {
  color: var(--color-text-primary);
  text-decoration: underline;
}

@media (max-width: 768px) {
  .breadcrumb {
    display: none;
  }
}

interface Props {
  params: { id: string };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const circle = await getCircleById(params.id);
  if (!circle) return { title: "Circle Not Found" };

  const symbol = getCurrencySymbol(circle.contributionCurrency as SupportedCurrency);
  const title = `${circle.name} | Ajosave`;
  const description = `Join ${circle.name} — a savings circle with ${symbol}${circle.contributionFiat.toLocaleString()} contributions every ${circle.cycleFrequency}. Powered by Stellar.`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      url: `https://www.ajosave.app/circles/${params.id}`,
      siteName: "Ajosave",
      type: "website",
      images: [{ url: "/og-default.svg", width: 1200, height: 630, alt: title }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: ["/og-default.svg"],
    },
  };
}

// CircleDetailPage
export default async function CircleDetailPage({ params }: Props) {
  const [circle, members, session, payoutHistory, contributions] = await Promise.all([
    getCircleById(params.id),
    getMembersByCircle(params.id),
    getServerSession(authOptions),
    getPayoutHistoryByCircle(params.id),
    getContributionsByCircle(params.id),
  ]);

  if (!circle) notFound();

  const userId = (session?.user as { id?: string } | undefined)?.id;
  const userRole = (session?.user as { role?: string } | undefined)?.role;
  const isAdmin = userRole === "admin";
  const isCreator = userId === circle.creatorId;
  const isMember = members.some((m) => m.userId === userId);
  const isActiveMember = members.some((m) => m.userId === userId && m.status === "active");
  const contributionCurrency = circle.contributionCurrency as SupportedCurrency;
  const currencySymbol = getCurrencySymbol(contributionCurrency);
  const formattedContribution = formatCurrency(circle.contributionFiat, contributionCurrency);

  // Load grace period state for the current user (#570)
  let gracePeriod: { inGracePeriod: boolean; gracePeriodEndsAt: string | null } | null = null;
  if (userId && isMember) {
    const { getMemberGracePeriodStatus } = await import("@/server/services/circle.service");
    gracePeriod = await getMemberGracePeriodStatus(circle.id, userId);
  }
=======

  const isFull = members.length >= circle.maxMembers;

  // Load waitlist status for this user
  let isOnWaitlist = false;
  let waitlistPosition: number | null = null;
  if (userId) {
    const { getWaitlistStatus } = await import("@/server/services/waitlist.service");
    const status = await getWaitlistStatus(circle.id, userId);
    isOnWaitlist = status.isOnWaitlist;
    waitlistPosition = status.position;
  }

  const breadcrumb = (
    <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
      <ol className={styles.breadcrumbList}>
        <li className={styles.breadcrumbItem}>
          <Link href="/" className={styles.breadcrumbLink}>
            Home
          </Link>
        </li>
        <li className={styles.breadcrumbItem}>
          <Link href="/circles" className={styles.breadcrumbLink}>
            Circles
          </Link>
        </li>
        <li className={styles.breadcrumbItem} aria-current="page">
          {circle.name}
        </li>
      </ol>
    </nav>
  );

  if (circle.status === "completed") {
    return (
      <div className={styles.page}>
        <div className="container">
          {breadcrumb}
          <CircleCompletionScreen circle={circle} members={members} />
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
      <div className="container">
        {/* Fire success toast when arriving from CreateCircleWizard (#393) */}
        <CircleCreatedToast />

        {breadcrumb}

        <div className={styles.header}>
          <div>
            <h1 className={styles.title}>{circle.name}</h1>
            <CircleStatusBadge status={circle.status} />
          </div>
          {userId && (
            <CircleActions
              circleId={circle.id}
              circleName={circle.name}
              isCreator={isCreator}
              isMember={isMember}
              status={circle.status}
              isFull={isFull}
            />
          )}
        </div>

        {gracePeriod?.inGracePeriod && gracePeriod.gracePeriodEndsAt && (
          <div style={{ marginBottom: "var(--space-6)" }}>
            <GracePeriodCountdown gracePeriodEndsAt={gracePeriod.gracePeriodEndsAt} />
          </div>
        )}

        {isActiveMember && circle.status === "active" && (
          <div style={{ marginBottom: "var(--space-6)" }}>
            <ContributeButton
              circleId={circle.id}
              circleName={circle.name}
              amountNgn={circle.contributionFiat}
              amount={circle.contributionFiat}
              currency={contributionCurrency}
              cycleFrequency={circle.cycleFrequency}
              currentCycle={circle.currentCycle}
            />
          </div>
        )}

        {/* Show waitlist card when circle is full and the user is not already a member */}
        {userId && !isMember && isFull && (
          <div style={{ marginBottom: "var(--space-6)" }}>
            <CircleWaitlist
              circleId={circle.id}
              circleName={circle.name}
              initialIsOnWaitlist={isOnWaitlist}
              initialPosition={waitlistPosition}
            />
          </div>
        )}

        <div className={styles.grid}>
          <div className="card" style={{ gridColumn: "1 / -1" }}>
            <div className={styles.sectionHeader}>
              <h2 className={styles.sectionTitle}>Payout History</h2>
              <a
                href="/docs/payout-randomization"
                target="_blank"
                rel="noopener noreferrer"
                className={styles.helpLink}
              >
                How is payout order decided?
              </a>
            </div>
            <SectionErrorBoundary section="Payout History">
              <PayoutHistory circleId={circle.id} initialPayouts={payoutHistory} />
            </SectionErrorBoundary>
          </div>

          <div className="card" style={{ gridColumn: "1 / -1" }}>
            <h2 className={styles.sectionTitle}>Contribution History</h2>
            <SectionErrorBoundary section="Contribution History">
              <ContributionHistory circleId={circle.id} initialData={contributions} />
            </SectionErrorBoundary>
          </div>

          <div className="card">
            <h2 className={styles.sectionTitle}>Circle Details</h2>
            
            {/* Rotation progress visualiser (issue #197) */}
            {circle.status !== "open" && (
              <div style={{ marginBottom: "var(--space-6)" }}>
                <CircleProgressBar
                  currentCycle={circle.currentCycle}
                  totalCycles={circle.maxMembers}
                  status={circle.status}
                />
              </div>
            )}

            {circle.nextPayoutAt && circle.status === "active" && (
              <div style={{ marginBottom: "var(--space-6)" }}>
                <PayoutCountdown nextPayoutAt={circle.nextPayoutAt} />
              </div>
            )}

            <dl className={styles.details}>
              <div className={styles.detailRow}>
                <dt>Contribution</dt>
                <dd>
                  {formattedContribution} / {circle.cycleFrequency}
                </dd>
              </div>
              <div className={styles.detailRow}>
                <dt>Members</dt>
                <dd>
                  {members.length} / {circle.maxMembers}
                </dd>
              </div>
              <div className={styles.detailRow}>
                <dt>Current Cycle</dt>
                <dd>{circle.currentCycle > 0 ? `Cycle ${circle.currentCycle}` : "Not started"}</dd>
              </div>
              {circle.nextPayoutAt && (
                <div className={styles.detailRow}>
                  <dt>Next Payout</dt>
                  <dd>{format(new Date(circle.nextPayoutAt), "MMM d, yyyy")}</dd>
                </div>
              )}
              {isCreator && (
                <div className={styles.detailRow}>
                  <dt>Invite Link</dt>
                  <dd className={styles.inviteLinkCell}>
                    <span className={styles.inviteLinkText}>
                      {`${process.env.NEXT_PUBLIC_APP_URL}/circles/${circle.id}/join`}
                    </span>
                    <CopyButton
                      text={`${process.env.NEXT_PUBLIC_APP_URL}/circles/${circle.id}/join`}
                      label="Copy invite link"
                    />
                  </dd>
                </div>
              )}
            </dl>
          </div>

          <SectionErrorBoundary section="Member List">
            <MemberPayoutList circle={circle} initialMembers={members} isCreator={isCreator} currentUserId={userId} />
          </SectionErrorBoundary>
        </div>

        {(isAdmin || isCreator) && (
          <div className="card" style={{ marginTop: "var(--space-6)" }}>
            <h2 className={styles.sectionTitle}>Admin: Circle Management</h2>
            <CircleAdminTab circle={circle} gracePeriod={gracePeriod} />
          </div>
        )}

        {userId && (
          <SectionErrorBoundary section="Circle Chat">
            <LazyCircleChat circleId={circle.id} isActiveMember={isActiveMember} currentUserId={userId} />
          </SectionErrorBoundary>
        )}

        {isActiveMember && circle.status === "active" && (
          <div className="card" style={{ marginTop: "var(--space-6)" }}>
            <h2 className={styles.sectionTitle}>Raise a Dispute</h2>
            <DisputeForm
              circleId={circle.id}
              memberId={members.find((m) => m.userId === userId)?.id ?? ""}
            />
          </div>
        )}

        {userId && (
          <div className="card" style={{ marginTop: "var(--space-6)" }}>
            <h2 className={styles.sectionTitle}>Dispute Timeline</h2>
            <SectionErrorBoundary section="Dispute Timeline">
              <DisputeTimeline circleId={circle.id} currentUserId={userId} isAdmin={isAdmin} />
            </SectionErrorBoundary>
          </div>
        )}

        {isActiveMember && circle.status === "active" && circle.creatorId !== userId && (
          <div className="card" style={{ marginTop: "var(--space-6)" }}>
            <h2 className={styles.sectionTitle}>Early Exit</h2>
            <p style={{ fontSize: "var(--text-sm)", color: "var(--color-text-secondary)", marginBottom: "var(--space-4)" }}>
              You may request to exit this circle early. A penalty will be applied to your contributions.
            </p>
            <EarlyExitButton circleId={circle.id} />
          </div>
        )}
      </div>
    </div>
  );
}
