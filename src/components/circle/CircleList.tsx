"use client";

import type { ReactNode } from "react";
import { useCirclesQuery } from "@/hooks/useCirclesQuery";
import { usePagination } from "@/hooks/usePagination";
import { hasActiveCircleFilters } from "@/lib/circleFilters";
import { CircleSearchSuggestions } from "@/components/circle/CircleSearchSuggestions";
import { CircleCard } from "@/components/circle/CircleCard";
import { CircleCardSkeleton } from "@/components/circle/CircleCardSkeleton";
import { CircleSearchSuggestions } from "@/components/circle/CircleSearchSuggestions";
import { EmptyState } from "@/components/ui/EmptyState";
import { Pagination } from "@/components/ui/Pagination";
import type { CircleFilters, Member } from "@/types";
import styles from "./CircleList.module.css";

/**
 * Escape a string so it can be embedded in a RegExp without being interpreted
 * as a pattern metacharacter.
 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Split `text` into React nodes, wrapping every case-insensitive occurrence of
 * `term` in a `<mark>` element so search matches are visually highlighted.
 *
 * Returns the original text untouched when there is no search term, the term is
 * blank, or nothing matches. Multi-word terms are matched as a whole phrase
 * first; if that yields no match, each whitespace-separated token is matched
 * individually so partial matches are still surfaced.
 */
export function highlightMatch(text: string, term?: string | null): ReactNode {
  const query = term?.trim();
  if (!query || !text) return text;

  const buildPattern = (value: string) =>
    new RegExp(`(${escapeRegExp(value)})`, "gi");

  let pattern = buildPattern(query);
  if (!pattern.test(text)) {
    const tokens = query.split(/\s+/).filter(Boolean);
    if (tokens.length <= 1) return text;
    pattern = buildPattern(tokens.join("|"));
    if (!pattern.test(text)) return text;
  }

  // Reset lastIndex after the `test` calls above before splitting.
  pattern.lastIndex = 0;
  const parts = text.split(pattern);
  if (parts.length <= 1) return text;

  return parts.map((part, index) =>
    index % 2 === 1 ? <mark key={index}>{part}</mark> : part,
  );
}

/**
 * Default number of circles shown per page. The skeleton count while loading
 * matches this value so the loaded cards occupy the same grid cells as the
 * skeletons (no cumulative layout shift).
 */
export const CIRCLE_PAGE_SIZE = 10;

interface CircleListProps {
  /** Active discovery filters (read from URL by the parent page). */
  filters: CircleFilters;
  /**
   * Called when the user clicks a "Did you mean?" suggestion chip. The parent
   * is expected to update the search input and re-trigger the search.
   */
  onSuggestionSelect?: (suggestion: string) => void;
}

/**
 * Client-rendered grid of open circles.
 *
 * Uses {@link useCirclesQuery} so a loading state is observable: while the
 * first fetch is in flight we render {@link CIRCLE_PAGE_SIZE} skeleton cards,
 * then swap in real cards once data arrives. Because skeletons and cards
 * share the exact same grid, the swap produces no layout shift or flicker.
 */
export function CircleList({ filters, onSuggestionSelect }: CircleListProps) {
  const { circles, isLoading, error, refresh, suggestions } = useCirclesQuery(filters);
  const {
    items,
    page,
    pageSize,
    totalItems,
    totalPages,
    hasNextPage,
    hasPrevPage,
    nextPage,
    prevPage,
    goToPage,
  } = usePagination(circles, CIRCLE_PAGE_SIZE);

  // ── Loading: render page-size skeletons immediately on mount/refetch ────────
  if (isLoading) {
    return <CircleListSkeleton count={CIRCLE_PAGE_SIZE} />;
  }

  // ── Error: offer a retry without losing the page chrome ─────────────────────
  if (error) {
    return (
      <div className={styles.error} role="alert">
        <p className={styles.errorText}>We couldn&apos;t load circles right now.</p>
        <button type="button" className="btn btn--secondary btn--sm" onClick={refresh}>
          Try again
        </button>
      </div>
    );
  }

  // ── Empty: meaningful state with illustration + CTAs ───────────────────────
  if (circles.length === 0) {
    if (hasActiveCircleFilters(filters)) {
      const search = filters.search?.trim() ?? "";
      const showSuggestions = search.length > 3 && suggestions.length > 0;

      return (
        <div>
          <EmptyState
            illustration="search"
            title="No circles match your filters"
            description="Try widening your search or clear the filters to see all open circles."
            ctas={[{ label: "Browse Circles", href: "/circles", variant: "primary" }]}
          />
          {showSuggestions && (
            <CircleSearchSuggestions
              suggestions={suggestions}
              onSelect={onSuggestionSelect}
            />
          )}
        </div>
      );
    }

    return (
      <EmptyState
        illustration="circles"
        title="No open circles yet"
        description="Be the first to start a savings circle, or browse what others have created."
        ctas={[
          { label: "Create a Circle", href: "/circles/create", variant: "primary" },
          { label: "Browse Circles", href: "/circles", variant: "secondary" },
        ]}
      />
    );
  }

  // ── Data: paginated grid of real cards ──────────────────────────────────────
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, totalItems);
  const label = `Showing ${start}–${end} of ${totalItems} circle${totalItems !== 1 ? "s" : ""}`;
  const searchTerm = filters.search?.trim() || undefined;

  return (
    <div>
      <div className={styles.grid}>
        {items.map((circle) => (
          <CircleCard
            key={circle.id}
            circle={{
              ...circle,
              name: highlightMatch(circle.name, searchTerm) as unknown as string,
              description: highlightMatch(circle.description, searchTerm) as unknown as string,
            }}
            members={[] as Member[]}
            showJoin
          />
        ))}
      </div>

      <Pagination
        page={page}
        totalPages={totalPages}
        hasNextPage={hasNextPage}
        hasPrevPage={hasPrevPage}
        onNext={nextPage}
        onPrev={prevPage}
        onGoToPage={goToPage}
        label={label}
      />
    </div>
  );
}

/**
 * Loading placeholder for {@link CircleList}. Renders `count` skeleton cards in
 * the same grid used by the real list, plus an `aria-busy` / sr-only status so
 * assistive tech announces the loading state.
 */
export function CircleListSkeleton({ count = CIRCLE_PAGE_SIZE }: { count?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading circles">
      <span className="sr-only" role="status">
        Loading circles…
      </span>
      <div className={styles.grid}>
        {Array.from({ length: count }).map((_, i) => (
          <CircleCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
