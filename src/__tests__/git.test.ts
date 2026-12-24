import { test } from "node:test";
import assert from "node:assert/strict";
import { readChanges, parseDiff } from "../git.js";
import { APP, git, SORTED, withRepo, write } from "./test-utils.js";

test("parseDiff reads names, line numbers and lines that look like headers", () => {
  const [changed, moved, gone, picture] = parseDiff(
    [
      "diff --git a/src/a b.ts b/src/a b.ts",
      "index 1..2 100644",
      "--- a/src/a b.ts",
      "+++ b/src/a b.ts",
      "@@ -10,3 +10,3 @@ function outer() {",
      " same",
      "--- old comment",
      "+++ new comment",
      " same",
      "\\ No newline at end of file",
      "diff --git a/old.ts b/new.ts",
      "similarity index 100%",
      "rename from old.ts",
      "rename to new.ts",
      "diff --git a/gone.ts b/gone.ts",
      "deleted file mode 100644",
      "--- a/gone.ts",
      "+++ /dev/null",
      "@@ -1 +0,0 @@",
      "-bye",
      "diff --git a/logo.png b/logo.png",
      "new file mode 100644",
      "Binary files /dev/null and b/logo.png differ",
    ].join("\n"),
  );
  assert.equal(changed.path, "src/a b.ts");
  assert.deepEqual([changed.hunks[0].line, changed.hunks[0].section], [10, "function outer() {"]);
  assert.deepEqual([changed.hunks[0].removed, changed.hunks[0].added], [["-- old comment"], ["++ new comment"]]);
  assert.deepEqual([moved.status, moved.oldPath, moved.path, moved.hunks.length], ["renamed", "old.ts", "new.ts", 1]);
  assert.deepEqual([gone.status, gone.path, gone.hunks[0].line], ["deleted", "gone.ts", 1]);
  assert.deepEqual([picture.status, picture.binary, picture.path], ["added", true, "logo.png"]);
});

test("readChanges uses uncommitted work first, including new files", async () => {
  await withRepo(APP, async (root) => {
    assert.equal((await readChanges(root, null)).files.length, 0);
    await write(root, SORTED);
    const changes = await readChanges(root, null);
    assert.equal(changes.compared, "uncommitted changes");
    assert.deepEqual(changes.files.map((file) => [file.path, file.status]), [["src/list.ts", "modified"], ["src/sort.ts", "added"]]);
    const ids = changes.files.flatMap((file) => file.hunks.map((hunk) => hunk.id));
    assert.equal(new Set(ids).size, ids.length);
  });
});

test("readChanges falls back to the branch and takes a range", async () => {
  await withRepo(APP, async (root) => {
    git(root, "checkout", "-q", "-b", "sorting");
    await write(root, SORTED);
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "sort");
    const branch = await readChanges(root, null);
    assert.deepEqual([branch.compared, branch.files.length], ["main...HEAD", 2]);
    assert.equal((await readChanges(root, "main..sorting")).files.length, 2);
    await assert.rejects(() => readChanges(root, "nope..sorting"), /doesn't know the range/);
    await assert.rejects(() => readChanges(root, "--output=x"), /isn't a range/);
  });
});

test("readChanges ignores the user's own diff settings", async () => {
  await withRepo(APP, async (root) => {
    git(root, "config", "diff.noprefix", "true");
    git(root, "config", "color.ui", "always");
    await write(root, { "src/store.ts": "export function load() {\n  return [1];\n}\n" });
    assert.equal((await readChanges(root, null)).files[0].path, "src/store.ts");
  });
});
