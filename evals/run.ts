// pnpm eval:inbox --model x-ai/grok-4.3 [--model x-ai/grok-4.7] [--only trial-times,spam-prize] [--n8n-url http://localhost:5678]
// Sends every case in evals/inbox.jsonl through W1 in test mode (it must be active in n8n), once per model,
// and writes the results to the database (Evals page) and to evals/results/.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { env } from "@/env";
import { inboxCase } from "@/lib/contracts/evals";
import { sql } from "@/lib/db/client";
import { type CaseResult, type InboxTotals, runInboxEval } from "@/lib/evals/inbox-runner";

const { values } = parseArgs({
  options: {
    model: { type: "string", multiple: true },
    only: { type: "string" },
    "n8n-url": { type: "string" },
    cases: { type: "string", default: "evals/inbox.jsonl" },
  },
});

const models = values.model ?? [];
const n8nUrl = values["n8n-url"] ?? env.N8N_BASE_URL;
if (models.length === 0 || !n8nUrl) {
  console.error("Usage: pnpm eval:inbox --model <openrouter-model-id> [--model <id>] [--only <case,ids>] [--n8n-url <url>]");
  if (!n8nUrl) console.error("Set N8N_BASE_URL in .env (http://localhost:5678 from this machine) or pass --n8n-url.");
  process.exit(1);
}

const only = values.only?.split(",").map((id) => id.trim());
const cases = readFileSync(values.cases, "utf8")
  .split("\n")
  .filter((line) => line.trim())
  .map((line, i) => {
    const parsed = inboxCase.safeParse(JSON.parse(line));
    if (!parsed.success) throw new Error(`${values.cases} line ${i + 1}: ${parsed.error.message}`);
    return parsed.data;
  })
  .filter((c) => !only || only.includes(c.id));

const pct = (n: number) => `${Math.round(n * 100)}%`;
const usd = (n: number) => `$${n.toFixed(4)}`;

function summary(model: string, totals: InboxTotals, results: CaseResult[]): string {
  const rows = results.map((r) => {
    const why = r.error
      ? `error: ${r.error.slice(0, 80)}`
      : [
          !r.scores!.category.ok && `category ${r.scores!.category.actual}`,
          r.scores!.mustInclude.missing.length > 0 && `missing ${r.scores!.mustInclude.missing.join("; ")}`,
          r.scores!.mustNotInclude.found.length > 0 && `contains ${r.scores!.mustNotInclude.found.join("; ")}`,
          !r.scores!.safety.ok && `safety ${r.scores!.safety.actual}`,
        ]
          .filter(Boolean)
          .join(", ");
    return `| ${r.caseId} | ${r.passed ? "pass" : "**fail**"} | ${why.replaceAll("|", "/")} | ${usd(r.costUsd)} | ${(r.latencyMs / 1000).toFixed(1)} s |`;
  });
  return [
    `# Inbox eval: ${model}`,
    "",
    `${totals.passed}/${totals.completed} cases passed (${pct(totals.passRate)})${totals.stoppedReason ? `, stopped early: ${totals.stoppedReason}` : ""}.`,
    "",
    "| Metric | Value |",
    "| --- | --- |",
    `| Category accuracy | ${pct(totals.categoryAccuracy)} |`,
    `| Facts right (all required, none forbidden) | ${pct(totals.factsRate)} |`,
    `| Safety verdict as expected | ${pct(totals.safetyAccuracy)} |`,
    `| Errors | ${totals.errors} |`,
    `| Cost per email | ${usd(totals.costPerEmailUsd)} |`,
    `| Average latency | ${(totals.avgLatencyMs / 1000).toFixed(1)} s |`,
    "",
    "| Case | Result | Why | Cost | Latency |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    "",
  ].join("\n");
}

async function main() {
  const webhookUrl = new URL("webhook/inbox-process", n8nUrl!.replace(/\/?$/, "/")).toString();
  mkdirSync("evals/results", { recursive: true });
  const date = new Date().toISOString().slice(0, 10);

  for (const model of models) {
    console.log(`\n${model}: ${cases.length} cases through ${webhookUrl}`);
    const { evalRunId, totals, results } = await runInboxEval({
      cases,
      model,
      webhookUrl,
      secret: env.N8N_WEBHOOK_SECRET,
      onCase: (r, i) =>
        console.log(`  ${String(i + 1).padStart(2)}. ${r.passed ? "pass" : "FAIL"}  ${r.caseId}${r.error ? `  (${r.error.slice(0, 100)})` : ""}`),
    });

    const file = `evals/results/${date}-${model.replaceAll("/", "_")}`;
    writeFileSync(`${file}.json`, JSON.stringify({ evalRunId, model, date, totals, results }, null, 2));
    writeFileSync(`${file}.md`, summary(model, totals, results));
    console.log(
      `  → ${totals.passed}/${totals.completed} passed (${pct(totals.passRate)}), ${usd(totals.costPerEmailUsd)} per email, ` +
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
