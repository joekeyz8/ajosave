"use client";

/**
 * RootErrorBoundary (issue #407)
 *
 * Wraps the entire app in app/layout.tsx so an uncaught error in a top-level
 * provider (IntlProvider, Providers, ToastProvider, ...) shows a recoverable
 * fallback instead of a blank screen.
 *
 * Next.js control-flow throws (`notFound()`, `redirect()`, `forbidden()`,
 * `unauthorized()`) are rethrown so the framework can handle them.
 */

import React from "react";
import * as Sentry from "@sentry/nextjs";

interface Props {
  children: React.ReactNode;
}

interface State {
  error: Error | null;
  errorId: string | null;
}

/** True for errors Next.js throws intentionally for navigation. */
export function isNextNavigationError(error: unknown): boolean {
  const digest = (error as { digest?: unknown } | null)?.digest;
  if (typeof digest !== "string") return false;
  return (
    digest.startsWith("NEXT_REDIRECT") ||
    digest === "NEXT_NOT_FOUND" ||
    digest.startsWith("NEXT_HTTP_ERROR_FALLBACK")
  );
}

export class RootErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { error: null, errorId: null };
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    if (isNextNavigationError(error)) return;

    Sentry.withScope((scope) => {
      scope.setTag("boundary", "root");
      scope.setTag("error.type", error?.name ?? "UnknownError");
      if (typeof window !== "undefined") {
        scope.setTag("page.url", window.location.pathname);
        scope.setExtra("href", window.location.href);
        scope.setExtra("userAgent", window.navigator.userAgent);
      }
      scope.setExtra("componentStack", info.componentStack ?? "(unavailable)");
      scope.setExtra("errorMessage", error?.message ?? "(no message)");
      scope.setExtra("errorStack", error?.stack ?? "(no stack)");
      scope.setExtra("digest", (error as { digest?: string })?.digest ?? "(none)");
      scope.setLevel("fatal");

      const eventId = Sentry.captureException(error);
      this.setState({ errorId: eventId ?? null });
    });
  }

  handleReload = (): void => {
    if (typeof window !== "undefined") window.location.reload();
  };

  render(): React.ReactNode {
    const { error, errorId } = this.state;
    if (!error) return this.props.children;

    // Let Next.js handle notFound()/redirect() — rethrow during render.
    if (isNextNavigationError(error)) throw error;

    return (
      <div
        role="alert"
        aria-live="assertive"
        style={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "16px",
          padding: "24px",
          textAlign: "center",
        }}
      >
        <div aria-label="STELLAR" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span
            aria-hidden="true"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 40,
              height: 40,
              borderRadius: 10,
              background: "var(--color-primary, #4f46e5)",
              color: "#fff",
              fontWeight: 700,
            }}
          >
            S
          </span>
          <strong style={{ fontSize: 20 }}>STELLAR</strong>
        </div>
        <h1 style={{ fontSize: 22, margin: 0 }}>Something went wrong</h1>
        <p style={{ margin: 0, maxWidth: 420 }}>
          {error.message || "An unexpected error occurred."}
        </p>
        {errorId && (
          <p style={{ margin: 0, fontSize: 12, opacity: 0.7 }}>Error ID: {errorId}</p>
        )}
        <button type="button" onClick={this.handleReload}>
          Reload
        </button>
      </div>
    );
  }
}
