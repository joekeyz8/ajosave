import { test, expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * Accessibility tests for DisputeForm (#535).
 *
 * These tests render the DisputeForm (including its conditional fields and
 * file upload input) and verify:
 *  - axe scan returns 0 violations
 *  - every form field has an associated label
 *  - error messages are linked to fields via aria-describedby
 *  - the file upload input has a descriptive label and instructions
 */

const DISPUTE_FORM_ROUTE = '/disputes/new';

async function gotoDisputeForm(page: Page): Promise<void> {
  await page.goto(DISPUTE_FORM_ROUTE);
  await page.waitForLoadState('networkidle');
  // Wait for the form to be present before running assertions.
  await expect(page.locator('form')).toBeVisible();
}

async function runAxe(page: Page) {
  return new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
}

test.describe('DisputeForm accessibility', () => {
  test.beforeEach(async ({ page }) => {
    await gotoDisputeForm(page);
  });

  test('axe scan returns 0 violations on the default form state', async ({ page }) => {
    const results = await runAxe(page);

    expect(
      results.violations,
      `Axe violations:\n${results.violations
        .map((v) => `${v.id}: ${v.help} (${v.nodes.length} node(s))`)
        .join('\n')}`
    ).toEqual([]);
  });

  test('axe scan returns 0 violations with conditional fields visible', async ({ page }) => {
    // Reveal conditional fields by selecting a dispute reason that triggers them.
    const reasonSelect = page.getByLabel(/reason/i).first();
    if (await reasonSelect.isVisible().catch(() => false)) {
      const options = await reasonSelect.locator('option').all();
      for (const option of options) {
        const value = await option.getAttribute('value');
        if (value) {
          await reasonSelect.selectOption(value).catch(() => undefined);
          const results = await runAxe(page);
          expect(
            results.violations,
            `Axe violations for reason "${value}":\n${results.violations
              .map((v) => `${v.id}: ${v.help} (${v.nodes.length} node(s))`)
              .join('\n')}`
          ).toEqual([]);
        }
      }
    }
  });

  test('axe scan returns 0 violations when validation errors are shown', async ({ page }) => {
    // Submit an empty form to trigger validation errors.
    const submitButton = page
      .locator('form')
      .getByRole('button', { name: /submit|file|send/i })
      .first();
    await submitButton.click();

    // Give validation a moment to render error messages.
    await page.waitForTimeout(250);

    const results = await runAxe(page);
    expect(
      results.violations,
      `Axe violations with validation errors:\n${results.violations
        .map((v) => `${v.id}: ${v.help} (${v.nodes.length} node(s))`)
        .join('\n')}`
    ).toEqual([]);
  });

  test('all form fields have associated labels', async ({ page }) => {
    const fields = page.locator(
      'form input:not([type="hidden"]):not([type="submit"]):not([type="button"]), ' +
        'form select, form textarea'
    );
    const count = await fields.count();
    expect(count, 'Expected DisputeForm to render at least one field').toBeGreaterThan(0);

    for (let i = 0; i < count; i++) {
      const field = fields.nth(i);
      if (!(await field.isVisible().catch(() => false))) continue;

      const id = await field.getAttribute('id');
      const ariaLabel = await field.getAttribute('aria-label');
      const ariaLabelledBy = await field.getAttribute('aria-labelledby');

      let hasLabel = Boolean(ariaLabel && ariaLabel.trim().length > 0);

      if (!hasLabel && ariaLabelledBy) {
        const labelledByIds = ariaLabelledBy.split(/\s+/).filter(Boolean);
        for (const labelId of labelledByIds) {
          const labelEl = page.locator(`#${labelId}`);
          if ((await labelEl.count()) > 0) {
            const text = (await labelEl.first().innerText()).trim();
            if (text.length > 0) hasLabel = true;
          }
        }
      }

      if (!hasLabel && id) {
        const labelForField = page.locator(`label[for="${id}"]`);
        if ((await labelForField.count()) > 0) {
          const text = (await labelForField.first().innerText()).trim();
          if (text.length > 0) hasLabel = true;
        }
      }

      if (!hasLabel) {
        // Fall back to an ancestor label (wrapping label).
        const wrappingLabel = field.locator('xpath=ancestor::label[1]');
        if ((await wrappingLabel.count()) > 0) {
          const text = (await wrappingLabel.first().innerText()).trim();
          if (text.length > 0) hasLabel = true;
        }
      }

      const name = await field.getAttribute('name');
      const type = await field.getAttribute('type');
      expect(
        hasLabel,
        `Field ${name ?? '(no name)'} (type=${type ?? 'n/a'}, id=${id ?? 'none'}) is missing an associated label`
      ).toBe(true);
    }
  });

  test('error messages are linked to fields via aria-describedby', async ({ page }) => {
    // Trigger validation errors by submitting the form empty.
    const submitButton = page
      .locator('form')
      .getByRole('button', { name: /submit|file|send/i })
      .first();
    await submitButton.click();
    await page.waitForTimeout(250);

    const errorMessages = page.locator(
      '[role="alert"], .error, .error-message, [data-testid*="error"], [aria-live="polite"]'
    );
    const errorCount = await errorMessages.count();

    // If the form rendered errors, each visible error must be referenced by a
    // field's aria-describedby (or be an aria-live region announcing the error).
    if (errorCount > 0) {
      for (let i = 0; i < errorCount; i++) {
        const errorEl = errorMessages.nth(i);
        if (!(await errorEl.isVisible().catch(() => false))) continue;

        const errorId = await errorEl.getAttribute('id');
        const isLiveRegion =
          (await errorEl.getAttribute('aria-live')) !== null ||
          (await errorEl.getAttribute('role')) === 'alert';

        if (errorId) {
          const linkedField = page.locator(`[aria-describedby~="${errorId}"]`);
          const linked = (await linkedField.count()) > 0;
          expect(
            linked || isLiveRegion,
            `Error message #${errorId} is not linked to any field via aria-describedby`
          ).toBe(true);
        } else {
          expect(
            isLiveRegion,
            'Error message has no id and is not an aria-live/alert region, so it cannot be associated with a field'
          ).toBe(true);
        }
      }
    }

    // Also verify that any field with aria-invalid="true" references an existing
    // error element via aria-describedby.
    const invalidFields = page.locator('[aria-invalid="true"]');
    const invalidCount = await invalidFields.count();
    for (let i = 0; i < invalidCount; i++) {
      const field = invalidFields.nth(i);
      const describedBy = await field.getAttribute('aria-describedby');
      expect(
        describedBy && describedBy.trim().length > 0,
        'Field marked aria-invalid="true" must reference its error message via aria-describedby'
      ).toBe(true);

      const ids = (describedBy ?? '').split(/\s+/).filter(Boolean);
      for (const id of ids) {
        const target = page.locator(`#${id}`);
        expect(
          await target.count(),
          `aria-describedby references missing element #${id}`
        ).toBeGreaterThan(0);
      }
    }
  });

  test('file upload input has a descriptive label and instructions', async ({ page }) => {
    const fileInput = page.locator('form input[type="file"]').first();
    await expect(fileInput, 'Expected DisputeForm to render a file upload input').toBeVisible();

    const id = await fileInput.getAttribute('id');
    const ariaLabel = await fileInput.getAttribute('aria-label');
    const ariaLabelledBy = await fileInput.getAttribute('aria-labelledby');

    let labelText = '';
    if (ariaLabel) {
      labelText = ariaLabel.trim();
    } else if (ariaLabelledBy) {
      const ids = ariaLabelledBy.split(/\s+/).filter(Boolean);
      for (const labelId of ids) {
        const el = page.locator(`#${labelId}`);
        if ((await el.count()) > 0) {
          labelText += ` ${(await el.first().innerText()).trim()}`;
        }
      }
      labelText = labelText.trim();
    } else if (id) {
      const labelEl = page.locator(`label[for="${id}"]`);
      if ((await labelEl.count()) > 0) {
        labelText = (await labelEl.first().innerText()).trim();
      }
    }
    if (!labelText) {
      const wrappingLabel = fileInput.locator('xpath=ancestor::label[1]');
      if ((await wrappingLabel.count()) > 0) {
        labelText = (await wrappingLabel.first().innerText()).trim();
      }
    }

    expect(
      labelText.length,
      'File upload input must have a descriptive label'
    ).toBeGreaterThan(0);

    // Instructions: either via aria-describedby, aria-label text, or nearby help text.
    const describedBy = await fileInput.getAttribute('aria-describedby');
    let instructionsText = '';

    if (describedBy) {
      const ids = describedBy.split(/\s+/).filter(Boolean);
      for (const descId of ids) {
        const el = page.locator(`#${descId}`);
        if ((await el.count()) > 0) {
          instructionsText += ` ${(await el.first().innerText()).trim()}`;
        }
      }
    }

    // Also consider instructions embedded in the label or a sibling hint element.
    if (!instructionsText.trim()) {
      const hint = page.locator(
        '[data-testid*="file"][data-testid*="hint"], .file-hint, .upload-instructions, .help-text'
      );
      if ((await hint.count()) > 0) {
        instructionsText = (await hint.first().innerText()).trim();
      }
    }

    const combined = `${labelText} ${instructionsText}`.toLowerCase();
    const hasInstructionalContent =
      instructionsText.trim().length > 0 ||
      /(upload|attach|file|pdf|png|jpg|jpeg|max|size|mb|kb|supported|format)/i.test(combined);

    expect(
      hasInstructionalContent,
      'File upload input must provide instructions (e.g. accepted formats or size limits) via aria-describedby or visible help text'
    ).toBe(true);
  });
});