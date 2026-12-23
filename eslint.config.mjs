
import globals from "globals";
import tseslint from "typescript-eslint";
import js from "@eslint/js";

export default tseslint.config(
  {
    // Global ignores
    ignores: ["dist/", ".archive/", "scripts/eval/results/", ".claude/worktrees/"],
  },
  // Base recommended config
  js.configs.recommended,
  // TypeScript recommended configs
  ...tseslint.configs.recommended,
  // Custom configuration
  {
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.es6,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/explicit-module-boundary-types": "off",
      "no-console": "off",
    },
  }
);
