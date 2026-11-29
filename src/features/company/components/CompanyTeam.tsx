'use client';

import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Copy, KeyRound, LogOut, MoreVertical, Share2, UserPlus, X } from 'lucide-react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import type { CompanyApi, CompanyMemberApi, InviteCodeApi } from '@/services/backend/types';
import { changeMemberRole, createInviteCode, inviteMember, removeMember, revokeInviteCode, transferOwnership } from '@/services/companies';
import { formatDate } from '@/utils/formatDate';
import ConfirmDialog from './ConfirmDialog';
import { inviteMessage, pill, ROLE_LABEL } from './companyLabels';

type Pending =
  | { kind: 'remove'; member: CompanyMemberApi }
  | { kind: 'leave'; member: CompanyMemberApi }
  | { kind: 'transfer'; member: CompanyMemberApi }
  | null;

interface CompanyTeamProps {
  company: CompanyApi;
  members: CompanyMemberApi[];
  codes: InviteCodeApi[];
  /** Recarrega a empresa; `left` = saí dela */
  onChanged: (left?: boolean) => void;
}

/** Equipe: papéis, remover, sair, passar o cargo de dono e convidar (e-mail ou código) */
export default function CompanyTeam({ company, members, codes, onChanged }: CompanyTeamProps) {
  const iAmOwner = company.myRole === 'OWNER';
  const [menu, setMenu] = useState<{ anchor: HTMLElement; member: CompanyMemberApi } | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (action: () => Promise<unknown>, ok: string, left?: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      await action();
      setNotice({ ok: true, text: ok });
      setPending(null);
      onChanged(left);
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Não foi possível concluir.' });
      window.scrollTo({ top: 0, behavior: 'smooth' }); // o aviso fica no topo
      setPending(null);
    } finally {
      setBusy(false);
    }
  };

  const copy = async (code: string) => {
    await navigator.clipboard?.writeText(inviteMessage(company.displayName, code)).catch(() => undefined);
    setNotice({ ok: true, text: 'Mensagem com o código copiada.' });
  };

  /** WhatsApp: compartilhamento do sistema quando existe; senão abre o WhatsApp com a mensagem pronta */
  const share = async (code: string) => {
    const text = inviteMessage(company.displayName, code);
    if (navigator.share) {
      await navigator.share({ text }).catch(() => undefined);
      return;
    }
    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    if (Capacitor.isNativePlatform()) {
      const { Browser } = await import('@capacitor/browser');
      await Browser.open({ url });
    } else {
      window.open(url, '_blank', 'noopener');
    }
  };

  const active = members.filter((m) => m.status === 'ACTIVE');
  const owners = active.filter((m) => m.role === 'OWNER').length;

  return (
    <Stack spacing={2.5}>
      {notice && (
        <Alert severity={notice.ok ? 'success' : 'warning'} onClose={() => setNotice(null)}>
          {notice.text}
        </Alert>
      )}

      <Stack spacing={1}>
        <Typography variant="body2" color="text.secondary">
          Todos fazem pedidos, escolhem ofertas, pagam e convidam. Quem é dono também edita a empresa, muda papéis e remove pessoas.
        </Typography>
        {members.map((m) => (
          <Paper key={m.id} variant="outlined" sx={{ p: 1.5, borderRadius: 3, display: 'flex', alignItems: 'center', gap: 1 }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontWeight: 600 }} noWrap>
                {m.displayName ?? m.email} {m.you ? '(você)' : ''}
              </Typography>
              <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
                {m.email}
              </Typography>
            </Box>
            <Chip
              size="small"
              color={m.role === 'OWNER' ? 'primary' : 'default'}
              label={m.status === 'INVITED' ? 'Convidado' : ROLE_LABEL[m.role]}
            />
            {(iAmOwner || m.you) && (
              <IconButton aria-label={`Opções de ${m.displayName ?? m.email}`} disabled={busy} onClick={(e) => setMenu({ anchor: e.currentTarget, member: m })}>
                <MoreVertical size={18} />
              </IconButton>
            )}
          </Paper>
        ))}
      </Stack>

      <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={() => setMenu(null)}>
        {menu && iAmOwner && !menu.member.you && menu.member.status === 'ACTIVE' && (
          <MenuItem
            onClick={() => {
              const m = menu.member;
              setMenu(null);
              void run(
                () => changeMemberRole(company.id, m.id, m.role === 'OWNER' ? 'MEMBER' : 'OWNER'),
                m.role === 'OWNER' ? 'Agora é gestor.' : 'Agora também é dono.',
              );
            }}
          >
            {menu.member.role === 'OWNER' ? 'Tornar gestor' : 'Tornar dono também'}
          </MenuItem>
        )}
        {menu && iAmOwner && !menu.member.you && menu.member.status === 'ACTIVE' && (
          <MenuItem
            onClick={() => {
              setPending({ kind: 'transfer', member: menu.member });
              setMenu(null);
            }}
          >
            Passar o cargo de dono
          </MenuItem>
        )}
        {menu && iAmOwner && !menu.member.you && (
          <MenuItem
            sx={{ color: 'error.main' }}
            onClick={() => {
              setPending({ kind: 'remove', member: menu.member });
              setMenu(null);
            }}
          >
            {menu.member.status === 'INVITED' ? 'Cancelar convite' : 'Remover da empresa'}
          </MenuItem>
        )}
        {menu && menu.member.you && (
          <MenuItem
            sx={{ color: 'error.main' }}
            onClick={() => {
              setPending({ kind: 'leave', member: menu.member });
              setMenu(null);
            }}
          >
            <LogOut size={16} style={{ marginRight: 8 }} /> Sair da empresa
          </MenuItem>
        )}
      </Menu>

      <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 0.5 }}>
          <KeyRound size={18} />
          <Typography sx={{ fontWeight: 700 }}>Convidar com código</Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Mande pelo WhatsApp. Vale por 7 dias e para uma pessoa só; quem entra vira gestor.
        </Typography>
        <Stack spacing={1}>
          {codes.map((c) => (
            <Stack key={c.id} direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 800, fontFamily: 'monospace', fontSize: '1.2rem', letterSpacing: 2 }}>{c.code}</Typography>
                <Typography variant="caption" color="text.secondary">
                  Vale até {formatDate(c.expiresAt)}
                </Typography>
              </Box>
              <IconButton aria-label={`Copiar ${c.code}`} onClick={() => copy(c.code)}>
                <Copy size={18} />
              </IconButton>
              <IconButton aria-label={`Compartilhar ${c.code}`} onClick={() => share(c.code)}>
                <Share2 size={18} />
              </IconButton>
              <IconButton aria-label={`Cancelar ${c.code}`} disabled={busy} onClick={() => run(() => revokeInviteCode(company.id, c.id), 'Código cancelado.')}>
                <X size={18} />
              </IconButton>
            </Stack>
          ))}
          <Button
            variant="outlined"
            disabled={busy}
            startIcon={<KeyRound size={16} />}
            sx={pill}
            onClick={() => run(() => createInviteCode(company.id).then((c) => share(c.code)), 'Código criado.')}
          >
            Gerar código e compartilhar
          </Button>
        </Stack>
      </Paper>

      <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
        <Typography sx={{ fontWeight: 700, mb: 0.5 }}>Convidar por e-mail</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          A pessoa aceita no app entrando com esse mesmo e-mail.
        </Typography>
        <Stack direction="row" spacing={1}>
          <TextField fullWidth size="small" type="email" label="E-mail" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Button
            variant="outlined"
            startIcon={<UserPlus size={16} />}
            disabled={busy || !email.includes('@')}
            sx={pill}
            onClick={() => run(() => inviteMember(company.id, email.trim()).then(() => setEmail('')), 'Convite enviado.')}
          >
            Convidar
          </Button>
        </Stack>
      </Paper>

      <ConfirmDialog
        open={pending?.kind === 'remove'}
        title={pending?.member.status === 'INVITED' ? 'Cancelar o convite?' : 'Remover da empresa?'}
        confirmLabel={pending?.member.status === 'INVITED' ? 'Cancelar convite' : 'Remover'}
        danger
        busy={busy}
        onClose={() => setPending(null)}
        onConfirm={() => pending && run(() => removeMember(company.id, pending.member.id), 'Pronto.')}
      >
        {pending && `${pending.member.displayName ?? pending.member.email} deixa de ver e de pedir em nome da ${company.displayName}.`}
      </ConfirmDialog>
      <ConfirmDialog
        open={pending?.kind === 'leave'}
        title="Sair da empresa?"
        confirmLabel="Sair"
        danger
        busy={busy}
        onClose={() => setPending(null)}
        onConfirm={() => pending && run(() => removeMember(company.id, pending.member.id), 'Você saiu da empresa.', true)}
      >
        {iAmOwner && owners <= 1
          ? 'Você é o único dono. Antes de sair, torne outra pessoa dona ou passe o cargo.'
          : `Você deixa de ver os pedidos da ${company.displayName}. Para voltar, precisa de um novo convite.`}
      </ConfirmDialog>
      <ConfirmDialog
        open={pending?.kind === 'transfer'}
        title="Passar o cargo de dono?"
        confirmLabel="Passar o cargo"
        busy={busy}
        onClose={() => setPending(null)}
        onConfirm={() => pending && run(() => transferOwnership(company.id, pending.member.id), 'Cargo passado. Agora você é gestor.')}
      >
        {pending && `${pending.member.displayName ?? pending.member.email} vira dono e você passa a ser gestor (não edita mais a empresa nem remove pessoas).`}
      </ConfirmDialog>
    </Stack>
  );
}
