import { test, expect } from "@playwright/test";
import { login, USER } from "./helpers";

test.describe("Autenticação e sessão", () => {
  test("rota protegida sem sessão redireciona para o login", async ({ page }) => {
    await page.goto("/perfil");
    await expect(page).toHaveURL(/\/login/, { timeout: 20_000 });
    await expect(page.getByRole("button", { name: /entrar com e-mail/i })).toBeVisible();
  });

  test("login com credenciais válidas retorna autenticado para a homepage", async ({ page }) => {
    await login(page);
    await expect(page.getByText(/viajar agora/i).first()).toBeVisible();
    await expect(page.getByText(/olá,/i).first()).toBeVisible();
  });

  test("credenciais inválidas exibem erro e não criam sessão", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: /entrar com e-mail/i }).click();
    await page.waitForURL(/\/realms\/raiji\/protocol\/openid-connect\/auth/);
    await page.locator("#username").fill(USER.username);
    await page.locator("#password").fill("senha-errada-e2e");
    await page.locator("#kc-login").click();

    await expect(page.getByText(/invalid username or password|usuário ou senha inválidos/i)).toBeVisible({
      timeout: 15_000,
    });
    await expect(page).toHaveURL(/\/realms\/raiji\/login-actions\/(authenticate|registration)/);
  });

  test("sair da conta encerra a sessão e volta para o login", async ({ page }) => {
    await login(page);
    await page.goto("/mais");
    await page.getByRole("button", { name: /sair da conta/i }).click();
    await expect(page).toHaveURL(/\/login/, { timeout: 20_000 });

    // Sessão não deve sobreviver ao logout
    const stored = await page.evaluate(() =>
      Object.keys(window.localStorage).filter((k) => /oidc|raiji|session/i.test(k)),
    );
    expect(stored.filter((k) => k.includes("oidc.user"))).toHaveLength(0);
  });
});
