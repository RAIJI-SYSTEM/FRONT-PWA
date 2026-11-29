'use client';

import Link from 'next/link';
import { ChevronRight, CreditCard, Megaphone, Package, Plus, Send, Truck, Wallet, type LucideIcon } from 'lucide-react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { boardWhen } from '@/features/board/boardLabels';
import { paymentPaths } from '@/features/payment/paths';
import { toCents } from '@/services/backend/client';
import type { BoardApi, CompanySummaryApi, DeliveryApi } from '@/services/backend/types';
import { formatCurrency } from '@/utils/formatCurrency';
import { routes } from '@/utils/routes';
import { pill } from './companyLabels';

function Tile({ label, value, icon: Icon }: { label: string; value: string; icon: LucideIcon }) {
  return (
    <Paper variant="outlined" sx={{ p: 1.75, borderRadius: 3, flex: 1, minWidth: 0 }}>
      <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', color: 'text.secondary' }}>
        <Icon size={16} />
        <Typography variant="caption" noWrap>
          {label}
        </Typography>
      </Stack>
      <Typography sx={{ fontWeight: 800, fontSize: '1.35rem', mt: 0.5 }} noWrap>
        {value}
      </Typography>
    </Paper>
  );
}

function Todo({ href, icon: Icon, title, subtitle }: { href: string; icon: LucideIcon; title: string; subtitle: string }) {
  return (
    <ButtonBase
      component={Link}
      href={href}
      sx={{ p: 1.5, gap: 1.5, borderRadius: 3, border: 1, borderColor: 'divider', bgcolor: 'background.paper', justifyContent: 'flex-start', textAlign: 'left' }}
    >
      <Icon size={20} style={{ flexShrink: 0 }} color="var(--mui-palette-primary-main)" />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>
          {title}
        </Typography>
        <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'block' }}>
          {subtitle}
        </Typography>
      </Box>
      <ChevronRight size={18} style={{ flexShrink: 0 }} />
    </ButtonBase>
  );
}

interface CompanyPanelProps {
  companyId: string;
  summary: CompanySummaryApi;
  board: BoardApi[];
  deliveries: DeliveryApi[];
}

/** Painel: números do mês e o que precisa de alguém da empresa agora */
export default function CompanyPanel({ companyId, summary, board, deliveries }: CompanyPanelProps) {
  const withOffers = board.filter((b) => b.status === 'OPEN' && b.pendingOffers > 0);
  const toPay = deliveries.filter((d) => d.status === 'CONFIRMED' && d.paymentStatus === 'UNPAID' && (d.price ?? 0) > 0);
  const todo = withOffers.length + toPay.length;

  return (
    <Stack spacing={2.5}>
      <Stack spacing={1.5}>
        <Stack direction="row" spacing={1.5}>
          <Tile label="Em andamento" value={String(summary.activeDeliveries)} icon={Package} />
          <Tile label="Ofertas para escolher" value={String(summary.offersToChoose)} icon={Megaphone} />
        </Stack>
        <Stack direction="row" spacing={1.5}>
          <Tile label={`A pagar (${summary.awaitingPayment})`} value={formatCurrency(summary.awaitingPaymentCents)} icon={CreditCard} />
          <Tile label="Gasto no mês" value={formatCurrency(summary.spentMonthCents)} icon={Wallet} />
        </Stack>
        <Typography variant="caption" color="text.secondary">
          {summary.deliveredMonth === 1 ? '1 entrega concluída' : `${summary.deliveredMonth} entregas concluídas`} neste mês
          {summary.openRequests > 0 ? ` · ${summary.openRequests} no mural` : ''}
          {summary.pendingProposals > 0 ? ` · ${summary.pendingProposals} proposta(s) esperando o motorista` : ''}
        </Typography>
      </Stack>

      <Stack direction="row" spacing={1.5}>
        <Button component={Link} href="/encomenda/nova" fullWidth variant="contained" startIcon={<Plus size={18} />} sx={{ ...pill, height: 48 }}>
          Nova encomenda
        </Button>
        <Button
          component={Link}
          href={`/empresa/frete/novo?empresa=${encodeURIComponent(companyId)}`}
          fullWidth
          variant="outlined"
          startIcon={<Truck size={18} />}
          sx={{ ...pill, height: 48 }}
        >
          Novo frete
        </Button>
      </Stack>

      <Box>
        <Typography component="h2" sx={{ fontWeight: 700, mb: 1 }}>
          {todo === 0 ? 'Nada pendente' : 'Precisa de você'}
        </Typography>
        {todo === 0 ? (
          <Typography variant="body2" color="text.secondary">
            Ofertas para escolher e encomendas a pagar aparecem aqui.
          </Typography>
        ) : (
          <Stack spacing={1}>
            {withOffers.map((b) => (
              <Todo
                key={b.id}
                href={routes.board(b.id)}
                icon={Megaphone}
                title={`${b.pendingOffers === 1 ? '1 oferta' : `${b.pendingOffers} ofertas`} · ${b.description ?? 'Encomenda'}`}
                subtitle={`${b.originCity} → ${b.destinationCity} · ${boardWhen(b)}`}
              />
            ))}
            {toPay.map((d) => (
              <Todo
                key={d.id}
                href={paymentPaths.checkout({ kind: 'delivery', deliveryId: d.id })}
                icon={Send}
                title={`Pagar ${formatCurrency(toCents(d.price))} · ${d.description}`}
                subtitle={d.ride ? `${d.ride.originCity} → ${d.ride.destinationCity} · ${d.ride.driverName ?? 'Motorista'}` : 'Encomenda aceita'}
              />
            ))}
          </Stack>
        )}
      </Box>
    </Stack>
  );
}
