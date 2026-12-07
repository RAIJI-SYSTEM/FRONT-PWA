'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { replaceTo } from '@/services/navigation';

/** Redirecionamento no cliente (a exportação estática não tem servidor para redirecionar) */
export default function Redirect({ to }: { to: string }) {
  const router = useRouter();
  useEffect(() => replaceTo(router, to), [router, to]);
  return null;
}
