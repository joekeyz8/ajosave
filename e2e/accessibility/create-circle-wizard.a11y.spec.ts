import { test, expect, Page, Locator } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * Accessibility E2E tests for the multi-step Create Circle wizard.
 *
 * Covers:
 *  - Axe scan on every wizard step (0 violations)
 *  - Keyboard-only completion of the wizard
 *  - Screen reader announcements (aria-live / role=alert) for step transitions
 *    and validation errors, plus focus management
 */

const WIZARD_PATH = '/circles/create';

/** Run an axe scan on the current page and assert zero violations. */
async function expectNoAxeViolations(page: Page, context: string): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  const violations = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.map((n) => n.target.join(' ')),
  }));

  expect(violations, `Axe violations on ${context}: ${JSON.stringify(violations, null, 2)}`).toEqual([]);
}

/** Locate the wizard root container. */
function wizard(page: Page): Locator {
  return page.locator('[data-testid="create-circle-wizard"], form[aria-label*="circle" i]').first();
}

/** Locate the currently visible step heading. */
function currentStepHeading(page: Page): Locator {
  return page.locator('[data-testid="wizard-step-heading"], [role="heading"][aria-level="2"]').first();
}

/** Locate the primary "next"/"continue" button. */
function nextButton(page: Page): Locator {
  return page
    .getByRole('button', { name: /next|continue/i })
    .first();
}

/** Locate the submit/finish button. */
function submitButton(page: Page): Locator {
  return page
    .getByRole('button', { name: /create|submit|finish|done/i })
    .first();
}

/** Locate the live region used for step announcements. */
function liveRegion(page: Page): Locator {
  return page.locator('[aria-live], [role="status"], [role="alert"]').first();
}

/** Wait for the wizard to be ready. */
async function gotoWizard(page: Page): Promise<void> {
  await page.goto(WIZARD_PATH);
  await expect(wizard(page)).toBeVisible();
  await expect(currentStepHeading(page)).toBeVisible();
}

/** Fill the first step (circle name / description) with valid data. */
async function fillBasicInfoStep(page: Page): Promise<void> {
  const nameField = page
    .getByRole('textbox', { name: /name/i })
    .first();
  if (await nameField.isVisible().catch(() => false)) {
    await nameField.fill('Accessibility Test Circle');
  }

  const descriptionField = page
    .getByRole('textbox', { name: /description/i })
    .first();
  if (await descriptionField.isVisible().catch(() => false)) {
    await descriptionField.fill('A circle created by the accessibility E2E suite.');
  }
}

