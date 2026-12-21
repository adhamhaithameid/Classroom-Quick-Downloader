// Extension lint gate. Type-aware rules catch real runtime bugs
// (unhandled promises, promises passed where a void callback is expected).
// Existing findings live in eslint-suppressions.json: the count may only
// shrink. Run `pnpm lint --prune-suppressions` after fixing some, and never
// add new entries by hand.
import globals from "globals";
import pluginJs from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  {
    ignores: [
      ".output/**",
      ".wxt/**",
      "reports/**",
      "coverage/**",
      ".stryker-tmp/**",
      "public/**",
      "_locales/**",
      "**/*.d.ts",
    ],
  },
  pluginJs.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      globals: { ...globals.browser, ...globals.webextensions },
      parserOptions: {
        projectService: {
          // Config files, the one test that tsconfig.json excludes, and the bench.
          allowDefaultProject: [
            "*.config.ts",
            "vitest.mutation.config.ts",
            "tests/integration-extension-cloudflare.test.ts",
            "bench/detect.bench.ts",
          ],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      // TypeScript already reports undefined names; this rule misreads DOM types.
      "no-undef": "off",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" },
      ],
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": ["error", { checksVoidReturn: { attributes: false } }],
      "@typescript-eslint/await-thenable": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  {
    // Tests may stub loosely; runtime code may not.
    files: ["tests/**/*.{ts,tsx}"],
    languageOptions: { globals: { ...globals.node, ...globals.vitest } },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-floating-promises": "off",
      "@typescript-eslint/no-misused-promises": "off",
      "@typescript-eslint/no-unnecessary-type-assertion": "off",
      "no-useless-assignment": "off",
      "no-control-regex": "off",
    },
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // Node tools; the corpus bookmarklet runs in a page.
    files: ["**/*.{js,mjs,cjs}"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
);
