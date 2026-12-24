import { globalIgnores } from "eslint/config";
import coreWebVitals from "eslint-config-next/core-web-vitals";
import typescriptConfig from "eslint-config-next/typescript";

const eslintConfig = [
  ...coreWebVitals,
  ...typescriptConfig,
  {
    rules: {
      // Underscore-prefixed parameters mark intentionally-unused step props.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
  globalIgnores([
    ".next/**",
    ".next-*/**",
    "out/**",
    "node_modules/**",
    "next-env.d.ts",
    "backups/**",
    // Sandbox assets outside the application itself.
    "skills/**",
    "upload/**",
    "download/**",
    "scripts/**",
  ]),
];

export default eslintConfig;
