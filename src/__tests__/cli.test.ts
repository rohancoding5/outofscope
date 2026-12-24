import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../options.js";
import { APP, SORTED, TASK, withRepo, write } from "./test-utils.js";

const CLI = fileURLToPath(new URL("../cli.js", import.meta.url));

function run(cwd: string, ...args: string[]): { code: number | null; out: string; error: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
  return { code: result.status, out: result.stdout, error: result.stderr };
}

test("a clean change passes strict", async () => {
  await withRepo(APP, async (root) => {
    assert.match(run(root, "--task", TASK).out, /nothing to check/);
    await write(root, SORTED);
    const { code, out } = run(root, "--task", TASK, "--strict");
    assert.equal(code, 0, out);
    assert.match(out, /3 of 3 hunks fit the task|2 of 2 hunks fit the task/);
    assert.match(out, /nothing stands out/);
  });
});

test("planted problems fail strict and show up in every format", async () => {
  await withRepo(APP, async (root) => {
    await write(root, { ...SORTED, "src/auth/login.ts": "export function login(user: string) {\n  return true;\n}\n", "tests/list.test.ts": APP["tests/list.test.ts"].replace(`test("lists`, `test.skip("lists`) });
    const args = ["--task", TASK, "--description", "- Added `byDate`\n- Added `parseOrder` | <b>x</b>\n- All tests pass"];
    const { code, out } = run(root, ...args, "--strict");
    assert.equal(code, 1);
    for (const part of ["Looks out of scope", "src/auth/login.ts:1", "parseOrder isn't in the added code", "[high] skipped test in tests/list.test.ts:", "a diff can't show this"]) assert.ok(out.includes(part), part);
    assert.equal(run(root, ...args).code, 0);

    const data = JSON.parse(run(root, ...args, "--json").out) as { summary: { failed: boolean; outside: number }; placed: unknown[] };
    assert.deepEqual([data.summary.failed, data.summary.outside], [true, 1]);

    const markdown = run(root, ...args, "--markdown").out;
    assert.match(markdown, /^### outofscope/);
    assert.match(markdown, /- `src\/auth\/login\.ts:1 {2}\+1 -1`<br>|- `src\/auth\/login\.ts:1 \+1 -1`<br>/);
  });
});

test("without a task it still checks claims and risks", async () => {
  await withRepo(APP, async (root) => {
    await write(root, SORTED);
    const { out } = run(root, "--description", "Added `parseOrder`");
    assert.match(out, /parseOrder isn't in the added code/);
    assert.ok(!out.includes("Couldn't tell"), out);
  });
});

test("mistakes in the command are explained", async () => {
  await withRepo(APP, async (root) => {
    assert.deepEqual([run(root).code, run(root, "--task", "x", "nope").code], [2, 2]);
  });
  assert.throws(() => parseArgs(["--task"]), /needs a value/);
  assert.throws(() => parseArgs(["--task", "x", "--wat"]), /no option called --wat/);
  assert.throws(() => parseArgs(["--task", "x", "--base-url", "http://localhost:11434/v1"]), /needs --model/);
  assert.throws(() => parseArgs(["--task", "x", "a..b", "c..d"]), /one range/);
  assert.equal(parseArgs(["--help"]), null);
  assert.equal(parseArgs(["--task=a=b"])?.task, "a=b");
});
