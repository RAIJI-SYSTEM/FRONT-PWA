import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import {
  auth,
  createUser,
  deleteCompany,
  KONG,
  loginViaKeycloak,
  openConversationInUi,
  openDirectChat,
  pause,
  pickFreeTestCnpj,
  registerCompany,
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
 * Jornada EMPRESA (PJ) dividida por funcionalidade: cada teste (e vídeo) cobre
 * uma única ação de negócio. Login e criação da empresa são apenas pré-requisitos.
 */

const INVITE_CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Apaga qualquer empresa da conta (inclusive se o teste falhou antes de capturar o id). */
async function deleteCompaniesOfAccount(request: APIRequestContext, token: string): Promise<void> {
  const response = await request.get(`${KONG}/api/companies/mine`, { headers: auth(token) });
  if (response.status() !== 200) return;

  for (const company of (await response.json()) as Array<{ id: string }>) {
    await deleteCompany(request, token, company.id).catch(() => undefined);
  }
}

/** CNPJ livre primeiro, seguido dos demais, para o cadastro pela UI ter alternativa em caso de corrida. */
async function freeCnpjCandidates(request: APIRequestContext, token: string): Promise<TestCnpj[]> {
  const free = await pickFreeTestCnpj(request, token);
  const response = await request.get(`${KONG}/api/companies/test-cnpjs`, { headers: auth(token) });
  expect(response.status(), await response.text()).toBe(200);
  const all = (await response.json()) as TestCnpj[];
  return [...new Map([free, ...all.filter((item) => !item.registered)].map((item) => [item.cnpj, item])).values()];
}

/** Pré-requisito dos testes de ação: empresa já cadastrada via API. */
async function setupCompanyViaApi(
  request: APIRequestContext,
  user: E2EUser,
): Promise<{ id: string; cnpj: TestCnpj }> {
  const cnpj = await pickFreeTestCnpj(request, user.token);
  const company = await registerCompany(request, user.token, cnpj.cnpj);
  return { id: company.id, cnpj };
}

async function loginAsCompany(page: Page, user: E2EUser): Promise<void> {
  await loginViaKeycloak(page, user);
  await showCaption(page, "Login concluído — conta EMPRESA autenticada", 700);
  await settle(page, 1000);
}

async function openCompanyDetail(page: Page, companyId: string): Promise<void> {
  await page.goto(`/empresa/detalhe?id=${encodeURIComponent(companyId)}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("tab", { name: "Painel" })).toBeVisible({ timeout: 30_000 });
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

test.describe("Jornada EMPRESA (PJ) — ações por funcionalidade", () => {
  test("cadastro de empresa por CNPJ", async ({ page, request }) => {
    test.setTimeout(120_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");

    try {
      await loginAsCompany(page, companyUser);

      const candidates = await freeCnpjCandidates(request, companyUser.token);
      const { id: companyId, cnpj } = await registerCompanyViaUi(page, candidates);

      await expect(page).toHaveURL(new RegExp(`/empresa/detalhe\\?id=${companyId}`));
      await showCaption(page, "Painel da empresa aberto após o cadastro", 1200);
      await expect(page.getByRole("heading", { name: new RegExp(escapeRegExp(cnpj.name)) })).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByRole("tab", { name: "Painel" })).toBeVisible();
      await expect(page.getByText("Em andamento", { exact: true })).toBeVisible();
      await settle(page, 1500);
    } finally {
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });

  test("chat com motorista: enviar mensagem", async ({ page, request }) => {
    test.setTimeout(120_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");
    const driverUser: E2EUser = await createUser(request, "DRIVER");
    const driverName = userNameOf(driverUser.token, "Marcos Motorista");

    try {
      // Pré-requisito: empresa cadastrada e conversa direta já criadas via API.
      await setupCompanyViaApi(request, companyUser);
      const conversationId = await openDirectChat(request, companyUser.token, {
        userId: userIdOf(driverUser.token),
        name: driverName,
        role: "driver",
        myRole: "company",
      });

      await loginAsCompany(page, companyUser);
      await showCaption(page, "Mensagens — abrindo conversa com o motorista", 900);
      await settle(page, 700);

      await openConversationInUi(page, driverName);
      await showCaption(page, "Conversa aberta — compositor pronto", 1000);
      await pause(page, 800);

      const message = `Olá, ${driverName.split(" ")[0]}! Frete da empresa ${uniqueSuffix()}`;
      await sendMessageInChatUi(page, message);
      await waitForChatMessage(request, driverUser.token, conversationId, message);
      await showCaption(page, "Mensagem confirmada no servidor do chat", 1200);
      await settle(page, 1200);
    } finally {
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });

  test("equipe: gerar código de convite", async ({ page, request }) => {
    test.setTimeout(120_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");

    try {
      const { id: companyId } = await setupCompanyViaApi(request, companyUser);
      await loginAsCompany(page, companyUser);

      await openCompanyDetail(page, companyId);
      await showCaption(page, "Empresa — abrindo a aba Equipe", 900);
      await page.getByRole("tab", { name: /Equipe/ }).click();
      await expect(page.getByText("Convidar com código", { exact: true })).toBeVisible({ timeout: 30_000 });
      await settle(page, 1000);

      await showCaption(page, "Equipe — gerando código de convite", 900);
      // O compartilhamento abre o WhatsApp em outra aba; evita uma aba externa no vídeo.
      await page.evaluate(() => {
        window.open = (() => null) as typeof window.open;
      });
      await page.getByRole("button", { name: /Gerar código e compartilhar/ }).click();

      await expect(page.getByText("Código criado.", { exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(INVITE_CODE)).toBeVisible({ timeout: 20_000 });
      await showCaption(page, "Código de convite gerado e listado", 1200);
      await pause(page, 1000);
      await settle(page, 1200);
    } finally {
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });

  test("equipe: convidar por e-mail", async ({ page, request }) => {
    test.setTimeout(120_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");
    const guestUser: E2EUser = await createUser(request, "PASSENGER");

    try {
      const { id: companyId } = await setupCompanyViaApi(request, companyUser);
      await loginAsCompany(page, companyUser);

      await openCompanyDetail(page, companyId);
      await showCaption(page, "Empresa — abrindo a aba Equipe", 900);
      await page.getByRole("tab", { name: /Equipe/ }).click();
      await expect(page.getByText("Convidar por e-mail", { exact: true })).toBeVisible({ timeout: 30_000 });
      await settle(page, 1000);

      await showCaption(page, "Equipe — convidando pessoa por e-mail", 900);
      await page.getByLabel("E-mail", { exact: true }).fill(guestUser.email);
      await pause(page, 700);
      await page.getByRole("button", { name: "Convidar", exact: true }).click();

      await expect(page.getByText("Convite enviado.", { exact: true })).toBeVisible({ timeout: 20_000 });
      await showCaption(page, "Convite por e-mail enviado", 1200);
      await settle(page, 1200);
    } finally {
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });

  test("equipe: aceitar convite", async ({ page, request }) => {
    test.setTimeout(120_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");
    const guestUser: E2EUser = await createUser(request, "PASSENGER");

    try {
      // Pré-requisito: empresa e convite por e-mail criados via API.
      const { id: companyId, cnpj } = await setupCompanyViaApi(request, companyUser);
      const invite = await request.post(`${KONG}/api/companies/${companyId}/members`, {
        headers: auth(companyUser.token),
        data: { email: guestUser.email },
      });
      expect(invite.status(), await invite.text()).toBe(201);

      await loginViaKeycloak(page, guestUser);
      await showCaption(page, "Login concluído — convidado autenticado", 800);
      await settle(page, 1000);

      await showCaption(page, "Empresa — vendo o convite recebido", 900);
      await page.goto("/empresa", { waitUntil: "domcontentloaded" });
      await expect(page.getByText(/Convite para gerenciar/i)).toBeVisible({ timeout: 30_000 });
      await settle(page, 1200);

      await showCaption(page, "Convite recebido — aceitando", 900);
      await page.getByRole("button", { name: "Aceitar", exact: true }).click();

      const companyCard = page.getByRole("link", { name: new RegExp(escapeRegExp(cnpj.name)) });
      await expect(companyCard).toBeVisible({ timeout: 30_000 });
      await expect(companyCard).toContainText(/Gestor/i);
      await expect(page.getByText(/Convite para gerenciar/i)).toHaveCount(0);
      await showCaption(page, "Convite aceito — empresa aparece como Gestor", 1500);
      await pause(page, 700);
      await settle(page, 1500);
    } finally {
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });

  test("dados da empresa: editar nome e telefone", async ({ page, request }) => {
    test.setTimeout(120_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");

    try {
      const { id: companyId } = await setupCompanyViaApi(request, companyUser);
      await loginAsCompany(page, companyUser);

      await openCompanyDetail(page, companyId);
      await showCaption(page, "Dados da empresa — abrindo a aba Dados", 900);
      await page.getByRole("tab", { name: "Dados" }).click();
      await expect(page.getByText("Na Receita Federal", { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByLabel("Nome que os motoristas veem")).toBeVisible();
      await settle(page, 1000);

      const newName = `Mercado E2E ${uniqueSuffix()}`;
      const newPhone = "(88) 99999-1234";

      await showCaption(page, "Alterando o nome exibido aos motoristas", 700);
      await page.getByLabel("Nome que os motoristas veem").fill(newName);
      await pause(page, 700);

      await showCaption(page, "Alterando o telefone de contato", 700);
      await page.getByLabel("Telefone de contato").fill(newPhone);
      await pause(page, 700);

      // A recarga que limpa o aviso é segurada por 1,5 s para o alerta real ficar visível.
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
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });
});
