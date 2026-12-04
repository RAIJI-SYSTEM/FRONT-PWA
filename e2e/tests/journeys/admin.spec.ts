import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  CHAT,
  FRONT,
  auth,
  createUser,
  listChatConversations,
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
  caption = "1/6 · Login do admin (Keycloak)",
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
 * Jornada da conta ADMIN (role "admin" + "chat-admin").
 *
 * Cobre o caminho real do front para a área da plataforma e o controle de
 * acesso (passageiro comum não vê a seção "Plataforma"). A moderação do chat
 * é feita pela API oficial do MESSAGE-SERVICE via Kong, porque o app não tem
 * uma tela administrativa de conversas: o admin usa /mensagens como qualquer
 * passageiro e modera (listar usuários e apagar conversa) pela API.
 */
test.describe("Jornada ADMIN", () => {
  test("vê repasses, esconde a plataforma do passageiro e modera o chat", async ({
    page,
    browser,
    request,
  }) => {
    // Duas sessões de browser (admin + passageiro) e criação de 3 contas.
    test.setTimeout(240_000);

    const suffix = uniqueSuffix();
    const admin = await createUser(request, "ADMIN");
    const passenger = await createUser(request, "PASSENGER");
    const driver = await createUser(request, "DRIVER");

    // 1) Login real do admin pela tela do Keycloak (fica gravado no vídeo).
    await loginWithRetry(page, admin);
    await expect(page).toHaveURL(/\/homepage/);
    await settle(page, 1000);
    await showCaption(page, "1/6 · Login do admin concluído — homepage", 1200);

    // 2) A seção "Plataforma" e o atalho de repasses só existem para admin.
    await page.goto("/mais", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Plataforma", { exact: true })).toBeVisible();
    await settle(page, 1000);
    await showCaption(page, "2/6 · Menu Mais — seção Plataforma visível", 1200);

    const payoutsLink = page.getByRole("link", { name: /Repasses aos motoristas/i });
    await expect(payoutsLink).toBeVisible();
    await showCaption(page, "3/6 · Seção Plataforma — abrindo Repasses aos motoristas", 1200);
    await payoutsLink.click();

    await page.waitForURL("**/admin/repasses", { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Repasses aos motoristas" })).toBeVisible();
    await expect(page.getByText("Total a repassar")).toBeVisible({ timeout: 20_000 });
    await settle(page, 1200);
    await showCaption(page, "4/6 · Repasses aos motoristas — tela carregada", 1200);

    // 3) Prova negativa em um contexto isolado: passageiro comum em /mais
    //    não recebe a seção "Plataforma" nem o link de repasses.
    await showCaption(page, "5/6 · Prova negativa — abrindo contexto do passageiro", 1200);
    const passengerContext = await browser.newContext({ baseURL: FRONT });
    try {
      const passengerPage = await passengerContext.newPage();
      await loginWithRetry(passengerPage, passenger, "5/6 · Prova negativa — login do passageiro");
      await passengerPage.goto("/mais", { waitUntil: "domcontentloaded" });
      await expect(passengerPage.getByText("Conta", { exact: true })).toBeVisible();
      await settle(passengerPage, 1000);
      await showCaption(passengerPage, "5/6 · Prova negativa — passageiro sem a seção Plataforma", 1200);

      await expect(passengerPage.getByText("Plataforma", { exact: true })).toHaveCount(0);
      await expect(passengerPage.getByRole("link", { name: /Repasses aos motoristas/i })).toHaveCount(0);
    } finally {
      await passengerContext.close();
    }

    // 4) Cenário de moderação criado pela API: conversa direta passageiro ->
    //    motorista com uma mensagem, usando os tokens reais das contas.
    await showCaption(page, "6/6 · Moderação do chat — preparando a conversa via API", 1200);
    const marker = `Mensagem E2E admin ${suffix}`;
    const conversationId = await openDirectConversation(request, passenger.token, {
      userId: driver.sub,
      name: userNameOf(driver.token),
      role: "driver",
      myRole: "passenger",
    });
    await sendChatMessage(request, passenger.token, conversationId, marker);

    // A tela de mensagens do admin (modo passageiro) abre normalmente, mas a
    // conversa privada entre passageiro e motorista não aparece para ele:
    // moderação é uma operação de API, não uma caixa de entrada global.
    await page.goto("/mensagens", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Mensagens" })).toBeVisible();
    await expect(
      page.getByText("Quando um motorista aceitar sua corrida ou encomenda, vocês podem conversar por aqui."),
    ).toBeVisible({ timeout: 20_000 });
    await settle(page, 1200);
    await showCaption(page, "6/6 · Mensagens do admin — caixa vazia (conversa privada não exposta)", 1200);
    await expect(page.getByText(marker)).toHaveCount(0);

    // 5) Moderação com o token do admin (role chat-admin):
    //    GET /chat/users responde 200 e o admin consegue ver a conversa
    //    mesmo sem ser membro (poder de moderação).
    await showCaption(page, "6/6 · Moderação — GET /chat/users", 1200);
    const usersResponse = await request.get(`${CHAT}/users?limit=100`, {
      headers: auth(admin.token),
    });
    expect(usersResponse.status(), await usersResponse.text()).toBe(200);
    const users = (await usersResponse.json()) as Array<{ keycloakId?: string }>;
    expect(Array.isArray(users)).toBe(true);
    expect(users.length).toBeGreaterThan(0);
    expect(users.every((user) => typeof user.keycloakId === "string")).toBe(true);

    // A lista é paginada por _id e o ambiente acumula contas de outras
    // execuções; buscar pelo id confirma que o usuário do cenário existe.
    const passengerRecord = await request.get(`${CHAT}/users/${passenger.sub}`, {
      headers: auth(admin.token),
    });
    expect(passengerRecord.status(), await passengerRecord.text()).toBe(200);
    await pause(page, 1000);

    await showCaption(page, "6/6 · Moderação — admin consulta a conversa", 1200);
    const visibleToAdmin = await request.get(`${CHAT}/conversations/${conversationId}`, {
      headers: auth(admin.token),
    });
    expect(visibleToAdmin.status(), await visibleToAdmin.text()).toBe(200);
    await pause(page, 1000);

    //    DELETE /chat/conversations/{id} responde 204 ...
    await showCaption(page, "6/6 · Moderação — DELETE /chat/conversations/{id}", 1200);
    const removed = await request.delete(`${CHAT}/conversations/${conversationId}`, {
      headers: auth(admin.token),
    });
    expect(removed.status(), await removed.text()).toBe(204);
    await pause(page, 1000);

    //    ... e a conversa deixa de existir para o participante (404 e fora da lista).
    await showCaption(page, "6/6 · Moderação — conversa removida; participante recebe 404", 1500);
    const gone = await request.get(`${CHAT}/conversations/${conversationId}`, {
      headers: auth(passenger.token),
    });
    expect(gone.status()).toBe(404);

    const remaining = await listChatConversations(request, passenger.token);
    expect(remaining.some((conversation) => (conversation.id ?? conversation._id) === conversationId)).toBe(false);
  });

  test("admin conversa no chat e modera", async ({ page, request }) => {
    test.setTimeout(240_000);

    const suffix = uniqueSuffix();
    const admin = await createUser(request, "ADMIN");
    const driver = await createUser(request, "DRIVER");
    const passenger = await createUser(request, "PASSENGER");
    const driverName = userNameOf(driver.token);

    // 1) Login real do admin.
    await loginWithRetry(page, admin, "1/6 · Login do admin");
    await expect(page).toHaveURL(/\/homepage/);
    await settle(page, 800);
    await showCaption(page, "1/6 · Login do admin concluído", 1500);

    // 2) Atalhos de admin rapidamente (o foco deste teste é o chat).
    await showCaption(page, "2/6 · Atalhos admin: Mais → repasses", 1000);
    await page.goto("/mais", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Plataforma", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: /Repasses aos motoristas/i }).click();
    await page.waitForURL("**/admin/repasses", { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Repasses aos motoristas" })).toBeVisible();
    await settle(page, 800);

    // 3) Conversa real do admin com o motorista: criada pela API, mas o
    //    histórico e a resposta passam pela tela de mensagens do front.
    const driverText = `Olá do motorista ${suffix}`;
    const driverConversationId = await openDirectConversation(request, admin.token, {
      userId: driver.sub,
      name: driverName,
      role: "driver",
      myRole: "passenger",
    });
    await sendChatMessage(request, driver.token, driverConversationId, driverText);

    await page.goto("/mensagens", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Mensagens" })).toBeVisible();
    await showCaption(page, "3/6 · Abrindo Mensagens do admin", 1000);

    // 4) A conversa aparece pelo nome do motorista; abrir mostra o histórico.
    const driverConversation = page.getByRole("link").filter({ hasText: driverName }).first();
    await expect(driverConversation).toBeVisible({ timeout: 25_000 });
    await showCaption(page, "4/6 · Conversa com o motorista", 1000);
    await settle(page, 1000);
    await driverConversation.click();
    await expect(page.getByLabel("Escreva uma mensagem")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(driverText)).toBeVisible({ timeout: 20_000 });
    await settle(page, 1000);

    // 5) Envio real pela UI e confirmação no servidor com o token do motorista.
    await showCaption(page, "5/6 · Enviando mensagem pela UI", 1000);
    const adminText = `Resposta do admin ${suffix}`;
    await sendMessageInChatUi(page, adminText);
    await waitForChatMessage(request, driver.token, driverConversationId, adminText);
    await pause(page, 1200);

    // 6) Moderação: outra conversa (passageiro ↔ motorista) é criada pela API
    //    e apagada pelo token do admin; o participante deixa de vê-la.
    await showCaption(page, "6/6 · Moderação: conversa passageiro ↔ motorista", 1200);
    const marker = `Mensagem moderação ${suffix}`;
    const moderatedId = await openDirectConversation(request, passenger.token, {
      userId: driver.sub,
      name: driverName,
      role: "driver",
      myRole: "passenger",
    });
    await sendChatMessage(request, passenger.token, moderatedId, marker);

    await showCaption(page, "6/6 · Moderação: GET /chat/users (200)", 1000);
    const usersResponse = await request.get(`${CHAT}/users?limit=100`, {
      headers: auth(admin.token),
    });
    expect(usersResponse.status(), await usersResponse.text()).toBe(200);
    await pause(page, 1000);

    await showCaption(page, "6/6 · Moderação: DELETE da conversa (204)", 1000);
    const removed = await request.delete(`${CHAT}/conversations/${moderatedId}`, {
      headers: auth(admin.token),
    });
    expect(removed.status(), await removed.text()).toBe(204);
    await pause(page, 1000);

    await showCaption(page, "6/6 · Moderação: 404 para o passageiro", 1200);
    const gone = await request.get(`${CHAT}/conversations/${moderatedId}`, {
      headers: auth(passenger.token),
    });
    expect(gone.status()).toBe(404);
    await pause(page, 1000);
  });
});
