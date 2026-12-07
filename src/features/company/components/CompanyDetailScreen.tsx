'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { goBackTo, replaceTo } from '@/services/navigation';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Stack from '@mui/material/Stack';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Typography from '@mui/material/Typography';
import { usePolling } from '@/hooks/usePolling';
import { listMyBoard } from '@/services/board';
import { getCompany, getCompanySummary, listCompanyFreights, listInviteCodes } from '@/services/companies';
import { listMyDeliveries } from '@/services/deliveries';
import CompanyData from './CompanyData';
import CompanyOrders from './CompanyOrders';
import CompanyPanel from './CompanyPanel';
import CompanyTeam from './CompanyTeam';
import { ROLE_LABEL } from './companyLabels';

export type CompanyTab = 'painel' | 'pedidos' | 'equipe' | 'dados';
export const companyTabFromParam = (v: string | null): CompanyTab =>
  v === 'pedidos' || v === 'equipe' || v === 'dados' ? v : 'painel';

/** Ofertas chegam a qualquer momento: atualiza a cada 20s */
const keepPolling = () => true;

async function load(id: string) {
  const [detail, summary, freights, board, deliveries, codes] = await Promise.all([
    getCompany(id),
    getCompanySummary(id),
    listCompanyFreights(id),
    listMyBoard(),
    listMyDeliveries(),
    listInviteCodes(id),
  ]);
  return {
    detail,
    summary,
    freights,
    codes,
    board: board.filter((b) => b.companyId === id),
    deliveries: deliveries.filter((d) => d.companyId === id),
  };
}

/** Uma empresa, em abas: painel, pedidos, equipe e dados */
export default function CompanyDetailScreen({ companyId, initialTab = 'painel' }: { companyId: string; initialTab?: CompanyTab }) {
  const router = useRouter();
  const [tab, setTab] = useState<CompanyTab>(initialTab);
  const [round, setRound] = useState(0);
  const { data, error } = usePolling(`company:${companyId}:${round}`, () => load(companyId), keepPolling, 20_000);
  const reload = () => setRound((r) => r + 1);

  const changeTab = (next: CompanyTab) => {
    setTab(next);
    router.replace(`/empresa/detalhe?id=${encodeURIComponent(companyId)}${next === 'painel' ? '' : `&aba=${next}`}`, { scroll: false });
  };

  if (!data) {
    // Ex.: saiu da empresa ou ela foi excluída, e a tela voltou pelo histórico: sempre há saída
    return error ? (
      <Alert
        severity="error"
        action={
          <Button color="inherit" size="small" onClick={() => replaceTo(router, '/empresa')} sx={{ textTransform: 'none', fontWeight: 600 }}>
            Ver minhas empresas
          </Button>
        }
      >
        {error}
      </Alert>
    ) : (
      <Stack sx={{ alignItems: 'center', py: 8 }}>
        <CircularProgress />
      </Stack>
    );
  }

  const { company, members } = data.detail;

  return (
    <Stack spacing={2.5} sx={{ pb: 3 }}>
      <Box>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Typography component="h1" variant="h5" sx={{ fontWeight: 800, flex: 1, minWidth: 0 }} noWrap>
            {company.displayName}
          </Typography>
          <Chip size="small" label={ROLE_LABEL[company.myRole]} color={company.myRole === 'OWNER' ? 'primary' : 'default'} />
        </Stack>
        <Typography variant="body2" color="text.secondary">
          {company.cnpjFormatted} · {company.kind === 'MEI' ? 'MEI' : 'Empresa'}
        </Typography>
      </Box>

      <Tabs value={tab} onChange={(_, v: CompanyTab) => changeTab(v)} variant="fullWidth" aria-label="Seções da empresa">
        <Tab value="painel" label="Painel" sx={{ textTransform: 'none', fontWeight: 600, minWidth: 0, px: 0.5 }} />
        <Tab value="pedidos" label="Pedidos" sx={{ textTransform: 'none', fontWeight: 600, minWidth: 0, px: 0.5 }} />
        <Tab value="equipe" label={`Equipe (${members.filter((m) => m.status === 'ACTIVE').length})`} sx={{ textTransform: 'none', fontWeight: 600, minWidth: 0, px: 0.5 }} />
        <Tab value="dados" label="Dados" sx={{ textTransform: 'none', fontWeight: 600, minWidth: 0, px: 0.5 }} />
      </Tabs>

      {tab === 'painel' && <CompanyPanel companyId={company.id} summary={data.summary} board={data.board} deliveries={data.deliveries} />}
      {tab === 'pedidos' && <CompanyOrders board={data.board} freights={data.freights} deliveries={data.deliveries} />}
      {tab === 'equipe' && (
        <CompanyTeam company={company} members={members} codes={data.codes} onChanged={(left) => (left ? goBackTo(router, '/empresa') : reload())} />
      )}
      {tab === 'dados' && <CompanyData key={`${company.tradeName}|${company.phone}`} company={company} onChanged={reload} onDeleted={() => goBackTo(router, '/empresa')} />}
    </Stack>
  );
}