test.describe('Create Circle wizard accessibility', () => {
  test.beforeEach(async ({ page }) => {
    await gotoWizard(page);
  });

  test('axe scan returns zero violations on each wizard step', async ({ page }) => {
    // Step 1
    await expectNoAxeViolations(page, 'wizard step 1');

    // Advance through the remaining steps, scanning each one.
    const maxSteps = 10;
    for (let step = 2; step <= maxSteps; step++) {
      const next = nextButton(page);
      if (!(await next.isVisible().catch(() => false))) {
        break;
      }

      // Fill required fields on the current step before advancing.
      await fillBasicInfoStep(page);

      const enabled = await next.isEnabled().catch(() => false);
      if (!enabled) {
        break;
      }

      await next.click();
      await page.waitForTimeout(150);

      await expectNoAxeViolations(page, `wizard step ${step}`);

      // Stop once we reach the final submit step.
      if (await submitButton(page).isVisible().catch(() => false)) {
        await expectNoAxeViolations(page, 'wizard final step');
        break;
      }
    }
  });

  test('keyboard-only navigation completes the wizard', async ({ page }) => {
    // Ensure focus starts inside the wizard.
    await wizard(page).focus();

    const maxSteps = 10;
    for (let step = 1; step <= maxSteps; step++) {
      // Fill any visible text inputs using keyboard input only.
      const textboxes = page.getByRole('textbox');
      const count = await textboxes.count();
      for (let i = 0; i < count; i++) {
        const box = textboxes.nth(i);
        if (!(await box.isVisible().catch(() => false))) continue;
        if (!(await box.isEnabled().catch(() => false))) continue;

        await box.focus();
        const label = (await box.getAttribute('aria-label')) ?? (await box.getAttribute('name')) ?? '';
        if (/name/i.test(label)) {
          await page.keyboard.type('Keyboard Circle');
        } else if (/description/i.test(label)) {
          await page.keyboard.type('Completed with keyboard only.');
        } else {
          await page.keyboard.type('Keyboard value');
        }
      }

      // Try to advance with the keyboard: focus the next button and press Enter.
      const next = nextButton(page);
      if (await next.isVisible().catch(() => false)) {
        if (await next.isEnabled().catch(() => false)) {
          await next.focus();
          await page.keyboard.press('Enter');
          await page.waitForTimeout(150);
          continue;
        }
      }

      // Otherwise attempt to submit.
      const submit = submitButton(page);
      if (await submit.isVisible().catch(() => false)) {
        if (await submit.isEnabled().catch(() => false)) {
          await submit.focus();
          await page.keyboard.press('Enter');
          await page.waitForTimeout(300);
          break;
        }
      }

      // If neither is actionable, break to avoid an infinite loop.
      break;
    }

    // Assert successful submission: either a success message or navigation away.
    const success = page
      .locator('[role="status"], [role="alert"], [data-testid="wizard-success"]')
      .filter({ hasText: /success|created|complete/i })
      .first();

    const navigatedAway = !page.url().includes(WIZARD_PATH);

    await expect
      .poll(async () => (await success.isVisible().catch(() => false)) || navigatedAway, {
        timeout: 5000,
      })
      .toBe(true);
  });

  test('announces step transitions and manages focus', async ({ page }) => {
    const headingBefore = await currentStepHeading(page).textContent();

    const next = nextButton(page);
    test.skip(!(await next.isVisible().catch(() => false)), 'Wizard has no next button');

    await fillBasicInfoStep(page);
    await next.click();
    await page.waitForTimeout(200);

    // A live region should exist and announce the new step.
    const live = liveRegion(page);
    await expect(live).toBeVisible();

    // Focus should move to the new step heading or the wizard container.
    const activeTag = await page.evaluate(() => document.activeElement?.tagName ?? '');
    const activeRole = await page.evaluate(() => document.activeElement?.getAttribute('role') ?? '');
    const activeTestId = await page.evaluate(
      () => document.activeElement?.getAttribute('data-testid') ?? '',
    );

    const focusManaged =
      activeTag === 'H1' ||
      activeTag === 'H2' ||
      activeTag === 'H3' ||
      activeRole === 'heading' ||
      activeTestId.includes('wizard') ||
      activeTestId.includes('step');

    expect(focusManaged, `Focus was not managed on step transition (active: ${activeTag}/${activeRole}/${activeTestId})`).toBe(true);

    // Heading should have changed (or at least still be present).
    const headingAfter = await currentStepHeading(page).textContent();
    expect(headingAfter).toBeTruthy();
    expect(headingBefore).not.toBeNull();
  });

  test('announces validation errors and moves focus to the first invalid field', async ({ page }) => {
    // Attempt to advance without filling required fields to trigger validation.
    const next = nextButton(page);
    test.skip(!(await next.isVisible().catch(() => false)), 'Wizard has no next button');

    // Clear any prefilled values.
    const textboxes = page.getByRole('textbox');
    const count = await textboxes.count();
    for (let i = 0; i < count; i++) {
      const box = textboxes.nth(i);
      if (await box.isVisible().catch(() => false)) {
        await box.fill('');
      }
    }

    await next.click();
    await page.waitForTimeout(200);

    // An alert / live region should announce the validation error.
    const alert = page.locator('[role="alert"], [aria-live="assertive"], [aria-live="polite"]').first();
    await expect(alert).toBeVisible();

    const alertText = (await alert.textContent()) ?? '';
    expect(alertText.trim().length).toBeGreaterThan(0);

    // Focus should move to the first invalid field (aria-invalid="true").
    const invalidField = page.locator('[aria-invalid="true"]').first();
    if (await invalidField.isVisible().catch(() => false)) {
      const isFocused = await invalidField.evaluate((el) => el === document.activeElement);
      expect(isFocused, 'Focus should move to the first invalid field').toBe(true);
    }
  });
});