import { test, expect, Page, BrowserContext } from '@playwright/test';

/**
 * E2E coverage for wallet mismatch detection and recovery (#529).
 *
 * The Freighter browser extension is replaced by a deterministic in-page mock
 * injected via `addInitScript`. The mock exposes a `window.freighterApi`
 * surface compatible with the subset of the Freighter API the app uses
 * (`getPublicKey`, `isConnected`, `getNetwork`, `signTransaction`) and a
 * test-only control channel (`window.__freighterMock`) that lets the spec
 * switch the active account at runtime.
 */

const REGISTERED_ADDRESS =
  'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const OTHER_ADDRESS =
  'GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H';

type FreighterMockControl = {
  setAccount: (publicKey: string) => void;
  getAccount: () => string;
  setConnected: (connected: boolean) => void;
  reset: () => void;
};

declare global {
  interface Window {
    __freighterMock?: FreighterMockControl;
    freighterApi?: {
      isConnected: () => Promise<{ isConnected: boolean }>;
      getPublicKey: () => Promise<string>;
      getNetwork: () => Promise<{ network: string; networkPassphrase: string }>;
      signTransaction: (xdr: string) => Promise<{ signedTxXdr: string }>;
    };
  }
}

/**
 * Injected before any app script runs so the app sees the mock on first paint.
 * Kept self-contained (no imports) because it is serialized into the page.
 */
function installFreighterMock(initialAccount: string) {
  let currentAccount = initialAccount;
  let connected = true;

  const control = {
    setAccount(publicKey: string) {
      currentAccount = publicKey;
      window.dispatchEvent(
        new CustomEvent('freighter:accountChanged', {
          detail: { publicKey },
        }),
      );
    },
    getAccount() {
      return currentAccount;
    },
    setConnected(value: boolean) {
      connected = value;
    },
    reset() {
      currentAccount = initialAccount;
      connected = true;
    },
  };

  (window as unknown as { __freighterMock: typeof control }).__freighterMock =
    control;

  (window as unknown as { freighterApi: unknown }).freighterApi = {
    async isConnected() {
      return { isConnected: connected };
    },
    async getPublicKey() {
      if (!connected) {
        throw new Error('Freighter is not connected');
      }
      return currentAccount;
    },
    async getNetwork() {
      return {
        network: 'TESTNET',
        networkPassphrase: 'Test SDF Network ; September 2015',
      };
    },
    async signTransaction(xdr: string) {
      if (!connected) {
        throw new Error('Freighter is not connected');
      }
      return { signedTxXdr: xdr };
    },
  };
}

async function installMock(context: BrowserContext, account: string) {
  await context.addInitScript(installFreighterMock, account);
}

async function switchFreighterAccount(page: Page, publicKey: string) {
  await page.evaluate((key) => {
    const mock = window.__freighterMock;
    if (!mock) {
      throw new Error('Freighter mock is not installed');
    }
    mock.setAccount(key);
  }, publicKey);
}

/**
 * Logs the user in with the registered account. The app is expected to read
 * the Freighter public key during login and persist it as the profile address.
 */
async function loginWithRegisteredAccount(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: /connect wallet|log in|sign in/i }).click();

  // Wait for the app to settle on an authenticated state.
  await expect(page.getByTestId('wallet-address')).toContainText(
    REGISTERED_ADDRESS.slice(0, 6),
    { timeout: 10_000 },
  );
}

test.describe('Wallet mismatch detection and recovery', () => {
  test.beforeEach(async ({ context }) => {
    await installMock(context, REGISTERED_ADDRESS);
  });

  test.afterEach(async ({ page }) => {
    // Best-effort cleanup so a failed test cannot leak mock state.
    await page
      .evaluate(() => {
        window.__freighterMock?.reset();
      })
      .catch(() => {
        /* page may already be closed */
      });
  });

  test('shows the mismatch banner within 2s and resolves via "Switch back"', async ({
    page,
  }) => {
    await loginWithRegisteredAccount(page);

    // Sanity: no banner while accounts match.
    await expect(page.getByTestId('wallet-mismatch-banner')).toHaveCount(0);

    // Switch Freighter to a different account.
    await switchFreighterAccount(page, OTHER_ADDRESS);

    const banner = page.getByTestId('wallet-mismatch-banner');
    await expect(banner).toBeVisible({ timeout: 2_000 });
    await expect(banner).toContainText(/mismatch|different account|wrong wallet/i);

    // "Switch back" should prompt the user to restore the registered account.
    // The mock simulates the user accepting the switch-back prompt.
    await page.getByRole('button', { name: /switch back/i }).click();

    // Simulate Freighter returning to the registered account after the prompt.
    await switchFreighterAccount(page, REGISTERED_ADDRESS);

    await expect(banner).toHaveCount(0, { timeout: 2_000 });
    await expect(page.getByTestId('wallet-address')).toContainText(
      REGISTERED_ADDRESS.slice(0, 6),
    );
  });

  test('"Update profile" updates the stored address and clears the banner', async ({
    page,
  }) => {
    await loginWithRegisteredAccount(page);

    await switchFreighterAccount(page, OTHER_ADDRESS);

    const banner = page.getByTestId('wallet-mismatch-banner');
    await expect(banner).toBeVisible({ timeout: 2_000 });

    await page.getByRole('button', { name: /update profile/i }).click();

    // Banner clears once the profile address matches the active wallet.
    await expect(banner).toHaveCount(0, { timeout: 2_000 });

    // The displayed wallet address reflects the newly stored address.
    await expect(page.getByTestId('wallet-address')).toContainText(
      OTHER_ADDRESS.slice(0, 6),
    );

    // Reload to confirm the address was persisted, not just held in memory.
    await page.reload();
    await expect(page.getByTestId('wallet-address')).toContainText(
      OTHER_ADDRESS.slice(0, 6),
      { timeout: 10_000 },
    );
    await expect(page.getByTestId('wallet-mismatch-banner')).toHaveCount(0);
  });
});