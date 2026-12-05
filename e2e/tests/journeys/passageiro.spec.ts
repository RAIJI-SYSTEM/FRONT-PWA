import { fileURLToPath } from "node:url";
import {
  test,
  expect,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Frame,
  type Page,
  type Response,
} from "@playwright/test";
import {
  auth,
  CHAT,
  FRONT,
  acceptSeat,
  createDriverRide,
  createUser,
  createVehicle,
  getDriverCode,
  KONG,
  loginViaKeycloak,
  openConversationInUi,
  pause,
  requestSeat,
  sendChatMessage,
  sendMessageInChatUi,
  settle,
  showCaption,
  userNameOf,
  waitForChatByRide,
  waitForChatMessage,
  type E2EUser,
  type RideInfo,
} from "../../helpers/accounts";

/**
 * Jornada E2E da conta PASSAGEIRO, dividida em um vídeo por funcionalidade.
 *
 * Login real no Keycloak e setup via API (contas, carona, reserva aceita, grupo
 * do chat, notificação) são pré-requisitos — não contam como funcionalidade.
 * Cada teste abaixo executa e verifica apenas a ação do seu título.
 */

/** Login real pela tela do Keycloak, com legenda e respiro para o vídeo. */
async function loginPassenger(page: Page, passenger: E2EUser): Promise<void> {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await showCaption(page, "Passo — login real pela tela do Keycloak", 1400);
  await loginViaKeycloak(page, passenger);
  await showCaption(page, "Passo — sessão autenticada", 1000);
  await pause(page, 600);
}

interface AcceptedRideSetup {
  driver: E2EUser;
  passenger: E2EUser;
  ride: RideInfo;
  bookingId: string;
  passengerName: string;
}

/** Setup via API: motorista, passageira, carona publicada, pedido aceito. */
async function setupAcceptedRide(
  request: APIRequestContext,
  options: { totalSeats?: number; pricePerPassenger?: string } = {},
): Promise<AcceptedRideSetup> {
  const driver = await createUser(request, "DRIVER");
  const passenger = await createUser(request, "PASSENGER");
  const { ride } = await createDriverRide(request, driver.token, {
    totalSeats: options.totalSeats ?? 2,
    pricePerPassenger: options.pricePerPassenger ?? "30.00",
  });
  const passengerName = userNameOf(passenger.token, "Paula Passageira");
  const bookingId = await requestSeat(request, passenger.token, ride.id, passengerName);
  await acceptSeat(request, driver.token, ride.id, bookingId);
  return { driver, passenger, ride, bookingId, passengerName };
}

const isPreferencesPatch = (response: Response) =>
  response.request().method() === "PATCH" && response.url().includes("/api/notifications/preferences");

const PHOTO_FIXTURE = fileURLToPath(new URL("../../fixtures/e2e-photo.png", import.meta.url));

/** Localiza o frame do PaymentElement do Stripe que realmente contém os campos do cartão. */
async function findStripeCardFrame(page: Page): Promise<Frame> {
  let found: Frame | undefined;
  await expect
    .poll(
      async () => {
        for (const frame of page.frames()) {
          if (!frame.url().includes("js.stripe.com")) continue;
          const count = await frame
            .locator('input[autocomplete="cc-number"], input[name="number"]')
            .count()
            .catch(() => 0);
          if (count > 0) {
            found = frame;
            return true;
          }
        }
        return false;
      },
      { timeout: 60_000, intervals: [500, 1000, 2000] },
    )
    .toBe(true);
  if (!found) throw new Error("Frame do cartão do Stripe não encontrado");
  return found;
}

/** Escolhe uma cidade no PlaceAutocomplete (Mapbox) e confirma a seleção. */
async function pickCity(page: Page, label: string, city: string): Promise<void> {
  const input = page.getByLabel(label);
  await input.fill(city);
  const option = page.getByRole("option", { name: new RegExp(`^${city}`) }).first();
  await expect(option).toBeVisible({ timeout: 30_000 });
  await option.click();
  await expect(input).toHaveValue(city);
}

/** Valor para input datetime-local, no fuso do navegador. */
function futureDatetimeLocal(minutesFromNow: number): string {
  const date = new Date(Date.now() + minutesFromNow * 60_000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * Segundo contexto do motorista, com geolocalização perto de Santos.
 * O motorista já tem veículo criado via API; aqui ele só faz login e abre o mural.
 */
async function openDriverBoard(browser: Browser, driver: E2EUser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    baseURL: FRONT,
    viewport: { width: 1280, height: 720 },
    geolocation: { latitude: -23.96, longitude: -46.33 },
    permissions: ["geolocation"],
  });
  const page = await context.newPage();
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await showCaption(page, "Motorista: login real pela tela do Keycloak", 1200);
  await loginViaKeycloak(page, driver);
  await page.goto("/motorista/pedidos?aba=regiao", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Pedidos" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("tab", { name: "Na região" })).toHaveAttribute("aria-selected", "true");
  return { context, page };
}

/** Espera o aviso de aceite gerado pelo evento da reserva. */
async function waitForAcceptedNotification(request: APIRequestContext, passengerToken: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const response = await request.get(`${KONG}/api/notifications?audience=PASSENGER`, {
          headers: auth(passengerToken),
        });
        if (response.status() !== 200) return false;
        const notifications = (await response.json()) as Array<{ kind?: string }>;
        return notifications.some((notification) => notification.kind === "RIDE_REQUEST_ACCEPTED");
      },
      { timeout: 30_000, intervals: [500, 1000, 2000, 3000] },
    )
    .toBe(true);
}

// Ambiente não destrutivo: as jornadas criam contas/entidades reais, então
// E2E_READONLY=1 as desativa (ui/api continuam rodando porque são read-only).
test.beforeEach(() => {
  test.skip(process.env.E2E_READONLY === "1", "E2E_READONLY=1: jornada destrutiva desativada");
});

