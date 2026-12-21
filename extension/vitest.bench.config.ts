import { defineConfig } from "vitest/config";
import path from "path";

// Bench-only config. Deliberately outside vitest.config.ts so the CI suite
// (tests/**/*.test.ts) never picks up timing code. Run: pnpm -C extension bench
export default defineConfig({
  test: {
    environment: "jsdom",
    globals: true,
    include: ["bench/**/*.bench.ts"],
    testTimeout: 120000,
    // No setupFiles on purpose: tests/setup.ts installs fake timers, which
    // freeze every clock (Date.now, performance.now, hrtime) and make
    // benchmarking impossible. Bench targets are pure functions.
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "entrypoints/content"),
    },
  },
});
