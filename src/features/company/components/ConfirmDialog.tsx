'use client';

import type { ReactNode } from 'react';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

const pill = { borderRadius: 999, textTransform: 'none', fontWeight: 600 } as const;

/** Confirmação de ações que não dá para desfazer sozinho (remover, passar o cargo, excluir) */
export default function ConfirmDialog({ open, title, children, confirmLabel, danger, busy, onConfirm, onClose }: ConfirmDialogProps) {
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <Stack spacing={2} sx={{ p: 3 }}>
        <Typography variant="h6" sx={{ fontWeight: 700 }}>
          {title}
        </Typography>
        {children && <Typography color="text.secondary">{children}</Typography>}
        <Stack direction="row" spacing={1.5}>
          <Button fullWidth color="inherit" disabled={busy} onClick={onClose} sx={pill}>
            Voltar
          </Button>
          <Button
            fullWidth
            variant="contained"
            color={danger ? 'error' : 'primary'}
            disabled={busy}
            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}
            onClick={onConfirm}
            sx={pill}
          >
            {confirmLabel}
          </Button>
        </Stack>
      </Stack>
    </Dialog>
  );
}
