import Stack from '@mui/material/Stack';
import SearchHub from '@/features/home/components/SearchHub';
import OngoingActivities from '@/features/home/components/OngoingActivities';
import QuickActions from '@/features/home/components/QuickActions';

export default function HomePage() {
  return (
    <Stack spacing={{ xs: 3, sm: 4 }}>
      <SearchHub />
      <QuickActions />
      <OngoingActivities />
    </Stack>
  );
}
