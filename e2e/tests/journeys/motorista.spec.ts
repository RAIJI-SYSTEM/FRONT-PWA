import { expect, test } from "@playwright/test";
import {
  acceptSeat,
  completeDriverOnboarding,
  createDriverRide,
  createUser,
  decodeJwt,
  getToken,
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
  type E2EUser,
  type RideInfo,
} from "../../helpers/accounts";

/**
 * Jornada da conta MOTORISTA.
 *
 * A conta nasce PASSENGER e vira motorista pelo cadastro real (CNH + veículo) na
 * UI; depois o teste usa o token novo (já com a role DRIVER) para montar a carona
 * via API, aceita o pedido de vaga pela UI do modo motorista e conversa no grupo
 * da viagem pelo chat.
 *
 * Cada fase mostra uma legenda no vídeo e só avança depois que o estado real da
 * tela/evento apareceu (nunca uma espera cega no lugar de uma asserção).
 */
test.describe("Jornada da conta motorista", () => {
  test("vira motorista pela UI, aceita uma vaga e conversa no grupo da viagem", async ({
    page,
    request,
  }) => {
    test.setTimeout(240_000);

    const suffix = uniqueSuffix();
    const originCity = `E2E-Motorista-${suffix}`;
    const destinationCity = `E2E-Destino-${suffix}`;
    const passengerName = `Passageira ${suffix}`;
    const message = `Olá! Sou o motorista do grupo ${suffix}`;
    const reply = `Resposta da passageira ${suffix}`;

    // Conta do motorista nasce sem a role DRIVER: o cadastro real da CNH é
    // justamente o que a jornada exercita.
    let driverAccount: E2EUser;
    let passengerAccount: E2EUser;
    let driverToken: string;
    let ride: RideInfo;
    let conversationId: string;

    await test.step("cria a conta passageira que vira motorista e a passageira da carona", async () => {
      driverAccount = await createUser(request, "PASSENGER");
      passengerAccount = await createUser(request, "PASSENGER");
      test.info().annotations.push({
        type: "contas",
        description: `motorista=${driverAccount.email} passageira=${passengerAccount.email}`,
      });
    });

    await test.step("faz login pela UI e conclui o cadastro de motorista", async () => {
      // loginViaKeycloak já mostra a legenda da tela do Keycloak.
      await loginViaKeycloak(page, driverAccount);
      await showCaption(page, "Login concluído — a conta ainda é passageira", 1600);
      await pause(page, 800);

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

      await showCaption(page, "Painel do motorista liberado depois da aprovação da CNH", 1800);
      await pause(page, 1200);
    });

    await test.step("obtém o token novo com a role DRIVER", async () => {
      driverToken = await getToken(request, driverAccount.email);
      const roles = (decodeJwt(driverToken).realm_access as { roles?: string[] } | undefined)?.roles ?? [];
      expect(roles).toContain("DRIVER");

      await showCaption(page, "Token renovado — a conta agora tem a permissão DRIVER", 1600);
      await pause(page, 700);
    });

    await test.step("publica a carona e pede a vaga pela API", async () => {
      await showCaption(page, "Publicando a carona e pedindo a vaga pela API", 1400);
      ({ ride } = await createDriverRide(request, driverToken, {
        originCity,
        destinationCity,
        departureInMinutes: 2 * 24 * 60,
      }));
      await requestSeat(request, passengerAccount.token, ride.id, passengerName);
      await pause(page, 700);
    });

    await test.step("vê a rota publicada nas telas do modo motorista", async () => {
      await page.goto("/motorista/rotas", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Minhas rotas" })).toBeVisible();
      await expect(
        page.getByText(`${originCity} → ${destinationCity}`, { exact: false }).first(),
      ).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText("Publicada", { exact: true }).first()).toBeVisible();

      await showCaption(page, "Minhas rotas — a carona publicada aparece como 'Publicada'", 1800);
      await settle(page, 800);
      await pause(page, 1200);
    });

    await test.step("vê o pedido de vaga e aceita pela UI", async () => {
      await page.goto("/motorista/pedidos?aba=pedidos&tipo=caronas", {
        waitUntil: "domcontentloaded",
      });
      await expect(page.getByRole("heading", { name: "Pedidos" })).toBeVisible();
      await expect(page.getByText(passengerName, { exact: false }).first()).toBeVisible({
        timeout: 20_000,
      });

      await showCaption(page, "Pedidos — a passageira pediu uma vaga na sua carona", 2000);
      await settle(page, 800);
      await pause(page, 1200);

      await showCaption(page, "Aceitando a vaga da passageira", 1500);
      await page.getByRole("button", { name: `Aceitar corrida de ${passengerName}` }).click();

      // Feedback do aceite e a vaga já aceita em "Minhas".
      await expect(page.getByText(`Você aceitou a carona de ${passengerName}.`)).toBeVisible({
        timeout: 10_000,
      });
      await showCaption(page, "Aceite confirmado — abrindo 'Minhas'", 800);
      await page.getByRole("button", { name: "Ver em Minhas" }).click();
      const minhasTab = page.getByRole("tab", { name: /Minhas \(\d+\)/ });
      await expect(minhasTab).toBeVisible({ timeout: 15_000 });
      await expect(minhasTab).toHaveAttribute("aria-selected", "true");
      await expect(page.getByText(passengerName, { exact: false }).first()).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText("Aceita", { exact: true }).first()).toBeVisible();

      await showCaption(page, "Vaga confirmada em 'Minhas' com o status 'Aceita'", 1800);
      await settle(page, 800);
      await pause(page, 1000);
    });

    await test.step("painel do motorista mostra o próximo compromisso", async () => {
      await page.goto("/motorista", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Seu painel" })).toBeVisible();
      await expect(page.getByText(passengerName, { exact: false }).first()).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.getByText(originCity, { exact: false }).first()).toBeVisible();

      await showCaption(page, "Painel do motorista — próximo compromisso com a passageira", 2000);
      await settle(page, 800);
      await pause(page, 1200);
    });

    await test.step("abre o grupo da viagem e envia mensagem pelo chat", async () => {
      conversationId = await waitForChatByRide(request, driverToken, ride.id);

      await showCaption(page, "Grupo da viagem criado — abrindo o chat do motorista", 1500);
      await openConversationInUi(page, originCity, "driver");

      // O grupo precisa estar realmente aberto: contexto da viagem e histórico.
      await expect(
        page.getByText(`${originCity} → ${destinationCity}`, { exact: false }).first(),
      ).toBeVisible();
      await expect(page.getByRole("log", { name: "Mensagens" })).toBeVisible();

      await showCaption(page, "Grupo da viagem aberto — histórico carregado", 1800);
      await settle(page, 800);
      await pause(page, 1200);

      // sendMessageInChatUi já legenda o preenchimento, envia e espera a bolha.
      await sendMessageInChatUi(page, message);

      // A mensagem precisa existir no servidor para a passageira (não só na tela).
      await waitForChatMessage(request, passengerAccount.token, conversationId, message);

      await showCaption(page, "Mensagem confirmada no servidor e visível para a passageira", 1800);
      await pause(page, 1000);
    });

    await test.step("resposta da passageira aparece na UI do motorista", async () => {
      await showCaption(page, "A passageira vai responder no grupo da viagem", 1600);
      await pause(page, 600);
      await sendChatMessage(request, passengerAccount.token, conversationId, reply);
      await expect(page.getByText(reply, { exact: true })).toBeVisible({ timeout: 30_000 });

      await showCaption(page, "Resposta da passageira recebida no chat do motorista", 2200);
      await settle(page, 800);
      await pause(page, 1500);
    });
  });

  test("veículo e chave Pix: cadastra, edita e confirma que persiste", async ({
    page,
    request,
  }) => {
    test.setTimeout(180_000);

    const suffix = uniqueSuffix();
    const driver = await createUser(request, "DRIVER");
    const model = `Fiat Cronos ${suffix}`;
    const plate =
      Array.from({ length: 3 }, () => "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[Math.floor(Math.random() * 26)]).join("") +
      String(Math.floor(Math.random() * 10_000)).padStart(4, "0");
    const pixKey = `pix-motorista-${suffix}@raiji.test`;

    await test.step("faz login do motorista", async () => {
      await loginViaKeycloak(page, driver);
      await showCaption(page, "Motorista logado — abrindo o perfil", 1800);
      await pause(page, 900);
    });

    await test.step("cadastra um veículo pelo diálogo do perfil", async () => {
      await page.goto("/motorista/perfil", { waitUntil: "domcontentloaded" });
      await expect(page.getByRole("heading", { name: "Perfil de motorista" })).toBeVisible();

      await showCaption(page, "Passo — veículo: abrindo o cadastro", 1800);
      await settle(page, 800);
      await pause(page, 1000);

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

      await showCaption(page, "Cor alterada — veículo atualizado na lista", 2000);
      await settle(page, 700);
      await pause(page, 900);
    });

    await test.step("cadastra a chave Pix e confirma que persiste após recarregar", async () => {
      await page.goto("/motorista/repasses", { waitUntil: "domcontentloaded" });
      await expect(page.getByText("Chave Pix", { exact: true })).toBeVisible({
        timeout: 20_000,
      });

      await showCaption(page, "Passo — chave Pix: abrindo o cadastro", 1800);
      await settle(page, 800);
      await pause(page, 1000);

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
      await pause(page, 900);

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

  test("gerenciar viagem: encerra reservas, inicia e finaliza", async ({ page, request }) => {
    test.setTimeout(180_000);

    const suffix = uniqueSuffix();
    const originCity = `E2E-Inicio-${suffix}`;
    const destinationCity = `E2E-Fim-${suffix}`;
    const passengerName = `Passageira ${suffix}`;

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
