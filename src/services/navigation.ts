/**
 * "Voltar" sem laço: guarda os caminhos das telas visitadas nesta sessão (em memória).
 *
 * O botão voltar das telas de fluxo leva a um destino fixo (ex.: detalhe da empresa -> /empresa).
 * Abrir esse destino como tela NOVA empilha telas repetidas: [Empresa, Detalhe, Empresa], e o
 * voltar da Empresa caía de novo no Detalhe (laço). Aqui: se a tela anterior já é o destino,
 * volta no histórico; senão, TROCA a tela atual pelo destino (sem empilhar).
 *
 * É uma aproximação do histórico do navegador (não há API para lê-lo): um caminho igual ao
 * penúltimo conta como "voltou". Sem informação (ex.: app recém-aberto), troca a tela, que é seguro.
 */
interface BackRouter {
  back(): void;
  replace(href: string): void;
}

const stack: string[] = [];

const pathOf = (href: string) => href.split(/[?#]/)[0] || '/';

/** Chamado a cada mudança de tela (NavigationTracker, no layout raiz) */
export function recordNavigation(pathname: string) {
  if (stack[stack.length - 1] === pathname) return;
  if (stack.length >= 2 && stack[stack.length - 2] === pathname) {
    stack.pop(); // voltou uma tela
    return;
  }
  stack.push(pathname);
}

/** Caminho da tela anterior, se conhecido */
export const previousPath = (): string | null => (stack.length >= 2 ? stack[stack.length - 2]! : null);

/** Troca a tela atual (sem deixar a atual no histórico) */
export function replaceTo(router: BackRouter, href: string) {
  stack.pop();
  router.replace(href);
}

/** Volta para `href`: pelo histórico se ela é a tela anterior, senão trocando a tela atual */
export function goBackTo(router: BackRouter, href: string) {
  if (previousPath() === pathOf(href)) router.back();
  else replaceTo(router, href);
}

export function resetNavigationForTests() {
  stack.length = 0;
}
