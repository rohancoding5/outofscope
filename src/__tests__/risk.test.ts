import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDiff } from "../git.js";
import { dependencyChanges, findRisks } from "../risk.js";
import { change } from "./test-utils.js";

const kinds = (text: string, task = "Sort the list"): string[] => findRisks(parseDiff(text), task).map((risk) => `${risk.kind}${risk.mentioned ? " (asked)" : ""}`);

test("sensitive files stand out unless the task asks for them", () => {
  assert.deepEqual(kinds(change(".github/workflows/ci.yml", ["a: 1"], ["a: 2"])), ["ci"]);
  assert.deepEqual(kinds(change(".github/workflows/ci.yml", ["a: 1"], ["a: 2"]), "Speed up the CI workflow"), ["ci (asked)"]);
  assert.deepEqual(kinds(change("db/migrations/002_add.sql", [], ["alter table x"])), ["migration"]);
  assert.deepEqual(kinds(change("src/auth/login.ts", ["a"], ["b"])), ["access"]);
  assert.deepEqual(kinds(change("CLAUDE.md", ["a"], ["b"])), ["agent rules"]);
  assert.deepEqual(kinds(change(".env.production", ["a"], ["b"])), ["secrets"]);
  assert.deepEqual(kinds(change(".env.example", ["a"], ["b"])), []);
  assert.deepEqual(kinds(change("src/author.ts", ["a"], ["b"])), []);
  assert.deepEqual(kinds(change("yarn.lock", ["a"], ["b"])), ["lockfile"]);
});

test("weakened tests are found with the right line", () => {
  const [skip] = findRisks(parseDiff(change("a.test.ts", [`test("x", () => {`], ["const y = 1;", `test.skip("x", () => {`])), "");
  assert.deepEqual([skip.kind, skip.where], ["skipped test", "a.test.ts:6"]);
  assert.deepEqual(kinds(change("tests/test_a.py", [], ["@pytest.mark.skip"])), ["skipped test"]);
  assert.deepEqual(kinds(change("a.test.ts", [], [`describe.only("x", () => {`])), ["focused test"]);
  assert.deepEqual(kinds(change("a.test.ts", ["expect(a).toBe(1);", "expect(b).toBe(1);"], ["expect(a).toBe(1);"])), ["fewer checks"]);
  assert.deepEqual(kinds(change("a.test.ts", [`test.skip("x")`], [`test.skip("y")`])), []);
  assert.deepEqual(kinds(change("src/list.ts", [], [`items.skip(3)`])), []);
});

test("switched off checks are found", () => {
  assert.deepEqual(kinds(change("src/a.ts", [], ["// @ts-ignore"])), ["check turned off"]);
  assert.deepEqual(kinds(change("src/a.py", [], ["requests.get(url, verify=False)"])), ["safety turned off"]);
  assert.deepEqual(kinds(change("run.sh", [], ["npm test || true"])), ["failure hidden"]);
});

test("dependency changes are read from each kind of manifest", () => {
  const read = (path: string, removed: string[], added: string[]) => dependencyChanges(parseDiff(change(path, removed, added))).map(({ name, from, to }) => [name, from, to]);
  assert.deepEqual(read("package.json", [`    "zod": "^3.0.0"`], [`    "zod": "^4.0.0",`, `    "left-pad": "1.3.0"`]), [["zod", "^3.0.0", "^4.0.0"], ["left-pad", null, "1.3.0"]]);
  assert.deepEqual(read("package.json", [`  "version": "1.0.0",`], [`  "version": "1.1.0",`, `    "build": "tsc"`]), []);
  assert.deepEqual(read("requirements.txt", ["flask==2.0"], ["flask==3.0", "rich"]), [["flask", "==2.0", "==3.0"], ["rich", null, "any"]]);
  assert.deepEqual(read("pyproject.toml", [], [`    "httpx>=0.28",`]), [["httpx", null, ">=0.28"]]);
  assert.deepEqual(read("Cargo.toml", ["serde = \"1.0\""], ["serde = { version = \"1.1\", features = [\"derive\"] }"]), [["serde", "1.0", "1.1"]]);
  assert.deepEqual(read("go.mod", [], ["\tgithub.com/spf13/cobra v1.9.0"]), [["github.com/spf13/cobra", null, "v1.9.0"]]);
});

test("a dependency the task names is expected", () => {
  assert.deepEqual(kinds(change("package.json", [], [`    "date-fns": "^4.1.0"`]), "Use date-fns for dates"), ["new dependency (asked)"]);
});
