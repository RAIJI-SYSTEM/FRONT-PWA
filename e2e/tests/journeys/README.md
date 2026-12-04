# Jornadas E2E por tipo de conta

Cada arquivo cobre uma conta real do sistema, do login no Keycloak até o chat,
usando o front (`localhost:3000`), o BFF do Next e o Kong (`localhost:8000`).

| Arquivo | Conta | Testes | Funcionalidades (uma por teste/vídeo) |
|---|---|---:|---|
| `passageiro.spec.ts` | PASSENGER/PF | 10 | busca entre cidades; histórico; chat; editar telefone; tema; preferências; busca por código; notificações; recompensa; cancelar reserva |
| `motorista.spec.ts` | DRIVER | 7 | onboarding CNH/veículo; rotas; aceitar pedido; chat; adicionar/editar veículo; chave Pix; ciclo da viagem |
| `empresa.spec.ts` | COMPANY/PJ | 6 | cadastro por CNPJ; chat; gerar código; convidar por e-mail; aceitar convite; editar dados |
| `admin.spec.ts` | admin + chat-admin | 4 | repasses; controle de acesso; chat do admin; moderação/apagar conversa |

> **Um teste = uma funcionalidade.** Login real e setup via API são apenas
> pré-requisitos. Não existe mais o teste `pages.spec.ts` que só carregava as
> 45 rotas: todo vídeo publicado agora vem de uma ação real na interface.

## Como rodar

```bash
cd FRONT-PWA/e2e

# todas as jornadas (grava vídeo em test-results/)
npx playwright test --project=journeys

# uma conta só
npx playwright test --project=journeys tests/journeys/passageiro.spec.ts

# rodar em paralelo com outra execução, sem apagar os vídeos dela
PLAYWRIGHT_OUTPUT_DIR=/tmp/e2e-passageiro/results \
PLAYWRIGHT_HTML_REPORT=/tmp/e2e-passageiro/report \
npx playwright test --project=journeys tests/journeys/passageiro.spec.ts
```

O projeto `journeys` já está configurado com `video: "on"`,
`videoSize: 1280x720`, trace em falha e screenshot em falha.

## Ritmo dos vídeos

As ações do navegador rodam com `slowMo` (padrão **900 ms por ação**) e as
jornadas mostram uma legenda do passo (`showCaption`) e esperam a tela/evento
estabilizar (`settle`/`pause`). Isso deixa os vídeos ~4x a 6x mais lentos que a
execução original, sem deixar de validar o estado real da tela.

Para ajustar:

```bash
PLAYWRIGHT_SLOWMO=900 npx playwright test --project=journeys   # mais lento
PLAYWRIGHT_SLOWMO=300 npx playwright test --project=journeys   # mais rápido
```

Durações atuais (execução completa de 04/12 — 29 vídeos, 13,1 min de teste):

| Conta | Vídeos | Duração |
|---|---:|---|
| passageiro | 10 | 21–39 s |
| motorista | 7 | 23–56 s |
| empresa | 6 | 20–32 s |
| admin | 4 | 22–33 s |
| ui (login/sessão) | 2 | 14–15 s |

As legendas de passo são criadas com `showCaption(page, "Passo N/M — ...")`;
`settle`/`pause` dão o respiro para a tela aparecer no vídeo, mas sempre
depois de uma asserção que confirma o estado real da tela.

O reporter `e2e/reporters/video-manifest.ts` grava o título completo de cada
teste em `e2e/video-manifest.json`; o relatório usa esse manifesto para nomear
cada vídeo com a funcionalidade exata testada.

## Relatório com vídeos

```bash
cd FRONT-PWA
python3 scripts/reporting/publish_e2e_videos.py .
# abre reports/testes/e2e/videos.html
```

## Dependências do ambiente

- Stack do monólito no ar, incluindo Kong, Keycloak, Postgres, Mongo, RabbitMQ e chat.
- `RAIJI_DRIVER_VERIFICATION_SKIP=true` para o onboarding de motorista aprovar a CNH na hora.
- `RAIJI_COMPANY_TEST_CNPJS=true` para aceitar os CNPJs fantasia no cadastro de empresa.
- Usuários são criados no Keycloak pela Admin API (`admin/admin` em `localhost:8180`) a cada execução;
  nada fica fixo no código.
