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

async function openTeamTab(page: Page, companyId: string): Promise<void> {
  await openCompanyDetail(page, companyId);
  await showCaption(page, "Empresa — abrindo a aba Equipe", 900);
  await page.getByRole("tab", { name: /Equipe/ }).click();
  await expect(page.getByText("Convidar com código", { exact: true })).toBeVisible({ timeout: 30_000 });
  await settle(page, 1000);
}

/** Empresa com um segundo membro já aceito (gestor), pronto para remoção/transferência. */
async function setupCompanyWithMember(
  request: APIRequestContext,
  owner: E2EUser,
  guest: E2EUser,
): Promise<{ id: string; cnpj: TestCnpj; memberId: string }> {
  const { id, cnpj } = await setupCompanyViaApi(request, owner);
  const invited = await request.post(`${KONG}/api/companies/${id}/members`, {
    headers: auth(owner.token),
    data: { email: guest.email },
  });
  expect(invited.status(), await invited.text()).toBe(201);
  const member = (await invited.json()) as { id: string };
  const accepted = await request.post(`${KONG}/api/companies/invites/${member.id}/accept`, {
    headers: auth(guest.token),
  });
  expect(accepted.status(), await accepted.text()).toBe(200);
  return { id, cnpj, memberId: member.id };
}

