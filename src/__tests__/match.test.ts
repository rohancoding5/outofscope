import { test } from "node:test";
import assert from "node:assert/strict";
import { check } from "../check.js";
import { parseDiff, readChanges } from "../git.js";
import { isFormatting } from "../match.js";
import type { Report } from "../types.js";
import { names, paths, term } from "../words.js";
import { APP, change, SORTED, TASK, withRepo, write, type Tree } from "./test-utils.js";

async function run(changes: Tree, task = TASK, base: Tree = APP): Promise<Report> {
  let report: Report | null = null;
  await withRepo(base, async (root) => {
    await write(root, changes);
    report = await check(await readChanges(root, null), task, "");
  });
  return report as unknown as Report;
}

const scopes = (report: Report): Record<string, string> => Object.fromEntries(report.placed.map((item) => [item.hunk.file, item.scope]));

test("a change that does the task has nothing out of scope", async () => {
  const report = await run({ ...SORTED, "tests/sort.test.ts": `import { byDate } from "../src/sort.js";\ntest("newest first", () => assert.ok(byDate("newest")));\n` });
  for (const [file, scope] of Object.entries(scopes(report))) assert.match(scope, /^(task|support)$/, file);
});

test("unrelated files are out of scope", async () => {
  const found = scopes(
    await run({
      ...SORTED,
      "src/billing/invoice.ts": `export function total(rows: number[]) {\n  return Math.round(rows.reduce((a, b) => a + b, 0));\n}\n`,
      "package-lock.json": `{\n  "name": "app",\n  "lockfileVersion": 2\n}\n`,
    }),
  );
  assert.equal(found["src/billing/invoice.ts"], "outside");
  assert.equal(found["package-lock.json"], "outside");
});

test("helpers, dependencies and lockfiles follow the code that needs them", async () => {
  const found = scopes(
    await run({
      ...SORTED,
      "src/sort.ts": `import { compareDesc } from "date-fns";\nimport { pickField } from "./fields.js";\nexport const byDate = (order: string) => (a, b) => compareDesc(pickField(a), pickField(b));\n`,
      "src/fields.ts": "export function pickField(row) {\n  return row.when;\n}\n",
      "package.json": `{\n  "name": "app",\n  "dependencies": {\n    "date-fns": "^4.1.0",\n    "zod": "^4.0.0"\n  }\n}\n`,
      "package-lock.json": `{\n  "name": "app",\n  "lockfileVersion": 3,\n  "packages": {}\n}\n`,
    }),
  );
  assert.deepEqual([found["src/fields.ts"], found["package.json"], found["package-lock.json"]], ["support", "support", "support"]);
});

test("a path or name in the task settles it", async () => {
  const changes = { "src/billing/invoice.ts": `export function total(rows: number[]) {\n  return 1;\n}\n` };
  assert.equal(scopes(await run(changes, "Something is off in src/billing/invoice.ts"))["src/billing/invoice.ts"], "task");
  assert.equal(scopes(await run({ "src/store.ts": "export function load() {\n  return readRows();\n}\n" }, "Call `readRows` where it matters"))["src/store.ts"], "task");
});

test("when nothing matches it says so instead of blaming everything", async () => {
  const report = await run({ "src/store.ts": "export function load() {\n  return [1];\n}\n" }, "Make the welcome email friendlier");
  assert.equal(report.placed[0].scope, "unclear");
  assert.match(report.notes.join(" "), /nothing in this diff clearly matches/);
});

test("formatting is spotted, but not when it changes meaning", () => {
  const formatting = (path: string, removed: string[], added: string[]): boolean => isFormatting(parseDiff(change(path, removed, added))[0].hunks[0]);
  assert.ok(formatting("a.ts", ["const a = 'x'"], [`const a = "x";`]));
  assert.ok(formatting("a.ts", ["call(a, b)"], ["call(", "  a,", "  b,", ")"]));
  assert.ok(formatting("a.ts", [`import b from "b";`, `import a from "a";`], [`import a from "a";`, `import b from "b";`]));
  assert.ok(!formatting("a.ts", ["first();", "second();"], ["second();", "first();"]));
  assert.ok(!formatting("a.py", ["    return x"], ["  return x"]));
  assert.ok(!formatting("a.ts", [`say("a b")`], [`say("ab")`]));
  assert.ok(!formatting("a.ts", ["a + b"], ["a - b"]));
  const moved = parseDiff("diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,3 +1,3 @@\n+last();\n first();\n second();\n-last();");
  assert.ok(!isFormatting(moved[0].hunks[0]));
});

test("words, names and paths are read from plain writing", () => {
  assert.equal(term("caching"), term("cached"));
  assert.equal(term("login"), term("authentication"));
  assert.deepEqual(paths("see src/app/list.tsx and `README.md`, not https://example.com/a/b.js or and/or"), ["src/app/list.tsx", "README.md"]);
  assert.deepEqual(names("`parseOrder()` and sort_by use SortOrder on GitHub").sort(), ["SortOrder", "parseOrder", "sort_by"]);
});
