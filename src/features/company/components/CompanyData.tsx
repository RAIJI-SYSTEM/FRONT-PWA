'use client';

import { useState } from 'react';
import { RefreshCw, Save, Trash2 } from 'lucide-react';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import type { CompanyApi } from '@/services/backend/types';
import { deleteCompany, refreshCompany, updateCompany } from '@/services/companies';
import ConfirmDialog from './ConfirmDialog';
import { pill } from './companyLabels';

function Row({ label, value }: { label: string; value: string | null }) {
  return (
    <Stack direction="row" spacing={2} sx={{ justifyContent: 'space-between' }}>
      <Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0 }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 600, textAlign: 'right' }}>
        {value || '—'}
      </Typography>
    </Stack>
  );
}

/** Dados da empresa: o que vem da Receita, nome e telefone editáveis (dono) e excluir */
export default function CompanyData({ company, onChanged, onDeleted }: { company: CompanyApi; onChanged: () => void; onDeleted: () => void }) {
  const owner = company.myRole === 'OWNER';
  const [tradeName, setTradeName] = useState(company.tradeName ?? '');
  const [phone, setPhone] = useState(company.phone ?? '');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (action: () => Promise<unknown>, ok: string, after: () => void = onChanged) => {
    setBusy(true);
    setNotice(null);
    try {
      await action();
      setNotice({ ok: true, text: ok });
      after();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Não foi possível concluir.' });
      window.scrollTo({ top: 0, behavior: 'smooth' }); // o aviso fica no topo
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  const changed = tradeName.trim() !== (company.tradeName ?? '') || phone.trim() !== (company.phone ?? '');

  return (
    <Stack spacing={2.5}>
      {notice && (
        <Alert severity={notice.ok ? 'success' : 'warning'} onClose={() => setNotice(null)}>
          {notice.text}
        </Alert>
      )}

      <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
        <Typography sx={{ fontWeight: 700, mb: 1 }}>Na Receita Federal</Typography>
        <Stack spacing={0.75}>
          <Row label="Razão social" value={company.legalName} />
          <Row label="CNPJ" value={company.cnpjFormatted} />
          <Row label="Tipo" value={company.kind === 'MEI' ? 'MEI' : 'Empresa'} />
          <Row label="Situação" value={company.registrationStatus} />
          <Row label="Atividade" value={company.mainActivity} />
          <Row label="Cidade" value={company.city ? `${company.city}/${company.state}` : null} />
        </Stack>
        {owner && (
          <Button size="small" startIcon={<RefreshCw size={16} />} disabled={busy} sx={{ ...pill, mt: 1.5 }} onClick={() => run(() => refreshCompany(company.id), 'Dados atualizados.')}>
            Atualizar da Receita
          </Button>
        )}
      </Paper>

      <Paper variant="outlined" sx={{ p: 2, borderRadius: 3 }}>
        <Typography sx={{ fontWeight: 700, mb: 1.5 }}>No Raiji</Typography>
        <Stack spacing={1.5}>
          <TextField
            label="Nome que os motoristas veem"
            value={tradeName}
            onChange={(e) => setTradeName(e.target.value)}
            disabled={!owner}
            helperText={owner ? 'Vazio = razão social.' : 'Só quem é dono altera.'}
            slotProps={{ htmlInput: { maxLength: 200 } }}
          />
          <TextField
            label="Telefone de contato"
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/[^\d+()\-\s]/g, ''))}
            disabled={!owner}
            slotProps={{ htmlInput: { inputMode: 'tel', maxLength: 20 } }}
          />
          {owner && (
            <Button
              variant="contained"
              startIcon={<Save size={16} />}
              disabled={busy || !changed}
              sx={pill}
              onClick={() => run(() => updateCompany(company.id, { tradeName: tradeName.trim() || null, phone: phone.trim() || null }), 'Dados salvos.')}
            >
              Salvar
            </Button>
          )}
        </Stack>
      </Paper>

      {owner && (
        <Paper variant="outlined" sx={{ p: 2, borderRadius: 3, borderColor: 'error.main' }}>
          <Typography sx={{ fontWeight: 700 }}>Excluir empresa</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Só sem encomendas em andamento nem pedidos abertos. O histórico continua nas encomendas de cada pessoa.
          </Typography>
          <Button color="error" variant="outlined" startIcon={<Trash2 size={16} />} disabled={busy} sx={pill} onClick={() => setConfirm(true)}>
            Excluir {company.displayName}
          </Button>
        </Paper>
      )}

      <ConfirmDialog
        open={confirm}
        title="Excluir a empresa?"
        confirmLabel="Excluir"
        danger
        busy={busy}
        onClose={() => setConfirm(false)}
        onConfirm={() => run(() => deleteCompany(company.id), 'Empresa excluída.', onDeleted)}
      >
        Todos os gestores perdem o acesso e os códigos de convite param de valer. Para voltar, será preciso cadastrar o CNPJ de novo.
      </ConfirmDialog>
    </Stack>
  );
}
