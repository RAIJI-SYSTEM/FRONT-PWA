import { test, expect } from "@playwright/test";
import { login } from "./helpers";

test.describe("Mensageria no cliente (chat)", () => {
  test("lista conversas e envia mensagem em um grupo", async ({ page }) => {
    await login(page);
    await page.goto("/mensagens");

    // Conversa semeada no ambiente de demonstração
    const grupo = page.getByText(/grupo carga/i).first();
    await expect(grupo).toBeVisible({ timeout: 15_000 });
    await grupo.click();

    await page.waitForURL(/\/mensagens\/conversa/);
    const composer = page.getByLabel(/escreva uma mensagem/i);
    await expect(composer).toBeVisible();

    const texto = `Mensagem E2E ${Date.now()}`;
    await composer.fill(texto);
    await page.getByRole("button", { name: /enviar mensagem/i }).click();

    // A mensagem aparece no log da conversa (confirma persistência via API)
    await expect(page.getByText(texto)).toBeVisible({ timeout: 15_000 });
  });

  test("composer bloqueia envio de mensagem vazia", async ({ page }) => {
    await login(page);
    await page.goto("/mensagens");
    await page.getByText(/grupo carga/i).first().click();
    await page.waitForURL(/\/mensagens\/conversa/);
    // Sem texto/anexo, o botão de enviar dá lugar ao de gravar áudio
    await expect(page.getByRole("button", { name: /gravar mensagem de voz/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /enviar mensagem/i })).toHaveCount(0);
  });
});
