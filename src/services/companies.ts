import { backend, toBrazilLocal } from './backend/client';
import type {
  CnpjPreviewApi,
  CompanyApi,
  CompanyDetailApi,
  CompanyInviteApi,
  CompanyMemberApi,
  CompanySummaryApi,
  FreightApi,
  InviteCodeApi,
  MemberRole,
  TestCnpjApi,
  FreightOfferApi,
  PackageSizeApi,
} from './backend/types';

/** Empresas (CNPJ conferido na Receita, vários gestores) e propostas DIRETAS de frete (o resto é mural). */

export const previewCnpj = (cnpj: string) => backend<CnpjPreviewApi>(`/api/companies/cnpj/${encodeURIComponent(cnpj.replace(/\D/g, ''))}`);
export const registerCompany = (cnpj: string) => backend<CompanyApi>('/api/companies', { method: 'POST', body: { cnpj } });
export const listMyCompanies = () => backend<CompanyApi[]>('/api/companies/mine');
export const getCompany = (id: string) => backend<CompanyDetailApi>(`/api/companies/${id}`);
export const inviteMember = (id: string, email: string, name?: string) =>
  backend<CompanyMemberApi>(`/api/companies/${id}/members`, { method: 'POST', body: { email, name } });
export const removeMember = (id: string, memberId: string) => backend<void>(`/api/companies/${id}/members/${memberId}`, { method: 'DELETE' });
export const listTestCnpjs = () => backend<TestCnpjApi[]>('/api/companies/test-cnpjs');
export const getCompanySummary = (id: string) => backend<CompanySummaryApi>(`/api/companies/${id}/summary`);
export const updateCompany = (id: string, changes: { tradeName: string | null; phone: string | null }) =>
  backend<CompanyApi>(`/api/companies/${id}`, { method: 'PATCH', body: changes });
export const refreshCompany = (id: string) => backend<CompanyApi>(`/api/companies/${id}/refresh`, { method: 'POST' });
export const deleteCompany = (id: string) => backend<void>(`/api/companies/${id}`, { method: 'DELETE' });
export const changeMemberRole = (id: string, memberId: string, role: MemberRole) =>
  backend<CompanyMemberApi>(`/api/companies/${id}/members/${memberId}/role`, { method: 'PUT', body: { role } });
export const transferOwnership = (id: string, memberId: string) =>
  backend<CompanyDetailApi>(`/api/companies/${id}/transfer`, { method: 'POST', body: { memberId } });
export const createInviteCode = (id: string) => backend<InviteCodeApi>(`/api/companies/${id}/invite-codes`, { method: 'POST' });
export const listInviteCodes = (id: string) => backend<InviteCodeApi[]>(`/api/companies/${id}/invite-codes`);
export const revokeInviteCode = (id: string, codeId: string) =>
  backend<void>(`/api/companies/${id}/invite-codes/${codeId}`, { method: 'DELETE' });
export const joinCompany = (code: string) => backend<CompanyApi>('/api/companies/join', { method: 'POST', body: { code } });
export const listMyInvites = () => backend<CompanyInviteApi[]>('/api/companies/invites');
export const acceptInvite = (memberId: string) => backend<CompanyApi>(`/api/companies/invites/${memberId}/accept`, { method: 'POST' });
export const declineInvite = (memberId: string) => backend<void>(`/api/companies/invites/${memberId}/decline`, { method: 'POST' });

export interface FreightPlaceInput {
  city: string;
  state: string;
  latitude: number;
  longitude: number;
  address?: string;
}

export interface NewFreight {
  /** Proposta direta para este motorista (o pedido aberto a vários motoristas vai para o mural) */
  targetDriverSub: string;
  offeredPrice: number;
  origin: FreightPlaceInput;
  destination: FreightPlaceInput;
  desiredDate: Date;
  pkg: {
    size: PackageSizeApi;
    description: string;
    weightKg: number;
    fragile: boolean;
    declaredValue?: number | null;
    recipientName: string;
    recipientPhone: string;
  };
  notes?: string;
}

export const createFreight = (companyId: string, f: NewFreight) =>
  backend<FreightApi>(`/api/companies/${companyId}/freight-requests`, {
    method: 'POST',
    body: { ...f, desiredDate: toBrazilLocal(f.desiredDate) },
  });
export const listCompanyFreights = (companyId: string) => backend<FreightApi[]>(`/api/companies/${companyId}/freight-requests`);
export const getFreight = (id: string) => backend<FreightApi>(`/api/freight-requests/${id}`);
export const listFreightOffers = (id: string) => backend<FreightOfferApi[]>(`/api/freight-requests/${id}/offers`);
export const cancelFreight = (id: string) => backend<FreightApi>(`/api/freight-requests/${id}/cancel`, { method: 'POST' });

// Motorista
export const listFreightsForMe = () => backend<FreightApi[]>('/api/freight-requests/for-me');
export const acceptDirectFreight = (id: string, vehicleId: string) =>
  backend<FreightApi>(`/api/freight-requests/${id}/accept`, { method: 'POST', body: { vehicleId } });
export const declineDirectFreight = (id: string, reason?: string) =>
  backend<FreightApi>(`/api/freight-requests/${id}/decline`, { method: 'POST', body: { reason: reason ?? null } });
