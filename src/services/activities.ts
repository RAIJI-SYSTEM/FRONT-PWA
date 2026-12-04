import type { Activity } from '@/types/activity';
import type { Shipment } from '@/types/shipment';
import type { Trip } from '@/types/trip';
import { listDeliveries, listRides } from './history';

/** Barra de progresso da encomenda: só uma indicação pela fase (o app não rastreia a posição) */
const SHIPMENT_PROGRESS = { awaiting_pickup: 10, in_transit: 60 } as const;

/**
 * "Acontecendo agora" da tela inicial: viagens confirmadas/em andamento e encomendas
 * aguardando coleta/em trânsito da própria pessoa, da mais próxima para a mais distante.
 * Sem login (ou com a API fora do ar) a lista fica vazia em vez de quebrar a tela.
 */
export async function listOngoingActivities(): Promise<Activity[]> {
  const [rides, deliveries] = await Promise.all([listRides().catch(() => []), listDeliveries().catch(() => [])]);

  const trips: Trip[] = rides
    .filter((r) => r.status === 'scheduled' || r.status === 'in_progress')
    .map((r) => ({
      kind: 'trip',
      id: r.id,
      status: r.status === 'in_progress' ? 'in_progress' : 'scheduled',
      origin: r.origin,
      destination: r.destination,
      scheduledAt: r.date,
      driverName: r.driver.name,
      vehicle: r.driver.vehicle || undefined,
    }));

  const shipments: Shipment[] = deliveries
    .filter((d) => d.status === 'awaiting_pickup' || d.status === 'in_transit')
    .map((d) => ({
      kind: 'shipment',
      id: d.id,
      code: d.code,
      status: d.status as keyof typeof SHIPMENT_PROGRESS,
      origin: d.origin,
      destination: d.destination,
      estimatedDelivery: d.date,
      progress: SHIPMENT_PROGRESS[d.status as keyof typeof SHIPMENT_PROGRESS],
    }));

  const when = (a: Activity) => Date.parse(a.kind === 'trip' ? a.scheduledAt : a.estimatedDelivery);
  return [...trips, ...shipments].sort((a, b) => when(a) - when(b));
}
