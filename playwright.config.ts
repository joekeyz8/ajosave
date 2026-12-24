import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
    trace: "on-first-retry",
  },
  projects: [
    // Existing functional E2E tests
    {
      name: "chromium",
      testMatch: /e2e\/(?!visual\/|accessibility\/).*\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    // Early exit flow — issue #522
    {
      name: "early-exit",
      testMatch: /e2e\/early-exit\/.*\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    // Accessibility tests — issue #91
    {
      name: "accessibility",
      testMatch: /e2e\/accessibility\/.*\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        // Disable animations for deterministic axe results
        launchOptions: { args: ["--force-prefers-reduced-motion"] },
      },
    },
    // Contribution → payout E2E flow — issue #513
    // Runs against staging with Paystack test mode and Stellar testnet.
    // Triggered nightly by CI (see .github/workflows); failures raise a Slack/email alert.
    {
      name: "contribution-payout",
      testMatch: /e2e\/flows\/contribution-payout\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        baseURL:
          process.env.STAGING_BASE_URL ??
          process.env.PLAYWRIGHT_BASE_URL ??
          "http://localhost:3000",
        // Paystack test mode + Stellar testnet credentials are injected by CI.
        extraHTTPHeaders: {
          "x-e2e-suite": "contribution-payout",
        },
      },
      // Serial execution: the flow depends on ordered steps (create → join → contribute → payout).
      fullyParallel: false,
      workers: 1,
      retries: process.env.CI ? 1 : 0,
      timeout: 120_000,
      expect: {
        timeout: 15_000,
      },
    },
    // Visual regression tests — 1280px viewport (issue #516)
    {
      name: "visual-1280",
      testMatch: /e2e\/visual\/.*\.visual\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        // Disable animations so screenshots are deterministic
        launchOptions: { args: ["--force-prefers-reduced-motion"] },
      },
      // Fail CI on any pixel diff exceeding 0.1% of total pixels
      expect: {
        toHaveScreenshot: {
          maxDiffPixelRatio: 0.001,
          // Store baselines alongside the spec files
          snapshotPathTemplate:
            "{testDir}/visual/__snapshots__/{projectName}/{testFilePath}/{arg}{ext}",
        },
      },
    },
    // Visual regression tests — 768px viewport (issue #516)
    {
      name: "visual-768",
      testMatch: /e2e\/visual\/.*\.visual\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 768, height: 1024 },
        // Disable animations so screenshots are deterministic
        launchOptions: { args: ["--force-prefers-reduced-motion"] },
      },
      expect: {
        toHaveScreenshot: {
          maxDiffPixelRatio: 0.001,
          snapshotPathTemplate:
            "{testDir}/visual/__snapshots__/{projectName}/{testFilePath}/{arg}{ext}",
        },
      },
    },
    // Visual regression tests — 320px viewport (issue #516)
    {
      name: "visual-320",
      testMatch: /e2e\/visual\/.*\.visual\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 320, height: 640 },
        // Disable animations so screenshots are deterministic
        launchOptions: { args: ["--force-prefers-reduced-motion"] },
      },
      expect: {
        toHaveScreenshot: {
          maxDiffPixelRatio: 0.001,
          snapshotPathTemplate:
            "{testDir}/visual/__snapshots__/{projectName}/{testFilePath}/{arg}{ext}",
        },
      },
    },
  ],
});
