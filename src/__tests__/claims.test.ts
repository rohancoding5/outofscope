import { test } from "node:test";
import assert from "node:assert/strict";
import { checkClaims, sentences } from "../claims.js";
import { parseDiff } from "../git.js";
import { change } from "./test-utils.js";

const DIFF = parseDiff(
  [
    change("src/list.ts", ["  return load();"], ["  return load().sort(byDate(order));"]),
    change("src/sort.ts", [], ["export function byDate(order) {", "  return compare(order);"]),
    change("package.json", [], [`    "date-fns": "^4.1.0"`]),
    change("tests/list.test.ts", [`test("a", () => {`], [`test.skip("a", () => {`]),
  ].join("\n"),
);

const statuses = (text: string, files = DIFF): string[] => checkClaims(text, files).map((claim) => claim.status);

test("claims are matched with what changed", () => {
  assert.deepEqual(statuses("Added a `byDate` helper"), ["backed"]);
  assert.deepEqual(statuses("Validates the order with `parseOrder`"), ["missing"]);
  assert.deepEqual(statuses("Added `byDate` and `byName`"), ["partly"]);
  assert.deepEqual(statuses("Removed `load` from src/list.ts"), ["backed"]);
  assert.deepEqual(statuses("This PR also updates src/other.ts"), ["missing"]);
  assert.deepEqual(statuses("Implemented caching for user profile images"), ["missing"]);
});

test("a changed test file isn't enough for added tests", () => {
  const [claim] = checkClaims("Added tests for both orders", DIFF);
  assert.deepEqual([claim.status, claim.why], ["missing", "tests/list.test.ts changed, but no test or check was added to it"]);
  assert.deepEqual(statuses("Added tests for both orders", parseDiff(change("tests/list.test.ts", [], [`test("b", () => {`]))), ["backed"]);
  assert.deepEqual(statuses("Added unit tests", parseDiff(change("src/a.ts", [], ["x"]))), ["missing"]);
});

test("claims that something didn't change are checked too", () => {
  assert.deepEqual(statuses("No new dependencies"), ["contradicted"]);
  assert.deepEqual(statuses("Does not touch src/sort.ts"), ["contradicted"]);
  assert.deepEqual(statuses("Does not touch src/auth.ts"), ["backed"]);
  assert.deepEqual(statuses("No breaking changes"), ["uncheckable"]);
});

test("results and speed can't be read from a diff", () => {
  assert.deepEqual(statuses("- All tests pass\n- Tested manually in the browser\n- 30% faster"), ["uncheckable", "uncheckable", "uncheckable"]);
});

test("only statements about the change are treated as claims", () => {
  assert.deepEqual(statuses("The old code called the store on every render.\n\nFixes #12\n\n- [ ] Added docs\n\n```\nAdded nothing\n```\n<!-- Added a note -->"), []);
});

test("sentences are split from paragraphs, lists and headings", () => {
  assert.deepEqual(sentences("## What\nAdded one thing. Removed\nanother.\n\n- [x] Fixed [a bug](https://example.com)\n1. Updated **docs**"), ["Added one thing.", "Removed another.", "Fixed a bug", "Updated docs"]);
});
