import { defineConfig, devices } from "@playwright/test";

const FRONT = process.env.FRONT_URL ?? process.env.E2E_BASE_URL ?? "http://localhost:3000";
/**
 * Saída configurável para permitir que as jornadas por tipo de conta rodem em
 * paralelo (cada subagente usa a própria pasta) sem uma execução apagar os
 * vídeos da outra.
 */
const OUTPUT_DIR = process.env.PLAYWRIGHT_OUTPUT_DIR ?? "test-results";
/**
 * Ações do navegador ficam mais lentas para o vídeo de evidência mostrar o
 * que está acontecendo. 900 ms por ação + legendas/pausas deixam as jornadas
 * ~4x a 6x mais lentas que a execução original. Ajuste com PLAYWRIGHT_SLOWMO.
 */
const SLOWMO = Number(process.env.PLAYWRIGHT_SLOWMO ?? 900);
const VIDEO = {
  video: "on" as const,
  videoSize: { width: 1280, height: 720 },
};

/**
 * E2E do FRONT-PWA — todos os vídeos nascem de ações reais na interface.
 *
 * - ui: login Keycloak e navegação autenticada.
 * - api: o BFF do Next e o caminho BFF -> Kong -> monólito/chat.
 * - journeys: uma jornada por tipo de conta (passageiro, motorista, empresa e
 *   admin), do login até o chat, com ações de verdade em cada tela.
 *
 * O teste de "todas as telas" que só carregava a rota foi removido: ele gerava
 * vídeos sem nenhuma interação. A cobertura de telas agora é feita dentro das
 * jornadas, onde cada tela precisa executar uma ação.
 */
export default defineConfig({
  testDir: "./tests",
  outputDir: OUTPUT_DIR,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }], ["./reporters/video-manifest.ts"]],
  use: {
    launchOptions: { slowMo: SLOWMO },
  },
  projects: [
    {
      name: "ui",
      testMatch: /ui\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        baseURL: FRONT,
        trace: "retain-on-failure",
        screenshot: "only-on-failure",
        ...VIDEO,
      },
    },
    {
      name: "api",
      testMatch: /api\.spec\.ts/,
      use: {
        baseURL: FRONT,
        extraHTTPHeaders: { Accept: "application/json" },
        trace: "retain-on-failure",
      },
    },
    {
      /**
       * Jornadas completas por tipo de conta (passageiro, motorista, empresa e
       * admin). Cada teste cria a própria conta, faz login real e percorre o
       * front até o chat. Vídeo ligado em todas para o relatório de evidências.
       */
      name: "journeys",
      testMatch: /journeys\/.*\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        baseURL: FRONT,
        trace: "retain-on-failure",
        screenshot: "only-on-failure",
        viewport: { width: 1280, height: 720 },
        ...VIDEO,
      },
    },
  ],
});
