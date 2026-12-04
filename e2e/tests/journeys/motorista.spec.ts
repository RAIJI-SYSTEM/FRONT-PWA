import { expect, test } from "@playwright/test";
import {
  acceptSeat,
  completeDriverOnboarding,
  createDriverRide,
  createUser,
  loginViaKeycloak,
  openConversationInUi,
  pause,
  requestSeat,
  sendChatMessage,
  sendMessageInChatUi,
  settle,
  showCaption,
  uniqueSuffix,
  waitForChatByRide,
  waitForChatMessage,
} from "../../helpers/accounts";

/**
 * Funcionalidades da conta MOTORISTA, uma por teste/vídeo.
 *
 * Login real e setup via API são pré-requisitos; cada teste exercita uma única
 * funcionalidade pela UI, mostra legendas no vídeo e só avança depois que o
 * estado real da tela/evento apareceu.
 */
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
});
