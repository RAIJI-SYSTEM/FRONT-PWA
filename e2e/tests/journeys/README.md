# Jornadas E2E por tipo de conta

Cada arquivo cobre uma conta real do sistema, do login no Keycloak até o chat,
usando o front (`localhost:3000`), o BFF do Next e o Kong (`localhost:8000`).

| Arquivo | Conta | Testes | Funcionalidades (uma por teste/vídeo) |
|---|---|---:|---|
| `passageiro.spec.ts` | PASSENGER/PF | 19 | busca entre cidades/código, histórico, pedido de vaga pela UI, pagamento Stripe, chat texto/anexo, perfil, tema, preferências, notificações/filtros, recompensas curta/completa, cancelar reserva, cadastro/logout, mural de carona agendada e encomenda publicada no mural |
| `motorista.spec.ts` | DRIVER | 14 | onboarding e reenvio de CNH, publicar rota pela UI, rotas, aceitar/aceitar todos, chat, frete direto, veículo/remover, chave Pix, código, notificações, ciclo da viagem |
| `empresa.spec.ts` | COMPANY/PJ | 11 | cadastro por CNPJ, chat, frete público, código/convite/aceite/recusa, remover membro, transferir dono, editar dados, excluir empresa |
| `admin.spec.ts` | admin + chat-admin | 5 | repasses (acesso e registrar Pix), controle de acesso, chat e moderação/apagar conversa |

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

## URLs e execução read-only

O alvo do front é `FRONT_URL`, com fallback para `E2E_BASE_URL` e, por último,
`http://localhost:3000`. Kong e Admin API do Keycloak usam `KONG_URL` e
`KEYCLOAK_ADMIN_URL` (padrões `http://localhost:8000` e `http://localhost:8180`).

As jornadas criam contas, veículos, caronas, empresas e conversas reais. Para
uma execução em ambiente compartilhado/não destrutivo, defina
`E2E_READONLY=1`: os quatro specs de `journeys` são pulados por um
`test.beforeEach` com `test.skip`, enquanto `ui` e `api` continuam rodando
(esses dois projetos só leem estado):

```bash
E2E_READONLY=1 FRONT_URL=https://front.exemplo \
  npx playwright test --project=ui --project=api --project=journeys
```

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

Durações atuais (execução completa de 05/12 — 51 vídeos, 24,9 min de teste):

| Conta | Vídeos | Duração |
|---|---:|---|
| passageiro | 19 | 21–71 s |
| motorista | 14 | 22–58 s |
| empresa | 11 | 20–36 s |
| admin | 5 | 23–35 s |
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
- `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`/`STRIPE_API_KEY` de **teste** para o checkout de cartão.
- S3/RustFS configurado para o teste de anexo de imagem no chat.
- Mapbox configurado (`NEXT_PUBLIC_MAPBOX_TOKEN`) e permissão de geolocalização no browser para o mural.
- Para o repasse admin, o teste usa o Postgres local (`docker exec raiji-postgres psql`)
  para marcar uma reserva como paga e a viagem como concluída antes de abrir a tela.
- Usuários são criados no Keycloak pela Admin API (`admin/admin` em `localhost:8180`) a cada execução;
  nada fica fixo no código.
