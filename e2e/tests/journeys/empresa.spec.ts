import { test, expect, type APIRequestContext, type BrowserContext, type Page } from "@playwright/test";
import {
  auth,
  createUser,
  deleteCompany,
  FRONT,
  KONG,
  listChatConversations,
  loginViaKeycloak,
  openConversationInUi,
  openDirectChat,
  pause,
  pickFreeTestCnpj,
  sendMessageInChatUi,
  settle,
  showCaption,
  uniqueSuffix,
  userIdOf,
  userNameOf,
  waitForChatMessage,
  type E2EUser,
  type TestCnpj,
} from "../../helpers/accounts";

/**
 * Jornada da conta EMPRESA (PJ):
 * login real no Keycloak, cadastro do CNPJ fantasia pela UI, painel/abas da
 * empresa, "Novo frete" e conversa direta com um motorista até a mensagem
 * chegar no servidor do chat.
 */

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Apaga qualquer empresa da conta (inclusive se o cadastro terminou sem capturar o id). */
async function deleteCompaniesOfAccount(request: APIRequestContext, token: string): Promise<void> {
  const response = await request.get(`${KONG}/api/companies/mine`, { headers: auth(token) });
  if (response.status() !== 200) return;

  for (const company of (await response.json()) as Array<{ id: string }>) {
    await deleteCompany(request, token, company.id).catch(() => undefined);
  }
}

/** CNPJ livre primeiro, seguido dos demais, para o cadastro ter alternativa em caso de corrida. */
async function freeCnpjCandidates(request: APIRequestContext, token: string): Promise<TestCnpj[]> {
  const free = await pickFreeTestCnpj(request, token);
  const response = await request.get(`${KONG}/api/companies/test-cnpjs`, { headers: auth(token) });
  expect(response.status(), await response.text()).toBe(200);
  const all = (await response.json()) as TestCnpj[];
  return [...new Map([free, ...all.filter((item) => !item.registered)].map((item) => [item.cnpj, item])).values()];
}

/**
 * O endpoint /chat/conversations/direct responde 200 (o helper compartilhado
 * espera 201). Não alteramos o helper — recuperamos o id da conversa criada.
 */
async function openDirectConversation(
  request: APIRequestContext,
  token: string,
  target: { userId: string; name: string; role: "driver"; myRole: "company" },
): Promise<string> {
  try {
    return await openDirectChat(request, token, target);
  } catch (error) {
    // A conversa é criada mesmo com o status 200: confirma na listagem.
    const conversations = await listChatConversations(request, token);
    const direct = conversations.find((conversation) => conversation.type === "direct");
    if (!direct) throw error;
    return (direct.id ?? direct._id) as string;
  }
}

/**
 * Cadastra pela UI o primeiro CNPJ de teste livre. Se outro processo cadastrar
 * o CNPJ entre a consulta e o clique, tenta o próximo candidato livre.
 */
async function registerCompanyViaUi(page: Page, cnpjs: TestCnpj[]): Promise<{ id: string; cnpj: TestCnpj }> {
  await showCaption(page, "Empresa — cadastro do CNPJ pela interface", 600);
  await page.goto("/empresa", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("Cadastrar empresa")).toBeVisible({ timeout: 30_000 });
  await settle(page, 1000);

  for (const cnpj of cnpjs) {
    const chip = page.getByRole("button", { name: new RegExp(escapeRegExp(cnpj.name)) });
    if (!(await chip.isVisible().catch(() => false))) continue;

    await showCaption(page, `CNPJ de teste escolhido: ${cnpj.name}`, 600);
    await chip.click();
    await expect(page.getByLabel("CNPJ")).toHaveValue(cnpj.cnpjFormatted);
    await pause(page, 500);

    await showCaption(page, "Consultando o CNPJ na Receita Federal", 600);
    await page.getByRole("button", { name: "Consultar" }).click();

    const register = page.getByRole("button", { name: /É minha empresa/ });
    const already = page.getByText(/já está no Raiji/i);
    await expect(register.or(already)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/Situação na Receita:/)).toBeVisible();
    if (await already.isVisible().catch(() => false)) continue;
    await settle(page, 1000);

    await showCaption(page, "CNPJ confirmado — cadastrando como minha empresa", 600);
    await register.click();
    try {
      await page.waitForURL(/\/empresa\/detalhe\?id=/, { timeout: 30_000 });
      const id = new URL(page.url()).searchParams.get("id");
      expect(id, "id da empresa na URL do painel").toBeTruthy();
      await expect(page.getByRole("heading", { name: new RegExp(escapeRegExp(cnpj.name)) })).toBeVisible({
        timeout: 30_000,
      });
      await settle(page, 1000);
      return { id: id!, cnpj };
    } catch {
      const alerts = await page.locator(".MuiAlert-message").allInnerTexts().catch(() => []);
      if (!alerts.some((text) => /já está cadastrada/i.test(text))) {
        throw new Error(`Cadastro do CNPJ ${cnpj.cnpjFormatted} não abriu o painel: ${alerts.join(" | ")}`);
      }
      // CNPJ ocupado por outra conta: volta para a tela e tenta o próximo livre.
      await page.goto("/empresa", { waitUntil: "domcontentloaded" });
      await expect(page.getByText("Cadastrar empresa")).toBeVisible({ timeout: 30_000 });
    }
  }

  throw new Error("Nenhum CNPJ de teste livre para cadastrar a empresa");
}

