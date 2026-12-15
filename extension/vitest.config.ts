import { defineConfig } from "vitest/config";
import path from "path";

const coverageProfile = process.env.COVERAGE_PROFILE ?? "default";

const criticalCoverageInclude = [
  "entrypoints/utils/analytics/storage.ts",
  "entrypoints/utils/analytics/flush.ts",
  "entrypoints/utils/analytics/rate-limiter.ts",
  "entrypoints/utils/analytics/detection.ts",
  "entrypoints/background/download-handler.ts",
  "entrypoints/background/message-sender.ts",
  "entrypoints/background/state.ts",
  "entrypoints/background/url-helpers.ts",
];

const runtimeCoverageInclude = [
  "entrypoints/background/download-handler.ts",
  "entrypoints/background/message-sender.ts",
  "entrypoints/background/state.ts",
  "entrypoints/background/url-helpers.ts",
  "entrypoints/utils/analytics/storage.ts",
  "entrypoints/utils/analytics/flush.ts",
  "entrypoints/utils/analytics/rate-limiter.ts",
  "entrypoints/utils/analytics/detection.ts",
];

const runtimeCoverageExclude = [
  "**/*.d.ts",
  "**/node_modules/**",
  "entrypoints/content/translations/**",
  "entrypoints/content/icons.ts",
];

function getCoverageConfig() {
  if (coverageProfile === "critical") {
    return {
      provider: "v8" as const,
      reporter: ["text", "json", "html"],
      all: true,
      include: criticalCoverageInclude,
      exclude: ["**/*.d.ts", "**/node_modules/**"],
      thresholds: {
        lines: 100,
        functions: 100,
        branches: 100,
        statements: 100,
      },
    };
  }

  if (coverageProfile === "runtime") {
    return {
      provider: "v8" as const,
      reporter: ["text", "json", "html"],
      all: true,
      include: runtimeCoverageInclude,
      exclude: runtimeCoverageExclude,
      thresholds: {
        lines: 100,
        functions: 100,
        branches: 100,
        statements: 100,
      },
    };
  }

  // Default profile: every runtime file, so Codecov and the CRAP gate see
  // the whole extension (it used to cover entrypoints/content only).
  // Thresholds are the measured floor on 2026-12-11 (lines 82.6, statements
  // 80.1, functions 83.9, branches 70.6). Raise them as tests land; never
  // lower them.
  return {
    provider: "v8" as const,
    reporter: ["text-summary", "json", "json-summary", "html"],
    include: ["src/**/*.{ts,tsx}", "entrypoints/**/*.{ts,tsx}"],
    exclude: runtimeCoverageExclude,
    thresholds: {
      lines: 82,
      functions: 83,
      branches: 70,
      statements: 80,
    },
  };
}

export default defineConfig({
  test: {
    environment: "jsdom",
    globals: true,
    include: ["tests/**/*.test.ts"],
    testTimeout: 30000,
    hookTimeout: 30000,
    coverage: getCoverageConfig(),
    setupFiles: ["./tests/setup.ts"],
  },
  server: {
    fs: {
      // The adversarial suites import the repo-root simulator (tests/simulator)
      // so production and the pure machine can be tested against ONE failure
      // vocabulary. Allow the repo root, not just the extension workspace.
      allow: [__dirname, path.resolve(__dirname, "..")],
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "entrypoints/content"),
    },
  },
});
