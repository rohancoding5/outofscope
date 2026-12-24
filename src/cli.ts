#!/usr/bin/env node
import { check } from "./check.js";
import { readChanges } from "./git.js";
import { HELP, parseArgs } from "./options.js";
import { fails, renderMarkdown, renderText, sort } from "./report.js";
import { buildRequest, explain, review } from "./semantic.js";
import { loadDescription, loadTask } from "./task.js";

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (!options) {
    console.log(HELP);
    return;
  }

  const cwd = process.cwd();
  const [task, description] = await Promise.all([
    options.task ? loadTask(options.task, cwd) : "",
    options.description ? loadDescription(options.description, cwd) : "",
  ]);
  const changes = await readChanges(cwd, options.range);
  if (changes.files.length === 0) {
    console.log(options.format === "json" ? JSON.stringify({ compared: changes.compared, files: 0 }, null, 2) : `there is nothing to check in ${changes.compared}.`);
    return;
  }

  const report = await check(changes, task, description);
  if (options.semantic) {
    const request = buildRequest(report, task, description);
    try {
      report.review = await review(request, { model: options.model, baseUrl: options.baseUrl });
      report.notes.push(...request.notes);
    } catch (error) {
      report.notes.push(`the model check didn't run: ${explain(error)}.`);
    }
  }

  if (options.format === "json") {
    const { outside, unclear, unbacked } = sort(report);
    console.log(JSON.stringify({ ...report, summary: { outside: outside.length, unclear: unclear.length, unbacked: unbacked.length, failed: fails(report) } }, null, 2));
  } else console.log(options.format === "markdown" ? renderMarkdown(report) : renderText(report));
  if (options.strict && fails(report)) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(`outofscope: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
});