test.describe("Jornada EMPRESA (PJ) — CNPJ, painel e chat com motorista", () => {
  test("cadastra o CNPJ pela UI, valida a empresa e conversa com o motorista", async ({ page, request }) => {
    test.setTimeout(180_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");
    const driverUser: E2EUser = await createUser(request, "DRIVER");
    const driverName = userNameOf(driverUser.token, "Marcos Motorista");

    try {
      // 1. Login real da empresa pela tela do Keycloak.
      await loginViaKeycloak(page, companyUser);
      await showCaption(page, "Login concluído — conta EMPRESA autenticada", 600);
      await settle(page, 1000);

      // 2. Cadastro do CNPJ fantasia pela UI (/empresa).
      const free = await pickFreeTestCnpj(request, companyUser.token);
      const others = await request
        .get(`${KONG}/api/companies/test-cnpjs`, { headers: auth(companyUser.token) })
        .then(async (response) => ((await response.json()) as TestCnpj[]).filter((c) => !c.registered));
      const candidates = [...new Map([free, ...others].map((c) => [c.cnpj, c])).values()];

      const { id: companyId, cnpj } = await registerCompanyViaUi(page, candidates);

      // 3. Painel da empresa com os números do mês e as ações principais.
      await expect(page).toHaveURL(new RegExp(`/empresa/detalhe\\?id=${companyId}`));
      await showCaption(page, "Painel da empresa — números do mês", 600);
      await expect(page.getByRole("heading", { name: new RegExp(escapeRegExp(cnpj.name)) })).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByRole("tab", { name: "Painel" })).toBeVisible();
      await expect(page.getByText("Em andamento", { exact: true })).toBeVisible();
      await expect(page.getByText("Ofertas para escolher", { exact: true })).toBeVisible();
      await expect(page.getByText(/^A pagar/)).toBeVisible();
      await expect(page.getByText("Gasto no mês", { exact: true })).toBeVisible();
      await expect(page.getByRole("link", { name: /Nova encomenda/ })).toBeVisible();
      await expect(page.getByRole("link", { name: /Novo frete/ })).toBeVisible();
      await settle(page, 1000);

      // 4. Tela de novo frete ligada à empresa.
      await showCaption(page, "Novo frete — formulário da empresa", 600);
      await page.getByRole("link", { name: /Novo frete/ }).click();
      await expect(page).toHaveURL(/\/empresa\/frete\/novo\?empresa=/);
      await expect(page.getByText("Motoristas se oferecem", { exact: true })).toBeVisible();
      await expect(page.getByText("Direto a um motorista", { exact: true })).toBeVisible();
      await expect(page.getByLabel("Coleta", { exact: true })).toBeVisible();
      await expect(page.getByLabel("Entrega", { exact: true })).toBeVisible();
      await settle(page, 1000);

      // 5. Abas de dados e equipe.
      await page.goto(`/empresa/detalhe?id=${encodeURIComponent(companyId)}`, { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("tab", { name: "Dados" })).toBeVisible({ timeout: 30_000 });
      await showCaption(page, "Aba Dados — informações da Receita Federal", 600);
      await page.getByRole("tab", { name: "Dados" }).click();
      await expect(page.getByText("Na Receita Federal", { exact: true })).toBeVisible();
      await expect(page.getByText("Razão social", { exact: true })).toBeVisible();
      await expect(page.getByLabel("Nome que os motoristas veem")).toBeVisible();
      await expect(page.getByText("No Raiji", { exact: true })).toBeVisible();
      await expect(page.getByText("Excluir empresa", { exact: true })).toBeVisible();
      await settle(page, 1000);

      await showCaption(page, "Aba Equipe — gestores e convites", 600);
      await page.getByRole("tab", { name: /Equipe/ }).click();
      await expect(page.getByText("Convidar com código", { exact: true })).toBeVisible();
      await expect(page.getByText("Convidar por e-mail", { exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: /Gerar código e compartilhar/ })).toBeVisible();
      await settle(page, 1000);

      // 6. Conversa direta criada via API entre a empresa e o motorista.
      await showCaption(page, "Chat — criando conversa direta com o motorista", 500);
      const conversationId = await openDirectConversation(request, companyUser.token, {
        userId: userIdOf(driverUser.token),
        name: driverName,
        role: "driver",
        myRole: "company",
      });

      // 7. Abre a conversa pelo nome do motorista, envia pela UI e confirma no servidor.
      await openConversationInUi(page, driverName);
      await showCaption(page, "Conversa aberta — compositor pronto", 700);
      await pause(page, 500);
      const message = `Olá, ${driverName.split(" ")[0]}! Frete da empresa ${uniqueSuffix()}`;
      await sendMessageInChatUi(page, message);
      await waitForChatMessage(request, driverUser.token, conversationId, message);
      await showCaption(page, "Mensagem confirmada no servidor do chat", 700);
      await settle(page, 1000);
    } finally {
      // 8. Deixa o ambiente limpo: libera o CNPJ para as próximas execuções.
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });

  test("equipe: gerar código e convidar pessoa", async ({ page, request, browser }) => {
    test.setTimeout(240_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");
    const guestUser: E2EUser = await createUser(request, "PASSENGER");
    let guestContext: BrowserContext | null = null;

    try {
      // 1. Empresa autenticada e cadastrada pela UI.
      await loginViaKeycloak(page, companyUser);
      await showCaption(page, "Login concluído — conta EMPRESA autenticada", 600);
      await settle(page, 1000);

      const candidates = await freeCnpjCandidates(request, companyUser.token);
      const { cnpj } = await registerCompanyViaUi(page, candidates);
      await settle(page, 800);

      // 2. Gera o código de convite pela aba Equipe.
      await showCaption(page, "Equipe — gerando código de convite", 700);
      await page.getByRole("tab", { name: /Equipe/ }).click();
      await expect(page.getByText("Convidar com código", { exact: true })).toBeVisible({ timeout: 30_000 });
      await settle(page, 1000);

      // O compartilhamento abre o WhatsApp em outra aba; evita uma aba externa no vídeo.
      await page.evaluate(() => {
        window.open = (() => null) as typeof window.open;
      });
      await page.getByRole("button", { name: /Gerar código e compartilhar/ }).click();
      await expect(page.getByText("Código criado.", { exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)).toBeVisible({ timeout: 20_000 });
      await showCaption(page, "Código de convite gerado e listado", 700);
      await pause(page, 700);

      // 3. Convida a pessoa por e-mail pela UI.
      await showCaption(page, "Convite por e-mail para a pessoa passageira", 700);
      await page.getByLabel("E-mail", { exact: true }).fill(guestUser.email);
      await pause(page, 500);
      await page.getByRole("button", { name: "Convidar", exact: true }).click();
      await expect(page.getByText("Convite enviado.", { exact: true })).toBeVisible({ timeout: 20_000 });
      await settle(page, 1000);

      // 4. A pessoa aceita o convite em um segundo contexto de browser.
      await showCaption(page, "Passageiro — abrindo o convite em outro navegador", 800);
      await pause(page, 500);
      guestContext = await browser.newContext({ baseURL: FRONT, viewport: { width: 1280, height: 720 } });
      const guestPage = await guestContext.newPage();

      await loginViaKeycloak(guestPage, guestUser);
      await showCaption(guestPage, "Login concluído — passageiro autenticado", 900);
      await settle(guestPage, 800);
      await showCaption(guestPage, "Empresa — vendo o convite recebido", 900);
      await guestPage.goto("/empresa", { waitUntil: "domcontentloaded" });
      await expect(guestPage.getByText(/Convite para gerenciar/i)).toBeVisible({ timeout: 30_000 });
      await settle(guestPage, 1200);

      await showCaption(guestPage, "Convite recebido — aceitando", 700);
      await guestPage.getByRole("button", { name: "Aceitar", exact: true }).click();

      const companyCard = guestPage.getByRole("link", { name: new RegExp(escapeRegExp(cnpj.name)) });
      await expect(companyCard).toBeVisible({ timeout: 30_000 });
      await expect(companyCard).toContainText(/Gestor/i);
      await expect(guestPage.getByText(/Convite para gerenciar/i)).toHaveCount(0);
      await showCaption(guestPage, "Convite aceito — empresa na lista do passageiro", 1500);
      await settle(guestPage, 1500);

      await showCaption(page, "Convite aceito pelo passageiro — empresa liberada para ele", 1200);
      await pause(page, 800);
    } finally {
      // 5. Fecha o segundo navegador e libera o CNPJ.
      await guestContext?.close().catch(() => undefined);
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });

  test("dados da empresa: editar nome e telefone", async ({ page, request }) => {
    test.setTimeout(180_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");

    try {
      // 1. Empresa autenticada e cadastrada pela UI.
      await loginViaKeycloak(page, companyUser);
      await showCaption(page, "Login concluído — conta EMPRESA autenticada", 600);
      await settle(page, 1000);

      const candidates = await freeCnpjCandidates(request, companyUser.token);
      const { id: companyId } = await registerCompanyViaUi(page, candidates);
      await settle(page, 800);

      // 2. Aba Dados com os campos editáveis.
      await showCaption(page, "Dados da empresa — editando nome e telefone", 700);
      await page.getByRole("tab", { name: "Dados" }).click();
      await expect(page.getByText("Na Receita Federal", { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByLabel("Nome que os motoristas veem")).toBeVisible();
      await showCaption(page, "Aba Dados aberta — campos editáveis", 900);
      await settle(page, 1200);

      const newName = `Mercado E2E ${uniqueSuffix()}`;
      const newPhone = "(88) 99999-1234";

      await showCaption(page, "Alterando o nome exibido aos motoristas", 700);
      await page.getByLabel("Nome que os motoristas veem").fill(newName);
      await pause(page, 700);

      await showCaption(page, "Alterando o telefone de contato", 700);
      await page.getByLabel("Telefone de contato").fill(newPhone);
      await pause(page, 700);

      // 3. Salva e espera o alerta. A recarga que limpa o aviso é segurada por
      // 1,5 s para o alerta real ficar visível no vídeo e na asserção.
      const companyReload = new RegExp(`/api/raiji/companies/${companyId}$`);
      await page.route(companyReload, async (route) => {
        if (route.request().method() === "GET") {
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
        await route.continue();
      });

      await showCaption(page, "Salvando os dados da empresa", 700);
      await page.getByRole("button", { name: "Salvar", exact: true }).click();
      await expect(page.getByText("Dados salvos.", { exact: true })).toBeVisible({ timeout: 20_000 });
      await showCaption(page, "Dados salvos — atualizando a tela", 1000);
      await settle(page, 1200);

      // 4. Recarrega e confirma que os valores persistiram.
      await showCaption(page, "Recarregando para confirmar a persistência", 900);
      await pause(page, 800);
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByRole("tab", { name: "Dados" })).toBeVisible({ timeout: 30_000 });
      if (!(await page.getByText("Na Receita Federal", { exact: true }).isVisible().catch(() => false))) {
        await page.getByRole("tab", { name: "Dados" }).click();
      }

      await expect(page.getByLabel("Nome que os motoristas veem")).toHaveValue(newName);
      await expect(page.getByLabel("Telefone de contato")).toHaveValue(newPhone);
      await expect(page.getByRole("heading", { name: new RegExp(escapeRegExp(newName)) })).toBeVisible();
      await showCaption(page, "Dados persistidos após recarregar", 1500);
      await settle(page, 1500);
    } finally {
      // 5. Libera o CNPJ para as próximas execuções.
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });
});