test.describe("Jornada PASSAGEIRO — funcionalidades", () => {
  test("busca de viagens entre cidades", async ({ page, request }) => {
    test.setTimeout(180_000);
    const driver = await createUser(request, "DRIVER");
    const passenger = await createUser(request, "PASSENGER");
    // Carona real para a busca por cidade encontrar (São Paulo → Campinas).
    const { ride } = await createDriverRide(request, driver.token, {
      originCity: "São Paulo",
      destinationCity: "Campinas",
      departureInMinutes: 2 * 24 * 60,
      totalSeats: 3,
      pricePerPassenger: "25.00",
    });
    await loginPassenger(page, passenger);

    // Homepage: atalho que abre a busca.
    await showCaption(page, "Passo 1/5 — homepage e atalho de busca", 1400);
    await expect(page.getByText("Motoristas, códigos ou viagens")).toBeVisible();
    await expect(page.getByText("Acontecendo agora")).toBeVisible();
    await settle(page, 700);

    await page.getByText("Motoristas, códigos ou viagens").click();
    await expect(page).toHaveURL(/\/buscar/);
    await expect(page.getByRole("heading", { name: "Buscar" })).toBeVisible();

    // Funcionalidade: buscar viagens publicadas entre duas cidades.
    await showCaption(page, "Passo 2/5 — aba Entre cidades", 1400);
    await page.getByRole("tab", { name: "Entre cidades" }).click();
    await expect(page.getByRole("tab", { name: "Entre cidades" })).toHaveAttribute("aria-selected", "true");

    const from = page.getByRole("combobox", { name: "Saindo de (cidade)" });
    const to = page.getByRole("combobox", { name: "Indo para (cidade)" });
    await expect(from).toBeVisible();
    await expect(to).toBeVisible();

    await showCaption(page, "Passo 3/5 — digitando a cidade de origem (São Paulo)", 1400);
    await from.fill("São Paulo");
    const saoPaulo = page.getByRole("option", { name: /^São Paulo\b.*Brasil/i }).first();
    await expect(saoPaulo).toBeVisible({ timeout: 20_000 });
    await saoPaulo.click();
    await pause(page, 600);

    await showCaption(page, "Passo 4/5 — digitando a cidade de destino (Campinas)", 1400);
    await to.fill("Campinas");
    const campinas = page.getByRole("option", { name: /^Campinas\b.*Brasil/i }).first();
    await expect(campinas).toBeVisible({ timeout: 20_000 });
    await campinas.click();
    await pause(page, 600);

    await showCaption(page, "Passo 4/5 — buscando viagens entre as cidades", 1400);
    await page.getByRole("button", { name: "Buscar viagens" }).click();

    // Resultado real da busca: a carona publicada no setup aparece com as cidades.
    // (execuções antigas podem ter deixado outras caronas no mesmo trecho)
    await expect(page.getByText(/\d+ viage(?:m|ns) de São Paulo para Campinas/i)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(ride.destinationCity).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/R\$\s*25,00/).first()).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo 5/5 — viagem encontrada de São Paulo para Campinas", 1600);
    await settle(page, 700);
    await pause(page, 900);
  });

  test("histórico exibe carona aceita", async ({ page, request }) => {
    const { driver, passenger, ride } = await setupAcceptedRide(request);
    const driverName = userNameOf(driver.token, "Marcos Motorista");
    await loginPassenger(page, passenger);

    // Funcionalidade: histórico mostra a reserva aceita, com origem/destino/status.
    await showCaption(page, "Passo — abrindo o histórico de corridas", 1400);
    await page.goto("/corridas", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Corridas" })).toBeVisible();
    await expect(page.getByText(ride.destinationCity).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(ride.originCity).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(driverName).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Agendada").first()).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — carona aceita exibida com motorista e status", 1500);
    await settle(page, 700);
    await showCaption(page, "Passo — histórico carregado com a reserva aceita", 1400);
    await pause(page, 1000);
  });

  test("chat da viagem: envia e recebe mensagem", async ({ page, request }) => {
    const { driver, passenger, ride, passengerName } = await setupAcceptedRide(request);
    const conversationId = await waitForChatByRide(request, driver.token, ride.id);

    // Garante que o grupo já aparece na caixa de entrada da passageira.
    await expect
      .poll(
        async () => {
          const response = await request.get(`${CHAT}/conversations?limit=100`, {
            headers: auth(passenger.token),
          });
          if (response.status() !== 200) return false;
          const conversations = (await response.json()) as Array<{ id?: string; _id?: string }>;
          return conversations.some((conversation) => (conversation.id ?? conversation._id) === conversationId);
        },
        { timeout: 30_000, intervals: [500, 1000, 2000, 3000] },
      )
      .toBe(true);

    await loginPassenger(page, passenger);

    await showCaption(page, "Passo — abrindo a caixa de entrada", 1400);
    await openConversationInUi(page, ride.destinationCity);
    await showCaption(page, "Passo — conversa da viagem aberta", 1400);
    await expect(page.getByRole("heading", { name: new RegExp(ride.destinationCity) })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(ride.originCity).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("log", { name: "Mensagens" })).toBeVisible({ timeout: 20_000 });
    await settle(page, 700);

    // Envia pela UI e confirma a mensagem no servidor.
    await showCaption(page, "Passo — enviando mensagem pela passageira", 1400);
    const passengerMessage = `Olá, motorista! Estou no ponto combinado. ${Date.now()}`;
    await sendMessageInChatUi(page, passengerMessage);
    await expect(page.getByText(passengerMessage).first()).toBeVisible({ timeout: 20_000 });
    await waitForChatMessage(request, driver.token, conversationId, passengerMessage);
    await showCaption(page, "Passo — mensagem confirmada no servidor", 1400);
    await pause(page, 700);

    // Resposta do motorista via API: o chat da UI consulta o servidor periodicamente.
    await showCaption(page, "Passo — motorista respondendo pela API", 1400);
    const driverReply = `Perfeito, ${passengerName.split(" ")[0]}! Chego em 5 minutos. ${Date.now()}`;
    await sendChatMessage(request, driver.token, conversationId, driverReply);
    await expect(page.getByText(driverReply).first()).toBeVisible({ timeout: 30_000 });
    await showCaption(page, "Passo — resposta recebida na UI", 1400);
    await pause(page, 1000);
  });

  test("perfil: editar telefone", async ({ page, request }) => {
    const passenger = await createUser(request, "PASSENGER");
    const phoneDigits = String(Date.now()).slice(-8);
    const phone = `(11) 9${phoneDigits.slice(0, 4)}-${phoneDigits.slice(4)}`;
    await loginPassenger(page, passenger);

    // Funcionalidade: salvar telefone e provar que persistiu após recarregar.
    await showCaption(page, "Passo — abrindo o perfil", 1200);
    await page.goto("/perfil", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Perfil" })).toBeVisible();
    const phoneInput = page.getByLabel("Celular");
    await expect(phoneInput).toBeVisible({ timeout: 20_000 });
    await settle(page, 700);
    await showCaption(page, "Passo — editando o telefone", 1500);
    await phoneInput.fill(phone);
    await expect(phoneInput).toHaveValue(phone);
    await pause(page, 600);
    await page.getByRole("button", { name: "Salvar telefone" }).click();
    await expect(page.getByText("Telefone salvo.")).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — telefone salvo; recarregando para confirmar", 1500);
    await pause(page, 700);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByLabel("Celular")).toHaveValue(phone, { timeout: 20_000 });
    await showCaption(page, "Passo — telefone persistiu após recarregar", 1500);
    await settle(page, 700);
  });

  test("configurações: tema escuro", async ({ page, request }) => {
    const passenger = await createUser(request, "PASSENGER");
    await loginPassenger(page, passenger);

    // Funcionalidade: escolher o tema escuro e ver a seleção persistida.
    await showCaption(page, "Passo — abrindo as configurações", 1200);
    await page.goto("/configuracoes", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Configurações" })).toBeVisible();
    const darkTheme = page.getByRole("radio", { name: /^Escuro/ });
    await expect(darkTheme).toBeVisible({ timeout: 20_000 });
    await settle(page, 600);
    await showCaption(page, "Passo — selecionando o tema escuro", 1500);
    await darkTheme.click();
    await expect(darkTheme).toHaveAttribute("aria-checked", "true");
    await showCaption(page, "Passo — tema escuro aplicado", 1400);
    await pause(page, 700);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("radio", { name: /^Escuro/ })).toHaveAttribute("aria-checked", "true", {
      timeout: 20_000,
    });
    await showCaption(page, "Passo — tema escuro persistiu após recarregar", 1400);
    await settle(page, 700);
  });

  test("configurações: preferência de notificações", async ({ page, request }) => {
    const passenger = await createUser(request, "PASSENGER");
    await loginPassenger(page, passenger);

    // Funcionalidade: desligar promoções aguardando o PATCH real e recarregar.
    await showCaption(page, "Passo — abrindo as configurações de notificações", 1400);
    await page.goto("/configuracoes", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Configurações" })).toBeVisible();
    const promoSwitch = page.getByRole("switch", { name: "Notificações de promoções" });
    await expect(promoSwitch).toBeVisible({ timeout: 20_000 });
    await settle(page, 600);

    // Se uma execução anterior deixou a preferência desligada, normaliza antes.
    if (!(await promoSwitch.isChecked())) {
      const onResponse = page.waitForResponse(isPreferencesPatch);
      await promoSwitch.click();
      await onResponse;
      await expect(promoSwitch).toBeChecked();
    }

    await showCaption(page, "Passo — desligando as notificações de promoções", 1400);
    const offResponse = page.waitForResponse(isPreferencesPatch);
    await promoSwitch.click();
    await offResponse;
    await expect(promoSwitch).not.toBeChecked();
    await showCaption(page, "Passo — preferência salva pelo PATCH", 1400);
    await pause(page, 700);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("switch", { name: "Notificações de promoções" })).not.toBeChecked({
      timeout: 20_000,
    });
    await showCaption(page, "Passo — preferência persistiu desligada", 1400);
    await settle(page, 700);
  });

  test("busca por código do motorista", async ({ page, request }) => {
    const driver = await createUser(request, "DRIVER");
    const passenger = await createUser(request, "PASSENGER");
    const { ride } = await createDriverRide(request, driver.token);
    const driverCode = await getDriverCode(request, driver.token);
    const driverName = userNameOf(driver.token, "Marcos Motorista");
    const formattedCode = `${driverCode.slice(0, 4)}-${driverCode.slice(4)}`;
    await loginPassenger(page, passenger);

    // Funcionalidade: localizar o motorista e a carona pelo código.
    await showCaption(page, "Passo — abrindo a busca por código", 1400);
    await page.goto("/buscar", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Buscar" })).toBeVisible();
    await page.getByRole("tab", { name: "Código" }).click();
    await expect(page.getByRole("tab", { name: "Código" })).toHaveAttribute("aria-selected", "true");
    const codeInput = page.getByLabel("Código do motorista");
    await expect(codeInput).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — digitando o código do motorista", 1400);
    await codeInput.fill(formattedCode);
    await expect(page.getByText(driverName).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(ride.originCity).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(formattedCode).first()).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — motorista, código e carona encontrados", 1500);
    await settle(page, 700);
    await pause(page, 800);
  });

  test("notificações: marcar como lidas e apagar", async ({ page, request }) => {
    const { passenger, ride } = await setupAcceptedRide(request);

    // O aceite gera o aviso via evento; confirma na API antes de abrir a tela.
    await expect
      .poll(
        async () => {
          const response = await request.get(`${KONG}/api/notifications?audience=PASSENGER`, {
            headers: auth(passenger.token),
          });
          if (response.status() !== 200) return false;
          const notifications = (await response.json()) as Array<{ kind?: string }>;
          return notifications.some((notification) => notification.kind === "RIDE_REQUEST_ACCEPTED");
        },
        { timeout: 30_000, intervals: [500, 1000, 2000, 3000] },
      )
      .toBe(true);

    await loginPassenger(page, passenger);

    // Funcionalidade: ler o aceite, marcar tudo como lido e apagar uma notificação.
    await showCaption(page, "Passo — abrindo as notificações", 1400);
    await page.goto("/notificacoes", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Notificações" })).toBeVisible();
    await expect(page.getByText("Vaga confirmada").first()).toBeVisible({ timeout: 30_000 });
    await showCaption(page, "Passo — aceite da carona recebido; marcando como lidas", 1400);
    await page.getByRole("button", { name: "Marcar todas como lidas" }).click();
    await expect(page.getByText("Tudo em dia")).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — todas as notificações marcadas como lidas", 1400);
    await pause(page, 700);

    const deleteButtons = page.getByRole("button", { name: /^Apagar notificação:/ });
    await expect(deleteButtons.first()).toBeVisible({ timeout: 20_000 });
    const beforeDelete = await deleteButtons.count();
    const deletedLabel = await deleteButtons.first().getAttribute("aria-label");
    await showCaption(page, "Passo — apagando a primeira notificação", 1400);
    await deleteButtons.first().click();
    if (deletedLabel) {
      await expect(page.getByRole("button", { name: deletedLabel, exact: true })).toHaveCount(0);
    }
    await expect(deleteButtons).toHaveCount(beforeDelete - 1);
    await showCaption(page, "Passo — notificação removida da lista", 1400);
    await pause(page, 800);
  });

  test("recompensas: assistir anúncio curto", async ({ page, request }) => {
    const passenger = await createUser(request, "PASSENGER");
    await loginPassenger(page, passenger);

    // Funcionalidade: assistir ao anúncio curto até liberar e creditar o progresso.
    await showCaption(page, "Passo — abrindo as recompensas", 1400);
    await page.goto("/recompensas", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Recompensas" })).toBeVisible();
    const progress = page.getByRole("progressbar", { name: "Progresso da missão" });
    await expect(progress).toBeVisible({ timeout: 20_000 });
    await expect(progress).toHaveAttribute("aria-valuenow", "0");
    await showCaption(page, "Passo — missão em 0 de 3; assistindo ao anúncio curto", 1400);
    await pause(page, 700);
    await page.getByRole("button", { name: "Anúncio curto (+1)" }).click();
    await expect(page.getByText("Anúncio de teste")).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — anúncio curto em andamento (5 s)", 1200);
    const rewardButton = page.getByRole("button", { name: "Fechar e receber recompensa" });
    await expect(rewardButton).toBeEnabled({ timeout: 20_000 });
    await rewardButton.click();
    await expect(progress).toHaveAttribute("aria-valuenow", "1", { timeout: 20_000 });
    await showCaption(page, "Passo — recompensa creditada na missão", 1500);
    await pause(page, 1000);
  });

  test("reserva: cancelar", async ({ page, request }) => {
    const { passenger, ride, bookingId } = await setupAcceptedRide(request);
    await loginPassenger(page, passenger);

    // Funcionalidade: abrir a reserva, cancelar com confirmação e validar na API.
    await showCaption(page, "Passo — abrindo o histórico para cancelar", 1400);
    await page.goto("/corridas", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Corridas" })).toBeVisible();
    await expect(page.getByText(ride.destinationCity).first()).toBeVisible({ timeout: 30_000 });

    const detailLink = page.getByRole("link", { name: /Detalhes e bagagem|Ver reserva/i });
    if ((await detailLink.count()) > 0) {
      await detailLink.first().click();
    } else {
      await page.goto(`/viagem/reserva?id=${encodeURIComponent(bookingId)}`, { waitUntil: "domcontentloaded" });
    }
    await expect(page.getByRole("heading", { name: "Minha reserva" })).toBeVisible({ timeout: 20_000 });
    const cancelButton = page.getByRole("button", { name: "Cancelar reserva" });
    await expect(cancelButton).toBeEnabled({ timeout: 20_000 });
    await showCaption(page, "Passo — reserva aberta; cancelando", 1500);
    await settle(page, 700);

    page.once("dialog", async (dialog) => {
      await dialog.accept();
    });
    await cancelButton.click();
    await page.waitForURL(/\/corridas/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Corridas" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Cancelada").first()).toBeVisible({ timeout: 30_000 });

    await expect
      .poll(
        async () => {
          const response = await request.get(`${KONG}/api/rides/bookings/mine`, {
            headers: auth(passenger.token),
          });
          if (response.status() !== 200) return `HTTP ${response.status()}`;
          const bookings = (await response.json()) as Array<{ booking: { id: string; status: string } }>;
          return bookings.find((item) => item.booking.id === bookingId)?.booking.status ?? "missing";
        },
        { timeout: 30_000, intervals: [500, 1000, 2000] },
      )
      .toBe("CANCELLED");
    await showCaption(page, "Passo — reserva cancelada e confirmada na API", 1600);
    await pause(page, 1300);
  });

  test("pedido de vaga pela UI", async ({ page, request }) => {
    const driver = await createUser(request, "DRIVER");
    const passenger = await createUser(request, "PASSENGER");
    // Preço único ajuda a identificar o card da nossa carona na lista de resultados.
    const priceValue = ((2000 + (Date.now() % 7000)) / 100).toFixed(2);
    const priceLabel = priceValue.replace(".", ",");
    const { ride } = await createDriverRide(request, driver.token, {
      originCity: "São Paulo",
      destinationCity: "Campinas",
      totalSeats: 2,
      pricePerPassenger: priceValue,
    });
    await loginPassenger(page, passenger);

    // Funcionalidade: buscar a carona entre cidades e enviar o pedido de vaga.
    await showCaption(page, "Passo — abrindo a busca de viagens", 1400);
    await page.goto("/buscar", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Buscar" })).toBeVisible();
    await page.getByRole("tab", { name: "Entre cidades" }).click();
    await expect(page.getByRole("tab", { name: "Entre cidades" })).toHaveAttribute("aria-selected", "true");
    await showCaption(page, "Passo — selecionando São Paulo e Campinas no Mapbox", 1400);

    const from = page.getByLabel("Saindo de (cidade)");
    await from.fill("São Paulo");
    const fromOption = page.getByRole("option", { name: /^São Paulo\b/ }).first();
    await expect(fromOption).toBeVisible({ timeout: 30_000 });
    await fromOption.click();
    await expect(from).toHaveValue("São Paulo");

    const to = page.getByLabel("Indo para (cidade)");
    await to.fill("Campinas");
    const toOption = page.getByRole("option", { name: /^Campinas\b/ }).first();
    await expect(toOption).toBeVisible({ timeout: 30_000 });
    await toOption.click();
    await expect(to).toHaveValue("Campinas");
    await pause(page, 600);

    await page.getByRole("button", { name: "Buscar viagens" }).click();
    const rideTitle = `${ride.originCity} → ${ride.destinationCity}`;
    await expect(page.getByText(rideTitle).first()).toBeVisible({ timeout: 30_000 });
    const rideCard = page
      .getByRole("article")
      .filter({ hasText: rideTitle })
      .filter({ hasText: priceLabel })
      .first();
    await expect(rideCard).toBeVisible({ timeout: 30_000 });
    await showCaption(page, "Passo — carona encontrada; abrindo o pedido de vaga", 1400);
    await pause(page, 700);

    await rideCard.getByRole("button", { name: "Pedir vaga" }).click();
    await page.waitForURL(/\/viagem\/pedido/, { timeout: 20_000 });
    await expect(page.getByRole("heading", { name: "Pedir vaga" })).toBeVisible();
    await showCaption(page, "Passo — preenchendo nome e bagagem do pedido", 1400);
    await page.getByLabel("Seu nome").fill(`Passageira UI ${Date.now()}`);
    await page.getByRole("button", { name: "Não, só eu" }).click();
    await pause(page, 600);
    await page.getByRole("button", { name: "Enviar pedido ao motorista" }).click();
    await expect(page.getByText("Pedido enviado ao motorista")).toBeVisible({ timeout: 30_000 });
    await showCaption(page, "Passo — pedido enviado; conferindo PENDING na API", 1500);

    await expect
      .poll(
        async () => {
          const response = await request.get(`${KONG}/api/rides/bookings/mine`, {
            headers: auth(passenger.token),
          });
          if (response.status() !== 200) return `HTTP ${response.status()}`;
          const bookings = (await response.json()) as Array<{
            booking: { id: string; status: string };
            ride: { id: string };
          }>;
          return bookings.find((item) => item.ride.id === ride.id)?.booking.status ?? "missing";
        },
        { timeout: 30_000, intervals: [500, 1000, 2000] },
      )
      .toBe("PENDING");
    await settle(page, 700);
    await pause(page, 900);
  });

  test("pagamento da reserva com cartão", async ({ page, request }) => {
    const { passenger, ride, bookingId } = await setupAcceptedRide(request, { pricePerPassenger: "30.00" });

    // Pré-inicia a cobrança via API (idempotente). O dev do Next monta a tela duas
    // vezes em StrictMode; sem a cobrança já existente, os dois POSTs simultâneos
    // disputam a mesma reserva e o segundo derruba a tela com erro de concorrência.
    const paymentInit = await request.post(`${KONG}/api/rides/${ride.id}/requests/${bookingId}/payment`, {
      headers: auth(passenger.token),
    });
    expect(paymentInit.status(), await paymentInit.text()).toBe(200);

    await loginPassenger(page, passenger);

    // Funcionalidade: pagar a reserva aceita no checkout do Stripe com cartão de teste.
    await showCaption(page, "Passo — abrindo a reserva pendente de pagamento", 1400);
    await page.goto("/corridas", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Corridas" })).toBeVisible();
    await expect(page.getByText(ride.destinationCity).first()).toBeVisible({ timeout: 30_000 });
    const detailLink = page.getByRole("link", { name: /Detalhes e bagagem|Ver reserva/i });
    if ((await detailLink.count()) > 0) {
      await detailLink.first().click();
    } else {
      await page.goto(`/viagem/reserva?id=${encodeURIComponent(bookingId)}`, { waitUntil: "domcontentloaded" });
    }
    await expect(page.getByRole("heading", { name: "Minha reserva" })).toBeVisible({ timeout: 20_000 });

    const payLink = page.getByRole("link", { name: /Pagar R\$\s*30,00/ });
    await expect(payLink).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — abrindo o checkout do Stripe", 1400);
    await pause(page, 700);
    await payLink.click();
    await page.waitForURL(/\/viagem\/pagamento\?/, { timeout: 20_000 });
    await expect(page.getByText("Forma de pagamento")).toBeVisible({ timeout: 60_000 });

    // PaymentElement do Stripe: campos ficam dentro do iframe seguro.
    const cardFrame = await findStripeCardFrame(page);
    const cardNumber = cardFrame.getByRole("textbox", { name: "Número do cartão" });
    await expect(cardNumber).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — preenchendo o cartão de teste do Stripe", 1500);
    await cardNumber.fill("4242 4242 4242 4242");
    await cardFrame.getByRole("textbox", { name: "Data de validade" }).fill("12/34");
    await cardFrame.getByRole("textbox", { name: "Código de segurança" }).fill("123");
    await pause(page, 700);

    const payButton = page.getByRole("button", { name: /Pagar R\$\s*30,00/ });
    await expect(payButton).toBeEnabled({ timeout: 30_000 });
    await payButton.click();
    await page.waitForURL(/\/viagem\/pagamento\/status/, { timeout: 60_000 });
    await expect(page.getByText("Vaga paga!")).toBeVisible({ timeout: 60_000 });
    await showCaption(page, "Passo — pagamento aprovado; conferindo PAID na API", 1600);

    await expect
      .poll(
        async () => {
          const response = await request.get(`${KONG}/api/rides/bookings/mine`, {
            headers: auth(passenger.token),
          });
          if (response.status() !== 200) return `HTTP ${response.status()}`;
          const bookings = (await response.json()) as Array<{
            booking: { id: string; paymentStatus: string };
          }>;
          return bookings.find((item) => item.booking.id === bookingId)?.booking.paymentStatus ?? "missing";
        },
        { timeout: 30_000, intervals: [500, 1000, 2000] },
      )
      .toBe("PAID");
    await settle(page, 700);
    await pause(page, 1000);
  });

  test("chat: enviar anexo de imagem", async ({ page, request }) => {
    const { driver, passenger, ride } = await setupAcceptedRide(request);
    const conversationId = await waitForChatByRide(request, driver.token, ride.id);
    await expect
      .poll(
        async () => {
          const response = await request.get(`${CHAT}/conversations?limit=100`, {
            headers: auth(passenger.token),
          });
          if (response.status() !== 200) return false;
          const conversations = (await response.json()) as Array<{ id?: string; _id?: string }>;
          return conversations.some((conversation) => (conversation.id ?? conversation._id) === conversationId);
        },
        { timeout: 30_000, intervals: [500, 1000, 2000, 3000] },
      )
      .toBe(true);
    await loginPassenger(page, passenger);

    // Funcionalidade: anexar uma imagem pela UI e enviar ao grupo da viagem.
    await showCaption(page, "Passo — abrindo a conversa da viagem", 1400);
    await openConversationInUi(page, ride.destinationCity);
    await expect(page.getByRole("heading", { name: new RegExp(ride.destinationCity) })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole("log", { name: "Mensagens" })).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — anexando a imagem no compositor", 1500);

    const imageInput = page.locator('input[type="file"][accept*="image"]').first();
    await imageInput.setInputFiles(PHOTO_FIXTURE);
    await expect(page.getByLabel("Anexos a enviar")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("img", { name: "e2e-photo.png" })).toBeVisible({ timeout: 20_000 });
    const sendButton = page.getByRole("button", { name: "Enviar mensagem" });
    await expect(sendButton).toBeEnabled({ timeout: 30_000 });
    await showCaption(page, "Passo — imagem pronta; enviando ao grupo", 1400);
    await pause(page, 600);
    await sendButton.click();

    await expect
      .poll(
        async () => {
          const response = await request.get(`${CHAT}/conversations/${conversationId}/messages?limit=100`, {
            headers: auth(driver.token),
          });
          if (response.status() !== 200) return 0;
          const messages = (await response.json()) as Array<{ attachments?: unknown[] }>;
          return messages.reduce((total, message) => total + (message.attachments?.length ?? 0), 0);
        },
        { timeout: 30_000, intervals: [500, 1000, 2000] },
      )
      .toBeGreaterThan(0);
    await showCaption(page, "Passo — anexo confirmado no servidor", 1500);
    await settle(page, 700);
    await pause(page, 900);
  });

  test("notificações: filtrar não lidas e marcar como lidas", async ({ page, request }) => {
    const { passenger } = await setupAcceptedRide(request);
    await waitForAcceptedNotification(request, passenger.token);
    await loginPassenger(page, passenger);

    // Funcionalidade: filtrar somente não lidas e marcar todas como lidas.
    await showCaption(page, "Passo — abrindo as notificações", 1400);
    await page.goto("/notificacoes", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Notificações" })).toBeVisible();
    await expect(page.getByText("Vaga confirmada").first()).toBeVisible({ timeout: 30_000 });

    await showCaption(page, "Passo — filtrando somente notificações não lidas", 1400);
    const unreadFilter = page.getByRole("radio", { name: /^Não lidas/ });
    await unreadFilter.click();
    await expect(unreadFilter).toHaveAttribute("aria-checked", "true");
    await expect(page.getByText("Vaga confirmada").first()).toBeVisible({ timeout: 20_000 });
    await pause(page, 600);

    await showCaption(page, "Passo — marcando todas como lidas", 1400);
    await page.getByRole("button", { name: "Marcar todas como lidas" }).click();
    await expect(page.getByText("Tudo em dia")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Nenhuma notificação não lida")).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — filtro vazio após marcar todas como lidas", 1500);
    await settle(page, 700);
    await pause(page, 800);
  });

  test("recompensas: anúncio completo e cupom", async ({ page, request }) => {
    const passenger = await createUser(request, "PASSENGER");
    await loginPassenger(page, passenger);

    // Funcionalidade: completar o anúncio premiado e receber o cupom de R$ 15.
    await showCaption(page, "Passo — abrindo as recompensas", 1400);
    await page.goto("/recompensas", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Recompensas" })).toBeVisible();
    const progress = page.getByRole("progressbar", { name: "Progresso da missão" });
    await expect(progress).toBeVisible({ timeout: 20_000 });
    await expect(progress).toHaveAttribute("aria-valuenow", "0");
    await showCaption(page, "Passo — abrindo o anúncio completo (+3)", 1400);
    await page.getByRole("button", { name: "Anúncio completo (+3)" }).click();
    await expect(page.getByText("Anúncio de teste")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Entregue os pacotes!")).toBeVisible({ timeout: 20_000 });

    await showCaption(page, "Passo — entregando as 3 caixas do anúncio", 1400);
    for (let index = 1; index <= 3; index += 1) {
      await page.getByRole("button", { name: `Entregar caixa ${index}` }).click();
      await expect(page.getByRole("button", { name: `Caixa ${index} entregue` })).toBeVisible();
      await pause(page, 400);
    }
    const rewardButton = page.getByRole("button", { name: "Fechar e receber recompensa" });
    await expect(rewardButton).toBeEnabled({ timeout: 25_000 });
    await showCaption(page, "Passo — anúncio concluído; recebendo a recompensa", 1400);
    await rewardButton.click();

    await expect(page.getByText(/Você ganhou R\$\s*15/)).toBeVisible({ timeout: 30_000 });
    await showCaption(page, "Passo — cupom de R$ 15 conquistado", 1500);
    await pause(page, 700);
    await page.getByRole("button", { name: "Ver meus cupons" }).click();
    await expect(page.getByRole("heading", { name: "Seus cupons" })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: /Copiar código/ }).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("Disponível").first()).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — cupom e código disponíveis na lista", 1500);
    await settle(page, 700);
    await pause(page, 1000);
  });

  test("cadastro de conta no Keycloak", async ({ page }) => {
    const suffix = Date.now();
    const username = `e2e-ui-${suffix}`;
    const email = `${username}@raiji.test`;

    // Funcionalidade: criar a conta pelo formulário real de registro do Keycloak.
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await showCaption(page, "Passo — abrindo o cadastro pela tela de login", 1400);
    await page.getByRole("button", { name: /Criar conta/i }).click();
    await page.waitForURL(/registrations/, { timeout: 30_000 });
    await expect(page.locator("#kc-register-form")).toBeVisible();
    await showCaption(page, "Passo — preenchendo os dados únicos da nova conta", 1400);
    await page.locator("#username").fill(username);
    await page.locator("#email").fill(email);
    await page.locator("#firstName").fill("Carla");
    await page.locator("#lastName").fill("Cadastro");
    await page.locator("#password").fill("E2e@12345");
    await page.locator("#password-confirm").fill("E2e@12345");
    await pause(page, 700);
    await showCaption(page, "Passo — registrando a conta no Keycloak", 1400);
    await page.locator('#kc-register-form input[type="submit"]').click();
    await page.waitForURL(/\/homepage/, { timeout: 45_000 });
    await expect(page.getByText("Acontecendo agora")).toBeVisible({ timeout: 30_000 });
    await showCaption(page, "Passo — conta criada e sessão iniciada na homepage", 1500);
    await pause(page, 700);
    await showCaption(page, "Passo — cadastro concluído com sucesso", 1400);
    await settle(page, 700);
    await pause(page, 1500);
  });

  test("logout", async ({ page, request }) => {
    const passenger = await createUser(request, "PASSENGER");
    await loginPassenger(page, passenger);

    // Funcionalidade: sair da conta pelo menu Mais e voltar à tela de login.
    await showCaption(page, "Passo — abrindo o menu Mais", 1400);
    await page.getByRole("link", { name: "Mais", exact: true }).click();
    await expect(page).toHaveURL(/\/mais/);
    const logoutButton = page.getByRole("button", { name: "Sair da conta" });
    await expect(logoutButton).toBeVisible({ timeout: 20_000 });
    await settle(page, 700);
    await showCaption(page, "Passo — saindo da conta", 1400);
    await logoutButton.click();
    await page.waitForURL(/\/login/, { timeout: 20_000 });
    await expect(page.getByRole("button", { name: /Entrar com e-mail/i })).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — sessão encerrada; de volta ao login", 1500);
    await settle(page, 600);
    await pause(page, 800);
  });

  test("mural: carona agendada, oferta do motorista e aceite", async ({ page, request, browser }) => {
    const passenger = await createUser(request, "PASSENGER");
    const driver = await createUser(request, "DRIVER");
    await createVehicle(request, driver.token);
    // Data única e futura: >1h (regra do mural) e longe o bastante para não colidir com resíduos.
    const scheduledAt = futureDatetimeLocal(7 * 24 * 60 + 90 + Math.floor(Math.random() * 120));
    const timeLabel = scheduledAt.slice(11, 16);

    await loginPassenger(page, passenger);

    // Funcionalidade: publicar a carona agendada no mural pelo RoutePicker.
    await showCaption(page, "Passo — escolhendo origem e destino da carona agendada", 1400);
    await page.goto("/viagem/nova?quando=agendar", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Nova viagem" })).toBeVisible();
    await pickCity(page, "Saindo de", "Santos");
    await page.getByRole("button", { name: "Confirmar ponto de partida" }).click();
    await pickCity(page, "Indo para", "Guarujá");
    await page.getByRole("button", { name: "Confirmar destino" }).click();
    await expect(page.getByRole("button", { name: "Procurar ou publicar no mural" })).toBeVisible();

    await showCaption(page, "Passo — informando o horário e publicando no mural", 1400);
    await page.getByLabel("Data e horário da carona").fill(scheduledAt);
    await pause(page, 600);
    await page.getByRole("button", { name: "Procurar ou publicar no mural" }).click();
    await page.waitForURL(/\/mural\?id=/, { timeout: 60_000 });
    const boardId = new URL(page.url()).searchParams.get("id");
    expect(boardId, "id do pedido no mural").toBeTruthy();
    await expect(page.getByText("Publicado no mural da região")).toBeVisible({ timeout: 30_000 });
    await settle(page, 700);

    // Motorista em outro contexto, com geolocalização perto de Santos.
    const { context: driverContext, page: driverPage } = await openDriverBoard(browser, driver);
    await showCaption(driverPage, "Motorista: localizando o pedido Santos → Guarujá", 1400);
    const requestCard = driverPage
      .getByRole("article")
      .filter({ hasText: "Santos" })
      .filter({ hasText: "Guarujá" })
      .filter({ hasText: `às ${timeLabel}` })
      .first();
    await expect(requestCard).toBeVisible({ timeout: 45_000 });
    await pause(driverPage, 700);
    await requestCard.getByRole("button", { name: "Oferecer valor" }).click();
    await expect(driverPage.getByText("Sua oferta", { exact: true })).toBeVisible({ timeout: 20_000 });
    await showCaption(driverPage, "Motorista: informando valor e veículo da viagem nova", 1400);
    await driverPage.getByLabel("Valor").fill("50,00");
    const vehicle = driverPage.getByLabel("Veículo");
    await expect(vehicle).toBeVisible({ timeout: 20_000 });
    await vehicle.click();
    await driverPage.getByRole("option", { name: /Fiat Argo/ }).first().click();
    await pause(driverPage, 600);
    await driverPage.getByRole("button", { name: "Enviar oferta" }).click();
    await expect(driverPage.getByText(/Oferta enviada/)).toBeVisible({ timeout: 30_000 });
    await driverContext.close();

    // Passageira recebe a oferta, escolhe e confirma a vaga.
    await showCaption(page, "Passageira: recarregando o mural para ver a oferta", 1400);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText("Ofertas dos motoristas")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("R$ 50,00").first()).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passageira: escolhendo a oferta do motorista", 1400);
    await page.getByRole("button", { name: "Escolher esta oferta" }).click();
    await expect(page.getByText("Combinado! Sua vaga está confirmada.")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("link", { name: "Ver reserva e pagar" })).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passageira: vaga confirmada; validando a reserva na API", 1500);

    let acceptedBoard: { bookingId?: string } | undefined;
    await expect
      .poll(
        async () => {
          const response = await request.get(`${KONG}/api/board/${boardId}`, { headers: auth(passenger.token) });
          if (response.status() !== 200) return `HTTP ${response.status()}`;
          acceptedBoard = (await response.json()) as { bookingId?: string; status: string };
          return acceptedBoard.status;
        },
        { timeout: 30_000, intervals: [500, 1000, 2000] },
      )
      .toBe("ACCEPTED");
    expect(acceptedBoard?.bookingId, "booking criado pelo aceite do mural").toBeTruthy();
    await expect
      .poll(
        async () => {
          const response = await request.get(`${KONG}/api/rides/bookings/mine`, {
            headers: auth(passenger.token),
          });
          if (response.status() !== 200) return `HTTP ${response.status()}`;
          const bookings = (await response.json()) as Array<{ booking: { id: string; status: string } }>;
          return bookings.find((item) => item.booking.id === acceptedBoard?.bookingId)?.booking.status ?? "missing";
        },
        { timeout: 30_000, intervals: [500, 1000, 2000] },
      )
      .toBe("CONFIRMED");
    await settle(page, 700);
    await pause(page, 1000);
  });

  test("encomenda: publicar no mural e aceitar oferta", async ({ page, request, browser }) => {
    const passenger = await createUser(request, "PASSENGER");
    const driver = await createUser(request, "DRIVER");
    await createVehicle(request, driver.token);
    const scheduledAt = futureDatetimeLocal(7 * 24 * 60 + 120 + Math.floor(Math.random() * 120));
    const description = `Documentos E2E ${Date.now()}`;

    await loginPassenger(page, passenger);

    // Funcionalidade: escolher rota da encomenda no RoutePicker.
    await showCaption(page, "Passo — escolhendo coleta e entrega da encomenda", 1400);
    await page.goto("/encomenda/nova", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Enviar encomenda" })).toBeVisible();
    await pickCity(page, "Coletar em", "Santos");
    await page.getByRole("button", { name: "Confirmar local de coleta" }).click();
    await pickCity(page, "Entregar em", "Guarujá");
    await page.getByRole("button", { name: "Confirmar local de entrega" }).click();
    await page.getByRole("button", { name: "Continuar" }).click();
    await page.waitForURL(/\/encomenda\/produto\?id=/, { timeout: 30_000 });

    // Dados do pacote.
    await showCaption(page, "Passo — informando tamanho, descrição e peso do pacote", 1400);
    await expect(page.getByRole("heading", { name: "O que você vai enviar?" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("radio", { name: /^Médio/ }).click();
    await page.getByLabel("Descrição do conteúdo").fill(description);
    await page.getByLabel("Peso aproximado").fill("3");
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByRole("heading", { name: "Quem vai receber?" })).toBeVisible({ timeout: 20_000 });

    // Destinatário e contato.
    await showCaption(page, "Passo — informando o destinatário da encomenda", 1400);
    await page.getByLabel("Nome do destinatário").fill("Joana Destinatária");
    await page.getByLabel("Telefone do destinatário").fill("(11) 98888-7777");
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByRole("heading", { name: "Quando devemos coletar?" })).toBeVisible({ timeout: 20_000 });

    // Coleta futura: sem carona no caminho, publica no mural.
    await showCaption(page, "Passo — agendando a coleta e publicando no mural", 1400);
    await page.getByRole("button", { name: "Agendar" }).click();
    await page.getByLabel("Data e horário da coleta").fill(scheduledAt);
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByRole("heading", { name: "Confira antes de enviar" })).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Procurar ou publicar" }).click();
    await page.waitForURL(/\/mural\?id=/, { timeout: 60_000 });
    const boardId = new URL(page.url()).searchParams.get("id");
    expect(boardId, "id da encomenda no mural").toBeTruthy();
    await expect(page.getByText("Publicado no mural da região")).toBeVisible({ timeout: 30_000 });
    await settle(page, 700);

    // Motorista em outro contexto, com geolocalização perto de Santos.
    const { context: driverContext, page: driverPage } = await openDriverBoard(browser, driver);
    await showCaption(driverPage, "Motorista: localizando a encomenda Santos → Guarujá", 1400);
    const requestCard = driverPage
      .getByRole("article")
      .filter({ hasText: "Santos" })
      .filter({ hasText: "Guarujá" })
      .filter({ hasText: description })
      .first();
    await expect(requestCard).toBeVisible({ timeout: 45_000 });
    await pause(driverPage, 700);
    await requestCard.getByRole("button", { name: "Oferecer valor" }).click();
    await expect(driverPage.getByText("Sua oferta", { exact: true })).toBeVisible({ timeout: 20_000 });
    await showCaption(driverPage, "Motorista: informando valor e veículo para a encomenda", 1400);
    await driverPage.getByLabel("Valor").fill("45,00");
    const vehicle = driverPage.getByLabel("Veículo");
    await expect(vehicle).toBeVisible({ timeout: 20_000 });
    await vehicle.click();
    await driverPage.getByRole("option", { name: /Fiat Argo/ }).first().click();
    await pause(driverPage, 600);
    await driverPage.getByRole("button", { name: "Enviar oferta" }).click();
    await expect(driverPage.getByText(/Oferta enviada/)).toBeVisible({ timeout: 30_000 });
    await driverContext.close();

    // Passageira aceita a oferta e recebe o código de coleta.
    await showCaption(page, "Passageira: recarregando o mural para ver a oferta", 1400);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText("Ofertas dos motoristas")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("R$ 45,00").first()).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passageira: escolhendo a oferta da encomenda", 1400);
    await page.getByRole("button", { name: "Escolher esta oferta" }).click();
    await expect(page.getByText("Combinado! Sua encomenda está confirmada.")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Código de coleta (mostre ao motorista)")).toBeVisible({ timeout: 30_000 });
    await showCaption(page, "Passageira: encomenda confirmada; validando o código na API", 1500);

    let acceptedBoard: { deliveryId?: string } | undefined;
    await expect
      .poll(
        async () => {
          const response = await request.get(`${KONG}/api/board/${boardId}`, { headers: auth(passenger.token) });
          if (response.status() !== 200) return `HTTP ${response.status()}`;
          acceptedBoard = (await response.json()) as { deliveryId?: string; status: string };
          return acceptedBoard.status;
        },
        { timeout: 30_000, intervals: [500, 1000, 2000] },
      )
      .toBe("ACCEPTED");
    expect(acceptedBoard?.deliveryId, "encomenda criada pelo aceite do mural").toBeTruthy();

    let pickupCode = "";
    await expect
      .poll(
        async () => {
          const response = await request.get(`${KONG}/api/deliveries/mine`, { headers: auth(passenger.token) });
          if (response.status() !== 200) return `HTTP ${response.status()}`;
          const deliveries = (await response.json()) as Array<{ id: string; status: string; pickupCode: string | null }>;
          const delivery = deliveries.find((item) => item.id === acceptedBoard?.deliveryId);
          pickupCode = delivery?.pickupCode ?? "";
          return delivery?.status ?? "missing";
        },
        { timeout: 30_000, intervals: [500, 1000, 2000] },
      )
      .toBe("CONFIRMED");
    expect(pickupCode).toBeTruthy();
    await expect(page.getByText(pickupCode).first()).toBeVisible({ timeout: 20_000 });
    await settle(page, 700);
    await pause(page, 1000);
  });
});
