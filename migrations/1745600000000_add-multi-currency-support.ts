import { MigrationBuilder } from "node-pg-migrate";

export async function up(pgm: MigrationBuilder): Promise<void> {
  // Add currency column to circles table
  pgm.addColumn("circles", {
    contribution_currency: {
      type: "varchar(3)",
      notNull: true,
      default: "'NGN'",
      check: "contribution_currency IN ('NGN','GBP','USD','EUR')",
    },
  });

  // Rename contribution_ngn to contribution_fiat for clarity
  pgm.renameColumn("circles", "contribution_ngn", "contribution_fiat");

  // Add user notification preferences
  pgm.addColumn("users", {
    notification_preference: {
      type: "varchar(10)",
      notNull: true,
      default: "'sms'",
      check: "notification_preference IN ('sms','email','both')",
    },
  });

  // Record which payment provider and currency each contribution used
  pgm.addColumn("contributions", {
    payment_provider: {
      type: "varchar(20)",
      notNull: true,
      default: "'paystack'",
      check: "payment_provider IN ('paystack','stripe')",
    },
    provider_reference: {
      type: "varchar(255)",
      notNull: false,
    },
    currency: {
      type: "varchar(3)",
      notNull: true,
      default: "'NGN'",
      check: "currency IN ('NGN','GBP','USD','EUR')",
    },
  });
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropColumn("contributions", ["currency", "provider_reference", "payment_provider"]);
  pgm.dropColumn("users", "notification_preference");
  pgm.renameColumn("circles", "contribution_fiat", "contribution_ngn");
  pgm.dropColumn("circles", "contribution_currency");
}