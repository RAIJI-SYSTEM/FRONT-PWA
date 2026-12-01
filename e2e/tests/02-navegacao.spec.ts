import { test, expect } from "@playwright/test";
import { login, trackErrors } from "./helpers";

const ROUTES: Array<{ path: string; marker: RegExp }> = [
  { path: "/homepage", marker: /viajar agora/i },
  { path: "/buscar", marker: /^buscar$/i },
  { path: "/viagem/nova", marker: /nova viagem/i },
  { path: "/encomenda/nova", marker: /enviar encomenda/i },
  { path: "/mensagens", marker: /^mensagens$/i },
  { path: "/perfil", marker: /^perfil$/i },
  { path: "/notificacoes", marker: /notificações/i },
  { path: "/corridas", marker: /^corridas$/i },
  { path: "/encomendas", marker: /^encomendas$/i },
];

test.describe("Navegação autenticada (smoke)", () => {
  test("todas as rotas principais carregam sem erro de runtime", async ({ page }) => {
    const errors = trackErrors(page);
    await login(page);

    for (const route of ROUTES) {
      const response = await page.goto(route.path, { waitUntil: "domcontentloaded" });
      expect(response?.status(), `status de ${route.path}`).toBeLessThan(400);
      await expect(page.getByText(route.marker).first(), `marcador de ${route.path}`).toBeVisible({
        timeout: 15_000,
      });
      await expect(page).not.toHaveURL(/\/login/);
    }

    expect(errors, `erros de console: ${errors.join(" | ")}`).toHaveLength(0);
  });

  test("busca mostra o formulário e o estado vazio da região", async ({ page }) => {
    await login(page);
    await page.goto("/buscar");
    await expect(page.getByText(/na região/i).first()).toBeVisible();
    await expect(page.getByText(/por código/i).first()).toBeVisible();
    await expect(page.getByText(/entre cidades/i).first()).toBeVisible();
  });
});
