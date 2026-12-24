import { test } from "node:test";
import assert from "node:assert/strict";
import { loadDescription, loadTask, type Fetch } from "../task.js";
import { withRepo } from "./test-utils.js";

const items: Record<string, unknown> = {
  "me/app/issues/12": { title: "Sort by date", body: "Newest first <!-- hidden -->" },
  "me/app/issues/13": { title: "Add sorting", body: "Fixes #12", pull_request: {} },
  "me/app/issues/14": { title: "Tidy up", body: null, pull_request: {} },
};
const asked: string[] = [];
const get: Fetch = async (url) => {
  asked.push(url);
  const found = items[url.replace("https://api.github.com/repos/", "")];
  return { ok: Boolean(found), status: found ? 200 : 404, json: async () => found };
};

test("a task can be text or a file", async () => {
  await withRepo({ "task.md": "From a file\n" }, async (root) => {
    assert.equal(await loadTask("Just text", root, get), "Just text");
    assert.equal(await loadTask("task.md", root, get), "From a file");
    await assert.rejects(() => loadTask("nope.md", root, get), /no file at nope.md/);
  });
});

test("GitHub links load issues, and pull requests load what they close", async () => {
  assert.equal(await loadTask("https://github.com/me/app/issues/12", "/", get), "Sort by date\n\nNewest first");
  assert.equal(await loadTask("https://github.com/me/app/pull/13", "/", get), "Sort by date\n\nNewest first");
  assert.equal(await loadDescription("https://github.com/me/app/pull/13", "/", get), "Add sorting\n\nFixes #12");
  await assert.rejects(() => loadTask("https://github.com/me/app/pull/14", "/", get), /doesn't say which issue/);
  await assert.rejects(() => loadTask("https://github.com/me/app/issues/99", "/", get), /can't find me\/app#99/);
  assert.ok(asked.every((url) => url.startsWith("https://api.github.com/repos/me/app/issues/")));
});

test("other links are treated as text, never fetched", async () => {
  const before = asked.length;
  assert.equal(await loadTask("https://github.com.evil.example/me/app/issues/12", "/", get), "https://github.com.evil.example/me/app/issues/12");
  assert.equal(asked.length, before);
});
