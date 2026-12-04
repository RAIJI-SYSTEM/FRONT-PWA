import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DeliveryHistoryItem, RideHistoryItem } from "@/types/history";

const history = vi.hoisted(() => ({ listRides: vi.fn(), listDeliveries: vi.fn() }));
vi.mock("@/services/history", () => history);

import { listOngoingActivities } from "@/services/activities";
import OngoingActivities from "@/features/home/components/OngoingActivities";

const ride = (over: Partial<RideHistoryItem>): RideHistoryItem =>
  ({
    id: "b1",
    status: "scheduled",
    origin: "Campinas/SP",
    destination: "São Paulo/SP",
    date: "2026-12-10T08:00:00.000Z",
    priceCents: 3000,
    distanceKm: 90,
    shared: false,
    paymentStatus: "NOT_REQUIRED",
    driver: { id: "d1", name: "Motorista Teste", vehicle: "" },
    ...over,
  }) as RideHistoryItem;

const delivery = (over: Partial<DeliveryHistoryItem>): DeliveryHistoryItem =>
  ({
    id: "e1",
    code: "SOL",
    status: "awaiting_pickup",
    origin: "Jundiaí/SP",
    destination: "Campinas/SP",
    date: "2026-12-09T10:00:00.000Z",
    priceCents: 2000,
    size: "small",
    description: "Caixa",
    recipientName: "Ana",
    driver: { id: "d1", name: "Motorista", vehicle: "" },
    ...over,
  }) as DeliveryHistoryItem;

beforeEach(() => {
  history.listRides.mockReset();
  history.listDeliveries.mockReset();
});

describe("Acontecendo agora (dados reais da API)", () => {
  it("só viagens confirmadas/em andamento e encomendas a coletar/em trânsito, da mais próxima para a mais distante", async () => {
    history.listRides.mockResolvedValue([
      ride({ id: "agendada" }),
      ride({ id: "andamento", status: "in_progress", date: "2026-12-08T08:00:00.000Z" }),
      ride({ id: "pedida", status: "requested" }),
      ride({ id: "feita", status: "completed" }),
      ride({ id: "cancelada", status: "canceled" }),
    ]);
    history.listDeliveries.mockResolvedValue([
      delivery({ id: "coleta" }),
      delivery({ id: "transito", status: "in_transit", date: "2026-12-11T10:00:00.000Z" }),
      delivery({ id: "entregue", status: "delivered" }),
    ]);

    const list = await listOngoingActivities();
    expect(list.map((a) => a.id)).toEqual(["andamento", "coleta", "agendada", "transito"]);
    expect(list[0]).toMatchObject({ kind: "trip", status: "in_progress", driverName: "Motorista Teste", vehicle: undefined });
    expect(list[1]).toMatchObject({ kind: "shipment", status: "awaiting_pickup", progress: 10 });
    expect(list[3]).toMatchObject({ kind: "shipment", status: "in_transit", progress: 60 });
  });

  it("sem login ou com a API fora do ar: lista vazia em vez de erro", async () => {
    history.listRides.mockRejectedValue(new Error("sessão expirada"));
    history.listDeliveries.mockRejectedValue(new Error("502"));
    await expect(listOngoingActivities()).resolves.toEqual([]);
  });

  it("a tela mostra os dados da API e o nome do motorista sem '·' sobrando", async () => {
    history.listRides.mockResolvedValue([ride({ origin: "Rodoviária de Campinas" })]);
    history.listDeliveries.mockResolvedValue([]);
    render(<OngoingActivities />);
    expect(await screen.findByText("Rodoviária de Campinas")).toBeInTheDocument();
    expect(screen.getByText("Motorista Teste")).toBeInTheDocument();
  });

  it("nada acontecendo: mensagem de vazio", async () => {
    history.listRides.mockResolvedValue([]);
    history.listDeliveries.mockResolvedValue([]);
    render(<OngoingActivities />);
    expect(await screen.findByText("Nenhuma viagem ou encomenda em andamento.")).toBeInTheDocument();
  });
});
