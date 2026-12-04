import { test, expect, type Response } from "@playwright/test";
import {
  auth,
  CHAT,
  acceptSeat,
  createDriverRide,
  createUser,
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
} from "../../helpers/accounts";

/**
 * Jornada E2E do tipo de conta PASSAGEIRO: front -> BFF -> Kong -> chat.
 *
 * SETUP VIA API (o que é montado fora da UI):
 * - duas contas únicas no Keycloak (motorista e passageira);
 * - veículo + carona publicada pelo motorista;
 * - pedido de vaga da passageira e aceite do motorista.
 * Essas chamadas usam os endpoints reais via Kong apenas para montar o cenário:
 * cadastrar veículo/carona, solicitar vaga e aceitar não são o foco desta jornada
 * e dependem de dados que só existem depois de várias telas. O grupo do chat nasce
 * de um evento RabbitMQ após o aceite, por isso esperamos a API do chat confirmar
 * que a conversa existe e que a passageira já é membro.
 *
 * INTERAÇÕES DE UI (o foco do teste):
 * - login real na tela do Keycloak;
 * - homepage, busca de viagens (aba "Entre cidades") e histórico em /corridas,
 *   onde a carona aceita aparece para a passageira;
 * - /mensagens: localizar o grupo da viagem pela origem/destino, abrir a conversa,
 *   enviar uma mensagem pelo composer e ler na tela a resposta do motorista.
 *
 * A busca por cidades usa autocomplete do Mapbox (serviço externo) e por isso não
 * é usada para localizar a carona: a prova de que ela está publicada/aceita é o
 * cartão em /corridas, alimentado pela API real do monólito.
 */