/** Pedido aberto no mural impede excluir a empresa; cancela antes do cleanup. */
async function cancelCompanyBoardRequests(
  request: APIRequestContext,
  token: string,
  companyId: string,
): Promise<void> {
  const response = await request.get(`${KONG}/api/board/mine`, { headers: auth(token) });
  if (response.status() !== 200) return;
  const boards = (await response.json()) as Array<{ id: string; companyId: string | null; status: string }>;
  for (const board of boards) {
    if (board.companyId === companyId && board.status === "OPEN") {
      await request.post(`${KONG}/api/board/${board.id}/cancel`, { headers: auth(token) }).catch(() => undefined);
    }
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

// Ambiente não destrutivo: as jornadas criam contas/entidades reais, então
// E2E_READONLY=1 as desativa (ui/api continuam rodando porque são read-only).
test.beforeEach(() => {
  test.skip(process.env.E2E_READONLY === "1", "E2E_READONLY=1: jornada destrutiva desativada");
});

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
      await pause(page, 1800);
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
      await pause(page, 1900);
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

  test("frete público: criar pelo formulário", async ({ page, request }) => {
    test.setTimeout(180_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");
    let companyId: string | undefined;

    try {
      const setup = await setupCompanyViaApi(request, companyUser);
      companyId = setup.id;
      await loginAsCompany(page, companyUser);

      await showCaption(page, "Novo frete — abrindo o formulário da empresa", 900);
      await page.goto(`/empresa/frete/novo?empresa=${encodeURIComponent(setup.id)}`, {
        waitUntil: "domcontentloaded",
      });
      await expect(page.getByText("Motoristas se oferecem", { exact: true })).toBeVisible({ timeout: 30_000 });
      await settle(page, 1000);

      await showCaption(page, "Frete — escolhendo a coleta em São Paulo", 900);
      const origin = page.getByLabel("Coleta", { exact: true });
      await origin.fill("São Paulo");
      const originOption = page.getByRole("option", { name: /São Paulo/ }).first();
      await expect(originOption).toBeVisible({ timeout: 30_000 });
      await originOption.click();
      await expect(origin).toHaveValue("São Paulo");
      await pause(page, 700);

      await showCaption(page, "Frete — escolhendo a entrega em Campinas", 900);
      const destination = page.getByLabel("Entrega", { exact: true });
      await destination.fill("Campinas");
      const destinationOption = page.getByRole("option", { name: /Campinas/ }).first();
      await expect(destinationOption).toBeVisible({ timeout: 30_000 });
      await destinationOption.click();
      await expect(destination).toHaveValue("Campinas");
      await pause(page, 700);

      await showCaption(page, "Frete — data futura, pacote e destinatário", 900);
      // O campo datetime-local é lido no fuso do navegador (UTC no CI), não no de Brasília.
      const desiredAt = await page.evaluate(() => {
        const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
        const p = (n: number) => String(n).padStart(2, "0");
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
      });
      const description = `Caixa E2E ${uniqueSuffix()}`;
      await page.getByLabel("Quando coletar").fill(desiredAt);
      await page.getByRole("radio", { name: /^Pequeno/ }).click();
      await page.getByLabel("O que vai no pacote").fill(description);
      await page.getByLabel("Peso", { exact: true }).fill("2");
      await page.getByLabel("Quem recebe", { exact: true }).fill("João Recebedor E2E");
      await page.getByLabel("Telefone de quem recebe", { exact: true }).fill("(11) 99999-8888");
      await page.getByLabel("Valor sugerido (opcional)").fill("25,00");
      await pause(page, 1000);

      await showCaption(page, "Frete — publicando no mural", 900);
      await page.getByRole("button", { name: "Publicar no mural" }).click();
      await page.waitForURL(/\/mural\?id=/, { timeout: 30_000 });
      const boardId = new URL(page.url()).searchParams.get("id");
      expect(boardId, "id do pedido na URL do mural").toBeTruthy();

      const boardResponse = await request.get(`${KONG}/api/board/${boardId}`, {
        headers: auth(companyUser.token),
      });
      expect(boardResponse.status(), await boardResponse.text()).toBe(200);
      const board = (await boardResponse.json()) as {
        companyId: string | null;
        kind: string;
        status: string;
        description: string | null;
        originCity: string;
        destinationCity: string;
        suggestedPrice: number | null;
      };
      expect(board.companyId).toBe(setup.id);
      expect(board.kind).toBe("PACKAGE");
      expect(board.status).toBe("OPEN");
      expect(board.description).toBe(description);
      expect(board.originCity).toBe("São Paulo");
      expect(board.destinationCity).toBe("Campinas");
      expect(board.suggestedPrice).toBe(25);

      await showCaption(page, "Pedido publicado — confirmado no servidor", 1200);
      await settle(page, 1200);
    } finally {
      if (companyId) await cancelCompanyBoardRequests(request, companyUser.token, companyId);
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });

  test("equipe: remover membro", async ({ page, request }) => {
    test.setTimeout(120_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");
    const guestUser: E2EUser = await createUser(request, "PASSENGER");
    const guestName = userNameOf(guestUser.token, "Paula Passageira");

    try {
      const { id: companyId } = await setupCompanyWithMember(request, companyUser, guestUser);
      await loginAsCompany(page, companyUser);
      await openTeamTab(page, companyId);

      await expect(page.getByRole("tab", { name: /Equipe \(2\)/ })).toBeVisible();
      await expect(page.getByText(guestName, { exact: true })).toBeVisible();
      await showCaption(page, `Equipe — removendo ${guestName}`, 900);

      await page.getByRole("button", { name: `Opções de ${guestName}`, exact: true }).click();
      await page.getByRole("menuitem", { name: "Remover da empresa", exact: true }).click();

      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText("Remover da empresa?", { exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "Remover", exact: true }).click();

      await expect(page.getByText("Pronto.", { exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole("tab", { name: /Equipe \(1\)/ })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(guestName, { exact: true })).toHaveCount(0);
      await showCaption(page, "Membro removido — equipe atualizada", 1200);
      await settle(page, 1200);
    } finally {
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });

  test("equipe: transferir dono", async ({ page, request }) => {
    test.setTimeout(120_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");
    const guestUser: E2EUser = await createUser(request, "PASSENGER");
    const guestName = userNameOf(guestUser.token, "Paula Passageira");

    try {
      const { id: companyId, cnpj } = await setupCompanyWithMember(request, companyUser, guestUser);
      await loginAsCompany(page, companyUser);
      await openTeamTab(page, companyId);

      await expect(page.getByRole("tab", { name: /Equipe \(2\)/ })).toBeVisible();
      await showCaption(page, "Equipe — transferindo o cargo de dono", 900);

      await page.getByRole("button", { name: `Opções de ${guestName}`, exact: true }).click();
      await page.getByRole("menuitem", { name: "Passar o cargo de dono", exact: true }).click();

      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText("Passar o cargo de dono?", { exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "Passar o cargo", exact: true }).click();

      await expect(page.getByText("Cargo passado. Agora você é gestor.", { exact: true })).toBeVisible({
        timeout: 20_000,
      });
      const companyHeading = page.getByRole("heading", { name: new RegExp(escapeRegExp(cnpj.name)) });
      await expect(companyHeading.locator("..").getByText("Gestor", { exact: true })).toBeVisible({
        timeout: 30_000,
      });
      const guestRow = page.getByText(guestName, { exact: true }).locator("..").locator("..");
      await expect(guestRow.getByText("Dono", { exact: true })).toBeVisible();
      await showCaption(page, "Cargo transferido — você é Gestor e ele é Dono", 1500);
      await settle(page, 1500);
    } finally {
      // Depois da transferência, só o novo dono consegue apagar a empresa.
      await deleteCompaniesOfAccount(request, guestUser.token);
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });

  test("empresa: excluir", async ({ page, request }) => {
    test.setTimeout(120_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");
    let companyId: string | undefined;

    try {
      const setup = await setupCompanyViaApi(request, companyUser);
      companyId = setup.id;
      await loginAsCompany(page, companyUser);

      await openCompanyDetail(page, setup.id);
      await showCaption(page, "Dados da empresa — abrindo a aba Dados", 900);
      await page.getByRole("tab", { name: "Dados" }).click();
      await expect(page.getByText("Na Receita Federal", { exact: true })).toBeVisible({ timeout: 30_000 });
      await settle(page, 1000);

      await showCaption(page, "Empresa — excluindo a empresa de teste", 900);
      await page.getByRole("button", { name: new RegExp(`^Excluir ${escapeRegExp(setup.cnpj.name)}$`) }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByText("Excluir a empresa?", { exact: true })).toBeVisible();
      await dialog.getByRole("button", { name: "Excluir", exact: true }).click();

      await page.waitForURL(/\/empresa$/, { timeout: 30_000 });
      await expect(page.getByText("Cadastrar empresa", { exact: true })).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole("link", { name: new RegExp(escapeRegExp(setup.cnpj.name)) })).toHaveCount(0);

      const deleted = await request.get(`${KONG}/api/companies/${setup.id}`, {
        headers: auth(companyUser.token),
      });
      expect(deleted.status(), await deleted.text()).toBe(404);
      await showCaption(page, "Empresa excluída — API retornou 404", 1200);
      await pause(page, 700);
      await settle(page, 1200);
    } finally {
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });

  test("convite: recusar", async ({ page, request }) => {
    test.setTimeout(120_000);

    const companyUser: E2EUser = await createUser(request, "COMPANY");
    const guestUser: E2EUser = await createUser(request, "PASSENGER");

    try {
      const { id: companyId, cnpj } = await setupCompanyViaApi(request, companyUser);
      const invite = await request.post(`${KONG}/api/companies/${companyId}/members`, {
        headers: auth(companyUser.token),
        data: { email: guestUser.email },
      });
      expect(invite.status(), await invite.text()).toBe(201);

      await loginViaKeycloak(page, guestUser);
      await showCaption(page, "Login concluído — convidado autenticado", 800);
      await settle(page, 1000);

      await showCaption(page, "Convite — abrindo a tela Empresa", 900);
      await page.goto("/empresa", { waitUntil: "domcontentloaded" });
      await expect(page.getByText(/Convite para gerenciar/i)).toBeVisible({ timeout: 30_000 });
      await settle(page, 1200);

      await showCaption(page, "Convite recebido — recusando", 900);
      await page.getByRole("button", { name: "Recusar", exact: true }).click();

      await expect(page.getByText(/Convite para gerenciar/i)).toHaveCount(0);
      await expect(page.getByRole("link", { name: new RegExp(escapeRegExp(cnpj.name)) })).toHaveCount(0);
      await expect(page.getByText("Cadastrar empresa", { exact: true })).toBeVisible();

      const mine = await request.get(`${KONG}/api/companies/mine`, { headers: auth(guestUser.token) });
      expect(mine.status(), await mine.text()).toBe(200);
      expect(await mine.json()).toEqual([]);
      await showCaption(page, "Convite recusado — nenhuma empresa na conta", 1200);
      await pause(page, 2500);
      await settle(page, 1200);
    } finally {
      await deleteCompaniesOfAccount(request, companyUser.token);
    }
  });
});
