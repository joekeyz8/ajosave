import { MigrationBuilder } from "node-pg-migrate";

/**
 * Extends audit_logs' action CHECK constraint to allow RESTORE_CIRCLE, written
 * when an admin restores a soft-deleted circle within the 30-day recovery
 * window (issue #587). Soft-delete reuses the existing DELETE_CIRCLE action.
 */
export async function up(pgm: MigrationBuilder): Promise<void> {
  pgm.dropConstraint("audit_logs", "audit_logs_action_check");
  pgm.addConstraint("audit_logs", "audit_logs_action_check", {
    check:
      "action IN ('TRIGGER_PAYOUT', 'REMOVE_MEMBER', 'DELETE_USER', 'DELETE_CIRCLE', 'RESTORE_CIRCLE', 'UPDATE_CIRCLE', 'DELETE_MESSAGE', 'ADMIN_OVERRIDE', 'PRIVILEGE_ESCALATION', 'SECRET_ACCESS', 'KYC_OVERRIDE', 'FORCED_PAYOUT', 'CIRCLE_CONFIG_CHANGE', 'BULK_OPERATION', 'ACCOUNT_SUSPENSION', 'DISPUTE_RESOLUTION', 'FEE_WAIVER', 'OTHER')",
  });
}

export async function down(pgm: MigrationBuilder): Promise<void> {
  pgm.dropConstraint("audit_logs", "audit_logs_action_check");
  pgm.addConstraint("audit_logs", "audit_logs_action_check", {
    check:
      "action IN ('TRIGGER_PAYOUT', 'REMOVE_MEMBER', 'DELETE_USER', 'DELETE_CIRCLE', 'UPDATE_CIRCLE', 'DELETE_MESSAGE', 'ADMIN_OVERRIDE', 'PRIVILEGE_ESCALATION', 'SECRET_ACCESS', 'KYC_OVERRIDE', 'FORCED_PAYOUT', 'CIRCLE_CONFIG_CHANGE', 'BULK_OPERATION', 'ACCOUNT_SUSPENSION', 'DISPUTE_RESOLUTION', 'FEE_WAIVER', 'OTHER')",
  });
}