test.describe("Jornada PASSAGEIRO", () => {
  test("login, carona aceita, busca e chat da viagem", async ({ page, request }) => {
    test.setTimeout(150_000);

    // ---------------------------------------------------------------- setup (API)
    const driver = await createUser(request, "DRIVER");
    const passenger = await createUser(request, "PASSENGER");

    const { ride } = await createDriverRide(request, driver.token, {
      totalSeats: 2,
      pricePerPassenger: "35.00",
    });

    const passengerName = userNameOf(passenger.token, "Paula Passageira");
    const seatRequestId = await requestSeat(request, passenger.token, ride.id, passengerName);
    await acceptSeat(request, driver.token, ride.id, seatRequestId);

    const conversationId = await waitForChatByRide(request, driver.token, ride.id);

    // O evento de aceite pode criar o grupo antes de atualizar os membros; garante
    // que a passageira já enxerga a conversa na própria caixa de entrada da API.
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

    // ------------------------------------------------------------------- UI
    // Cada fase do vídeo começa com uma legenda "Passo N/8" e só avança depois
    // de esperar um conteúdo/estado real da tela (nunca um timeout solto).
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await showCaption(page, "Passo 1/8 — Login real pela tela do Keycloak", 1500);
    await loginViaKeycloak(page, passenger);

    // Homepage autenticada, com o atalho de busca do passageiro.
    await showCaption(page, "Passo 2/8 — Homepage da passageira", 1500);
    await expect(page.getByText("Motoristas, códigos ou viagens")).toBeVisible();
    await expect(page.getByText("Acontecendo agora")).toBeVisible();
    await settle(page, 700);

    // Busca de viagens: a partir da homepage, entra em /buscar e troca para a aba
    // "Entre cidades". O formulário é validado; a busca em si é omitida porque o
    // autocomplete de cidades depende do Mapbox externo.
    await page.getByText("Motoristas, códigos ou viagens").click();
    await expect(page).toHaveURL(/\/buscar/);
    await expect(page.getByRole("heading", { name: "Buscar" })).toBeVisible();
    await showCaption(page, "Passo 3/8 — Busca de viagens entre cidades", 1500);
    await page.getByRole("tab", { name: "Entre cidades" }).click();
    await expect(page.getByRole("tab", { name: "Entre cidades" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("button", { name: "Buscar viagens" })).toBeVisible();
    await settle(page, 700);

    // Volta para a homepage (a tela de busca é um fluxo sem o menu inferior) e
    // navega pelo menu do passageiro até o histórico. Confirma que a carona aceita
    // aparece para a passageira (origem/destino únicos criados no setup).
    await page.getByRole("button", { name: "Voltar" }).click();
    await expect(page).toHaveURL(/\/homepage/);
    await expect(page.getByText("Acontecendo agora")).toBeVisible();
    await page.getByRole("link", { name: "Corridas" }).click();
    await expect(page).toHaveURL(/\/corridas/);
    await expect(page.getByRole("heading", { name: "Corridas" })).toBeVisible();
    await showCaption(page, "Passo 4/8 — Histórico com a carona aceita", 1500);
    await expect(page.getByText(ride.destinationCity).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(ride.originCity).first()).toBeVisible({ timeout: 30_000 });
    await settle(page, 700);

    // Caixa de entrada: o grupo da viagem tem o nome "origem → destino · dd/MM".
    await showCaption(page, "Passo 5/8 — Caixa de entrada da passageira", 1500);
    await openConversationInUi(page, ride.destinationCity);

    // Conversa aberta: espera o cabeçalho, o cartão de contexto e o histórico.
    await showCaption(page, "Passo 6/8 — Conversa da viagem", 1500);
    await expect(page.getByRole("heading", { name: new RegExp(ride.destinationCity) })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText(ride.originCity).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("log", { name: "Mensagens" })).toBeVisible({ timeout: 20_000 });
    await settle(page, 700);

    // Envia pelo campo "Escreva uma mensagem" e confirma no servidor que chegou.
    await showCaption(page, "Passo 7/8 — Enviando mensagem pela passageira", 1500);
    const passengerMessage = `Olá, motorista! Estou no ponto combinado. ${Date.now()}`;
    await sendMessageInChatUi(page, passengerMessage);
    await expect(page.getByText(passengerMessage).first()).toBeVisible({ timeout: 20_000 });
    await waitForChatMessage(request, driver.token, conversationId, passengerMessage);
    await showCaption(page, "Passo 7/8 — Mensagem confirmada no servidor", 1500);
    await pause(page, 800);

    // Resposta do motorista via API: a tela do chat consulta o servidor a cada 2,5 s.
    await showCaption(page, "Passo 8/8 — Motorista respondendo...", 1500);
    const driverReply = `Perfeito, ${passengerName.split(" ")[0]}! Chego em 5 minutos. ${Date.now()}`;
    await sendChatMessage(request, driver.token, conversationId, driverReply);
    await expect(page.getByText(driverReply).first()).toBeVisible({ timeout: 30_000 });
    await showCaption(page, "Passo 8/8 — Resposta do motorista recebida", 1500);
    await pause(page, 1200);
  });

  test("perfil, configurações e busca por código", async ({ page, request }) => {
    test.setTimeout(180_000);

    // Setup via API: contas únicas e uma carona publicada para a busca por código.
    const driver = await createUser(request, "DRIVER");
    const passenger = await createUser(request, "PASSENGER");
    const { ride } = await createDriverRide(request, driver.token, {
      totalSeats: 3,
      pricePerPassenger: "20.00",
    });
    const driverCode = await getDriverCode(request, driver.token);
    const driverName = userNameOf(driver.token, "Marcos Motorista");
    const formattedCode = `${driverCode.slice(0, 4)}-${driverCode.slice(4)}`;

    // Telefone único e válido no formato (11) 9XXXX-XXXX.
    const phoneDigits = String(Date.now()).slice(-8);
    const phone = `(11) 9${phoneDigits.slice(0, 4)}-${phoneDigits.slice(4)}`;

    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await showCaption(page, "Passo — login da passageira", 1500);
    await loginViaKeycloak(page, passenger);
    await showCaption(page, "Passo — sessão autenticada", 1200);
    await pause(page, 600);

    // Perfil: edita o telefone, espera o Snackbar e recarrega para provar persistência.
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
    await pause(page, 800);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByLabel("Celular")).toHaveValue(phone, { timeout: 20_000 });
    await showCaption(page, "Passo — telefone persistiu após recarregar", 1500);
    await settle(page, 800);

    // Configurações: tema escuro e desliga promoções aguardando o PATCH real.
    await showCaption(page, "Passo — tema e notificações", 1500);
    await page.goto("/configuracoes", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Configurações" })).toBeVisible();
    const darkTheme = page.getByRole("radio", { name: /^Escuro/ });
    await expect(darkTheme).toBeVisible({ timeout: 20_000 });
    await darkTheme.click();
    await expect(darkTheme).toHaveAttribute("aria-checked", "true");
    await showCaption(page, "Passo — tema escuro aplicado", 1400);
    await pause(page, 700);

    const preferencesPatch = (response: Response) =>
      response.request().method() === "PATCH" && response.url().includes("/api/notifications/preferences");
    const promoSwitch = page.getByRole("switch", { name: "Notificações de promoções" });
    await expect(promoSwitch).toBeVisible({ timeout: 20_000 });
    await settle(page, 600);
    // Se uma execução anterior deixou a preferência desligada, normaliza antes de desligar de novo.
    if (!(await promoSwitch.isChecked())) {
      const onResponse = page.waitForResponse(preferencesPatch);
      await promoSwitch.click();
      await onResponse;
      await expect(promoSwitch).toBeChecked();
    }
    const offResponse = page.waitForResponse(preferencesPatch);
    await promoSwitch.click();
    await offResponse;
    await expect(promoSwitch).not.toBeChecked();
    await showCaption(page, "Passo — promoções desligadas; recarregando", 1400);
    await pause(page, 700);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByRole("switch", { name: "Notificações de promoções" })).not.toBeChecked({
      timeout: 20_000,
    });
    await showCaption(page, "Passo — preferência persistiu desligada", 1400);
    await settle(page, 700);

    // Busca por código: acha o motorista e a carona publicada pelo código real.
    await showCaption(page, "Passo — busca por código do motorista", 1500);
    await page.goto("/buscar", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Buscar" })).toBeVisible();
    await page.getByRole("tab", { name: "Código" }).click();
    await expect(page.getByRole("tab", { name: "Código" })).toHaveAttribute("aria-selected", "true");
    const codeInput = page.getByLabel("Código do motorista");
    await expect(codeInput).toBeVisible({ timeout: 20_000 });
    await codeInput.fill(formattedCode);
    await expect(page.getByText(driverName).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(ride.originCity).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(formattedCode).first()).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — motorista e carona encontrados pelo código", 1600);
    await settle(page, 700);
    await pause(page, 900);
  });

  test("notificações, recompensas e cancelamento de reserva", async ({ page, request }) => {
    test.setTimeout(180_000);

    // Setup via API: carona futura, pedido aceito e notificação gerada.
    const driver = await createUser(request, "DRIVER");
    const passenger = await createUser(request, "PASSENGER");
    const { ride } = await createDriverRide(request, driver.token, {
      totalSeats: 2,
      pricePerPassenger: "30.00",
    });
    const passengerName = userNameOf(passenger.token, "Paula Passageira");
    const bookingId = await requestSeat(request, passenger.token, ride.id, passengerName);
    await acceptSeat(request, driver.token, ride.id, bookingId);

    // O aviso de aceite nasce de evento; confirma na API antes de abrir a tela.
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

    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await showCaption(page, "Passo — login da passageira", 1500);
    await loginViaKeycloak(page, passenger);
    await showCaption(page, "Passo — sessão autenticada", 1200);
    await pause(page, 600);

    // Notificações: lê o aceite, marca tudo como lido e apaga a primeira.
    await showCaption(page, "Passo — notificações: aceite da carona", 1500);
    await page.goto("/notificacoes", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Notificações" })).toBeVisible();
    await expect(page.getByText("Vaga confirmada").first()).toBeVisible({ timeout: 30_000 });
    await showCaption(page, "Passo — aceite da carona recebido nas notificações", 1500);
    await pause(page, 700);
    await page.getByRole("button", { name: "Marcar todas como lidas" }).click();
    await expect(page.getByText("Tudo em dia")).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — todas as notificações marcadas como lidas", 1400);
    await pause(page, 700);

    const deleteButtons = page.getByRole("button", { name: /^Apagar notificação:/ });
    await expect(deleteButtons.first()).toBeVisible({ timeout: 20_000 });
    const beforeDelete = await deleteButtons.count();
    const deletedLabel = await deleteButtons.first().getAttribute("aria-label");
    await showCaption(page, "Passo — apagando uma notificação", 1200);
    await deleteButtons.first().click();
    if (deletedLabel) {
      await expect(page.getByRole("button", { name: deletedLabel, exact: true })).toHaveCount(0);
    }
    await expect(deleteButtons).toHaveCount(beforeDelete - 1);
    await showCaption(page, "Passo — notificação removida da lista", 1400);
    await pause(page, 800);

    // Recompensas: assiste ao anúncio curto, espera liberar e confirma o progresso.
    await showCaption(page, "Passo — recompensas: anúncio curto", 1500);
    await page.goto("/recompensas", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Recompensas" })).toBeVisible();
    const progress = page.getByRole("progressbar", { name: "Progresso da missão" });
    await expect(progress).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — missão aberta; assistindo ao anúncio curto", 1400);
    await pause(page, 700);
    await page.getByRole("button", { name: "Anúncio curto (+1)" }).click();
    await expect(page.getByText("Anúncio de teste")).toBeVisible({ timeout: 20_000 });
    await showCaption(page, "Passo — anúncio curto em andamento (5 s)", 1200);
    const rewardButton = page.getByRole("button", { name: "Fechar e receber recompensa" });
    await expect(rewardButton).toBeEnabled({ timeout: 20_000 });
    await rewardButton.click();
    await expect(progress).toHaveAttribute("aria-valuenow", "1", { timeout: 20_000 });
    await showCaption(page, "Passo — recompensa creditada na missão", 1500);
    await pause(page, 900);

    // Corridas: abre a reserva, cancela aceitando o confirm e valida no servidor.
    await showCaption(page, "Passo — cancelando a reserva", 1500);
    await page.goto("/corridas", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Corridas" })).toBeVisible();
    await expect(page.getByText(ride.destinationCity).first()).toBeVisible({ timeout: 30_000 });
    await showCaption(page, "Passo — abrindo a reserva confirmada", 1500);
    await pause(page, 700);

    const verReserva = page.getByRole("link", { name: /Ver reserva/i });
    if ((await verReserva.count()) > 0) {
      await verReserva.first().click();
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
    await pause(page, 1500);
  });
});
