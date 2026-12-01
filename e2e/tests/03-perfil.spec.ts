import { test, expect } from "@playwright/test";
import { login } from "./helpers";

test.describe("Perfil e dados do usuário", () => {
  test("perfil exibe nome, e-mail e seções de conta", async ({ page }) => {
    await login(page);
    await page.goto("/perfil");

    await expect(page.getByText(/usuario teste/i).first()).toBeVisible();
    await expect(page.getByText(/teste@raiji\.com/i).first()).toBeVisible();
    await expect(page.getByText(/celular/i).first()).toBeVisible();
  });

  test("notificações abrem com o estado vazio ou lista", async ({ page }) => {
    await login(page);
    await page.goto("/notificacoes");

    await expect(page.getByText(/marcar todas como lidas/i)).toBeVisible();
    await expect(page.getByText(/tudo em dia|não lidas/i).first()).toBeVisible();
  });
});
