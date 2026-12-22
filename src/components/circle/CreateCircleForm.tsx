"use client";

import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { createCircleSchema, type CreateCircleInput } from "@/types/schemas";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useFormPersistence } from "@/hooks/useFormPersistence";
import { CONTRIBUTION_CURRENCIES, CURRENCY_SYMBOLS } from "@/lib/currency";
import styles from "./CreateCircleForm.module.css";

const FORM_STORAGE_KEY = "create-circle";

export function CreateCircleForm() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const form = useForm<CreateCircleInput>({
    resolver: zodResolver(createCircleSchema),
    defaultValues: { cycleFrequency: "monthly", contributionCurrency: "NGN" },
  });

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = form;

  const selectedCurrency = watch("contributionCurrency") ?? "NGN";
  const currencySymbol = CURRENCY_SYMBOLS[selectedCurrency] ?? selectedCurrency;
=======

  // Persist form values to sessionStorage so they survive navigation / refresh.
  const { clearPersistedForm } = useFormPersistence(form, FORM_STORAGE_KEY);

  const onSubmit = async (data: CreateCircleInput) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/circles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      // Clear the draft only after a successful submission.
      clearPersistedForm();
      router.push(`/circles/${json.data.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setLoading(false);
    }
  };

  return (
    <form
      className={styles.form}
      onSubmit={handleSubmit(onSubmit)}
      noValidate
      aria-label="Create a new savings circle"
    >
      <h2 className={styles.title}>Create a Circle</h2>

      <Input
        label="Circle Name"
        placeholder="e.g. Lagos Girls Monthly Ajo"
        error={errors.name?.message}
        required
        {...register("name")}
      />

      <div className="input-group">
        <label className="input-label" htmlFor="contributionCurrency">
          Contribution Currency
          <span aria-hidden="true" style={{ color: "var(--color-error)", marginLeft: "0.25em" }}>
            *
          </span>
        </label>
        <select
          id="contributionCurrency"
          className="input"
          aria-required="true"
          {...register("contributionCurrency")}
        >
          {CONTRIBUTION_CURRENCIES.map((currency) => (
            <option key={currency} value={currency}>
              {currency} ({CURRENCY_SYMBOLS[currency]})
            </option>
          ))}
        </select>
        {errors.contributionCurrency?.message && (
          <span className="input-error-msg" role="alert" aria-live="polite">
            {errors.contributionCurrency.message}
          </span>
        )}
      </div>

      <Input
        label={`Contribution Amount (${currencySymbol})`}
        type="number"
        placeholder={selectedCurrency === "NGN" ? "10000" : "100"}
        error={errors.contributionNgn?.message}
        required
        hint={`Minimum contribution amount in ${selectedCurrency}`}
        {...register("contributionNgn", { valueAsNumber: true })}
      />

      <Input
        label="Number of Members"
        type="number"
        placeholder="5"
        min={2}
        max={20}
        error={errors.maxMembers?.message}
        required
        hint="Between 2 and 20 members"
        {...register("maxMembers", { valueAsNumber: true })}
      />

      <div className="input-group">
        <label className="input-label" htmlFor="cycleFrequency">
          Cycle Frequency
          <span aria-hidden="true" style={{ color: "var(--color-error)", marginLeft: "0.25em" }}>
            *
          </span>
        </label>
        <select
          id="cycleFrequency"
          className="input"
          aria-required="true"
          {...register("cycleFrequency")}
        >
          <option value="weekly">Weekly</option>
          <option value="biweekly">Bi-weekly</option>
          <option value="monthly">Monthly</option>
        </select>
        {errors.cycleFrequency?.message && (
          <span className="input-error-msg" role="alert" aria-live="polite">
            {errors.cycleFrequency.message}
          </span>
        )}
      </div>

      {error && (
        <p className={styles.error} role="alert" aria-live="assertive">
          {error}
        </p>
      )}

      <Button type="submit" fullWidth loading={loading}>
        Create Circle
      </Button>
    </form>
  );
}
