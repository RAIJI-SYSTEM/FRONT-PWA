import { APIRequestContext, Page, expect } from "@playwright/test";
import { pause, settle, showCaption } from "./pacing";

export { clearCaption, pause, settle, showCaption } from "./pacing";

/**
 * Infraestrutura compartilhada das jornadas E2E por tipo de conta.
 *
 * Cada spec cria as próprias contas no Keycloak (nomes únicos), faz login real
 * pela tela do Keycloak e usa as APIs reais via Kong para montar o cenário
 * (veículo, carona, reserva, conversa). Nada é mockado: o caminho testado é
 * front -> BFF do Next -> Kong -> monólito/chat.
 */

export const FRONT = process.env.FRONT_URL ?? process.env.E2E_BASE_URL ?? "http://localhost:3000";
export const KONG = process.env.KONG_URL ?? "http://localhost:8000";
export const KC_ADMIN = process.env.KEYCLOAK_ADMIN_URL ?? "http://localhost:8180";
export const CHAT = `${KONG}/chat`;

export const USER_PASSWORD = "E2e@12345";

export type AccountKind = "PASSENGER" | "DRIVER" | "COMPANY" | "ADMIN";

export interface E2EUser {
  kind: AccountKind;
  username: string;
  email: string;
  password: string;
  sub: string;
  token: string;
  roles: string[];
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

let sequence = 0;

/** Sufixo único por execução/aba, para não colidir com resíduos de testes antigos. */
export function uniqueSuffix(): string {
  sequence += 1;
  return `${Date.now()}-${sequence}-${Math.floor(Math.random() * 1_000_000)}`;
}

/** Data/hora de parede de Brasília no formato LocalDateTime esperado pelo backend. */
export function localDateTime(date: Date): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
    .format(date)
    .replace(" ", "T");
}

export function decodeJwt(token: string): Record<string, unknown> {
  const payload = token.split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/");
  if (!payload) throw new Error("JWT sem payload");
  return JSON.parse(Buffer.from(payload, "base64").toString("utf8")) as Record<string, unknown>;
}

export function userIdOf(token: string): string {
  const sub = decodeJwt(token).sub;
  if (typeof sub !== "string" || !sub) throw new Error("JWT sem sub");
  return sub;
}

export function userNameOf(token: string, fallback = "Conta E2E"): string {
  const name = decodeJwt(token).name;
  return typeof name === "string" && name.trim() ? name : fallback;
}

/** Token do master admin do Keycloak (só para criar/limpar contas do teste). */
async function masterToken(request: APIRequestContext): Promise<string> {
  const response = await request.post(`${KC_ADMIN}/realms/master/protocol/openid-connect/token`, {
    form: {
      grant_type: "password",
      client_id: "admin-cli",
      username: process.env.KEYCLOAK_ADMIN ?? "admin",
      password: process.env.KEYCLOAK_ADMIN_PASSWORD ?? "admin",
    },
  });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()).access_token as string;
}

/** Token de usuário comum (password grant no client público raiji-api). */
export async function getToken(
  request: APIRequestContext,
  username: string,
  password = USER_PASSWORD,
): Promise<string> {
  const response = await request.post(`${KONG}/realms/raiji/protocol/openid-connect/token`, {
    form: {
      grant_type: "password",
      client_id: "raiji-api",
      username,
      password,
    },
  });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()).access_token as string;
}

const kindConfig: Record<AccountKind, { slug: string; first: string; last: string; roles: string[] }> = {
  PASSENGER: { slug: "passageiro", first: "Paula", last: "Passageira", roles: ["PASSENGER", "PF"] },
  DRIVER: { slug: "motorista", first: "Marcos", last: "Motorista", roles: ["PASSENGER", "PF", "DRIVER"] },
  COMPANY: { slug: "empresa", first: "Eduarda", last: "Empresa", roles: ["PASSENGER", "PJ"] },
  ADMIN: { slug: "admin", first: "Alice", last: "Admin", roles: ["PASSENGER", "admin", "chat-admin"] },
};

