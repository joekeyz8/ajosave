"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { useCircleInvalidation } from "@/lib/queryInvalidation";
import styles from "./DisputeForm.module.css";

interface DisputeFormProps {
  circleId: string;
  contributionId?: string;
  memberId: string;
  onSuccess?: () => void;
}

export function DisputeForm({ circleId, contributionId, memberId, onSuccess }: DisputeFormProps) {
  const t = useTranslations("dispute");
  const router = useRouter();
  const { invalidateCircle } = useCircleInvalidation();
  const [type, setType] = useState<"missed_payout" | "wrong_amount" | "other">("other");
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState("");
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [paystackRef, setPaystackRef] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const validate = () => {
    const next: Record<string, string> = {};
    if (!type) next.type = t("typeRequired");
    if (!reason.trim()) next.reason = t("reasonRequired");
    else if (reason.trim().length < 10) next.reason = t("reasonTooShort");
    return next;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const validationErrors = validate();
    setFieldErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) return;
    setLoading(true);

    try {
      const res = await fetch(`/api/circles/${circleId}/disputes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contributionId: contributionId || undefined,
          memberId,
          type,
          reason,
          evidence: evidence || undefined,
          evidenceFileName: evidenceFile?.name || undefined,
          paystackReference: paystackRef || undefined,
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || t("errorFallback"));
      }

      setReason("");
      setEvidence("");
      setEvidenceFile(null);
      setPaystackRef("");
      setFieldErrors({});
      onSuccess?.();
      invalidateCircle(circleId);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("errorGeneric"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className={styles.form}>
      <h3 className={styles.title}>{t("title")}</h3>

      <p className={styles.hint}>
        <Link
          href="/docs/dispute-resolution-guide"
          target="_blank"
          rel="noopener noreferrer"
          className={styles.learnMore}
        >
          {t("learnMore")}
        </Link>
      </p>

      <div className={styles.field}>
        <label htmlFor="dispute-type" className={styles.label}>{t("typeLabel")} *</label>
        <select
          id="dispute-type"
          value={type}
          onChange={(e) => setType(e.target.value as typeof type)}
          className={styles.select}
          required
          aria-required="true"
          aria-invalid={fieldErrors.type ? true : undefined}
          aria-describedby={fieldErrors.type ? "dispute-type-error" : undefined}
        >
          <option value="missed_payout">{t("typeMissedPayout")}</option>
          <option value="wrong_amount">{t("typeWrongAmount")}</option>
          <option value="other">{t("typeOther")}</option>
        </select>
        {fieldErrors.type && (
          <span id="dispute-type-error" className={styles.error} role="alert">
            {fieldErrors.type}
          </span>
        )}
      </div>

      <div className={styles.field}>
        <label htmlFor="dispute-reason" className={styles.label}>{t("descriptionLabel")} *</label>
        <textarea
          id="dispute-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t("descriptionPlaceholder")}
          className={styles.textarea}
          required
          minLength={10}
          maxLength={500}
          aria-required="true"
          aria-invalid={fieldErrors.reason ? true : undefined}
          aria-describedby={
            fieldErrors.reason ? "dispute-reason-error dispute-reason-hint" : "dispute-reason-hint"
          }
        />
        <span id="dispute-reason-hint" className={styles.hint}>
          {reason.length}/500
        </span>
        {fieldErrors.reason && (
          <span id="dispute-reason-error" className={styles.error} role="alert">
            {fieldErrors.reason}
          </span>
        )}
      </div>

      <div className={styles.field}>
        <label htmlFor="dispute-evidence" className={styles.label}>{t("evidenceLabel")}</label>
        <textarea
          id="dispute-evidence"
          value={evidence}
          onChange={(e) => setEvidence(e.target.value)}
          placeholder={t("evidencePlaceholder")}
          className={styles.textarea}
          maxLength={1000}
          aria-describedby="dispute-evidence-hint"
        />
        <span id="dispute-evidence-hint" className={styles.hint}>
          {t("evidenceHint")}
        </span>
      </div>

      <div className={styles.field}>
        <label htmlFor="dispute-evidence-file" className={styles.label}>
          {t("evidenceFileLabel")}
        </label>
        <input
          id="dispute-evidence-file"
          type="file"
          accept="image/*,application/pdf"
          onChange={(e) => setEvidenceFile(e.target.files?.[0] ?? null)}
          className={styles.fileInput}
          aria-describedby="dispute-evidence-file-hint"
        />
        <span id="dispute-evidence-file-hint" className={styles.hint}>
          {t("evidenceFileHint")}
        </span>
        {evidenceFile && (
          <span className={styles.hint}>{evidenceFile.name}</span>
        )}
      </div>

      <div className={styles.field}>
        <label htmlFor="dispute-paystack" className={styles.label}>{t("paystackLabel")}</label>
        <Input
          id="dispute-paystack"
          type="text"
          value={paystackRef}
          onChange={(e) => setPaystackRef(e.target.value)}
          placeholder={t("paystackPlaceholder")}
          aria-describedby="dispute-paystack-hint"
        />
        <span id="dispute-paystack-hint" className={styles.hint}>
          {t("paystackHint")}
        </span>
      </div>

      {error && <div className={styles.error} role="alert">{error}</div>}

      <Button
        type="submit"
        disabled={loading || !reason.trim()}
        loading={loading}
        className={styles.submit}
      >
        {t("submit")}
      </Button>
    </form>
  );
}
