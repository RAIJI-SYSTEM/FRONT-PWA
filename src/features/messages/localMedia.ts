import { useSyncExternalStore } from 'react';
import type { Attachment } from '@/types/message';
import { apiUrl } from '@/services/api';
import { mediaStore, type MediaStore } from '@/services/mediaStore';

/**
 * Situação de cada anexo NESTE aparelho:
 *   local     cópia guardada (url = link local, vale mesmo depois de o S3 apagar)
 *   forgotten a pessoa apagou deste aparelho
 *   missing   não tem cópia (baixando, ou expirou antes de ser baixado)
 */
export type LocalMedia = { status: 'local'; url: string } | { status: 'forgotten' } | { status: 'missing' };

const MISSING: LocalMedia = { status: 'missing' };
const FORGOTTEN: LocalMedia = { status: 'forgotten' };
/** Download que falhou (sem internet, link vencido): tenta de novo depois disso */
const RETRY_MS = 30_000;

let store: MediaStore = mediaStore;
const states = new Map<string, LocalMedia>();
/** Ids já consultados no IndexedDB nesta sessão do app */
const checked = new Set<string>();
const inFlight = new Set<string>();
const failedAt = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;

function notify() {
  version++;
  for (const listener of listeners) listener();
}

function setLocal(id: string, blob: Blob) {
  const previous = states.get(id);
  if (previous?.status === 'local') URL.revokeObjectURL(previous.url);
  states.set(id, { status: 'local', url: URL.createObjectURL(blob) });
  notify();
}

export function localMedia(id: string): LocalMedia {
  return states.get(id) ?? MISSING;
}

/** Quem envia já tem o arquivo: guarda na hora (não depende do link do S3) */
export async function rememberSent(id: string, file: Blob) {
  checked.add(id);
  setLocal(id, file);
  try {
    await store.save(id, file);
  } catch {
    // Sem espaço/IndexedDB: continua mostrando nesta sessão, só não fica guardado
  }
}

async function download(attachment: Attachment) {
  const { id } = attachment;
  inFlight.add(id);
  try {
    const response = await fetch(apiUrl(attachment.url));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = await response.blob();
    // A pessoa pode ter apagado enquanto baixava
    if (localMedia(id).status === 'forgotten') return;
    setLocal(id, blob);
    failedAt.delete(id);
    await store.save(id, blob).catch(() => undefined);
  } catch {
    failedAt.set(id, Date.now());
  } finally {
    inFlight.delete(id);
  }
}

async function syncOne(attachment: Attachment) {
  const { id } = attachment;
  if (inFlight.has(id)) return;

  if (!checked.has(id)) {
    inFlight.add(id);
    try {
      const [blob, forgotten] = await Promise.all([store.get(id), store.isForgotten(id)]);
      checked.add(id);
      if (blob) setLocal(id, blob);
      else if (forgotten) {
        states.set(id, FORGOTTEN);
        notify();
      }
    } catch {
      checked.add(id);
    } finally {
      inFlight.delete(id);
    }
  }

  if (localMedia(id).status !== 'missing') return;
  if (attachment.expired || !attachment.url) return;
  const failed = failedAt.get(id);
  if (failed !== undefined && Date.now() - failed < RETRY_MS) return;
  await download(attachment);
}

/**
 * Chamado com os anexos da conversa aberta: carrega as cópias já guardadas e baixa (um por
 * vez, para não disputar a internet com a conversa) as que ainda estão no servidor.
 */
let queue: Promise<void> = Promise.resolve();
export function syncAttachments(attachments: Attachment[]) {
  const pending = attachments.filter(
    (a) => !inFlight.has(a.id) && (!checked.has(a.id) || (localMedia(a.id).status === 'missing' && !a.expired && !!a.url)),
  );
  if (pending.length === 0) return queue;
  queue = queue.then(async () => {
    for (const attachment of pending) await syncOne(attachment);
  });
  return queue;
}

/** "Apagar deste aparelho": some daqui; a mensagem continua na conversa */
export async function forgetLocal(id: string) {
  const previous = states.get(id);
  if (previous?.status === 'local') URL.revokeObjectURL(previous.url);
  states.set(id, FORGOTTEN);
  checked.add(id);
  notify();
  await store.forget(id).catch(() => undefined);
}

/** Desfaz o "apagar": volta a baixar se o arquivo ainda estiver no servidor */
export async function restoreLocal(attachment: Attachment) {
  states.delete(attachment.id);
  failedAt.delete(attachment.id);
  notify();
  await store.unforget(attachment.id).catch(() => undefined);
  await syncAttachments([attachment]);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Re-renderiza quando alguma cópia local muda */
export function useLocalMediaVersion() {
  return useSyncExternalStore(subscribe, () => version, () => 0);
}

/** Só para testes */
export function resetLocalMediaForTests(testStore: MediaStore) {
  for (const state of states.values()) if (state.status === 'local') URL.revokeObjectURL(state.url);
  store = testStore;
  states.clear();
  checked.clear();
  inFlight.clear();
  failedAt.clear();
  queue = Promise.resolve();
}
