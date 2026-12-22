import { MigrationBuilder } from "node-pg-migrate";

export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.createTable("penalties", {
    id: { type: "uuid", primaryKey: true, default: pgm.func("gen_random_uuid()") },
    circle_id: { type: "uuid", notNull: true, references: "circles(id)", onDelete: "CASCADE" },
    member_id: { type: "uuid", notNull: true, references: "members(id)", onDelete: "CASCADE" },
    cycle_number: { type: "integer", notNull: true },
    amount_usdc: { type: "numeric(20,7)", notNull: true },
    waived: { type: "boolean", notNull: true, default: false },
    waived_at: { type: "timestamp" },
    waiver_reason: { type: "text" },
    waived_by: { type: "uuid", references: "members(id)", onDelete: "SET NULL" },
    created_at: { type: "timestamp", notNull: true, default: pgm.func("NOW()") },
  });
  pgm.createIndex("penalties", ["circle_id"]);
  pgm.createIndex("penalties", ["member_id"]);
  pgm.createIndex("penalties", ["member_id", "waived"]);
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropIndex("penalties", ["member_id", "waived"]);
  pgm.dropTable("penalties");
}