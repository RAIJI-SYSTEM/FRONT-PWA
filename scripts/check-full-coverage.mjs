#!/usr/bin/env node
/**
 * Publica o número de cobertura de TODO o `src` (npm run coverage:all).
 *
 * Este script é só transparência: não inventa threshold nem falha por causa do
 * percentual. Se o summary não existir, falha com uma mensagem clara (o passo
 * do CI roda depois de `npm run coverage:all`, que gera coverage-all/).
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const root = process.cwd();
const summaryPath = resolve(root, "coverage-all/coverage-summary.json");

let summary;
try {
  summary = JSON.parse(await readFile(summaryPath, "utf8"));
} catch (error) {
  console.error(`[coverage:all] não foi possível ler ${summaryPath}: ${error.message}`);
  console.error("Rode `npm run coverage:all` antes deste script.");
  process.exit(1);
}

const total = summary.total ?? {};
const metrics = ["lines", "statements", "functions", "branches"];
const fmt = (metric) => {
  const value = total[metric];
  return value ? `${value.pct.toFixed(2)}% (${value.covered}/${value.total})` : "n/d";
};

console.log("[coverage:all] cobertura de TODO o src (não é o escopo padrão de serviços/utils/componentes):");
for (const metric of metrics) console.log(`  ${metric.padEnd(10)} ${fmt(metric)}`);
