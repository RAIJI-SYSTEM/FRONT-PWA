import { defineConfig, devices } from "@playwright/test";

/**
 * Configuração dos testes ponta a ponta (E2E) da PWA Raiji.
 *
 * A URL é parametrizável para permitir a mesma suíte em:
 *   - local:      E2E_BASE_URL=http://localhost:3000
 *   - homolog:    E2E_BASE_URL=http://<host>:8000
 *   - produção:   E2E_BASE_URL=https://<domínio>
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "./tests",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: [
    ["list"],
    ["html", { outputFolder: "report", open: "never" }],
    ["junit", { outputFile: "report/results.xml" }],
    ["json", { outputFile: "report/results.json" }],
  ],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
    ignoreHTTPSErrors: true,
  },
  projects: [
    {
      name: "desktop-chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile-chromium",
      use: { ...devices["Pixel 7"] },
    },
  ],
});
