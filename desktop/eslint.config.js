import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "dist-electron", "release"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: { globals: globals.browser },
    plugins: { "react-hooks": reactHooks, "react-refresh": reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
    },
  },
  {
    files: ["electron/**/*.ts", "vite.config.ts"],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["electron/runtime/**/*.ts", "electron/conversations/**/*.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: ["**/swarm/**", "**/swarm-scheduler*"] }] },
  },
  {
    files: ["src/pages/swarm/**/*.{ts,tsx}", "src/features/thread-view/**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: ["**/conversation-chat", "**/conversation-chat/**"] }] },
  },
  {
    files: ["src/features/thread-view/**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: ["**/conversation-chat", "**/conversation-chat/**", "**/pages/swarm", "**/pages/swarm/**"] }] },
  },
  {
    files: ["tests/**/*.mjs"],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ["electron/**/*.cjs", "tests/**/*.cjs"],
    languageOptions: { globals: { ...globals.node, ...globals.commonjs } },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
);
