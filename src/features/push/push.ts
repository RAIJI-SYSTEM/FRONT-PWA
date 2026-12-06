/**
 * Notificações push (Firebase Cloud Messaging) nos apps Android e iOS, pelo plugin do Capacitor.
 * No iOS, o AppDelegate entrega ao plugin o token do Firebase (e não o da Apple), então o
 * fluxo daqui é o mesmo nas duas plataformas.
 *
 * - Ao entrar: pergunta ao servidor se o push está ligado; se estiver, pede permissão,
 *   registra o aparelho e manda o token ao backend (PUT /api/push/devices).
 * - Ao tocar numa notificação: abre a conversa ou as notificações do modo certo.
 * - Ao sair da conta: remove o token, para o aparelho não receber avisos de outra pessoa.
 * - "Silenciar notificações" (Configurações): vale só para ESTE aparelho. Tira o token do
 *   servidor (o celular para de avisar) e registra de novo ao desligar o silêncio. Os avisos
 *   continuam na tela de Notificações dentro do app.
 *
 * No navegador não faz nada. Sem o arquivo do Firebase da plataforma no build (google-services.json
 * no Android, GoogleService-Info.plist no iOS), também não: no Android, registrar sem ele derruba
 * o app (erro nativo que o try/catch daqui não alcança).
 */
import { Capacitor } from '@capacitor/core';
import { backend } from '@/services/backend/client';
import { routes } from '@/utils/routes';

/** O build levou o arquivo do Firebase de cada plataforma? (definido no next.config.ts) */
const PUSH_AVAILABLE_ANDROID = process.env.NEXT_PUBLIC_PUSH_AVAILABLE === 'true';
const PUSH_AVAILABLE_IOS = process.env.NEXT_PUBLIC_PUSH_AVAILABLE_IOS === 'true';

const CHANNEL_ID = 'raiji'; // o mesmo que o backend usa (FcmSender.ANDROID_CHANNEL)

let currentToken: string | null = null;
let registeredFor: string | null = null;
let listenersReady = false;
let lastLogin: { userId: string; navigate: Navigate } | null = null;

type Navigate = (href: string) => void;

const MUTED_KEY = 'raiji.push.muted';

/** Notificações silenciadas neste aparelho? */
export function isPushMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_KEY) === 'true';
  } catch {
    return false;
  }
}

/** Há push neste aparelho (app com o Firebase da plataforma)? No navegador não há. */
export const pushSupported = () =>
  Capacitor.isNativePlatform() && (Capacitor.getPlatform() === 'ios' ? PUSH_AVAILABLE_IOS : PUSH_AVAILABLE_ANDROID);

/** Para onde ir ao tocar na notificação */
export function pushTarget(data: Record<string, unknown> | undefined): string | null {
  if (!data) return null;
  if (data.type === 'chat' && typeof data.conversationId === 'string') return routes.conversation(data.conversationId);
  if (data.type === 'notification') return data.audience === 'DRIVER' ? '/motorista/notificacoes' : '/notificacoes';
  return null;
}

async function setupListeners(navigate: Navigate) {
  if (listenersReady) return;
  listenersReady = true;
  const { PushNotifications } = await import('@capacitor/push-notifications');

  await PushNotifications.createChannel({
    id: CHANNEL_ID,
    name: 'Mensagens e avisos',
    description: 'Mensagens do chat e avisos das suas viagens',
    importance: 5,
    visibility: 1,
    sound: 'default',
    vibration: true,
  }).catch(() => {});

  await PushNotifications.addListener('registration', async ({ value }) => {
    currentToken = value;
    try {
      await backend('/api/push/devices', { method: 'PUT', body: { token: value, platform: Capacitor.getPlatform() } });
    } catch (err) {
      console.warn('push: token não registrado no servidor', err);
    }
  });
  await PushNotifications.addListener('registrationError', (err) => {
    console.warn('push: registro falhou (falta o google-services.json?)', err);
  });
  await PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
    const target = pushTarget(notification.data);
    if (target) navigate(target);
  });
}

/** Chamado com a pessoa logada (uma vez por conta, mesmo que a tela remonte) */
export async function initPush(userId: string, navigate: Navigate) {
  lastLogin = { userId, navigate };
  if (!pushSupported() || registeredFor === userId || isPushMuted()) return;
  registeredFor = userId;
  try {
    const { enabled } = await backend<{ enabled: boolean }>('/api/push/devices/status');
    if (!enabled) return;
    const { PushNotifications } = await import('@capacitor/push-notifications');
    await setupListeners(navigate);
    let permission = await PushNotifications.checkPermissions();
    if (permission.receive === 'prompt' || permission.receive === 'prompt-with-rationale') {
      permission = await PushNotifications.requestPermissions();
    }
    if (permission.receive !== 'granted') return;
    await PushNotifications.register();
  } catch (err) {
    registeredFor = null; // tenta de novo na próxima abertura
    console.warn('push: não foi possível ativar', err);
  }
}

/** Tira este aparelho do servidor de push (o token continua válido no Firebase) */
async function removeToken() {
  const token = currentToken;
  registeredFor = null;
  currentToken = null;
  if (!token || !Capacitor.isNativePlatform()) return;
  await backend('/api/push/devices', { method: 'DELETE', body: { token, platform: Capacitor.getPlatform() } }).catch(() => {});
}

/** Antes de sair da conta */
export async function unregisterPush() {
  lastLogin = null;
  await removeToken();
}

/** Liga/desliga o silêncio NESTE aparelho */
export async function setPushMuted(muted: boolean) {
  try {
    localStorage.setItem(MUTED_KEY, String(muted));
  } catch {
    /* sem armazenamento: vale só até fechar o app */
  }
  if (muted) await removeToken();
  else if (lastLogin) await initPush(lastLogin.userId, lastLogin.navigate);
}
