'use client';

import { useState, useSyncExternalStore } from 'react';
import { BellOff } from 'lucide-react';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Switch from '@mui/material/Switch';
import Typography from '@mui/material/Typography';
import { isPushMuted, pushSupported, setPushMuted } from '@/features/push/push';

const noSubscribe = () => () => {};

/**
 * "Silenciar notificações" deste aparelho: o celular para de avisar, mas os avisos continuam
 * chegando na tela de Notificações do app. Guardado só aqui (cada aparelho escolhe).
 */
export default function NotificationSettings() {
  const supported = useSyncExternalStore(noSubscribe, pushSupported, () => false);
  const stored = useSyncExternalStore(noSubscribe, isPushMuted, () => false);
  const [muted, setMuted] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const checked = muted ?? stored;

  const toggle = async (value: boolean) => {
    setMuted(value);
    setSaving(true);
    try {
      await setPushMuted(value);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack spacing={1.5}>
      <Paper variant="outlined" sx={{ borderRadius: 3, overflow: 'hidden' }}>
        <Stack component="label" direction="row" spacing={1.5} sx={{ alignItems: 'center', p: 1.75, cursor: supported ? 'pointer' : 'default' }}>
          <Box sx={{ width: 40, height: 40, flexShrink: 0, borderRadius: 2, display: 'grid', placeItems: 'center', color: 'primary.main', bgcolor: 'rgba(var(--mui-palette-primary-mainChannel) / 0.12)' }}>
            <BellOff size={20} />
          </Box>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700 }}>Silenciar notificações</Typography>
            <Typography variant="body2" color="text.secondary">
              O celular para de avisar. Os avisos continuam aparecendo em Notificações, dentro do app.
            </Typography>
          </Box>
          <Switch
            checked={checked}
            disabled={!supported || saving}
            onChange={(e) => void toggle(e.target.checked)}
            slotProps={{ input: { 'aria-label': 'Silenciar notificações neste aparelho' } }}
          />
        </Stack>
      </Paper>
      {!supported && (
        <Alert severity="info">No navegador o Raiji não envia notificações no celular. Os avisos ficam em Notificações, dentro do app.</Alert>
      )}
    </Stack>
  );
}
