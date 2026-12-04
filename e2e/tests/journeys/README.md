# Jornadas E2E por tipo de conta

Cada arquivo cobre uma conta real do sistema, do login no Keycloak até o chat,
usando o front (`localhost:3000`), o BFF do Next e o Kong (`localhost:8000`).

| Arquivo | Conta | O que cobre (ações reais) |
|---|---|---|
| `passageiro.spec.ts` | PASSENGER/PF | carona + chat; editar telefone, tema/notificações, busca por código; notificações, anúncio de recompensa e cancelamento de reserva |
| `motorista.spec.ts` | DRIVER | onboarding CNH + veículo, carona/pedidos e chat; adicionar/editar veículo e chave Pix; encerrar reservas, iniciar e finalizar viagem |
| `empresa.spec.ts` | COMPANY/PJ | cadastro por CNPJ, painel e chat; gerar código/convite e aceitar convite; editar dados da empresa |
| `admin.spec.ts` | admin + chat-admin | Plataforma/repasses, controle de acesso e moderação; conversa no chat como admin e remoção de conversa |

> Não existe mais o teste `pages.spec.ts` que só carregava as 45 rotas. Todo
> vídeo publicado agora vem de uma jornada com ações reais na interface.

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

Durações atuais dos vídeos (execução completa de 04/12):

| Jornada | Vídeo |
|---|---|
| passageiro — carona e chat | ~49 s |
| passageiro — perfil, configurações e código | ~49 s |
| passageiro — notificações, recompensas e cancelamento | ~52 s |
| motorista — cadastro, rota, aceite e chat | ~96 s |
| motorista — veículo e chave Pix | ~64 s |
| motorista — gerenciar viagem | ~56 s |
| empresa — CNPJ, frete e chat | ~50 s |
| empresa — equipe e convite | ~54 s |
| empresa — dados cadastrais | ~41 s |
| admin — painel, acesso e moderação | ~53 s |
| admin — conversa e moderação do chat | ~44 s |
| login e navegação (ui) | ~25 s |

As legendas de passo são criadas com `showCaption(page, "Passo N/M — ...")`;
`settle`/`pause` dão o respiro para a tela aparecer no vídeo, mas sempre
depois de uma asserção que confirma o estado real da tela.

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
