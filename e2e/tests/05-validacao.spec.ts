import { test, expect } from "@playwright/test";
import { login } from "./helpers";

/**
 * Regras de validação dos fluxos de publicação: o botão de avançar só habilita
 * quando a rota (origem/destino) foi escolhida. Sem isso, não há chamada à API.
 */
test.describe("Validação dos fluxos de publicação", () => {
  test("nova viagem exige rota antes de procurar motorista", async ({ page }) => {
    await login(page);
    await page.goto("/viagem/nova");

    // Sem rota confirmada, o fluxo não avança para a revisão/publicação
    const confirmar = page.getByRole("button", { name: /confirmar ponto de partida/i });
    await expect(confirmar).toBeVisible();
    await expect(confirmar).toBeDisabled();
    await expect(page.getByRole("button", { name: /procurar motorista/i })).toHaveCount(0);
  });

  test("nova encomenda exige rota antes de continuar", async ({ page }) => {
    await login(page);
    await page.goto("/encomenda/nova");

    const confirmar = page.getByRole("button", { name: /confirmar local de coleta/i });
    await expect(confirmar).toBeVisible();
    await expect(confirmar).toBeDisabled();
    await expect(page.getByRole("button", { name: /^continuar$/i })).toHaveCount(0);
  });

  test("perfil não aceita celular com menos de 10 dígitos", async ({ page }) => {
    await login(page);
    await page.goto("/perfil");

    const celular = page.getByLabel(/celular/i).first();
    await celular.fill("119");
    await page.getByRole("button", { name: /salvar telefone/i }).click();
    await expect(page.getByText(/informe o ddd e o número/i)).toBeVisible({ timeout: 10_000 });
  });
});