async function ensureRole(request: APIRequestContext, admin: string, role: string): Promise<Record<string, unknown>> {
  let response = await request.get(`${KC_ADMIN}/admin/realms/raiji/roles/${role}`, {
    headers: auth(admin),
  });
  if (response.status() === 404) {
    await request.post(`${KC_ADMIN}/admin/realms/raiji/roles`, {
      headers: auth(admin),
      data: { name: role, description: `Role E2E ${role}` },
    });
    response = await request.get(`${KC_ADMIN}/admin/realms/raiji/roles/${role}`, {
      headers: auth(admin),
    });
  }
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as Record<string, unknown>;
}

/**
 * Cria uma conta única no Keycloak com as roles do tipo escolhido.
 * - PASSENGER: PASSENGER + PF
 * - DRIVER:    PASSENGER + PF + DRIVER
 * - COMPANY:   PASSENGER + PJ
 * - ADMIN:     PASSENGER + admin + chat-admin
 */
export async function createUser(
  request: APIRequestContext,
  kind: AccountKind,
  extraRoles: string[] = [],
): Promise<E2EUser> {
  const config = kindConfig[kind];
  const username = `e2e-${config.slug}-${uniqueSuffix()}`;
  const email = `${username}@raiji.test`;
  const admin = await masterToken(request);

  const created = await request.post(`${KC_ADMIN}/admin/realms/raiji/users`, {
    headers: auth(admin),
    data: {
      username,
      email,
      firstName: config.first,
      lastName: config.last,
      enabled: true,
      emailVerified: true,
      requiredActions: [],
      credentials: [{ type: "password", value: USER_PASSWORD, temporary: false }],
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const sub = created.headers()["location"]?.split("/").pop();
  expect(sub, "Location do usuário criado no Keycloak").toBeTruthy();

  const roleNames = [...new Set([...config.roles, ...extraRoles])];
  const roles: Record<string, unknown>[] = [];
  for (const role of roleNames) roles.push(await ensureRole(request, admin, role));

  const assigned = await request.post(`${KC_ADMIN}/admin/realms/raiji/users/${sub}/role-mappings/realm`, {
    headers: auth(admin),
    data: roles,
  });
  expect(assigned.status(), await assigned.text()).toBe(204);

  const token = await getToken(request, email);
  return {
    kind,
    username,
    email,
    password: USER_PASSWORD,
    sub: sub!,
    token,
    roles: roleNames,
  };
}

/**
 * Login real pela tela do Keycloak. Vale para qualquer tipo de conta.
 * Deixa a página em /homepage, autenticada.
 */
export async function loginViaKeycloak(
  page: Page,
  user: Pick<E2EUser, "email" | "password">,
): Promise<void> {
  const keycloakAuth = /realms\/raiji\/protocol\/openid-connect\/auth/;

  // Em dev o botão do login é renderizado no SSR antes da hidratação; se o
  // clique se perder, repetimos a partir da tela de login (idempotente).
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await showCaption(page, "Login real pela tela do Keycloak");
    const entrar = page.getByRole("button", { name: /Entrar com e-mail/i });
    await expect(entrar).toBeVisible({ timeout: 20_000 });
    await pause(page, 500);
    await entrar.click();
    try {
      await page.waitForURL(keycloakAuth, { timeout: 10_000 });
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      await page.waitForTimeout(500);
    }
  }

  await page.locator("#username").waitFor({ state: "visible", timeout: 20_000 });
  await page.locator("#username").fill(user.email);
  await pause(page, 400);
  await page.locator("#password").fill(user.password);
  await pause(page, 400);
  await page.locator("#kc-login").click();
  await page.waitForURL(/\/homepage/, { timeout: 30_000 });
  await expect(page.getByText("Acontecendo agora")).toBeVisible({ timeout: 20_000 });
  await settle(page, 800);
}

/** Sai da conta pelo menu Mais (para os cenários que trocam de usuário no mesmo browser). */
export async function logout(page: Page): Promise<void> {
  await page.goto("/mais", { waitUntil: "domcontentloaded" });
  const sair = page.getByRole("button", { name: /Sair da conta/i });
  if (await sair.isVisible().catch(() => false)) {
    await sair.click();
    await page.waitForURL(/\/login/, { timeout: 20_000 });
  }
}

// --------------------------------------------------------------- monólito (API)

/** Código público de 8 dígitos do motorista (usado na busca por código). */
export async function getDriverCode(request: APIRequestContext, driverToken: string): Promise<string> {
  const response = await request.get(`${KONG}/api/rides/drivers/me/code`, {
    headers: auth(driverToken),
  });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()).code as string;
}

export async function createVehicle(request: APIRequestContext, driverToken: string): Promise<string> {  const plate = `E${String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0")}`;
  const response = await request.post(`${KONG}/api/vehicles`, {
    headers: auth(driverToken),
    data: {
      plate,
      type: "CARRO",
      model: "Fiat Argo",
      color: "Branco",
      year: 2024,
      passengerSeats: 4,
      cargoVolumeLiters: 400,
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id as string;
}

export interface RideOptions {
  type?: "PASSENGER" | "MIXED" | "CARGO";
  totalSeats?: number;
  pricePerPassenger?: string;
  pricePerPackage?: string;
  departureInMinutes?: number;
  originCity?: string;
  destinationCity?: string;
}

export interface RideInfo {
  id: string;
  originCity: string;
  destinationCity: string;
}

export async function createRide(
  request: APIRequestContext,
  driverToken: string,
  vehicleId: string,
  options: RideOptions = {},
): Promise<RideInfo> {
  const suffix = uniqueSuffix();
  const originCity = options.originCity ?? `E2E-Origem-${suffix}`;
  const destinationCity = options.destinationCity ?? `E2E-Destino-${suffix}`;
  const departureDate = localDateTime(
    new Date(Date.now() + (options.departureInMinutes ?? 2 * 24 * 60) * 60 * 1000),
  );

  const response = await request.post(`${KONG}/api/rides`, {
    headers: auth(driverToken),
    data: {
      vehicleId,
      type: options.type ?? "PASSENGER",
      originCity,
      originState: "CE",
      destinationCity,
      destinationState: "CE",
      departureDate,
      totalSeats: options.totalSeats ?? 3,
      ...(options.pricePerPassenger ? { pricePerPassenger: options.pricePerPassenger } : {}),
      ...(options.pricePerPackage ? { pricePerPackage: options.pricePerPackage } : {}),
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  const body = await response.json();
  return { id: body.id as string, originCity, destinationCity };
}

/** Cenário pronto: motorista + veículo + carona publicada. */
export async function createDriverRide(
  request: APIRequestContext,
  driverToken: string,
  options: RideOptions = {},
): Promise<{ vehicleId: string; ride: RideInfo }> {
  const vehicleId = await createVehicle(request, driverToken);
  const ride = await createRide(request, driverToken, vehicleId, options);
  return { vehicleId, ride };
}

export async function requestSeat(
  request: APIRequestContext,
  passengerToken: string,
  rideId: string,
  passengerName = "Passageira E2E",
): Promise<string> {
  const response = await request.post(`${KONG}/api/rides/${rideId}/requests`, {
    headers: auth(passengerToken),
    data: { passengerName, baggage: [] },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id as string;
}

export async function acceptSeat(
  request: APIRequestContext,
  driverToken: string,
  rideId: string,
  requestId: string,
): Promise<void> {
  const response = await request.patch(`${KONG}/api/rides/${rideId}/requests/${requestId}`, {
    headers: auth(driverToken),
    data: { decision: "ACCEPT" },
  });
  expect(response.status(), await response.text()).toBe(200);
}

// ------------------------------------------------------------------- chat (API)

/** O grupo do chat nasce de evento RabbitMQ; pode levar alguns segundos após o aceite. */
export async function waitForChatByRide(
  request: APIRequestContext,
  token: string,
  rideId: string,
): Promise<string> {
  let conversationId = "";
  await expect
    .poll(
      async () => {
        const response = await request.get(`${CHAT}/conversations/by-ride/${rideId}`, {
          headers: auth(token),
        });
        if (response.status() !== 200) return response.status();
        const body = await response.json();
        conversationId = (body.id ?? body._id) as string;
        return 200;
      },
      { timeout: 30_000, intervals: [500, 1000, 2000, 3000] },
    )
    .toBe(200);
  expect(conversationId).toBeTruthy();
  return conversationId;
}

export async function sendChatMessage(
  request: APIRequestContext,
  token: string,
  conversationId: string,
  text: string,
): Promise<string> {
  const response = await request.post(`${CHAT}/conversations/${conversationId}/messages`, {
    headers: auth(token),
    data: { text },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id as string;
}

export async function listChatMessages(
  request: APIRequestContext,
  token: string,
  conversationId: string,
): Promise<Array<{ id: string; text: string; senderId: string }>> {
  const response = await request.get(`${CHAT}/conversations/${conversationId}/messages?limit=100`, {
    headers: auth(token),
  });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as Array<{ id: string; text: string; senderId: string }>;
}

/** Espera a mensagem aparecer no servidor (o envio da UI é otimista). */
export async function waitForChatMessage(
  request: APIRequestContext,
  token: string,
  conversationId: string,
  text: string,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const messages = await listChatMessages(request, token, conversationId).catch(() => []);
        return messages.some((message) => message.text === text);
      },
      { timeout: 30_000, intervals: [500, 1000, 2000] },
    )
    .toBe(true);
}

// ---------------------------------------------------------------- chat (UI)

/** Abre /mensagens (ou /motorista/mensagens) e clica na conversa que contém o texto. */
export async function openConversationInUi(page: Page, marker: string, mode: "passenger" | "driver" = "passenger") {
  await showCaption(page, `Abrindo a caixa de mensagens (${mode === "driver" ? "motorista" : "passageiro"})`);
  await page.goto(mode === "driver" ? "/motorista/mensagens" : "/mensagens");
  const item = page.getByText(marker, { exact: false }).first();
  await expect(item).toBeVisible({ timeout: 25_000 });
  await showCaption(page, `Conversa encontrada: ${marker}`);
  await pause(page, 600);
  await item.click();
  await expect(page.getByLabel("Escreva uma mensagem")).toBeVisible({ timeout: 20_000 });
  await settle(page, 700);
}

/** Envia uma mensagem pela tela do chat e confirma que ela apareceu no histórico. */
export async function sendMessageInChatUi(page: Page, text: string): Promise<void> {
  await showCaption(page, "Digitando e enviando a mensagem no chat");
  const input = page.getByLabel("Escreva uma mensagem");
  await input.fill(text);
  await pause(page, 700);
  await page.getByRole("button", { name: "Enviar mensagem" }).click();
  await expect(page.getByText(text)).toBeVisible({ timeout: 20_000 });
  await showCaption(page, "Mensagem entregue no chat");
  await pause(page, 800);
}

/** Roles do token guardado na sessão do app (localStorage). */
export async function sessionRoles(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const raw = window.localStorage.getItem("raiji.auth.session");
    if (!raw) return [];
    try {
      const token = (JSON.parse(raw) as { accessToken?: string }).accessToken;
      if (!token) return [];
      const payload = token.split(".")[1]?.replace(/-/g, "+").replace(/_/g, "/");
      const claims = JSON.parse(atob(payload ?? "")) as {
        realm_access?: { roles?: string[] };
      };
      return claims.realm_access?.roles ?? [];
    } catch {
      return [];
    }
  });
}

/** Espera a sessão renovar e passar a ter a role (ex.: DRIVER após aprovar a CNH). */
export async function waitForSessionRole(page: Page, role: string): Promise<void> {
  await expect
    .poll(async () => (await sessionRoles(page)).includes(role), {
      timeout: 30_000,
      intervals: [500, 1000, 2000],
    })
    .toBe(true);
}

/**
 * Completa o cadastro de motorista pela UI.
 * - Conta sem DRIVER: passa pela CNH (modo de testes aprova na hora) e pelo veículo.
 * - Conta que já tem DRIVER: vai direto para o veículo.
 */
export async function completeDriverOnboarding(
  page: Page,
  vehicle = { model: "Fiat Argo", year: "2024", color: "Branco", plate: "" },
): Promise<void> {
  const status = page.waitForResponse((response) => response.url().includes("/users/me/driver/cnh"));
  await page.goto("/motorista/cadastro");
  await status.catch(() => undefined);
  await page.waitForLoadState("networkidle").catch(() => undefined);

  const cnh = page.getByText("Sua carteira de motorista");
  if (await cnh.isVisible().catch(() => false)) {
    await showCaption(page, "Cadastro de motorista — enviando a CNH");
    // Deixa o React hidratar o formulário antes de acionar o submit.
    await pause(page, 700);
    const continuar = page.getByRole("button", { name: "Continuar" });
    await expect(continuar).toBeEnabled();
    await continuar.click();
    // A aprovação dispara forceRefreshSession em background. Sem esperar, o
    // POST /api/vehicles pode sair com o token antigo (sem DRIVER) e dar 403.
    await waitForSessionRole(page, "DRIVER");
    await showCaption(page, "CNH aprovada — agora os dados do veículo");
  }

  await expect(page.getByText("Seu veículo")).toBeVisible({ timeout: 30_000 });
  await settle(page, 700);
  await page.getByLabel("Marca e modelo").fill(vehicle.model);
  await pause(page, 350);
  await page.getByLabel("Ano").fill(vehicle.year);
  await pause(page, 350);
  await page.getByLabel("Cor").fill(vehicle.color);
  await pause(page, 350);
  const plate =
    vehicle.plate ||
    `${Array.from({ length: 3 }, () => "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[Math.floor(Math.random() * 26)]).join("")}` +
      String(Math.floor(Math.random() * 10_000)).padStart(4, "0");
  await page.getByLabel("Placa").fill(plate);
  await showCaption(page, "Veículo preenchido — concluindo o cadastro");
  await page.getByRole("button", { name: /Continuar|Concluir cadastro/ }).click();
  await expect(page.getByText("Cadastro de motorista concluído!")).toBeVisible({ timeout: 20_000 });
  await showCaption(page, "Cadastro de motorista concluído");
  await settle(page, 900);
}

export async function openDirectChat(
  request: APIRequestContext,
  token: string,
  target: { userId: string; name?: string; role: "driver" | "passenger" | "company"; myRole: "driver" | "passenger" | "company" },
): Promise<string> {
  const response = await request.post(`${CHAT}/conversations/direct`, {
    headers: auth(token),
    data: target,
  });
  expect([200, 201]).toContain(response.status());
  const body = await response.json();
  return (body.id ?? body._id) as string;
}

export async function listChatConversations(
  request: APIRequestContext,
  token: string,
): Promise<Array<{ id?: string; _id?: string; type: string; group?: { name: string } | null }>> {
  const response = await request.get(`${CHAT}/conversations?limit=100`, { headers: auth(token) });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as Array<{ id?: string; _id?: string; type: string; group?: { name: string } | null }>;
}

// --------------------------------------------------------------- empresa (API)

export interface TestCnpj {
  cnpj: string;
  cnpjFormatted: string;
  name: string;
  kind: string;
  registered: boolean;
}

export async function listTestCnpjs(request: APIRequestContext, token: string): Promise<TestCnpj[]> {
  const response = await request.get(`${KONG}/api/companies/test-cnpjs`, { headers: auth(token) });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.json()) as TestCnpj[];
}

/** Primeiro CNPJ fantasia ainda não cadastrado (até 3 empresas E2E por ambiente). */
export async function pickFreeTestCnpj(request: APIRequestContext, token: string): Promise<TestCnpj> {
  const free = (await listTestCnpjs(request, token)).find((item) => !item.registered);
  expect(free, "CNPJ de teste livre (limpe empresas E2E antigas se todos estiverem em uso)").toBeTruthy();
  return free!;
}

export async function registerCompany(
  request: APIRequestContext,
  token: string,
  cnpj: string,
): Promise<{ id: string; legalName: string; tradeName: string | null }> {
  const response = await request.post(`${KONG}/api/companies`, {
    headers: auth(token),
    data: { cnpj },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()) as { id: string; legalName: string; tradeName: string | null };
}

export async function deleteCompany(request: APIRequestContext, token: string, companyId: string): Promise<void> {
  const response = await request.delete(`${KONG}/api/companies/${companyId}`, { headers: auth(token) });
  expect([204, 404]).toContain(response.status());
}
