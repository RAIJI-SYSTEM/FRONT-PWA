import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    // Projeto Android do Capacitor (contém uma cópia do build em assets/public)
    "android/**",
    "build/**",
    "next-env.d.ts",
    // Artefatos de teste e ambientes virtuais (não são código da aplicação)
    "coverage/**",
    "reports/**",
    "test-results/**",
    "load-tests/**",
    "e2e/**",
  ]),
]);

export default eslintConfig;
