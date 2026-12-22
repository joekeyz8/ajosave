/**
 * Secure streaming exports (#39).
 * Streams CSV row-by-row from an async source so large exports never buffer in memory,
 * neutralises spreadsheet formula injection, and caps rows to bound resource use.
 */
export const MAX_EXPORT_ROWS = 50_000;

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/** Escape a value for CSV, guarding against CSV/formula injection (OWASP). */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let s = value instanceof Date ? value.toISOString() : String(value);
  if (typeof value === "string" && FORMULA_PREFIX.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/** Restrict download filenames to a safe charset to prevent header injection / path tricks. */
export function safeExportFilename(name: string, ext = "csv"): string {
  const base = name.replace(/\.[a-z0-9]+$/i, "").replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 64);
  return `${base || "export"}.${ext}`;
}

export interface CsvStreamOptions<T> {
  columns: { key: keyof T & string; header: string }[];
  maxRows?: number;
  signal?: AbortSignal;
  onComplete?: (info: { rows: number; truncated: boolean }) => void;
}

export function createCsvStream<T extends Record<string, unknown>>(
  rows: AsyncIterable<T> | Iterable<T>,
  { columns, maxRows = MAX_EXPORT_ROWS, signal, onComplete }: CsvStreamOptions<T>
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const iterator =
    Symbol.asyncIterator in (rows as object)
      ? (rows as AsyncIterable<T>)[Symbol.asyncIterator]()
      : (async function* () { yield* rows as Iterable<T>; })();
  let count = 0;
  let headerSent = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (!headerSent) {
          headerSent = true;
          controller.enqueue(encoder.encode(columns.map((c) => escapeCsvCell(c.header)).join(",") + "\r\n"));
          return;
        }
        if (signal?.aborted) throw new Error("Export aborted");
        if (count >= maxRows) {
          await iterator.return?.();
          onComplete?.({ rows: count, truncated: true });
          controller.close();
          return;
        }
        const next = await iterator.next();
        if (next.done) {
          onComplete?.({ rows: count, truncated: false });
          controller.close();
          return;
        }
        count++;
        controller.enqueue(encoder.encode(columns.map((c) => escapeCsvCell(next.value[c.key])).join(",") + "\r\n"));
      } catch (err) {
        await iterator.return?.();
        controller.error(err);
      }
    },
    async cancel() {
      await iterator.return?.();
    },
  });
}

/** A single line item in an activity statement export. */
export interface ActivityStatementRow {
  date: string | Date;
  type: "contribution" | "payout" | "fee" | "penalty";
  description: string;
  amount: number;
  currency?: string;
  reference?: string;
}

export const ACTIVITY_STATEMENT_COLUMNS: { key: keyof ActivityStatementRow & string; header: string }[] = [
  { key: "date", header: "Date" },
  { key: "type", header: "Type" },
  { key: "description", header: "Description" },
  { key: "amount", header: "Amount" },
  { key: "currency", header: "Currency" },
  { key: "reference", header: "Reference" },
];

/**
 * Build a CSV stream for activity statement rows (contributions, payouts, fees, penalties),
 * reusing the formula-injection escaping and row cap from createCsvStream.
 */
export function createActivityStatementCsvStream(
  rows: AsyncIterable<ActivityStatementRow> | Iterable<ActivityStatementRow>,
  options: Omit<CsvStreamOptions<ActivityStatementRow>, "columns"> = {}
): ReadableStream<Uint8Array> {
  return createCsvStream(rows, { ...options, columns: ACTIVITY_STATEMENT_COLUMNS });
}

/** Headers for an export download: no caching, no sniffing, attachment with a sanitised name. */
export function exportResponseHeaders(filename: string): Record<string, string> {
  return {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${safeExportFilename(filename)}"`,
    // Exports carry personal and financial data: never let a browser, proxy or CDN keep a copy.
    "Cache-Control": "no-store, private",
    Pragma: "no-cache",
    Expires: "0",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  };
}
