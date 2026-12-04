/**
 * Preferências de notificação (quais tipos de aviso a pessoa quer ver), por modo do app.
 * As notificações em si vêm do backend (src/services/notifications.ts).
 *
 * ATENÇÃO: ainda guardadas em memória no servidor do front, iguais para todos e perdidas
 * ao reiniciar. Falta o backend guardar por conta (e o push respeitar).
 */
import 'server-only';
import type { AppMode } from '@/types/message';
import type { NotificationPreferences } from '@/types/notification';

function defaults(): Record<AppMode, NotificationPreferences> {
  return {
    passenger: { trips: true, deliveries: true, payments: true, messages: true, promotions: true },
    driver: { trips: true, deliveries: true, payments: true, messages: true, promotions: false },
  };
}

const globalStore = globalThis as unknown as { notificationPreferences?: ReturnType<typeof defaults> };
const preferences = (globalStore.notificationPreferences ??= defaults());

export const getPreferences = (mode: AppMode) => preferences[mode];

export function updatePreferences(mode: AppMode, changes: Partial<NotificationPreferences>) {
  const current = preferences[mode];
  for (const key of Object.keys(current) as (keyof NotificationPreferences)[]) {
    if (typeof changes[key] === 'boolean') current[key] = changes[key];
  }
  return current;
}
