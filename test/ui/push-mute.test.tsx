import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const backendMock = vi.hoisted(() => vi.fn());
const native = vi.hoisted(() => ({ value: true, platform: "android" }));
const listeners = vi.hoisted(() => new Map<string, (arg: unknown) => unknown>());
const plugin = vi.hoisted(() => ({
  createChannel: vi.fn(async () => undefined),
  addListener: vi.fn(async (event: string, fn: (arg: unknown) => unknown) => {
    listeners.set(event, fn);
  }),
  checkPermissions: vi.fn(async () => ({ receive: "granted" })),
  requestPermissions: vi.fn(async () => ({ receive: "granted" })),
  // O Firebase devolve o token pelo evento "registration"
  register: vi.fn(async () => {
    await listeners.get("registration")?.({ value: "token-do-celular" });
  }),
}));

vi.mock("@/services/backend/client", () => ({ backend: backendMock }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => native.value, getPlatform: () => native.platform } }));
vi.mock("@capacitor/push-notifications", () => ({ PushNotifications: plugin }));

async function loadPush() {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_PUSH_AVAILABLE", "true");
  return import("@/features/push/push");
}

const deviceCalls = (method: string) =>
  backendMock.mock.calls.filter((c) => c[0] === "/api/push/devices" && (c[1] as { method?: string })?.method === method);

beforeEach(() => {
  localStorage.clear();
  backendMock.mockReset();
  backendMock.mockImplementation(async (path: string) => (path === "/api/push/devices/status" ? { enabled: true } : undefined));
  plugin.register.mockClear();
  native.value = true;
  native.platform = "android";
});

describe("silenciar notificações neste aparelho", () => {
  it("não silenciado: registra o aparelho no servidor ao entrar", async () => {
    const push = await loadPush();
    await push.initPush("u1", vi.fn());
    expect(plugin.register).toHaveBeenCalledTimes(1);
    expect(deviceCalls("PUT")[0]![1]).toMatchObject({ body: { token: "token-do-celular", platform: "android" } });
  });

  it("silenciar tira o aparelho do servidor; tirar o silêncio registra de novo", async () => {
    const push = await loadPush();
    await push.initPush("u1", vi.fn());

    await push.setPushMuted(true);
    expect(push.isPushMuted()).toBe(true);
    expect(deviceCalls("DELETE")[0]![1]).toMatchObject({ body: { token: "token-do-celular" } });

    await push.setPushMuted(false);
    expect(push.isPushMuted()).toBe(false);
    expect(plugin.register).toHaveBeenCalledTimes(2);
    expect(deviceCalls("PUT")).toHaveLength(2);
  });

  it("silenciado ao abrir o app: nem registra (a escolha fica guardada no aparelho)", async () => {
    localStorage.setItem("raiji.push.muted", "true");
    const push = await loadPush();
    await push.initPush("u1", vi.fn());
    expect(plugin.register).not.toHaveBeenCalled();
    expect(backendMock).not.toHaveBeenCalled();
  });

  it("no navegador o interruptor fica desligado e explica que lá não há push", async () => {
    native.value = false;
    await loadPush();
    const { default: NotificationSettings } = await import("@/features/settings/components/NotificationSettings");
    render(<NotificationSettings />);
    expect(screen.getByRole("switch", { name: "Silenciar notificações neste aparelho" })).toBeDisabled();
    expect(screen.getByText(/No navegador o Raiji não envia notificações/)).toBeInTheDocument();
  });

  it("no celular o interruptor silencia de verdade", async () => {
    const push = await loadPush();
    await push.initPush("u1", vi.fn());
    const { default: NotificationSettings } = await import("@/features/settings/components/NotificationSettings");
    render(<NotificationSettings />);
    const toggle = screen.getByRole("switch", { name: "Silenciar notificações neste aparelho" });
    expect(toggle).not.toBeChecked();
    toggle.click();
    await vi.waitFor(() => expect(deviceCalls("DELETE")).toHaveLength(1));
    expect(localStorage.getItem("raiji.push.muted")).toBe("true");
  });
});

describe("push por plataforma", () => {
  it("iOS sem o GoogleService-Info.plist no build: não pede permissão nem registra", async () => {
    native.platform = "ios";
    const push = await loadPush(); // só o arquivo do Android (google-services.json)
    expect(push.pushSupported()).toBe(false);
    await push.initPush("u1", vi.fn());
    expect(plugin.register).not.toHaveBeenCalled();
  });

  it("iOS com o arquivo do Firebase: registra o token com a plataforma ios", async () => {
    native.platform = "ios";
    vi.stubEnv("NEXT_PUBLIC_PUSH_AVAILABLE_IOS", "true");
    const push = await loadPush();
    await push.initPush("u1", vi.fn());
    expect(deviceCalls("PUT")[0]![1]).toMatchObject({ body: { token: "token-do-celular", platform: "ios" } });
  });
});
