import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  CHAT,
  auth,
  createUser,
  loginViaKeycloak,
  openDirectChat,
  pause,
  sendChatMessage,
  sendMessageInChatUi,
  settle,
  showCaption,
  uniqueSuffix,
  userNameOf,
  waitForChatMessage,
} from "../../helpers/accounts";

type DirectTarget = {
  userId: string;
  name?: string;
  role: "driver" | "passenger" | "company";
  myRole: "driver" | "passenger" | "company";
};

/**
 * /login é um client component: em dev o clique pode se perder se a página
 * ainda não foi hidratada. Aquece a rota (deixa os chunks em cache e o React
 * pronto) e, se o helper compartilhado ainda assim não sair para o Keycloak,
 * repete uma vez. O helper em si não é alterado.
 */
async function loginWithRetry(
  page: Parameters<typeof loginViaKeycloak>[0],
  user: { email: string; password: string },
  caption: string,
): Promise<void> {
  await page.goto("/login", { waitUntil: "networkidle" });
  // A legenda fica na tela de login antes de o helper navegar para o Keycloak.
  await showCaption(page, caption, 1200);
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await loginViaKeycloak(page, user);
      return;
    } catch (error) {
      if (attempt === 2) throw error;
      await page.goto("/login", { waitUntil: "networkidle" });
    }
  }
}

/**
 * A rota POST /chat/conversations/direct responde 200 no contrato atual do
 * MESSAGE-SERVICE (test/integration/routes.test.ts), mas o helper compartilhado
 * ainda espera 201. Como o helper é compartilhado e não deve ser editado aqui,
 * usamos o helper e, se apenas esse status divergir, recuperamos o id da
 * conversa recém-criada na lista do próprio participante.
 */
async function openDirectConversation(
  request: APIRequestContext,
  token: string,
  target: DirectTarget,
): Promise<string> {
  try {
    return await openDirectChat(request, token, target);
  } catch (error) {
    const response = await request.get(`${CHAT}/conversations?limit=100`, {
      headers: auth(token),
    });
    expect(response.status(), await response.text()).toBe(200);
    const conversations = (await response.json()) as Array<{
      id?: string;
      _id?: string;
      type: string;
      members?: Array<{ userId: string }>;
    }>;
    const created = conversations.find(
      (conversation) =>
        conversation.type === "direct" &&
        conversation.members?.some((member) => member.userId === target.userId),
    );
    if (!created) throw error;
    const id = created.id ?? created._id;
    expect(id, "id da conversa direta criada").toBeTruthy();
    return id!;
  }
}

/**
 * Jornada ADMIN dividida em testes de uma única funcionalidade cada.
 * Login real e setup via API são pré-requisitos; nenhum teste acumula
 * funcionalidades não relacionadas.
 */
