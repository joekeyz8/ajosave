const nextJest = require("next/jest");
const createJestConfig = nextJest({ dir: "./" });

/** @type {import('jest').Config} */
const config = {
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  testEnvironment: "jest-environment-jsdom",
  moduleNameMapper: { "^@/(.*)$": "<rootDir>/src/$1" },
  testPathIgnorePatterns: ["<rootDir>/node_modules/", "<rootDir>/.next/", "<rootDir>/e2e/"],
  testMatch: [
    "<rootDir>/src/**/__tests__/**/*.{ts,tsx}",
    "<rootDir>/src/**/*.{spec,test}.{ts,tsx}",
  ],
  collectCoverageFrom: [
    "src/**/*.{ts,tsx}",
    "!src/**/*.d.ts",
    "!src/**/*.module.css.d.ts",
    "!src/app/layout.tsx",
    "!src/app/error.tsx",
    "!src/app/**/error.tsx",
  ],
  coverageReporters: ["text", "lcov", "json-summary"],
  coverageThreshold: {
    global: {
      lines: 70,
      functions: 70,
      branches: 70,
      statements: 70,
    },
    "./src/lib/payment-state-machine.ts": {
      lines: 100,
      functions: 100,
      branches: 100,
      statements: 100,
    },
    "./src/lib/encryption.ts": {
      lines: 90,
      functions: 90,
      branches: 90,
      statements: 90,
    },
    "./src/lib/lockout.ts": {
      lines: 90,
      functions: 90,
      branches: 90,
      statements: 90,
    },
  },
  // Integration, performance, and chaos tests opt into the Node environment
  // with a `@jest-environment node` file pragma. They rely on testcontainers
  // and real network/database access, so they must never run under jsdom.
  testEnvironmentOptions: {},
  projects: [
    {
      displayName: "unit",
      testEnvironment: "jest-environment-jsdom",
      testMatch: ["<rootDir>/src/**/*.{test,spec}.{ts,tsx}"],
      testPathIgnorePatterns: [
        "<rootDir>/node_modules/",
        "<rootDir>/.next/",
        "<rootDir>/e2e/",
        "<rootDir>/tests/integration/",
        "<rootDir>/tests/performance/",
        "<rootDir>/tests/chaos/",
      ],
    },
    {
      displayName: "integration",
      testEnvironment: "node",
      testMatch: [
        "<rootDir>/tests/integration/**/*.{test,spec}.{ts,tsx}",
        "<rootDir>/tests/performance/**/*.{test,spec}.{ts,tsx}",
        "<rootDir>/tests/chaos/**/*.{test,spec}.{ts,tsx}",
      ],
      testPathIgnorePatterns: ["<rootDir>/node_modules/", "<rootDir>/.next/", "<rootDir>/e2e/"],
      // Integration suites manage their own lifecycle (testcontainers, Redis
      // fault injection) and can be slow; give them a generous timeout.
      testTimeout: 60000,
    },
  ],
};

module.exports = createJestConfig(config);