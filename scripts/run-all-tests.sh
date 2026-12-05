#!/usr/bin/env bash
# Executa Vitest + cobertura, Stryker e Playwright, e centraliza os relatórios
# HTML em reports/testes/.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$ROOT/reports/testes"
LOGS="$OUT/logs"
mkdir -p "$OUT" "$LOGS"
rm -rf "$OUT"/testes.html "$OUT"/summary.json "$OUT"/vitest.json "$OUT"/cobertura "$OUT"/mutacao "$OUT"/e2e
status=0

# E2E e carga exigem front + stack. Por padrão a ausência é FALHA (não é mais
# ignorada com exit 0); use REQUIRE_STACK=0 para pular explicitamente.
FRONT_URL="${FRONT_URL:-http://localhost:3000}"
KONG_URL="${KONG_URL:-http://localhost:8000}"
REQUIRE_STACK="${REQUIRE_STACK:-1}"
RUN_LOAD="${RUN_LOAD:-1}"

# Verifica o front (alvo do E2E) e o Kong (stack). Devolve 1 se algum faltar.
check_stack() {
  local rc=0
  if ! curl -fsS --max-time 3 "$FRONT_URL/" >/dev/null 2>&1; then
    echo "front indisponível em $FRONT_URL"
    rc=1
  fi
  if ! curl -fsS --max-time 3 "$KONG_URL/actuator/health" >/dev/null 2>&1; then
    echo "Kong indisponível em $KONG_URL/actuator/health"
    rc=1
  fi
  return "$rc"
}

run_log() {
  local name="$1"; shift
  echo "→ $name"
  "$@" > "$LOGS/$name.log" 2>&1
  local rc=$?
  echo "  $name: exit $rc"
  [ "$rc" -ne 0 ] && status=1
  return 0
}

run_log "01-vitest-cobertura" \
  npx vitest run --coverage --reporter=json --outputFile="$OUT/vitest.json"

python3 "$ROOT/scripts/reporting/generate_vitest_report.py" "$OUT"

if [ -d "$ROOT/coverage" ]; then
  cp -r "$ROOT/coverage" "$OUT/cobertura"
fi

run_log "02-stryker-mutacao" npm run mutation

mkdir -p "$OUT/mutacao"
for file in mutation.html mutation.json; do
  if [ -f "$ROOT/reports/mutation/front/$file" ]; then
    cp "$ROOT/reports/mutation/front/$file" "$OUT/mutacao/$file"
  elif [ -f "$ROOT/reports/mutation/$file" ]; then
    cp "$ROOT/reports/mutation/$file" "$OUT/mutacao/$file"
  fi
done

stack_status="$(check_stack)"; stack_ok=$?
if [ "$stack_ok" -eq 0 ]; then
  if [ ! -d "$ROOT/e2e/node_modules" ]; then
    (cd "$ROOT/e2e" && npm install --no-audit --no-fund) > "$LOGS/e2e-install.log" 2>&1
  fi
  (cd "$ROOT/e2e" && npx playwright test --reporter=html) > "$LOGS/03-e2e-playwright.log" 2>&1
  e2e_rc=$?
  echo "  03-e2e-playwright: exit $e2e_rc"
  [ "$e2e_rc" -ne 0 ] && status=1
  [ -d "$ROOT/e2e/playwright-report" ] && python3 "$ROOT/scripts/reporting/publish_e2e_videos.py" "$ROOT"
else
  {
    echo "03-e2e-playwright: NÃO executado — stack incompleta:"
    echo "$stack_status"
  } > "$LOGS/03-e2e-playwright.log"
  if [ "$REQUIRE_STACK" = "1" ]; then
    echo "  03-e2e-playwright: FALHOU (REQUIRE_STACK=1 e stack indisponível)"
    status=1
  else
    echo "  03-e2e-playwright: ignorado (REQUIRE_STACK=0)"
  fi
fi

python3 "$ROOT/scripts/reporting/build_index.py" "$OUT" vitest

# --- Locust: carga, escalabilidade e monitoramento ---------------------------
if [ "$RUN_LOAD" = "1" ]; then
  stack_status="$(check_stack)"; stack_ok=$?
  if [ "$stack_ok" -eq 0 ]; then
    LOAD_DIR="$ROOT/load-tests"
    if [ ! -x "$LOAD_DIR/.venv/bin/locust" ]; then
      (cd "$LOAD_DIR" && ./run.sh deps) > "$LOGS/04-locust-deps.log" 2>&1 || status=1
    fi
    (cd "$LOAD_DIR" && LOAD_USERS="${LOAD_USERS:-3}" LOAD_SPAWN="${LOAD_SPAWN:-1}" SMOKE_HOLD="${SMOKE_HOLD:-5}" ./run.sh smoke) > "$LOGS/04-locust-carga.log" 2>&1 || status=1
    # Mesma carga por instância (2 usuários por instância) em N=1 e N=2.
    (cd "$LOAD_DIR" && N_LIST="1 2" USERS_PER_INSTANCE="${SCALE_USERS:-2}" HOLD="${SCALE_HOLD:-3}" ./run-scale.sh) > "$LOGS/04-locust-escala.log" 2>&1 || status=1
    echo "Mensageria não se aplica ao FRONT-PWA (não há consumer AMQP neste serviço)." > "$LOGS/04-locust-mensageria.log"
  else
    {
      echo "Locust NÃO executado — stack incompleta:"
      echo "$stack_status"
    } > "$LOGS/04-locust.log"
    if [ "$REQUIRE_STACK" = "1" ]; then
      echo "  04-locust: FALHOU (REQUIRE_STACK=1 e stack indisponível)"
      status=1
    else
      echo "  04-locust: ignorado (REQUIRE_STACK=0)"
    fi
  fi
else
  echo "Locust desativado (RUN_LOAD=0)" > "$LOGS/04-locust.log"
fi

python3 "$ROOT/scripts/reporting/organize_reports.py" "$ROOT" "front-pwa"

echo
echo "Relatórios em: $OUT/index.html"
exit "$status"
