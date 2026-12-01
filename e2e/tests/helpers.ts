import { expect, type Page } from "@playwright/test";

export const USER = {
  username: process.env.E2E_USER ?? "teste",
  password: process.env.E2E_PASSWORD ?? "teste123",
};

/** Faz login pelo fluxo real: PWA -> Keycloak (Authorization Code + PKCE) -> callback. */
export async function login(page: Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: /entrar com e-mail/i }).click();

  // Página de login do Keycloak (servida pelo Kong em /realms/raiji/...)
  await page.waitForURL(/\/realms\/raiji\/protocol\/openid-connect\/auth/, { timeout: 30_000 });
  await page.locator("#username").fill(USER.username);
  await page.locator("#password").fill(USER.password);
  await page.locator("#kc-login").click();

  // Callback do BFF troca o code por token e volta para a homepage
  await page.waitForURL((url) => url.pathname.startsWith("/homepage"), { timeout: 30_000 });
  await expect(page.getByText(/olá,/i).first()).toBeVisible({ timeout: 15_000 });
}

/** Coleta erros de console/página para falhar o teste em caso de regressão de runtime. */
export function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}
