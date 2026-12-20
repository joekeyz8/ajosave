const nextJest = require("next/jest");
const createJestConfig = nextJest({ dir: "./" });

/** @type {import('jest').Config} */
const config = {
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  testEnvironment: "jest-environment-jsdom",
  moduleNameMapper: { "^@/(.*)$": "<rootDir>/src/$1" },
  testPathIgnorePatterns: ["<rootDir>/node_modules/", "<rootDir>/.next/", "<rootDir>/e2e/"],
  collectCoverageFrom: [
    "src/**/*.{ts,tsx}",
    "!src/**/*.d.ts",
    "!src/**/*.module.css.d.ts",
    "!src/app/layout.tsx",
    "!src/app/error.tsx",
    "!src/app/**/error.tsx",
  ],
  coveragePathIgnorePatterns: [
    "<rootDir>/node_modules/",
    "<rootDir>/.next/",
    "<rootDir>/coverage/",
    "<rootDir>/e2e/",
    "src/.*\\.generated\\.ts$",
    "src/.*\\.d\\.ts$",
    "src/.*\\.module\\.css\\.d\\.ts$",
    "src/generated/",
    "src/api/generated/",
    "src/client/generated/",
  ],
  coverageReporters: ["text", "lcov", "json-summary"],
  coverageThreshold: {
    global: {
      lines: 70,
      functions: 70,
      branches: 70,
      statements: 70,
    },
    "./src/server/services/": {
      lines: 70,
      functions: 70,
      branches: 70,
      statements: 70,
    },
    "./src/lib/": {
      lines: 80,
      functions: 80,
      branches: 80,
      statements: 80,
    },
  },
  // Integration tests opt into the Node environment with a file pragma.
  testEnvironmentOptions: {},
};

module.exports = createJestConfig(config);