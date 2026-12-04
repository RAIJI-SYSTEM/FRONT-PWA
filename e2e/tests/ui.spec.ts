import { test, expect } from "@playwright/test";
import { loginViaKeycloak, pause, settle, showCaption } from "../helpers/accounts";

/**
 * E2E de navegador do FRONT-PWA com login real no Keycloak.
 * Depois do login, valida o início, o histórico e a caixa de mensagens.
 */
test.describe("FRONT-PWA — navegador", () => {
  test("login no Keycloak, início e navegação autenticada", async ({ page }) => {
    await loginViaKeycloak(page, { email: "teste", password: "teste123" });

    await expect(page.getByText("Motoristas, códigos ou viagens")).toBeVisible();
    await expect(page.getByText("Acontecendo agora")).toBeVisible();
    await showCaption(page, "Homepage autenticada — procurando corrida ou encomenda");
    await pause(page, 900);

    // A sessão persiste no reload (localStorage/OIDC)
    await page.reload();
    await expect(page.getByText("Motoristas, códigos ou viagens")).toBeVisible();
    await settle(page, 700);

    for (const [index, path] of ["/corridas", "/mural", "/mensagens"].entries()) {
      await showCaption(page, `Navegando para ${path} (${index + 1}/3)`);
      await page.goto(path);
      await expect(page, `página ${path} deveria continuar autenticada`).not.toHaveURL(/\/login/);
      await settle(page, 800);
    }
  });
});
