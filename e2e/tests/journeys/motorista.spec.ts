import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";
import {
  acceptSeat,
  auth,
  completeDriverOnboarding,
  createDriverRide,
  createUser,
  createVehicle,
  deleteCompany,
  getDriverCode,
  KONG,
  localDateTime,
  loginViaKeycloak,
  openConversationInUi,
  pause,
  pickFreeTestCnpj,
  registerCompany,
  requestSeat,
  sendChatMessage,
  sendMessageInChatUi,
  settle,
  showCaption,
  uniqueSuffix,
  waitForChatByRide,
  waitForChatMessage,
} from "../../helpers/accounts";

/** Fixture PNG usada no reenvio da CNH (o backend em modo de testes não confere a foto). */
const CNH_IMAGE = fileURLToPath(new URL("../../fixtures/e2e-photo.png", import.meta.url));

/**
 * Funcionalidades da conta MOTORISTA, uma por teste/vídeo.
 *
 * Login real e setup via API são pré-requisitos; cada teste exercita uma única
 * funcionalidade pela UI, mostra legendas no vídeo e só avança depois que o
 * estado real da tela/evento apareceu.
 */
// Ambiente não destrutivo: as jornadas criam contas/entidades reais, então
// E2E_READONLY=1 as desativa (ui/api continuam rodando porque são read-only).
test.beforeEach(() => {
  test.skip(process.env.E2E_READONLY === "1", "E2E_READONLY=1: jornada destrutiva desativada");
});

