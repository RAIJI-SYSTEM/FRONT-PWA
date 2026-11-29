'use client';

import Link from 'next/link';
import { Megaphone, Package, Truck } from 'lucide-react';
import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { BOARD_STATUS, boardWhen } from '@/features/board/boardLabels';
import PaymentChip from '@/features/payment/components/PaymentChip';
import { fromBrazilLocal, toCents } from '@/services/backend/client';
import type { BoardApi, DeliveryApi, FreightApi } from '@/services/backend/types';
import { formatCurrency } from '@/utils/formatCurrency';
import { formatDate, formatTime } from '@/utils/formatDate';
import { routes } from '@/utils/routes';
import { DELIVERY_LABEL } from './companyLabels';
import { FREIGHT_STATUS } from './freightLabels';

const cardSx = { p: 1.5, borderRadius: 3, textDecoration: 'none', color: 'inherit', display: 'block' } as const;

function Section({ icon: Icon, title, empty, children, count }: { icon: typeof Package; title: string; empty: string; count: number; children: React.ReactNode }) {
  return (
    <Stack spacing={1}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <Icon size={18} />
        <Typography sx={{ fontWeight: 700 }}>{title}</Typography>
      </Stack>
      {count === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {empty}
        </Typography>
      ) : (
        children
      )}
    </Stack>
  );
}

/** Tudo o que a empresa pediu: mural, propostas diretas e encomendas */
export default function CompanyOrders({ board, freights, deliveries }: { board: BoardApi[]; freights: FreightApi[]; deliveries: DeliveryApi[] }) {
  return (
    <Stack spacing={3}>
      <Section icon={Megaphone} title="No mural" empty="Nenhum pedido no mural. Em Novo frete → Motoristas se oferecem." count={board.length}>
        {board.map((b) => {
          const status = BOARD_STATUS[b.status];
          return (
            <Paper key={b.id} component={Link} href={routes.board(b.id)} variant="outlined" sx={cardSx}>
              <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography sx={{ fontWeight: 700 }} noWrap>
                  {b.originCity} → {b.destinationCity}
                </Typography>
                <Chip size="small" label={status.label} color={status.color} />
              </Stack>
              <Typography variant="body2" color="text.secondary" noWrap>
                {boardWhen(b)} · {b.description}
                {b.status === 'OPEN' ? ` · ${b.pendingOffers === 1 ? '1 oferta' : `${b.pendingOffers} ofertas`}` : ''}
              </Typography>
            </Paper>
          );
        })}
      </Section>

      <Section icon={Truck} title="Propostas diretas" empty="Nenhuma proposta direta a motoristas." count={freights.length}>
        {freights.map((f) => {
          const at = fromBrazilLocal(f.desiredDate);
          const status = FREIGHT_STATUS[f.status];
          return (
            <Paper key={f.id} component={Link} href={`/empresa/frete?id=${encodeURIComponent(f.id)}`} variant="outlined" sx={cardSx}>
              <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography sx={{ fontWeight: 700 }} noWrap>
                  {f.originCity} → {f.destinationCity}
                </Typography>
                <Chip size="small" label={status.label} color={status.color} />
              </Stack>
              <Typography variant="body2" color="text.secondary" noWrap>
                {formatDate(at)} às {formatTime(at)} · {f.description}
                {f.offeredPrice !== null ? ` · ${formatCurrency(toCents(f.offeredPrice))}` : ''}
                {f.direct ? '' : ' · pedido público antigo'}
              </Typography>
            </Paper>
          );
        })}
      </Section>

      <Section icon={Package} title="Encomendas" empty="Nenhuma encomenda enviada em nome da empresa ainda." count={deliveries.length}>
        {deliveries.map((d) => {
          const status = DELIVERY_LABEL[d.status];
          return (
            <Paper key={d.id} component={Link} href="/encomendas" variant="outlined" sx={cardSx}>
              <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography sx={{ fontWeight: 700 }} noWrap>
                  {d.description}
                </Typography>
                <Chip size="small" label={status.label} color={status.color} />
              </Stack>
              <Typography variant="body2" color="text.secondary" noWrap>
                {d.ride ? `${d.ride.originCity} → ${d.ride.destinationCity} · ${d.ride.driverName ?? 'Motorista'}` : ''} · para {d.recipientName}
              </Typography>
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mt: 0.5 }}>
                {d.price !== null && <Typography variant="body2" sx={{ fontWeight: 700 }}>{formatCurrency(toCents(d.price))}</Typography>}
                {d.status !== 'CANCELLED' && d.status !== 'PENDING' && <PaymentChip status={d.paymentStatus} />}
              </Box>
            </Paper>
          );
        })}
      </Section>
    </Stack>
  );
}
