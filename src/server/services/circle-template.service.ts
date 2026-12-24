import logger from "@/lib/logger";
import { CIRCLE_TEMPLATES, CircleTemplate } from "@/data/circleTemplates";

/**
 * Lightweight analytics counters for template usage. Kept in-memory and
 * best-effort — template selection must never fail because tracking failed.
 */
const templateUseCounts = new Map<string, number>();

/** Approval status for a circle template. */
export type TemplateApprovalStatus = "pending" | "approved" | "rejected";

/**
 * Extended template metadata tracked by the service. `created_by` and
 * `version` describe authorship/versioning, while `approvalStatus` and
 * `deprecated` control visibility in the selector.
 */
export interface TemplateMetadata {
  createdBy: string | null;
  version: number;
  approvalStatus: TemplateApprovalStatus;
  deprecated: boolean;
  usageCount: number;
}

const templateMetadata = new Map<string, TemplateMetadata>();

function defaultMetadata(template: CircleTemplate): TemplateMetadata {
  const existing = templateMetadata.get(template.id);
  if (existing) {
    return existing;
  }

  // Built-in templates are authored by the system and approved by default.
  const metadata: TemplateMetadata = {
    createdBy: (template as CircleTemplate & { createdBy?: string | null }).createdBy ?? null,
    version: (template as CircleTemplate & { version?: number }).version ?? 1,
    approvalStatus: "approved",
    deprecated: false,
    usageCount: templateUseCounts.get(template.id) ?? 0,
  };
  templateMetadata.set(template.id, metadata);
  return metadata;
}

function findTemplate(id: string): CircleTemplate | null {
  return CIRCLE_TEMPLATES.find((template) => template.id === id) ?? null;
}

export interface ListTemplatesOptions {
  /** Include templates that have been deprecated. Defaults to false. */
  includeDeprecated?: boolean;
  /** Include templates that are pending or rejected. Defaults to false. */
  includeUnapproved?: boolean;
}

/**
 * Return available circle templates.
 *
 * By default deprecated and unapproved templates are hidden so the selector
 * only surfaces templates that are safe to use. Pass `includeDeprecated` or
 * `includeUnapproved` to widen the result set (e.g. for admin surfaces).
 */
export function listTemplates(options: ListTemplatesOptions = {}): CircleTemplate[] {
  const { includeDeprecated = false, includeUnapproved = false } = options;

  return CIRCLE_TEMPLATES.filter((template) => {
    const metadata = defaultMetadata(template);
    if (!includeDeprecated && metadata.deprecated) {
      return false;
    }
    if (!includeUnapproved && metadata.approvalStatus !== "approved") {
      return false;
    }
    return true;
  });
}

/** Look up a single template by its slug-style id. */
export function getTemplateById(id: string): CircleTemplate | null {
  return findTemplate(id) ?? null;
}

/** Return the tracked metadata for a template, if it exists. */
export function getTemplateMetadata(id: string): TemplateMetadata | null {
  const template = findTemplate(id);
  if (!template) {
    return null;
  }
  return defaultMetadata(template);
}

/** Record that a template was used to pre-populate a new circle. */
export function trackTemplateUsage(id: string): void {
  incrementTemplateUsage(id);
}

/**
 * Increment and persist the usage count for a template. Returns the new
 * count, or null when the template does not exist.
 */
export function incrementTemplateUsage(id: string): number | null {
  const template = findTemplate(id);
  if (!template) {
    logger.warn({ id }, "Attempted to track usage for unknown circle template");
    return null;
  }

  const metadata = defaultMetadata(template);
  const nextCount = (templateUseCounts.get(id) ?? metadata.usageCount ?? 0) + 1;
  templateUseCounts.set(id, nextCount);
  metadata.usageCount = nextCount;
  return nextCount;
}

/** Current usage counts per template id, for analytics surfaces. */
export function getTemplateUsage(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const template of CIRCLE_TEMPLATES) {
    const metadata = defaultMetadata(template);
    counts[template.id] = templateUseCounts.get(template.id) ?? metadata.usageCount ?? 0;
  }
  for (const [id, count] of templateUseCounts.entries()) {
    if (!(id in counts)) {
      counts[id] = count;
    }
  }
  return counts;
}

/** Return the usage count for a single template. */
export function getTemplateUsageCount(id: string): number {
  const template = findTemplate(id);
  if (!template) {
    return 0;
  }
  const metadata = defaultMetadata(template);
  return templateUseCounts.get(id) ?? metadata.usageCount ?? 0;
}

/** Approve a (typically community-submitted) template so it appears in the selector. */
export function approveTemplate(id: string): TemplateMetadata | null {
  const template = findTemplate(id);
  if (!template) {
    logger.warn({ id }, "Attempted to approve unknown circle template");
    return null;
  }
  const metadata = defaultMetadata(template);
  metadata.approvalStatus = "approved";
  return metadata;
}

/** Reject a submitted template so it is hidden from the selector. */
export function rejectTemplate(id: string): TemplateMetadata | null {
  const template = findTemplate(id);
  if (!template) {
    logger.warn({ id }, "Attempted to reject unknown circle template");
    return null;
  }
  const metadata = defaultMetadata(template);
  metadata.approvalStatus = "rejected";
  return metadata;
}

/**
 * Deprecate a template. It is hidden from the selector, but circles that were
 * already created from it are unaffected.
 */
export function deprecateTemplate(id: string): TemplateMetadata | null {
  const template = findTemplate(id);
  if (!template) {
    logger.warn({ id }, "Attempted to deprecate unknown circle template");
    return null;
  }
  const metadata = defaultMetadata(template);
  metadata.deprecated = true;
  return metadata;
}

/** Reverse a deprecation so the template is visible in the selector again. */
export function restoreTemplate(id: string): TemplateMetadata | null {
  const template = findTemplate(id);
  if (!template) {
    logger.warn({ id }, "Attempted to restore unknown circle template");
    return null;
  }
  const metadata = defaultMetadata(template);
  metadata.deprecated = false;
  return metadata;
}

/** Whether a template is deprecated. Unknown templates are treated as deprecated. */
export function isTemplateDeprecated(id: string): boolean {
  const template = findTemplate(id);
  if (!template) {
    return true;
  }
  return defaultMetadata(template).deprecated;
}

/** Whether a template is approved for use in the selector. */
export function isTemplateApproved(id: string): boolean {
  const template = findTemplate(id);
  if (!template) {
    return false;
  }
  return defaultMetadata(template).approvalStatus === "approved";
}
</｜｜DSML｜｜ parameter>
</｜｜DSML｜｜ invoke>
</｜｜DSML｜｜ calls>