import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const newUrl = url.pathname.replace('/api/circles', '/api/v1/circles');
  
  return NextResponse.redirect(new URL(newUrl + url.search, url.origin), {
    status: 301,
    headers: {
      'X-API-Deprecated': 'true',
      'X-API-Deprecation-Info': 'This endpoint is deprecated. Use /api/v1/circles instead.',
    }
  });
}

export async function POST(req: NextRequest) {
  const url = new URL(req.url);
  const newUrl = url.pathname.replace('/api/circles', '/api/v1/circles');
  
  return NextResponse.redirect(new URL(newUrl, url.origin), {
    status: 308, // Preserve POST method
    headers: {
      'X-API-Deprecated': 'true',
      'X-API-Deprecation-Info': 'This endpoint is deprecated. Use /api/v1/circles instead.',
    }
  });
}

// Minimum query length required before fuzzy suggestions are computed.
const MIN_SUGGESTION_QUERY_LENGTH = 3;
// Maximum number of fuzzy suggestions returned.
const MAX_SUGGESTIONS = 3;
// Minimum pg_trgm similarity score for a candidate to be suggested.
const SIMILARITY_THRESHOLD = 0.2;

export interface CircleSuggestion {
  id: string;
  name: string;
  similarity: number;
}

export interface CircleSearchResult {
  circles: unknown[];
  suggestions: CircleSuggestion[];
}

/**
 * Runs the primary circle search and, when it yields no results for a query
 * longer than 3 characters, falls back to a pg_trgm trigram similarity query
 * to produce up to 3 "Did you mean?" suggestions.
 *
 * `db` is expected to expose a `query(sql, params)` method (e.g. a pg Pool).
 */
export async function searchCirclesWithSuggestions(
  db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> },
  query: string
): Promise<CircleSearchResult> {
  const trimmed = (query ?? "").trim();

  const primary = await db.query(
    `SELECT id, name FROM circles WHERE name ILIKE $1 ORDER BY name ASC LIMIT 50`,
    [`%${trimmed}%`]
  );

  if (primary.rows.length > 0) {
    return { circles: primary.rows, suggestions: [] };
  }

  if (trimmed.length <= MIN_SUGGESTION_QUERY_LENGTH) {
    return { circles: [], suggestions: [] };
  }

  const fuzzy = await db.query(
    `SELECT id, name, similarity(name, $1) AS similarity
       FROM circles
      WHERE similarity(name, $1) >= $2
      ORDER BY similarity(name, $1) DESC
      LIMIT $3`,
    [trimmed, SIMILARITY_THRESHOLD, MAX_SUGGESTIONS]
  );

  const suggestions: CircleSuggestion[] = fuzzy.rows.map((row) => ({
    id: row.id,
    name: row.name,
    similarity: Number(row.similarity),
  }));

  return { circles: [], suggestions };
}

export async function handleCircleSearch(
  req: NextRequest,
  db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }
): Promise<NextResponse> {
  const url = new URL(req.url);
  const query = url.searchParams.get("q") ?? url.searchParams.get("search") ?? "";

  const result = await searchCirclesWithSuggestions(db, query);

  return NextResponse.json(
    {
      circles: result.circles,
      suggestions: result.suggestions,
    },
    { status: 200 }
  );
}