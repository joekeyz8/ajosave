"use client";

import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { Circle, Member } from "@/types";
import { getCurrencySymbol, SupportedCurrency } from "@/lib/currency";
import { formatDate } from "@/lib/date-formatting";
import styles from "./CircleCompletionScreen.module.css";

interface CircleCompletionScreenProps {
  circle: Circle;
  members: Member[];
  /** Optional id of the currently signed-in member, used to highlight their certificate. */
  currentMemberId?: string;
}

export function CircleCompletionScreen({
  circle,
  members,
  currentMemberId,
}: CircleCompletionScreenProps) {
  const t = useTranslations("circleCompletion");
  const locale = useLocale();
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [emailedIds, setEmailedIds] = useState<Record<string, boolean>>({});
  const [errorId, setErrorId] = useState<string | null>(null);

  const currencySymbol = getCurrencySymbol(circle.contributionCurrency as SupportedCurrency);
  const totalSaved = circle.contributionFiat * circle.maxMembers * circle.currentCycle;
  const duration = circle.createdAt
    ? `${formatDate(new Date(circle.createdAt), locale, { month: "short", year: "numeric" })} – ${formatDate(new Date(circle.updatedAt), locale, { month: "short", year: "numeric" })}`
    : null;

  const isCompleted = circle.status === "completed";

  const handleDownloadCertificate = async (member: Member) => {
    setErrorId(null);
    setDownloadingId(member.id);
    try {
      const res = await fetch(
        `/api/v1/circles/${circle.id}/certificates/${member.id}/download`,
        { method: "GET" },
      );
      if (!res.ok) {
        throw new Error(`Certificate download failed: ${res.status}`);
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `certificate-${circle.id}-${member.id}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      if (res.headers.get("x-certificate-emailed") === "true") {
        setEmailedIds((prev) => ({ ...prev, [member.id]: true }));
      }
    } catch {
      setErrorId(member.id);
    } finally {
      setDownloadingId(null);
    }
  };

  const shareText = encodeURIComponent(
    t("shareText", {
      name: circle.name,
      count: members.length,
      symbol: currencySymbol,
      total: totalSaved.toLocaleString(),
    }),
  );
  const twitterUrl = `https://twitter.com/intent/tweet?text=${shareText}`;
  const whatsappUrl = `https://wa.me/?text=${shareText}`;

  return (
    <div className={styles.wrapper}>
      <div className={styles.confetti} aria-hidden="true">🎉</div>
      <h1 className={styles.heading}>{t("heading")}</h1>
      <p className={styles.sub}>{t("sub")}</p>

      <div className={styles.stats}>
        <div className={styles.stat}>
          <span className={styles.statValue}>
            {currencySymbol}{totalSaved.toLocaleString()}
          </span>
          <span className={styles.statLabel}>{t("totalSaved")}</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statValue}>{members.length}</span>
          <span className={styles.statLabel}>{t("members")}</span>
        </div>
        {duration && (
          <div className={styles.stat}>
            <span className={styles.statValue}>{circle.currentCycle}</span>
            <span className={styles.statLabel}>{t("cyclesCompleted")}</span>
          </div>
        )}
      </div>

      {duration && <p className={styles.duration}>{duration}</p>}

      {isCompleted && members.length > 0 && (
        <div className={styles.certificates}>
          <h2 className={styles.certificatesHeading}>{t("certificatesHeading")}</h2>
          <ul className={styles.certificateList}>
            {members.map((member) => {
              const isCurrent = member.id === currentMemberId;
              const isDownloading = downloadingId === member.id;
              return (
                <li
                  key={member.id}
                  className={`${styles.certificateRow}${isCurrent ? ` ${styles.certificateRowCurrent}` : ""}`}
                >
                  <span className={styles.certificateMember}>
                    {member.name ?? member.id}
                  </span>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => handleDownloadCertificate(member)}
                    disabled={isDownloading}
                    aria-label={t("downloadCertificateFor", {
                      name: member.name ?? member.id,
                    })}
                  >
                    {isDownloading
                      ? t("downloadingCertificate")
                      : t("downloadCertificate")}
                  </button>
                  {emailedIds[member.id] && (
                    <span className={styles.certificateEmailed} role="status">
                      {t("certificateEmailed")}
                    </span>
                  )}
                  {errorId === member.id && (
                    <span className={styles.certificateError} role="alert">
                      {t("certificateDownloadError")}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className={styles.actions}>
        <a
          href={twitterUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="btn btn--secondary btn--sm"
        >
          {t("shareTwitter")}
        </a>
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="btn btn--secondary btn--sm"
        >
          {t("shareWhatsApp")}
        </a>
        <Link href="/circles/create" className="btn btn--primary btn--sm">
          {t("startNew")}
        </Link>
      </div>
    </div>
  );
}
