import type { AppMode } from './message';

/** Tipos de aviso (usados para filtrar a tela de Notificações) */
export type NotificationCategory = 'trips' | 'deliveries' | 'payments' | 'messages' | 'promotions' | 'account';

export interface AppNotification {
  id: string;
  mode: AppMode;
  category: NotificationCategory;
  title: string;
  body: string;
  createdAt: string; // ISO 8601
  read: boolean;
  /** Para onde o toque leva */
  href?: string;
}
