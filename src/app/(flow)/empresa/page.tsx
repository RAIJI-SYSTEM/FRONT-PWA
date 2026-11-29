'use client';

import FlowTopBar from '@/components/FlowTopBar';
import WithSearchParams from '@/components/WithSearchParams';
import CompanyHomeScreen from '@/features/company/components/CompanyHomeScreen';

export default function CompanyPage() {
  return (
    <>
      <FlowTopBar title="Empresa" />
      {/* ?codigo=ABCD-1234 já preenche o código de convite */}
      <WithSearchParams>{(params) => <CompanyHomeScreen initialCode={(params.get('codigo') ?? '').toUpperCase().slice(0, 9)} />}</WithSearchParams>
    </>
  );
}
