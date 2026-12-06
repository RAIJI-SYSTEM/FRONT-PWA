import type { Page } from "@playwright/test";

/**
 * Ritmo dos testes E2E para os vídeos de evidência.
 *
 * O Playwright já aplica `slowMo` em cada ação (config), mas além disso as
 * jornadas mostram uma legenda do passo e esperam a tela/evento estabilizar
 * antes de seguir. Assim o vídeo mostra claramente o que está acontecendo.
 */

/** Pausa curta, só para o vídeo registrar o estado atual. */
export async function pause(page: Page, ms = 600): Promise<void> {
  await page.waitForTimeout(ms);
}

/** Espera o documento carregar e dá um respiro para a tela pintar. */
export async function settle(page: Page, ms = 600): Promise<void> {
  await page.waitForLoadState("domcontentloaded").catch(() => undefined);
  await page.waitForTimeout(ms);
}

/**
 * Mostra uma legenda fixa no topo da página (não intercepta cliques) para o
 * vídeo deixar claro qual passo está em execução. Deixe `holdMs` alto o
 * suficiente para a legenda aparecer no relatório.
 */
export async function showCaption(page: Page, text: string, holdMs = 1500): Promise<void> {
  try {
    await page.evaluate((caption) => {
      let el = document.getElementById("e2e-caption");
      if (!el) {
        el = document.createElement("div");
        el.id = "e2e-caption";
        el.setAttribute("role", "status");
        document.body.appendChild(el);
      }
      el.textContent = caption;
      el.style.cssText = [
        "position:fixed",
        "z-index:2147483647",
        "left:50%",
        "top:14px",
        "transform:translateX(-50%)",
        "max-width:92vw",
        "padding:10px 18px",
        "border-radius:999px",
        "background:#0f172a",
        "color:#fff",
        "font:600 15px/1.35 system-ui,-apple-system,Segoe UI,sans-serif",
        "text-align:center",
        "box-shadow:0 10px 30px #0006",
        "pointer-events:none",
        "white-space:nowrap",
        "overflow:hidden",
        "text-overflow:ellipsis",
      ].join(";");
    }, text);
  } catch {
    // Navegação/redirect no meio do passo: a legenda é só estética.
  }
  await page.waitForTimeout(holdMs);
}

/** Remove a legenda (opcional; a próxima legenda sobrescreve). */
export async function clearCaption(page: Page): Promise<void> {
  await page.evaluate(() => document.getElementById("e2e-caption")?.remove());
}
