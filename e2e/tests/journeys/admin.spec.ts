import { execFileSync } from "node:child_process";
import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  CHAT,
  KONG,
  acceptSeat,
  auth,
  createDriverRide,
  createUser,
  loginViaKeycloak,
  openDirectChat,
  pause,
  requestSeat,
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
 * O fluxo de repasse só tem saldo quando a vaga paga pertence a uma viagem
 * concluída. A API não expõe essa transição para o teste, então o cenário local
 * marca a reserva como PAID e a carona como COMPLETED direto no Postgres.
 */
function runSql(sql: string): string {
  try {
    return execFileSync(
      "docker",
      ["exec", "raiji-postgres", "psql", "-U", "raiji", "-d", "raiji_app", "-v", "ON_ERROR_STOP=1", "-t", "-A", "-c", sql],
      { encoding: "utf8" },
    ).trim();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Postgres local indisponível (docker exec raiji-postgres): ${detail}`);
  }
}

/**
 * Jornada ADMIN dividida em testes de uma única funcionalidade cada.
 * Login real e setup via API são pré-requisitos; nenhum teste acumula
 * funcionalidades não relacionadas.
 */
// Ambiente não destrutivo: as jornadas criam contas/entidades reais, então
// E2E_READONLY=1 as desativa (ui/api continuam rodando porque são read-only).
test.beforeEach(() => {
  test.skip(process.env.E2E_READONLY === "1", "E2E_READONLY=1: jornada destrutiva desativada");
});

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

  test("repasses: registrar Pix", async ({ page, request }) => {
    test.setTimeout(180_000);
    const suffix = uniqueSuffix();
    const driver = await createUser(request, "DRIVER");
    const passenger = await createUser(request, "PASSENGER");
    const admin = await createUser(request, "ADMIN");
    const pixKey = `pix-${suffix}@raiji.test`;
    const note = `Repasse E2E ${suffix}`;

    // Setup via API: carona paga, pedido aceito e chave Pix do motorista.
    const { ride } = await createDriverRide(request, driver.token, {
      pricePerPassenger: "150.00",
      departureInMinutes: 24 * 60,
    });
    const requestId = await requestSeat(request, passenger.token, ride.id, "Passageira Repasse E2E");
    await acceptSeat(request, driver.token, ride.id, requestId);

    const pix = await request.put(`${KONG}/api/drivers/me/pix-key`, {
      headers: auth(driver.token),
      data: { pixKey },
    });
    expect(pix.status(), await pix.text()).toBe(200);

    // O saldo de repasse nasce de vaga PAID em carona COMPLETED. Como a API
    // não expõe essas transições para o teste, o cenário local as aplica no
    // Postgres e confirma que o saldo aparece pela API do admin.
    expect(runSql("SELECT 1")).toBe("1");
    const dbState = runSql(`
      UPDATE ride_passengers
         SET payment_status = 'PAID',
             paid_amount_cents = ROUND(price * 100)::bigint,
             discount_cents = 0,
             paid_at = NOW()
       WHERE id = '${requestId}' AND ride_id = '${ride.id}';
      UPDATE rides
         SET status = 'COMPLETED',
             completed_at = NOW(),
             updated_at = NOW()
       WHERE id = '${ride.id}';
      SELECT rp.payment_status || '|' || rp.paid_amount_cents || '|' || r.status
        FROM ride_passengers rp
        JOIN rides r ON r.id = rp.ride_id
       WHERE rp.id = '${requestId}';
    `);
    const [paymentStatus, paidCents, rideStatus] = (dbState.split(/\r?\n/).filter(Boolean).at(-1) ?? "").split("|");
    expect(paymentStatus).toBe("PAID");
    expect(Number(paidCents)).toBeGreaterThan(0);
    expect(rideStatus).toBe("COMPLETED");

    type Balance = { driverSub: string; pixKey: string | null; amountCents: number; itemCount: number };
    const balancesResponse = await request.get(`${KONG}/api/admin/payouts/balances`, {
      headers: auth(admin.token),
    });
    expect(balancesResponse.status(), await balancesResponse.text()).toBe(200);
    const balances = (await balancesResponse.json()) as Balance[];
    const balance = balances.find((item) => item.driverSub === driver.sub);
    expect(balance, "saldo de repasse do motorista E2E").toBeTruthy();
    expect(balance!.amountCents).toBeGreaterThan(0);
    expect(balance!.pixKey).toBe(pixKey);

    // UI: login, repasses e localização do motorista pela chave Pix única.
    await loginWithRetry(page, admin, "1/5 · Login do admin");
    await expect(page).toHaveURL(/\/homepage/);
    await settle(page, 800);
    await showCaption(page, "1/5 · Login do admin concluído", 1200);

    await page.goto("/mais", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Plataforma", { exact: true })).toBeVisible();
    await showCaption(page, "2/5 · Abrindo Repasses aos motoristas", 1000);
    await page.getByRole("link", { name: /Repasses aos motoristas/i }).click();
    await page.waitForURL("**/admin/repasses", { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Repasses aos motoristas" })).toBeVisible();
    await expect(page.getByText("Total a repassar")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(`Pix: ${pixKey}`)).toBeVisible({ timeout: 20_000 });
    await settle(page, 1000);
    await showCaption(page, "2/5 · Saldo do motorista visível nos repasses", 1500);

    const driverCard = page.locator("div.MuiPaper-root").filter({ hasText: pixKey }).first();
    await expect(driverCard).toBeVisible();
    const registerButton = driverCard.getByRole("button", { name: "Registrar Pix" });
    await expect(registerButton).toBeEnabled();
    await showCaption(page, "3/5 · Abrindo o diálogo Registrar Pix", 1200);
    await registerButton.click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Registrar Pix enviado")).toBeVisible();
    await expect(dialog.getByText(/Confirme que você já enviou/)).toBeVisible();
    await expect(dialog.getByLabel("Observação (opcional)")).toBeVisible();
    await settle(page, 800);
    await showCaption(page, "3/5 · Diálogo do Pix aberto", 1200);

    await showCaption(page, "4/5 · Preenchendo a observação e confirmando", 1200);
    await dialog.getByLabel("Observação (opcional)").fill(note);
    await settle(page, 800);

    const postResponsePromise = page.waitForResponse(
      (response) => response.request().method() === "POST" && response.url().includes("/api/raiji/admin/payouts"),
    );
    await dialog.getByRole("button", { name: "Já enviei" }).click();
    const postResponse = await postResponsePromise;
    expect(postResponse.status()).toBe(200);
    await expect(page.getByText(/registrado\. O motorista foi avisado\./i)).toBeVisible({ timeout: 20_000 });

    // O saldo daquele motorista sai da lista e o repasse entra no histórico.
    await expect(page.getByText(`Pix: ${pixKey}`)).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByText(note, { exact: true })).toBeVisible({ timeout: 20_000 });
    await settle(page, 1200);
    await showCaption(page, "5/5 · Histórico mostra o repasse registrado", 1800);
    await pause(page, 1000);

    // Validação final pela API: saldo zerado e repasse no histórico.
    type Payout = {
      driverSub: string;
      amountCents: number;
      itemCount: number;
      pixKey: string | null;
      note: string | null;
    };
    const afterBalancesResponse = await request.get(`${KONG}/api/admin/payouts/balances`, {
      headers: auth(admin.token),
    });
    expect(afterBalancesResponse.status(), await afterBalancesResponse.text()).toBe(200);
    const afterBalances = (await afterBalancesResponse.json()) as Balance[];
    expect(afterBalances.some((item) => item.driverSub === driver.sub)).toBe(false);

    const historyResponse = await request.get(`${KONG}/api/admin/payouts`, {
      headers: auth(admin.token),
    });
    expect(historyResponse.status(), await historyResponse.text()).toBe(200);
    const history = (await historyResponse.json()) as Payout[];
    const payout = history.find((item) => item.driverSub === driver.sub && item.note === note);
    expect(payout, "repasse no histórico da API").toBeTruthy();
    expect(payout!.amountCents).toBe(balance!.amountCents);
    expect(payout!.pixKey).toBe(pixKey);
    expect(payout!.itemCount).toBe(1);
    await pause(page, 1000);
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
