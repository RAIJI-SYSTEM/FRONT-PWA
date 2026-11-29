'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Building2, Check, ChevronRight, Megaphone, X } from 'lucide-react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { fromBrazilLocal, toCents } from '@/services/backend/client';
import { usePolling } from '@/hooks/usePolling';
import type { FreightApi } from '@/services/backend/types';
import { acceptDirectFreight, declineDirectFreight, listFreightsForMe } from '@/services/companies';
import { getDriverAccount } from '@/services/driverMode';
import type { Vehicle } from '@/types/driverMode';
import { formatPlate } from '@/utils/driverValidation';
import { formatCurrency } from '@/utils/formatCurrency';
import { formatDate, formatTime } from '@/utils/formatDate';

const keepPolling = () => true;
async function loadFreights() {
  const [forMe, account] = await Promise.all([listFreightsForMe(), getDriverAccount().catch(() => null)]);
  return { forMe, vehicles: account?.vehicles ?? [] };
}

const pill = { borderRadius: 999, textTransform: 'none', fontWeight: 600 } as const;

/**
 * Propostas DIRETAS de empresas para o motorista: aceitar escolhendo o veículo, ou recusar.
 * Fechado, vira uma viagem só dele em "Minhas rotas". Pedidos abertos a vários motoristas
 * (de empresas ou de pessoas) ficam no mural da região, em Pedidos.
 */
export default function DriverFreightScreen() {
  const [round, setRound] = useState(0);
  const { data, error: loadError } = usePolling(`freights:${round}`, loadFreights, keepPolling, 30_000);
  const forMe = data?.forMe ?? null;
  const vehicles: Vehicle[] = data?.vehicles ?? [];
  const [notice, setNotice] = useState<string | null>(null);
  const [accepting, setAccepting] = useState<FreightApi | null>(null);
  const [chosenVehicle, setVehicleId] = useState('');
  const vehicleId = chosenVehicle || vehicles[0]?.id || '';
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      setNotice(msg);
      setAccepting(null);
      setRound((r) => r + 1);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Não foi possível concluir.');
    } finally {
      setBusy(false);
    }
  };

  if (loadError) return <Alert severity="error">{loadError}</Alert>;

  return (
    <Stack spacing={2.5}>
      <Box>
        <Typography component="h1" variant="h5" sx={{ fontWeight: 800 }}>
          Propostas de empresas
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Empresas que já trabalharam com você propõem um frete com valor. Ao aceitar, vira uma viagem só sua.
        </Typography>
      </Box>

      <ButtonBase
        component={Link}
        href="/motorista/pedidos"
        sx={{ p: 1.5, gap: 1.5, borderRadius: 3, justifyContent: 'flex-start', bgcolor: 'rgba(var(--mui-palette-primary-mainChannel) / 0.1)' }}
      >
        <Megaphone size={20} />
        <Typography variant="body2" sx={{ fontWeight: 600, flex: 1, textAlign: 'left' }}>
          Pedidos abertos de empresas e pessoas estão no mural da região
        </Typography>
        <ChevronRight size={18} />
      </ButtonBase>

      {notice && (
        <Alert severity="info" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}

      {!forMe ? (
        <CircularProgress sx={{ alignSelf: 'center' }} />
      ) : forMe.length === 0 ? (
        <Typography color="text.secondary">Nenhuma proposta direta agora.</Typography>
      ) : (
        forMe.map((f) => {
          const at = fromBrazilLocal(f.desiredDate);
          return (
            <Paper key={f.id} variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Building2 size={18} />
                <Typography sx={{ fontWeight: 700, flex: 1 }} noWrap>
                  {f.companyName}
                </Typography>
                {f.offeredPrice !== null && <Typography sx={{ fontWeight: 800 }}>{formatCurrency(toCents(f.offeredPrice))}</Typography>}
              </Stack>
              <Typography sx={{ mt: 0.5 }}>
                {f.originCity}/{f.originState} → {f.destinationCity}/{f.destinationState}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {formatDate(at)} às {formatTime(at)} · {f.description} · {f.weightKg} kg{f.fragile ? ' · frágil' : ''}
              </Typography>
              {f.notes && (
                <Typography variant="body2" color="text.secondary">
                  “{f.notes}”
                </Typography>
              )}
              <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                <Button size="small" fullWidth variant="outlined" color="inherit" startIcon={<X size={16} />} disabled={busy} onClick={() => run(() => declineDirectFreight(f.id), 'Proposta recusada.')} sx={pill}>
                  Recusar
                </Button>
                <Button size="small" fullWidth variant="contained" startIcon={<Check size={16} />} disabled={busy || vehicles.length === 0} onClick={() => setAccepting(f)} sx={pill}>
                  Aceitar
                </Button>
              </Stack>
            </Paper>
          );
        })
      )}

      {vehicles.length === 0 && forMe && forMe.length > 0 && <Alert severity="warning">Cadastre um veículo no seu perfil para aceitar fretes.</Alert>}

      <Dialog open={Boolean(accepting)} onClose={() => setAccepting(null)} fullWidth maxWidth="xs">
        <Stack spacing={2} sx={{ p: 3 }}>
          <Typography variant="h6" sx={{ fontWeight: 700 }}>
            Aceitar o frete
          </Typography>
          <TextField select label="Veículo" value={vehicleId} onChange={(e) => setVehicleId(e.target.value)}>
            {vehicles.map((v) => (
              <MenuItem key={v.id} value={v.id}>
                {v.model} · {formatPlate(v.plate)}
              </MenuItem>
            ))}
          </TextField>
          <Stack direction="row" spacing={1.5}>
            <Button fullWidth color="inherit" onClick={() => setAccepting(null)} sx={pill}>
              Voltar
            </Button>
            <Button
              fullWidth
              variant="contained"
              disabled={busy || !vehicleId}
              onClick={() => accepting && run(() => acceptDirectFreight(accepting.id, vehicleId), 'Frete aceito! A viagem está em "Minhas rotas".')}
              sx={pill}
            >
              Confirmar
            </Button>
          </Stack>
        </Stack>
      </Dialog>
    </Stack>
  );
}
