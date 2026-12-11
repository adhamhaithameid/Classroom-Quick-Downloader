import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    clearMocks: true,
    testTimeout: 30000,
    hookTimeout: 30000,
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "json", "json-summary"],
      include: ["src/**/*.ts"],
      exclude: ["**/*.d.ts", "**/node_modules/**"],
      // Measured floor on 2026-12-11 (lines 78.0, functions 81.4, branches
      // 65.2, statements 74.7). Raise as tests land; never lower.
      thresholds: {
        lines: 78,
        functions: 81,
        branches: 65,
        statements: 74,
      },
    },
  },
});
