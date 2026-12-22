import { runner } from "node-pg-migrate";
import path from "path";
import pkg from "@next/env";
const { loadEnvConfig } = pkg;

loadEnvConfig(process.cwd());

const args = process.argv.slice(2);
const rollbackIdx = args.indexOf("--rollback");
const isRollback = rollbackIdx !== -1;
const dumpSchemaIdx = args.indexOf("--dump-schema");
const isDumpSchema = dumpSchemaIdx !== -1;

let direction = (isRollback ? "down" : args[0] ?? "up") as "up" | "down";
let count = direction === "down" ? 1 : Infinity;

if (isRollback) {
  const next = args[rollbackIdx + 1];
  if (next !== undefined && !next.startsWith("--")) {
    count = Number(next);
    if (!Number.isInteger(count) || count < 1) {
      console.error("--rollback expects a positive integer, e.g. --rollback 3");
      process.exit(1);
    }
  }
  direction = "down";
}

if (isDumpSchema) {
  direction = "up";
  count = Infinity;
}

if (direction !== "up" && direction !== "down") {
  console.error(
    "Usage: ts-node scripts/migrate.ts [up|down] | --rollback [N] | --dump-schema"
  );
  process.exit(1);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

async function dumpNormalizedSchema(url: string): Promise<string> {
  const { Client } = await import("pg");
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const { rows } = await client.query<{ table_name: string; column_name: string; data_type: string; is_nullable: string; column_default: string | null }>(
      `SELECT table_name, column_name, data_type, is_nullable, column_default
       FROM information_schema.columns
       WHERE table_schema = 'public'
       ORDER BY table_name, ordinal_position`
    );

    const tables = new Map<string, string[]>();
    for (const row of rows) {
      const list = tables.get(row.table_name) ?? [];
      const nullable = row.is_nullable === "YES" ? "NULL" : "NOT NULL";
      const def = row.column_default ? ` DEFAULT ${row.column_default}` : "";
      list.push(`  ${row.column_name} ${row.data_type} ${nullable}${def}`);
      tables.set(row.table_name, list);
    }

    const lines: string[] = [];
    for (const [table, cols] of [...tables.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      lines.push(`TABLE ${table}`);
      lines.push(...cols);
      lines.push("");
    }
    return lines.join("\n");
  } finally {
    await client.end();
  }
}

runner({
  databaseUrl,
  dir: path.join(__dirname, "../migrations"),
  direction,
  migrationsTable: "pgmigrations",
  count,
  log: (msg: string) => console.log(msg),
})
  .then(async () => {
    if (isDumpSchema) {
      const schema = await dumpNormalizedSchema(databaseUrl);
      process.stdout.write(schema);
      process.exit(0);
    }
    console.log(`Migrations (${direction}) complete`);
    process.exit(0);
  })
  .catch((err: Error) => {
    console.error("Migration failed:", err);
    process.exit(1);
  });