import type { CompanyMemberApi, DeliveryApi } from '@/services/backend/types';

export const ROLE_LABEL: Record<CompanyMemberApi['role'], string> = { OWNER: 'Dono', MEMBER: 'Gestor' };

export const DELIVERY_LABEL: Record<DeliveryApi['status'], { label: string; color: 'default' | 'primary' | 'secondary' | 'success' }> = {
  PENDING: { label: 'Aguardando motorista', color: 'default' },
  CONFIRMED: { label: 'Aguardando coleta', color: 'secondary' },
  IN_TRANSIT: { label: 'A caminho', color: 'primary' },
  DELIVERED: { label: 'Entregue', color: 'success' },
  CANCELLED: { label: 'Cancelada', color: 'default' },
};

export const pill = { borderRadius: 999, textTransform: 'none', fontWeight: 600 } as const;

/** Mensagem pronta para mandar o código de convite pelo WhatsApp */
export const inviteMessage = (companyName: string, code: string) =>
  `Você foi convidado para gerenciar a ${companyName} no Raiji. No app, vá em Mais → Empresa → "Tenho um código" e digite ${code}. O código vale por 7 dias e só uma vez.`;
