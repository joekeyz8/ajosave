import { prisma } from "@/lib/prisma";
import logger from "@/lib/logger";
import { CIRCLE_TEMPLATES, CircleTemplate } from "@/data/circleTemplates";

/**
 * Circle template service — DB-backed with an in-memory fallback.
 *
 * Templates live in the `circle_templates` table (see the migration that
 * creates and seeds it). When the table is unavailable (e.g. during local
 * development before migrations have run) we fall back to the static seed
 * list in `@/data/circleTemplates` so the create-circle flow keeps working.
 */

export type CircleTemplateRow = CircleTemplate & {
  usageCount: number;
  isActive: boolean;
  createdAt?: Date;
  updatedAt?: Date;
};

export type TemplateInput = {
  id: string;
  name: string;
  description: string;
  values: CircleTemplate["values"];
  isActive?: boolean;
};

const FALLBACK_TEMPLATES: CircleTemplateRow[] = CIRCLE_TEMPLATES.map((template) => ({
  ...template,
  usageCount: 0,
  isActive: true,
}));

function sortTemplates(templates: CircleTemplateRow[]): CircleTemplateRow[] {
  return [...templates].sort((a, b) => {
    if (b.usageCount !== a.usageCount) return b.usageCount - a.usageCount;
    return a.name.localeCompare(b.name);
  });
}

function isMissingTableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /circle_templates|does not exist|relation .* not found|P2021|P2022/i.test(message);
}

/**
 * Return every active circle template, most popular first.
 *
 * Ordered by usage_count DESC, then name ASC so the UI is deterministic.
 */
export async function listTemplates(): Promise<CircleTemplateRow[]> {
  try {
    const rows = await prisma.circleTemplate.findMany({
      where: { isActive: true },
      orderBy: [{ usageCount: "desc" }, { name: "asc" }],
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      values: row.values as CircleTemplate["values"],
      usageCount: row.usageCount,
      isActive: row.isActive,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
  } catch (error) {
    if (isMissingTableError(error)) {
      logger.warn("circle_templates table unavailable; using static fallback templates");
      return sortTemplates(FALLBACK_TEMPLATES);
    }
    logger.error({ error }, "Failed to list circle templates");
    throw error;
  }
}

/** Look up a single template by its slug-style id. */
export async function getTemplateById(id: string): Promise<CircleTemplateRow | null> {
  try {
    const row = await prisma.circleTemplate.findUnique({ where: { id } });
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      values: row.values as CircleTemplate["values"],
      usageCount: row.usageCount,
      isActive: row.isActive,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  } catch (error) {
    if (isMissingTableError(error)) {
      return FALLBACK_TEMPLATES.find((template) => template.id === id) ?? null;
    }
    logger.error({ error, id }, "Failed to fetch circle template");
    throw error;
  }
}

/**
 * Record that a template was used to pre-populate a new circle.
 * Performs an atomic increment so concurrent creations don't lose counts.
 */
export async function trackTemplateUsage(id: string): Promise<void> {
  try {
    await prisma.circleTemplate.update({
      where: { id },
      data: { usageCount: { increment: 1 } },
    });
  } catch (error) {
    if (isMissingTableError(error)) {
      logger.warn({ id }, "circle_templates table unavailable; skipping usage tracking");
      return;
    }
    // Usage tracking is best-effort — never fail circle creation because of it.
    logger.error({ error, id }, "Failed to track circle template usage");
  }
}

/** Current usage counts per template id, for analytics surfaces. */
export async function getTemplateUsage(): Promise<Record<string, number>> {
  try {
    const rows = await prisma.circleTemplate.findMany({
      select: { id: true, usageCount: true },
    });
    return Object.fromEntries(rows.map((row) => [row.id, row.usageCount]));
  } catch (error) {
    if (isMissingTableError(error)) {
      return Object.fromEntries(FALLBACK_TEMPLATES.map((t) => [t.id, t.usageCount]));
    }
    logger.error({ error }, "Failed to fetch circle template usage");
    throw error;
  }
}

/** Admin: create a new template. */
export async function createTemplate(input: TemplateInput): Promise<CircleTemplateRow> {
  const row = await prisma.circleTemplate.create({
    data: {
      id: input.id,
      name: input.name,
      description: input.description,
      values: input.values as unknown as object,
      isActive: input.isActive ?? true,
    },
  });
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    values: row.values as CircleTemplate["values"],
    usageCount: row.usageCount,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Admin: update an existing template. */
export async function updateTemplate(
  id: string,
  input: Partial<Omit<TemplateInput, "id">>,
): Promise<CircleTemplateRow> {
  const row = await prisma.circleTemplate.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.values !== undefined
        ? { values: input.values as unknown as object }
        : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    },
  });
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    values: row.values as CircleTemplate["values"],
    usageCount: row.usageCount,
    isActive: row.isActive,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Admin: soft-delete a template by marking it inactive. */
export async function deactivateTemplate(id: string): Promise<CircleTemplateRow> {
  return updateTemplate(id, { isActive: false });
}