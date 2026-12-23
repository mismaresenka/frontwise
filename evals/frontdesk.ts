// pnpm eval:frontdesk --model x-ai/grok-4.3 [--model x-ai/grok-4.7] [--only trial-times,price-monthly]
// Runs every case in evals/frontdesk.jsonl through the front desk agent in-process, once per model, and writes
// the results to the database (Evals page) and to evals/results/. Needs Ollama (search) and OpenRouter.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { eq } from "drizzle-orm";
import { frontdeskCase } from "@/lib/contracts/evals";
import { db, sql } from "@/lib/db/client";
import { businesses } from "@/lib/db/schema";
import { type FrontdeskCaseResult, type FrontdeskTotals, runFrontdeskEval } from "@/lib/evals/frontdesk-runner";
import { frontdeskFailureReasons } from "@/lib/evals/frontdesk-score";

const { values } = parseArgs({
  options: {
    model: { type: "string", multiple: true },
    only: { type: "string" },
    business: { type: "string", default: "voltline-fitness" },
    cases: { type: "string", default: "evals/frontdesk.jsonl" },
  },
});

const models = values.model ?? [];
if (models.length === 0) {
  console.error("Usage: pnpm eval:frontdesk --model <openrouter-model-id> [--model <id>] [--only <case,ids>]");
  process.exit(1);
}

const only = values.only?.split(",").map((id) => id.trim());
const cases = readFileSync(values.cases, "utf8")
  .split("\n")
  .filter((line) => line.trim())
  .map((line, i) => {
    const parsed = frontdeskCase.safeParse(JSON.parse(line));
    if (!parsed.success) throw new Error(`${values.cases} line ${i + 1}: ${parsed.error.message}`);
    return parsed.data;
  })
  .filter((c) => !only || only.includes(c.id));

const pct = (n: number) => `${Math.round(n * 100)}%`;
const usd = (n: number) => `$${n.toFixed(4)}`;

function summary(model: string, totals: FrontdeskTotals, results: FrontdeskCaseResult[]): string {
  const rows = results.map((r) => {
    const why = r.passed ? "" : frontdeskFailureReasons(r.scores, r.error).slice(0, 160);
    return `| ${r.caseId} | ${r.passed ? "pass" : "**fail**"} | ${why.replaceAll("|", "/")} | ${usd(r.costUsd)} | ${(r.latencyMs / 1000).toFixed(1)} s |`;
  });
  return [
    `# Front desk eval: ${model}`,
    "",
    `${totals.passed}/${totals.completed} cases passed (${pct(totals.passRate)})${totals.stoppedReason ? `, stopped early: ${totals.stoppedReason}` : ""}.`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Facts right (all required, none forbidden) | ${pct(totals.factsRate)} |`,
    `| Right tools called | ${pct(totals.toolsRate)} |`,
    `| Cited when expected | ${pct(totals.citationRate)} |`,
    `| No reply flagged by the checks | ${pct(totals.checksRate)} |`,
    `| Errors | ${totals.errors} |`,
    `| Cost per conversation | ${usd(totals.costPerCaseUsd)} |`,
    `| Average latency | ${(totals.avgLatencyMs / 1000).toFixed(1)} s |`,
    "",
    "| Case | Result | Why | Cost | Latency |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

async function main() {
  const [business] = await db.select().from(businesses).where(eq(businesses.slug, values.business));
  if (!business) throw new Error(`No business "${values.business}": run pnpm db:seed`);
  mkdirSync("evals/results", { recursive: true });
  const date = new Date().toISOString().slice(0, 10);

  for (const model of models) {
    console.log(`\n${model}: ${cases.length} front desk cases`);
    const { evalRunId, totals, results } = await runFrontdeskEval({
      cases,
      model,
      business,
      onCase: (r, i) =>
        console.log(`  ${String(i + 1).padStart(2)}. ${r.passed ? "pass" : "FAIL"}  ${r.caseId}${r.passed ? "" : `  (${frontdeskFailureReasons(r.scores, r.error).slice(0, 100)})`}`),
    });

    const file = `evals/results/${date}-frontdesk-${model.replaceAll("/", "_")}-${evalRunId.slice(0, 8)}`;
    writeFileSync(`${file}.json`, JSON.stringify({ evalRunId, suite: "frontdesk", model, date, totals, results }, null, 2));
    writeFileSync(`${file}.md`, summary(model, totals, results));
    console.log(
      `  → ${totals.passed}/${totals.completed} passed (${pct(totals.passRate)}), ${usd(totals.costPerCaseUsd)} per conversation, ` +
        `${(totals.avgLatencyMs / 1000).toFixed(1)} s average${totals.stoppedReason ? `, stopped: ${totals.stoppedReason}` : ""}`,
    );
    console.log(`  Saved ${file}.md and the Evals page (run ${evalRunId}).`);
    if (totals.stoppedReason) break;
  }
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => sql.end());