test.describe("Jornada da conta motorista", () => {
  test("cadastro de motorista: CNH e veículo", async ({ page, request }) => {
    test.setTimeout(240_000);

    // A conta nasce sem DRIVER: o cadastro real da CNH é a funcionalidade.
    const driver = await createUser(request, "PASSENGER");

    await test.step("faz login e conclui o cadastro de motorista pela UI", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Login concluído — a conta ainda é passageira", 1600);
      await pause(page, 900);

      await showCaption(page, "Cadastro de motorista — começando pela CNH", 1600);
      await completeDriverOnboarding(page);

      // completeDriverOnboarding já valida "Cadastro de motorista concluído!".
      await showCaption(page, "Cadastro concluído — entrando no modo motorista", 2200);
      await pause(page, 800);

      await page.getByRole("button", { name: "Começar a dirigir" }).click();
      await page.waitForURL(/\/motorista(\?.*)?$/, { timeout: 30_000 }).catch(() => undefined);

      // O refresh do token pós-CNH pode levar alguns segundos para liberar o
      // DriverGate; recarrega o modo motorista até o painel aparecer.
      await expect(async () => {
        await page.goto("/motorista", { waitUntil: "domcontentloaded" });
        await expect(page.getByRole("heading", { name: "Seu painel" })).toBeVisible({
          timeout: 10_000,
        });
      }).toPass({ timeout: 45_000, intervals: [1_000, 2_000, 3_000] });

      // Entrou mesmo no "outro app" (modo motorista).
      expect(new URL(page.url()).pathname).toBe("/motorista");

      await showCaption(page, "Painel do motorista liberado depois da CNH e do veículo", 2000);
      await settle(page, 800);
      await pause(page, 1500);
    });
  });

  test("rotas: carona publicada aparece", async ({ page, request }) => {
    test.setTimeout(120_000);

    const suffix = uniqueSuffix();
    const originCity = `E2E-Rota-${suffix}`;
    const destinationCity = `E2E-Destino-${suffix}`;

    // Setup via API: motorista com uma carona já publicada.
    const driver = await createUser(request, "DRIVER");
    await createDriverRide(request, driver.token, { originCity, destinationCity });

    await test.step("faz login e abre Minhas rotas", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Motorista logado — abrindo Minhas rotas", 1600);
      await pause(page, 1200);

      await page.goto("/motorista/rotas", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Minhas rotas" })).toBeVisible();
      await expect(
        page.getByText(`${originCity} → ${destinationCity}`, { exact: false }).first(),
      ).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText("Publicada", { exact: true }).first()).toBeVisible();
      await expect(page.getByText("Fiat Argo", { exact: false }).first()).toBeVisible();
      await expect(page.getByRole("link", { name: "Gerenciar viagem" })).toBeVisible();

      await showCaption(page, "Carona publicada aparece com a rota, o veículo e o status 'Publicada'", 2600);
      await settle(page, 1000);
      await pause(page, 2500);
    });
  });

  test("pedidos: aceitar solicitação", async ({ page, request }) => {
    test.setTimeout(120_000);

    const suffix = uniqueSuffix();
    const originCity = `E2E-Pedido-${suffix}`;
    const destinationCity = `E2E-Destino-${suffix}`;
    const passengerName = `Passageira ${suffix}`;

    // Setup via API: carona publicada e vaga solicitada pela passageira.
    const driver = await createUser(request, "DRIVER");
    const passenger = await createUser(request, "PASSENGER");
    const { ride } = await createDriverRide(request, driver.token, {
      originCity,
      destinationCity,
    });
    await requestSeat(request, passenger.token, ride.id, passengerName);

    await test.step("faz login e vê o pedido de vaga", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Motorista logado — abrindo os pedidos", 1600);
      await pause(page, 800);

      await page.goto("/motorista/pedidos?aba=pedidos&tipo=caronas", {
        waitUntil: "domcontentloaded",
      });
      await expect(page.getByRole("heading", { name: "Pedidos" })).toBeVisible();
      await expect(page.getByText(passengerName, { exact: false }).first()).toBeVisible({
        timeout: 20_000,
      });

      await showCaption(page, "Pedido de vaga recebido da passageira", 2000);
      await settle(page, 800);
      await pause(page, 1200);
    });

    await test.step("aceita a solicitação pela UI", async () => {
      await showCaption(page, "Aceitando a vaga da passageira", 1600);
      await page.getByRole("button", { name: `Aceitar corrida de ${passengerName}` }).click();

      // Feedback do aceite.
      await expect(page.getByText(`Você aceitou a carona de ${passengerName}.`)).toBeVisible({
        timeout: 10_000,
      });
      await showCaption(page, "Aceite confirmado — abrindo 'Minhas'", 800);
      await page.getByRole("button", { name: "Ver em Minhas" }).click();

      // A vaga precisa aparecer como aceita na lista real.
      const minhasTab = page.getByRole("tab", { name: /Minhas \(\d+\)/ });
      await expect(minhasTab).toBeVisible({ timeout: 15_000 });
      await expect(minhasTab).toHaveAttribute("aria-selected", "true");
      await expect(page.getByText(passengerName, { exact: false }).first()).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText("Aceita", { exact: true }).first()).toBeVisible();

      await showCaption(page, "Solicitação aceita e listada em 'Minhas'", 2200);
      await settle(page, 800);
      await pause(page, 1500);
    });
  });

  test("chat do motorista: envia e recebe mensagem", async ({ page, request }) => {
    test.setTimeout(180_000);

    const suffix = uniqueSuffix();
    const originCity = `E2E-Chat-${suffix}`;
    const destinationCity = `E2E-Destino-${suffix}`;
    const passengerName = `Passageira ${suffix}`;
    const message = `Olá! Sou o motorista do grupo ${suffix}`;
    const reply = `Resposta da passageira ${suffix}`;

    // Setup via API: carona + reserva aceita (o grupo do chat nasce do aceite).
    const driver = await createUser(request, "DRIVER");
    const passenger = await createUser(request, "PASSENGER");
    const { ride } = await createDriverRide(request, driver.token, {
      originCity,
      destinationCity,
    });
    const requestId = await requestSeat(request, passenger.token, ride.id, passengerName);
    await acceptSeat(request, driver.token, ride.id, requestId);
    const conversationId = await waitForChatByRide(request, driver.token, ride.id);

    await test.step("faz login e abre o grupo da viagem no chat", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Motorista logado — abrindo as mensagens", 1600);
      await pause(page, 800);

      await openConversationInUi(page, originCity, "driver");

      // O grupo precisa estar realmente aberto: contexto da viagem e histórico.
      await expect(
        page.getByText(`${originCity} → ${destinationCity}`, { exact: false }).first(),
      ).toBeVisible();
      await expect(page.getByRole("log", { name: "Mensagens" })).toBeVisible();

      await showCaption(page, "Grupo da viagem aberto — histórico carregado", 2000);
      await settle(page, 800);
      await pause(page, 1500);
    });

    await test.step("envia uma mensagem e confirma no servidor", async () => {
      // sendMessageInChatUi já legenda o preenchimento, envia e espera a bolha.
      await sendMessageInChatUi(page, message);
      await waitForChatMessage(request, passenger.token, conversationId, message);

      await showCaption(page, "Mensagem confirmada no servidor e visível para a passageira", 1800);
      await pause(page, 1000);
    });

    await test.step("resposta da passageira aparece na UI do motorista", async () => {
      await showCaption(page, "A passageira vai responder no grupo da viagem", 1600);
      await pause(page, 600);
      await sendChatMessage(request, passenger.token, conversationId, reply);
      await expect(page.getByText(reply, { exact: true })).toBeVisible({ timeout: 30_000 });

      await showCaption(page, "Resposta da passageira recebida no chat do motorista", 2200);
      await settle(page, 800);
      await pause(page, 1500);
    });
  });

  test("veículo: adicionar e editar", async ({ page, request }) => {
    test.setTimeout(120_000);

    const suffix = uniqueSuffix();
    const driver = await createUser(request, "DRIVER");
    const model = `Fiat Cronos ${suffix}`;
    const plate =
      Array.from({ length: 3 }, () => "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[Math.floor(Math.random() * 26)]).join("") +
      String(Math.floor(Math.random() * 10_000)).padStart(4, "0");

    await test.step("faz login e abre o perfil", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Motorista logado — abrindo o perfil", 1800);
      await pause(page, 900);

      await page.goto("/motorista/perfil", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Perfil de motorista" })).toBeVisible();

      await showCaption(page, "Passo — veículo: abrindo o cadastro", 1800);
      await settle(page, 800);
      await pause(page, 1000);
    });

    await test.step("adiciona um veículo pelo diálogo", async () => {
      await page.getByRole("button", { name: "Adicionar", exact: true }).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("heading", { name: "Adicionar veículo" })).toBeVisible();

      await showCaption(page, "Preenchendo os dados do veículo", 1600);
      await dialog.getByLabel("Marca e modelo").fill(model);
      await pause(page, 450);
      await dialog.getByLabel("Ano").fill("2024");
      await pause(page, 450);
      await dialog.getByLabel("Cor").fill("Prata");
      await pause(page, 450);
      await dialog.getByLabel("Placa").fill(plate);
      await pause(page, 700);

      await showCaption(page, "Veículo preenchido — salvando o cadastro", 1500);
      await dialog.getByRole("button", { name: "Salvar" }).click();

      // O veículo precisa aparecer de verdade na lista do perfil.
      await expect(page.getByText(model, { exact: false }).first()).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText("Prata", { exact: false }).first()).toBeVisible();

      await showCaption(page, "Veículo cadastrado e listado no perfil", 2000);
      await settle(page, 700);
      await pause(page, 900);
    });

    await test.step("edita a cor do veículo pelo menu de opções", async () => {
      await page.getByRole("button", { name: `Opções do ${model}` }).click();
      await page.getByRole("menuitem", { name: "Editar" }).click();

      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("heading", { name: "Editar veículo" })).toBeVisible();

      await showCaption(page, "Editando a cor do veículo cadastrado", 1600);
      await dialog.getByLabel("Cor").fill("Grafite");
      await pause(page, 900);

      await showCaption(page, "Salvando a alteração do veículo", 1500);
      await dialog.getByRole("button", { name: "Salvar" }).click();

      await expect(page.getByText("Grafite", { exact: false }).first()).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText("Prata", { exact: false })).toHaveCount(0);

      await showCaption(page, "Cor alterada — veículo atualizado na lista", 2200);
      await settle(page, 700);
      await pause(page, 1200);
    });
  });

  test("repasses: cadastrar chave Pix", async ({ page, request }) => {
    test.setTimeout(120_000);

    const suffix = uniqueSuffix();
    const driver = await createUser(request, "DRIVER");
    const pixKey = `pix-motorista-${suffix}@raiji.test`;

    await test.step("faz login e abre os repasses", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Motorista logado — abrindo os repasses", 1800);
      await pause(page, 1000);

      await page.goto("/motorista/repasses", { waitUntil: "domcontentloaded" });
      await expect(page.getByText("Chave Pix", { exact: true })).toBeVisible({
        timeout: 20_000,
      });

      await showCaption(page, "Passo — chave Pix: abrindo o cadastro", 1800);
      await settle(page, 800);
      await pause(page, 1200);
    });

    await test.step("cadastra a chave Pix", async () => {
      await page.getByRole("button", { name: "Cadastrar" }).click();
      await expect(page.getByLabel("Chave Pix")).toBeVisible();

      await showCaption(page, "Informando a chave Pix do motorista", 1600);
      await page.getByLabel("Chave Pix").fill(pixKey);
      await pause(page, 900);

      await showCaption(page, "Salvando a chave Pix", 1400);
      await page.getByRole("button", { name: "Salvar" }).click();

      await expect(page.getByText(pixKey, { exact: true })).toBeVisible({ timeout: 20_000 });
      await showCaption(page, "Chave Pix salva — recarregando para confirmar", 2000);
      await settle(page, 700);
      await pause(page, 1000);
    });

    await test.step("confirma que a chave persiste após recarregar", async () => {
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByText("Chave Pix", { exact: true })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText(pixKey, { exact: true })).toBeVisible({ timeout: 20_000 });

      await showCaption(page, "Chave Pix persistida depois do recarregamento", 2200);
      await settle(page, 800);
      await pause(page, 1200);
    });
  });

  test("viagem: encerrar reservas, iniciar e finalizar", async ({ page, request }) => {
    test.setTimeout(180_000);

    const suffix = uniqueSuffix();
    const originCity = `E2E-Inicio-${suffix}`;
    const destinationCity = `E2E-Fim-${suffix}`;
    const passengerName = `Passageira ${suffix}`;

    // Saída em 20 min libera o "Iniciar viagem" (regra: até 1h antes).
    const driver = await createUser(request, "DRIVER");
    const passenger = await createUser(request, "PASSENGER");
    const { ride } = await createDriverRide(request, driver.token, {
      originCity,
      destinationCity,
      departureInMinutes: 20,
      pricePerPassenger: "0.00",
    });
    const requestId = await requestSeat(request, passenger.token, ride.id, passengerName);
    await acceptSeat(request, driver.token, ride.id, requestId);

    await test.step("faz login do motorista e abre o gerenciamento da viagem", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Motorista logado — abrindo a viagem para gerenciar", 2200);
      await pause(page, 2200);

      await page.goto(`/motorista/rotas/gerenciar?id=${encodeURIComponent(ride.id)}`, {
        waitUntil: "domcontentloaded",
      });
      await expect(
        page.getByText(`${originCity} → ${destinationCity}`, { exact: false }).first(),
      ).toBeVisible({ timeout: 25_000 });
      await expect(page.getByText("Publicada", { exact: true }).first()).toBeVisible();
      await expect(page.getByText(passengerName, { exact: false }).first()).toBeVisible({
        timeout: 20_000,
      });

      await showCaption(page, "Viagem publicada com a passageira confirmada", 2600);
      await settle(page, 1000);
      await pause(page, 2400);
    });

    await test.step("confere a vaga confirmada e encerra as reservas", async () => {
      await expect(page.getByText("Confirmado", { exact: true }).first()).toBeVisible();
      const close = page.getByRole("button", { name: "Encerrar reservas" });
      await expect(close).toBeEnabled();

      await showCaption(page, "Passageira confirmada — encerrando as reservas", 2400);
      await pause(page, 2200);
      await close.click();
      await expect(page.getByText("Reservas encerradas.", { exact: true })).toBeVisible({
        timeout: 20_000,
      });
      await expect(close).toHaveCount(0);

      await showCaption(page, "Reservas encerradas — início da viagem liberado", 2400);
      await settle(page, 1000);
      await pause(page, 2600);
    });

    await test.step("inicia a viagem", async () => {
      const start = page.getByRole("button", { name: "Iniciar viagem" });
      await expect(start).toBeEnabled({ timeout: 20_000 });

      await showCaption(page, "Iniciando a viagem agora", 2000);
      await pause(page, 1600);
      await start.click();

      await expect(page.getByText("Boa viagem!", { exact: true })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText("Em andamento", { exact: true }).first()).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByRole("button", { name: "Finalizar viagem" })).toBeVisible({
        timeout: 20_000,
      });
      await expect(start).toHaveCount(0);

      await showCaption(page, "Viagem em andamento — pronta para finalizar", 2600);
      await settle(page, 1200);
      await pause(page, 2600);
    });

    await test.step("finaliza a viagem", async () => {
      await showCaption(page, "Finalizando a viagem", 2000);
      await pause(page, 1600);
      await page.getByRole("button", { name: "Finalizar viagem" }).click();

      await expect(page.getByText("Viagem finalizada.", { exact: true })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText("Concluída", { exact: true }).first()).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByRole("button", { name: "Finalizar viagem" })).toHaveCount(0);

      await showCaption(page, "Viagem concluída com sucesso", 3000);
      await settle(page, 1200);
      await pause(page, 3200);
    });
  });

  test("publicar rota pela UI", async ({ page, request }) => {
    test.setTimeout(180_000);

    const suffix = uniqueSuffix();
    const driver = await createUser(request, "DRIVER");
    await createVehicle(request, driver.token);

    await test.step("faz login e escolhe origem e destino no mapa", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Motorista logado — publicando uma rota", 1600);
      await pause(page, 900);

      await page.goto("/motorista/rotas/nova", { waitUntil: "domcontentloaded" });
      await expect(page.getByLabel("Saindo de")).toBeVisible({ timeout: 30_000 });

      await showCaption(page, "Rota — escolhendo a origem no autocomplete", 1600);
      await page.getByLabel("Saindo de").fill("Fortaleza");
      const originOption = page.getByRole("option").first();
      await expect(originOption).toBeVisible({ timeout: 20_000 });
      await originOption.click();
      await expect(page.getByLabel("Saindo de")).toHaveValue("Fortaleza");

      await showCaption(page, "Origem escolhida — confirmando o ponto de partida", 1600);
      await page.getByRole("button", { name: "Confirmar ponto de partida" }).click();

      await expect(page.getByLabel("Indo para")).toBeVisible({ timeout: 20_000 });
      await showCaption(page, "Rota — escolhendo o destino no autocomplete", 1600);
      await page.getByLabel("Indo para").fill("Natal");
      const destinationOption = page.getByRole("option").first();
      await expect(destinationOption).toBeVisible({ timeout: 20_000 });
      await destinationOption.click();
      await expect(page.getByLabel("Indo para")).toHaveValue("Natal");

      await showCaption(page, "Destino escolhido — confirmando o ponto de chegada", 1600);
      await page.getByRole("button", { name: "Confirmar ponto de chegada" }).click();

      await expect(page.getByRole("button", { name: "Continuar" })).toBeVisible({
        timeout: 20_000,
      });
      await showCaption(page, "Trajeto definido — seguindo para data e horário", 1600);
      await page.getByRole("button", { name: "Continuar" }).click();
    });

    await test.step("define saída, lugares e preço", async () => {
      await expect(page.getByLabel("Data e horário de saída")).toBeVisible({ timeout: 20_000 });
      const departure = localDateTime(new Date(Date.now() + 2 * 24 * 60 * 60_000)).slice(0, 16);

      await showCaption(page, "Saída — data, horário e ponto de encontro", 1600);
      await page.getByLabel("Referência do ponto de partida (opcional)").fill(`Saída E2E ${suffix}`);
      await page.getByLabel("Data e horário de saída").fill(departure);
      await pause(page, 700);
      await page.getByRole("button", { name: "Continuar" }).click();

      await expect(page.getByText("Lugares oferecidos")).toBeVisible({ timeout: 20_000 });
      await showCaption(page, "Lugares e preço da carona", 1600);
      await page.getByLabel("Preço por lugar").fill("50,00");
      await pause(page, 800);
      await expect(page.getByRole("switch", { name: "Aceito levar encomendas" })).toBeChecked();
      await page.getByLabel("Preço por encomenda").fill("20,00");
      await pause(page, 700);
      await page.getByRole("button", { name: "Continuar" }).click();
    });

    await test.step("revisa e publica a rota", async () => {
      const publish = page.getByRole("button", { name: "Publicar rota" });
      await expect(publish).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(/50,00/).first()).toBeVisible();

      await showCaption(page, "Revisão — origem, destino, saída e preço conferidos", 2200);
      await settle(page, 800);
      await pause(page, 1400);

      await publish.click();
      await page.waitForURL(/\/motorista\/rotas/, { timeout: 30_000 });

      // A rota publicada pela UI precisa aparecer na lista real.
      await expect(
        page.getByText("Fortaleza → Natal", { exact: false }).first(),
      ).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText("Publicada", { exact: true }).first()).toBeVisible();

      await showCaption(page, "Rota publicada pela UI e listada em Minhas rotas", 2400);
      await settle(page, 800);
      await pause(page, 1800);
    });
  });

  test("pedidos: aceitar todos", async ({ page, request }) => {
    test.setTimeout(150_000);

    const suffix = uniqueSuffix();
    const originCity = `E2E-Lote-${suffix}`;
    const destinationCity = `E2E-Destino-${suffix}`;
    const firstPassenger = `Passageira Um ${suffix}`;
    const secondPassenger = `Passageira Dois ${suffix}`;

    // Setup via API: carona publicada e dois pedidos de vaga.
    const driver = await createUser(request, "DRIVER");
    const passengerOne = await createUser(request, "PASSENGER");
    const passengerTwo = await createUser(request, "PASSENGER");
    const { ride } = await createDriverRide(request, driver.token, {
      originCity,
      destinationCity,
    });
    await requestSeat(request, passengerOne.token, ride.id, firstPassenger);
    await requestSeat(request, passengerTwo.token, ride.id, secondPassenger);

    await test.step("faz login e abre os pedidos da viagem", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Motorista logado — abrindo o gerenciamento da viagem", 1800);
      await pause(page, 1000);

      await page.goto(`/motorista/rotas/gerenciar?id=${encodeURIComponent(ride.id)}`, {
        waitUntil: "domcontentloaded",
      });
      await expect(
        page.getByText(`${originCity} → ${destinationCity}`, { exact: false }).first(),
      ).toBeVisible({ timeout: 25_000 });
      await expect(page.getByText(firstPassenger, { exact: false }).first()).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText(secondPassenger, { exact: false }).first()).toBeVisible();

      await showCaption(page, "Dois pedidos de vaga aguardando decisão", 2000);
      await settle(page, 800);
      await pause(page, 1200);
    });

    await test.step("aceita todos os pedidos pela UI", async () => {
      const acceptAll = page.getByRole("button", { name: "Aceitar todos (2)" });
      await expect(acceptAll).toBeVisible({ timeout: 20_000 });

      await showCaption(page, "Aceitando todos os pedidos de uma vez", 1600);
      await acceptAll.click();
      await expect(page.getByText("2 aceito(s).", { exact: true })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText("Confirmado", { exact: true })).toHaveCount(2, {
        timeout: 20_000,
      });
      await expect(acceptAll).toHaveCount(0);

      await showCaption(page, "Os dois pedidos aparecem como 'Confirmado'", 2200);
      await settle(page, 800);
      await pause(page, 1500);
    });

    await test.step("valida as duas reservas confirmadas pela API", async () => {
      await expect
        .poll(
          async () => {
            const response = await request.get(`${KONG}/api/rides/${ride.id}/requests`, {
              headers: auth(driver.token),
            });
            if (response.status() !== 200) return response.status();
            const bookings = (await response.json()) as Array<{ status: string }>;
            return bookings.filter((booking) => booking.status === "CONFIRMED").length;
          },
          { timeout: 20_000, intervals: [500, 1000, 2000] },
        )
        .toBe(2);
    });
  });

  test("frete direto: aceitar proposta", async ({ page, request }) => {
    test.setTimeout(180_000);

    const suffix = uniqueSuffix();
    const originCity = `E2E-Frete-${suffix}`;
    const destinationCity = `E2E-Entrega-${suffix}`;

    // Setup via API: empresa cadastrada e proposta direta de frete para o motorista.
    const companyUser = await createUser(request, "COMPANY");
    const driver = await createUser(request, "DRIVER");
    const vehicleId = await createVehicle(request, driver.token);

    let companyId = "";
    let freightId = "";
    let rideId: string | null = null;

    try {
      const cnpj = await pickFreeTestCnpj(request, companyUser.token);
      const company = await registerCompany(request, companyUser.token, cnpj.cnpj);
      companyId = company.id;

      const created = await request.post(`${KONG}/api/companies/${companyId}/freight-requests`, {
        headers: auth(companyUser.token),
        data: {
          targetDriverSub: driver.sub,
          offeredPrice: 320.5,
          origin: {
            city: originCity,
            state: "CE",
            latitude: -3.7319,
            longitude: -38.5267,
            address: "Rua da Coleta, 100",
          },
          destination: {
            city: destinationCity,
            state: "CE",
            latitude: -3.686,
            longitude: -40.349,
            address: "Av. da Entrega, 200",
          },
          desiredDate: localDateTime(new Date(Date.now() + 2 * 24 * 60 * 60_000)),
          pkg: {
            size: "MEDIUM",
            description: `Caixas E2E ${suffix}`,
            weightKg: 12,
            fragile: false,
            declaredValue: 500,
            recipientName: "Cliente E2E",
            recipientPhone: "85999999999",
          },
          notes: `Frete direto ${suffix}`,
        },
      });
      expect(created.status(), await created.text()).toBe(201);
      freightId = ((await created.json()) as { id: string }).id;

      await test.step("faz login e abre as propostas de empresas", async () => {
        await loginViaKeycloak(page, driver);
        await showCaption(page, "Motorista logado — abrindo as propostas de frete", 1800);
        await pause(page, 1000);

        await page.goto("/motorista/fretes", { waitUntil: "domcontentloaded" });
        await expect(page.getByRole("heading", { name: "Propostas de empresas" })).toBeVisible({
          timeout: 20_000,
        });
        await expect(page.getByText(`${originCity}/CE → ${destinationCity}/CE`)).toBeVisible({
          timeout: 20_000,
        });

        await showCaption(page, "Proposta direta da empresa aberta para o motorista", 2000);
        await settle(page, 800);
        await pause(page, 1200);
      });

      await test.step("aceita o frete escolhendo o veículo", async () => {
        await showCaption(page, "Aceitando a proposta de frete", 1600);
        await page.getByRole("button", { name: "Aceitar", exact: true }).click();

        const dialog = page.getByRole("dialog");
        await expect(dialog.getByRole("heading", { name: "Aceitar o frete" })).toBeVisible();

        await showCaption(page, "Escolhendo o veículo para o frete", 1600);
        await dialog.getByLabel("Veículo").click();
        await page.getByRole("option", { name: /Fiat Argo/ }).click();
        await pause(page, 800);

        await dialog.getByRole("button", { name: "Confirmar" }).click();
        await expect(page.getByText("Frete aceito!", { exact: false })).toBeVisible({
          timeout: 25_000,
        });

        await showCaption(page, "Frete aceito — a viagem foi criada em Minhas rotas", 2200);
        await settle(page, 800);
        await pause(page, 1400);
      });

      await test.step("confirma a viagem em Minhas rotas e pela API", async () => {
        await page.goto("/motorista/rotas", { waitUntil: "domcontentloaded" });
        await expect(
          page.getByText(`${originCity} → ${destinationCity}`, { exact: false }).first(),
        ).toBeVisible({ timeout: 20_000 });

        const detailResponse = await request.get(`${KONG}/api/freight-requests/${freightId}`, {
          headers: auth(companyUser.token),
        });
        expect(detailResponse.status(), await detailResponse.text()).toBe(200);
        const detail = (await detailResponse.json()) as {
          status: string;
          rideId: string | null;
        };
        expect(detail.status).toBe("ACCEPTED");
        expect(detail.rideId).toBeTruthy();
        rideId = detail.rideId;

        await showCaption(page, "Frete aceito validado na API e a viagem listada", 2400);
        await settle(page, 800);
        await pause(page, 1600);
      });
    } finally {
      // Libera o CNPJ de teste: cancela a viagem criada e exclui a empresa do teste.
      if (rideId) {
        await request
          .post(`${KONG}/api/rides/${rideId}/cancel`, { headers: auth(driver.token) })
          .catch(() => undefined);
      }
      if (companyId) {
        await deleteCompany(request, companyUser.token, companyId).catch(() => undefined);
      }
    }
  });

  test("código do motorista: confere e copia", async ({ page, request }) => {
    test.setTimeout(120_000);

    const driver = await createUser(request, "DRIVER");
    const code = await getDriverCode(request, driver.token);
    const formatted = `${code.slice(0, 4)}-${code.slice(4)}`;

    await test.step("faz login e confere o código na tela Mais", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Motorista logado — abrindo a tela Mais", 1800);
      await pause(page, 1000);

      await page.goto("/motorista/mais", { waitUntil: "domcontentloaded" });
      await expect(page.getByText("Seu código de motorista", { exact: true })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText(formatted, { exact: true })).toBeVisible({ timeout: 20_000 });

      await showCaption(page, "Código de 8 dígitos igual ao retornado pela API", 2200);
      await settle(page, 800);
      await pause(page, 1400);
    });

    await test.step("copia o código e confirma o feedback visual", async () => {
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);

      await showCaption(page, "Copiando o código do motorista", 1600);
      await page.getByRole("button", { name: "Copiar código" }).click();
      await expect(page.getByText("Copiado!", { exact: true })).toBeVisible({ timeout: 15_000 });

      const clipboard = await page.evaluate(() => navigator.clipboard.readText());
      expect(clipboard).toBe(code);

      await showCaption(page, "Código copiado com sucesso", 2000);
      await settle(page, 800);
      await pause(page, 1400);
    });
  });

  test("notificações do motorista: marcar todas como lidas", async ({ page, request }) => {
    test.setTimeout(150_000);

    const suffix = uniqueSuffix();
    const passengerName = `Passageira Notifica ${suffix}`;

    // Setup via API: pedido de vaga gera a notificação DRIVER.
    const driver = await createUser(request, "DRIVER");
    const passenger = await createUser(request, "PASSENGER");
    const { ride } = await createDriverRide(request, driver.token);
    await requestSeat(request, passenger.token, ride.id, passengerName);

    await test.step("faz login e vê a notificação do pedido", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Motorista logado — abrindo as notificações", 1800);
      await pause(page, 1000);

      await page.goto("/motorista/notificacoes", { waitUntil: "domcontentloaded" });
      await expect(page.getByText("Novo pedido de vaga", { exact: true }).first()).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByText(passengerName, { exact: false }).first()).toBeVisible();

      await showCaption(page, "Notificação de novo pedido de vaga recebida", 2000);
      await settle(page, 800);
      await pause(page, 1200);
    });

    await test.step("marca todas como lidas", async () => {
      const markAll = page.getByRole("button", { name: "Marcar todas como lidas" });
      await expect(markAll).toBeEnabled();
      await showCaption(page, "Marcando todas as notificações como lidas", 1600);
      await markAll.click();

      await expect(page.getByText("Tudo em dia", { exact: true })).toBeVisible({
        timeout: 20_000,
      });
      await expect(markAll).toBeDisabled();

      // Confirma no servidor que o aviso do pedido ficou lido.
      await expect
        .poll(
          async () => {
            const response = await request.get(`${KONG}/api/notifications?audience=DRIVER`, {
              headers: auth(driver.token),
            });
            if (response.status() !== 200) return response.status();
            const list = (await response.json()) as Array<{ read: boolean }>;
            return list.every((notification) => notification.read);
          },
          { timeout: 20_000, intervals: [500, 1000, 2000] },
        )
        .toBe(true);

      await showCaption(page, "Tudo em dia — notificações marcadas como lidas", 2200);
      await settle(page, 800);
      await pause(page, 1500);
    });
  });

  test("perfil: remover veículo", async ({ page, request }) => {
    test.setTimeout(120_000);

    const suffix = uniqueSuffix();
    const driver = await createUser(request, "DRIVER");
    const keptModel = "Fiat Argo";
    const removedModel = `Honda Fit ${suffix}`;
    const secondPlate =
      Array.from({ length: 3 }, () => "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[Math.floor(Math.random() * 26)]).join("") +
      String(Math.floor(Math.random() * 10_000)).padStart(4, "0");

    // Setup via API: um veículo pelo helper e outro com modelo único para o menu.
    await createVehicle(request, driver.token);
    const created = await request.post(`${KONG}/api/vehicles`, {
      headers: auth(driver.token),
      data: {
        plate: secondPlate,
        type: "CARRO",
        model: removedModel,
        color: "Prata",
        year: 2023,
        passengerSeats: 4,
        cargoVolumeLiters: 350,
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const removedVehicleId = ((await created.json()) as { id: string }).id;

    await test.step("faz login e vê os dois veículos no perfil", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Motorista logado — abrindo o perfil", 1800);
      await pause(page, 1000);

      await page.goto("/motorista/perfil", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Perfil de motorista" })).toBeVisible();
      await expect(page.getByText(keptModel, { exact: false }).first()).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText(removedModel, { exact: false }).first()).toBeVisible();

      await showCaption(page, "Perfil com dois veículos cadastrados", 2000);
      await settle(page, 800);
      await pause(page, 1200);
    });

    await test.step("remove um veículo pelo menu de opções", async () => {
      await page.getByRole("button", { name: `Opções do ${removedModel}` }).click();
      await showCaption(page, "Removendo o veículo pelo menu de opções", 1600);
      await pause(page, 800);
      await page.getByRole("menuitem", { name: "Remover" }).click();

      await expect(page.getByText(removedModel, { exact: false })).toHaveCount(0, {
        timeout: 20_000,
      });
      await expect(page.getByText(keptModel, { exact: false }).first()).toBeVisible();

      // A remoção também precisa refletir na API.
      const response = await request.get(`${KONG}/api/vehicles`, {
        headers: auth(driver.token),
      });
      expect(response.status(), await response.text()).toBe(200);
      const vehicles = (await response.json()) as Array<{ id: string }>;
      expect(vehicles.map((vehicle) => vehicle.id)).not.toContain(removedVehicleId);

      await showCaption(page, "Veículo removido da lista do perfil", 2200);
      await settle(page, 800);
      await pause(page, 1500);
    });
  });

  test("CNH: reenviar", async ({ page, request }) => {
    test.setTimeout(150_000);

    const driver = await createUser(request, "DRIVER");

    await test.step("faz login e abre o reenvio da CNH no perfil", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Motorista logado — abrindo o perfil", 1800);
      await pause(page, 1000);

      await page.goto("/motorista/perfil", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Perfil de motorista" })).toBeVisible();

      await showCaption(page, "CNH — abrindo o reenvio dos documentos", 1800);
      await page.getByRole("button", { name: "Editar", exact: true }).click();

      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("heading", { name: "Reenviar CNH" })).toBeVisible();
      await settle(page, 700);
      await pause(page, 1000);
    });

    await test.step("envia a foto da CNH e confirma", async () => {
      const dialog = page.getByRole("dialog");

      await showCaption(page, "Enviando a foto da CNH", 1600);
      await dialog.locator('input[type="file"]').last().setInputFiles(CNH_IMAGE);
      await expect(dialog.getByAltText("Prévia da CNH")).toBeVisible({ timeout: 20_000 });
      await pause(page, 900);

      // Em modo de testes o código de segurança não é pedido: só a foto e salvar.
      await showCaption(page, "Foto anexada — salvando o reenvio da CNH", 1600);
      await dialog.getByRole("button", { name: "Salvar" }).click();
      await expect(dialog).toBeHidden({ timeout: 25_000 });

      // No modo de testes a CNH é aprovada na hora e o perfil é atualizado.
      await expect(page.getByText("CNH verificada no SENATRAN")).toBeVisible({
        timeout: 25_000,
      });
      await expect(page.getByText(/Categoria B/)).toBeVisible();

      const response = await request.get(`${KONG}/api/users/me/driver/cnh`, {
        headers: auth(driver.token),
      });
      expect(response.status(), await response.text()).toBe(200);
      const application = (await response.json()) as { status: string };
      expect(application.status).toBe("APPROVED");

      await showCaption(page, "CNH reenviada e aprovada no modo de testes", 2400);
      await settle(page, 800);
      await pause(page, 1800);
    });
  });
});
