import { beforeEach, describe, expect, it, vi } from "vitest";
import { goBackTo, previousPath, recordNavigation, replaceTo, resetNavigationForTests } from "@/services/navigation";

/** Simula o histórico do navegador: back() tira a tela do topo, replace() troca o topo */
function fakeBrowser(start: string[]) {
  const history = [...start];
  start.forEach(recordNavigation);
  const router = {
    back: vi.fn(() => {
      history.pop();
      recordNavigation(history[history.length - 1]!);
    }),
    replace: vi.fn((href: string) => {
      history[history.length - 1] = href.split("?")[0]!;
      recordNavigation(history[history.length - 1]!);
    }),
    push: (href: string) => {
      history.push(href.split("?")[0]!);
      recordNavigation(history[history.length - 1]!);
    },
  };
  return { history, router };
}

beforeEach(() => resetNavigationForTests());

describe("voltar sem laço", () => {
  it("detalhe da empresa -> voltar: volta no histórico (não empilha outra /empresa)", () => {
    const { history, router } = fakeBrowser(["/mais", "/empresa", "/empresa/detalhe"]);
    goBackTo(router, "/empresa");
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(history).toEqual(["/mais", "/empresa"]);
    // e o voltar seguinte da /empresa sai para /mais, em vez de cair de novo no detalhe
    expect(previousPath()).toBe("/mais");
  });

  it("sair da empresa: volta para a lista sem deixar /empresa repetida", () => {
    const { history, router } = fakeBrowser(["/mais", "/empresa", "/empresa/detalhe"]);
    goBackTo(router, "/empresa"); // onChanged(left)
    expect(history).toEqual(["/mais", "/empresa"]);
  });

  it("entrou direto no detalhe (ex.: notificação): troca a tela pelo destino", () => {
    const { history, router } = fakeBrowser(["/homepage", "/empresa/detalhe"]);
    goBackTo(router, "/empresa");
    expect(router.replace).toHaveBeenCalledWith("/empresa");
    expect(history).toEqual(["/homepage", "/empresa"]);
    expect(previousPath()).toBe("/homepage");
  });

  it("ignora a query ao comparar (ex.: /empresa?codigo=...)", () => {
    const { router } = fakeBrowser(["/empresa", "/empresa/detalhe"]);
    goBackTo(router, "/empresa?codigo=ABCD-1234");
    expect(router.back).toHaveBeenCalled();
  });

  it("vários vai-e-volta não acumulam telas", () => {
    const { history, router } = fakeBrowser(["/mais", "/empresa"]);
    for (let i = 0; i < 3; i++) {
      router.push("/empresa/detalhe?id=1");
      goBackTo(router, "/empresa");
    }
    expect(history).toEqual(["/mais", "/empresa"]);
  });

  it("replaceTo (redirecionamento) não deixa a tela redirecionada na pilha", () => {
    const { history, router } = fakeBrowser(["/mais", "/empresa/detalhe"]);
    replaceTo(router, "/empresa");
    expect(history).toEqual(["/mais", "/empresa"]);
    expect(previousPath()).toBe("/mais");
  });
});
