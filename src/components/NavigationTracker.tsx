'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { recordNavigation } from '@/services/navigation';

/** Anota cada tela visitada, para o botão voltar não criar laços (ver services/navigation) */
export function NavigationTracker() {
  const pathname = usePathname();
  useEffect(() => {
    if (pathname) recordNavigation(pathname);
  }, [pathname]);
  return null;
}