test.describe("Jornada ADMIN", () => {
  test("repasses: acesso e dados", async ({ page, request }) => {
    test.setTimeout(120_000);
    const admin = await createUser(request, "ADMIN");

    await loginWithRetry(page, admin, "1/3 · Login do admin");
    await expect(page).toHaveURL(/\/homepage/);
    await settle(page, 800);
    await showCaption(page, "1/3 · Login do admin concluído", 1500);

    await page.goto("/mais", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Plataforma", { exact: true })).toBeVisible();
    await settle(page, 1000);
    await showCaption(page, "2/3 · Plataforma visível no menu Mais", 1500);

    const payoutsLink = page.getByRole("link", { name: /Repasses aos motoristas/i });
    await expect(payoutsLink).toBeVisible();
    await payoutsLink.click();

    await page.waitForURL("**/admin/repasses", { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Repasses aos motoristas" })).toBeVisible();
    await expect(page.getByText("Total a repassar")).toBeVisible({ timeout: 20_000 });
    await settle(page, 1200);
    await showCaption(page, "3/3 · Repasses aos motoristas — dados carregados", 1800);
  });

  test("controle de acesso: passageiro não vê plataforma", async ({ page, request }) => {
    test.setTimeout(120_000);
    const passenger = await createUser(request, "PASSENGER");

    await loginWithRetry(page, passenger, "1/3 · Login do passageiro");
    await expect(page).toHaveURL(/\/homepage/);
    await settle(page, 800);
    await showCaption(page, "1/3 · Login do passageiro concluído", 1500);

    await page.goto("/mais", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Conta", { exact: true })).toBeVisible();
    await settle(page, 1000);
    await showCaption(page, "2/3 · Menu Mais do passageiro", 1500);

    await expect(page.getByText("Plataforma", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Repasses aos motoristas/i })).toHaveCount(0);
    await pause(page, 1200);
    await showCaption(page, "3/3 · Confirmado: sem seção Plataforma", 1800);
  });

  test("chat: admin envia mensagem", async ({ page, request }) => {
    test.setTimeout(150_000);
    const admin = await createUser(request, "ADMIN");
    const driver = await createUser(request, "DRIVER");
    const driverName = userNameOf(driver.token);
    const suffix = uniqueSuffix();

    // Setup via API: conversa direta do admin com o motorista e mensagem dele.
    const driverText = `Olá do motorista ${suffix}`;
    const conversationId = await openDirectConversation(request, admin.token, {
      userId: driver.sub,
      name: driverName,
      role: "driver",
      myRole: "passenger",
    });
    await sendChatMessage(request, driver.token, conversationId, driverText);

    await loginWithRetry(page, admin, "1/5 · Login do admin");
    await expect(page).toHaveURL(/\/homepage/);
    await settle(page, 800);
    await showCaption(page, "1/5 · Login do admin concluído", 1200);

    await page.goto("/mensagens", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Mensagens" })).toBeVisible();
    await showCaption(page, "2/5 · Abrindo Mensagens do admin", 1200);

    const driverConversation = page.getByRole("link").filter({ hasText: driverName }).first();
    await expect(driverConversation).toBeVisible({ timeout: 25_000 });
    await settle(page, 1000);
    await showCaption(page, "3/5 · Conversa com o motorista", 1200);

    await driverConversation.click();
    await expect(page.getByLabel("Escreva uma mensagem")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(driverText)).toBeVisible({ timeout: 20_000 });
    await settle(page, 1000);

    await showCaption(page, "4/5 · Enviando mensagem pela UI", 1200);
    const adminText = `Resposta do admin ${suffix}`;
    await sendMessageInChatUi(page, adminText);
    await waitForChatMessage(request, driver.token, conversationId, adminText);
    await pause(page, 1200);
    await showCaption(page, "5/5 · Mensagem confirmada no servidor", 1800);
  });

  test("moderação: apagar conversa", async ({ page, request }) => {
    test.setTimeout(150_000);
    const admin = await createUser(request, "ADMIN");
    const passenger = await createUser(request, "PASSENGER");
    const driver = await createUser(request, "DRIVER");
    const driverName = userNameOf(driver.token);
    const suffix = uniqueSuffix();

    // Setup via API: conversa passageiro ↔ motorista (o admin não participa).
    const marker = `Mensagem moderação ${suffix}`;
    const conversationId = await openDirectConversation(request, passenger.token, {
      userId: driver.sub,
      name: driverName,
      role: "driver",
      myRole: "passenger",
    });
    await sendChatMessage(request, passenger.token, conversationId, marker);

    await loginWithRetry(page, admin, "1/4 · Login do admin");
    await expect(page).toHaveURL(/\/homepage/);
    await settle(page, 800);
    await showCaption(page, "1/4 · Login do admin concluído", 1200);

    // O admin entra na conversa privada para moderar e vê a mensagem denunciada.
    await showCaption(page, "2/4 · Abrindo a conversa para moderação", 1400);
    await page.goto(`/mensagens/conversa?id=${encodeURIComponent(conversationId)}`, {
      waitUntil: "domcontentloaded",
    });
    await expect(page.getByText(marker).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("log", { name: "Mensagens" })).toBeVisible({ timeout: 20_000 });
    await settle(page, 900);
    await showCaption(page, "2/4 · Conversa aberta: mensagem do participante visível", 1500);

    // O botão de moderação só aparece para admin e apaga a conversa para todos.
    const deleteButton = page.getByRole("button", { name: "Apagar conversa" });
    await expect(deleteButton).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "3/4 · Apagando a conversa pela interface do admin", 1400);
    page.once("dialog", async (dialog) => {
      await dialog.accept();
    });
    await deleteButton.click();
    await page.waitForURL(/\/mensagens$/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Mensagens" })).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "3/4 · Conversa apagada; caixa de entrada vazia", 1500);
    await settle(page, 800);

    // Confirma no servidor que a conversa deixou de existir para o participante.
    await showCaption(page, "4/4 · Confirmando no servidor (404 para o participante)", 1400);
    await expect
      .poll(
        async () => {
          const gone = await request.get(`${CHAT}/conversations/${conversationId}`, {
            headers: auth(passenger.token),
          });
          return gone.status();
        },
        { timeout: 20_000, intervals: [500, 1000, 2000] },
      )
      .toBe(404);
    await pause(page, 1200);
  });
});
