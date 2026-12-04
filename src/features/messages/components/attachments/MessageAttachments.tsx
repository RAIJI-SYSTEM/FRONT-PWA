'use client';

import { useEffect, useRef, useState } from 'react';
import { Clock, Trash2 } from 'lucide-react';
import Box from '@mui/material/Box';
import ButtonBase from '@mui/material/ButtonBase';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import ConfirmDialog from '@/features/company/components/ConfirmDialog';
import type { Attachment } from '@/types/message';
import { forgetLocal, localMedia, restoreLocal, syncAttachments, useLocalMediaVersion } from '../../localMedia';
import AudioAttachment from './AudioAttachment';
import DocumentAttachment from './DocumentAttachment';
import ImageAttachment from './ImageAttachment';

/**
 * Anexos dentro do balão: fotos em grade, depois documentos e áudios.
 * Mostra a cópia guardada neste aparelho; enquanto ela não existe, o link do servidor
 * (o arquivo é baixado e guardado ao abrir a conversa). O S3 apaga em ~24 h, a cópia fica.
 */
export default function MessageAttachments({ attachments, mine }: { attachments: Attachment[]; mine: boolean }) {
  useLocalMediaVersion();
  const [confirming, setConfirming] = useState<Attachment | null>(null);

  // Baixa/carrega as cópias quando a lista muda (a conversa é consultada a cada 2,5 s)
  const latest = useRef(attachments);
  useEffect(() => {
    latest.current = attachments;
  });
  const syncKey = attachments.map((a) => `${a.id}:${a.expired ? 1 : 0}:${a.url ? 1 : 0}`).join('|');
  useEffect(() => {
    void syncAttachments(latest.current);
  }, [syncKey]);

  const available: Attachment[] = [];
  const forgotten: Attachment[] = [];
  let expired = 0;
  for (const attachment of attachments) {
    const local = localMedia(attachment.id);
    if (local.status === 'local') available.push({ ...attachment, url: local.url, expired: false });
    else if (local.status === 'forgotten') forgotten.push(attachment);
    else if (!attachment.expired && attachment.url) available.push(attachment);
    else expired++;
  }
  const images = available.filter((a) => a.type === 'image');
  const others = available.filter((a) => a.type !== 'image');
  const askForget = (attachment: Attachment) => setConfirming(attachment);

  return (
    <Stack spacing={0.75}>
      {images.length > 0 && (
        <Box
          sx={{
            display: 'grid',
            gap: 0.5,
            gridTemplateColumns: images.length > 1 ? 'repeat(2, 1fr)' : '1fr',
            width: { xs: 220, sm: 260 },
          }}
        >
          {images.map((image) => (
            <ImageAttachment key={image.id} attachment={image} onForget={() => askForget(image)} />
          ))}
        </Box>
      )}
      {others.map((attachment) =>
        attachment.type === 'audio' ? (
          <AudioAttachment key={attachment.id} attachment={attachment} mine={mine} onForget={() => askForget(attachment)} />
        ) : (
          <DocumentAttachment key={attachment.id} attachment={attachment} mine={mine} onForget={() => askForget(attachment)} />
        ),
      )}
      {forgotten.map((attachment) => (
        <Stack key={attachment.id} direction="row" spacing={0.75} sx={{ alignItems: 'center', opacity: 0.75 }}>
          <Trash2 size={14} />
          <Typography variant="caption" sx={{ flex: 1, minWidth: 0 }} noWrap>
            {attachment.name}: apagado deste aparelho
          </Typography>
          {!attachment.expired && attachment.url && (
            <ButtonBase
              onClick={() => void restoreLocal(attachment)}
              sx={{ typography: 'caption', fontWeight: 700, textDecoration: 'underline', px: 0.5 }}
            >
              Baixar de novo
            </ButtonBase>
          )}
        </Stack>
      ))}
      {expired > 0 && (
        <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', opacity: 0.75 }}>
          <Clock size={14} />
          <Typography variant="caption">
            {expired === 1 ? 'Arquivo expirado' : `${expired} arquivos expirados`} (não foi baixado neste aparelho em 24 h)
          </Typography>
        </Stack>
      )}

      <ConfirmDialog
        open={confirming !== null}
        title="Apagar deste aparelho?"
        confirmLabel="Apagar"
        danger
        onClose={() => setConfirming(null)}
        onConfirm={() => {
          if (confirming) void forgetLocal(confirming.id);
          setConfirming(null);
        }}
      >
        O arquivo sai só deste aparelho. A mensagem continua na conversa e os outros participantes continuam com a cópia deles.
      </ConfirmDialog>
    </Stack>
  );
}
