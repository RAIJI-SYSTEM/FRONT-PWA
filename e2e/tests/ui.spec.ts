import { test, expect } from "@playwright/test";
import { loginViaKeycloak, pause, settle, showCaption } from "../helpers/accounts";

/**
 * E2E de navegador do FRONT-PWA com login real no Keycloak.
 *
 * Cada teste cobre UMA funcionalidade: entrar na conta ou manter a sessão
 * depois de recarregar. As demais funcionalidades ficam nas jornadas por conta.
 */
test.describe("FRONT-PWA — sessão", () => {
  test("login real no Keycloak", async ({ page }) => {
    await loginViaKeycloak(page, { email: "teste", password: "teste123" });

    await expect(page.getByText("Motoristas, códigos ou viagens")).toBeVisible();
    await expect(page.getByText("Acontecendo agora")).toBeVisible();
    await showCaption(page, "Passo 1/2 — login concluído na homepage");
    await pause(page, 900);
    await settle(page, 700);
  });

  test("sessão persiste após recarregar a página", async ({ page }) => {
    await loginViaKeycloak(page, { email: "teste", password: "teste123" });
    await showCaption(page, "Passo 1/2 — autenticado; recarregando a página");
    await pause(page, 700);

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText("Motoristas, códigos ou viagens")).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo 2/2 — sessão continuou autenticada após o reload");
    await pause(page, 900);
  });
});
