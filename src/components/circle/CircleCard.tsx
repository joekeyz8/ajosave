import { useEffect, useState } from "react";
import Link from "next/link";
import type { Circle, Member } from "@/types";
import { CircleStatusBadge } from "@/components/ui/CircleStatusBadge";
import { formatDate } from "@/lib/date-formatting";
import { useLocale } from "next-intl";
import { subscribeToCircleChatEvents } from "@/services/chat.service";
import styles from "./CircleCard.module.css";

interface CircleCardProps {
  circle: Circle;
  members: Member[];
  showJoin?: boolean;
  unreadCount?: number;
}

export function CircleCard({
  circle,
  members,
  showJoin = false,
  unreadCount = 0,
}: CircleCardProps) {
  const locale = useLocale();
  const spotsLeft = circle.maxMembers - members.length;
  const [unread, setUnread] = useState(unreadCount);

  useEffect(() => {
    setUnread(unreadCount);
  }, [unreadCount]);

  useEffect(() => {
    // Only the current user's own read state is tracked here; the
    // subscription never exposes read receipts to other members.
    const unsubscribe = subscribeToCircleChatEvents(circle.id, (event) => {
      if (event.type === "chat:read") {
        setUnread(0);
      } else if (event.type === "chat:message") {
        setUnread((prev) => prev + 1);
      }
    });

    return () => {
      unsubscribe?.();
    };
  }, [circle.id]);

  return (
    <article className={styles.card}>
      <div className={styles.header}>
        <h3 className={styles.name}>{circle.name}</h3>
        <div className={styles.headerBadges}>
          {unread > 0 && (
            <span
              className={styles.unreadBadge}
              aria-label={`${unread} unread chat message${unread !== 1 ? "s" : ""}`}
            >
              {unread > 99 ? "99+" : unread}
            </span>
          )}
          <CircleStatusBadge status={circle.status} />
        </div>
      </div>

      <div className={styles.amount}>
        ₦{circle.contributionNgn.toLocaleString("en-NG")}
        <span className={styles.freq}>/ {circle.cycleFrequency}</span>
      </div>

      <div className={styles.meta}>
        <span>
          {members.length} / {circle.maxMembers} members
        </span>
        {circle.nextPayoutAt && (
          <span>Next payout: {formatDate(new Date(circle.nextPayoutAt), locale)}</span>
        )}
      </div>

      <div className={styles.progress}>
        <div
          className={styles.progressBar}
          style={{ width: `${(members.length / circle.maxMembers) * 100}%` }}
          role="progressbar"
          aria-valuenow={members.length}
          aria-valuemin={0}
          aria-valuemax={circle.maxMembers}
        />
      </div>

      {showJoin && circle.status === "open" && spotsLeft > 0 && (
        <Link
          href={`/circles/${circle.id}/join`}
          className="btn btn--accent btn--sm btn--full"
          data-onboarding="join-circle"
        >
          Join Circle — {spotsLeft} spot{spotsLeft !== 1 ? "s" : ""} left
        </Link>
      )}

      {!showJoin && (
        <Link href={`/circles/${circle.id}`} className="btn btn--secondary btn--sm btn--full">
          View Details
        </Link>
      )}
    </article>
  );
}
