import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export type Tree = Record<string, string>;

export async function write(root: string, tree: Tree): Promise<void> {
  for (const [path, text] of Object.entries(tree)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

export function git(root: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
}

export async function withRepo(tree: Tree, body: (root: string) => Promise<void>): Promise<void> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "outofscope-")));
  try {
    git(root, "init", "-q", "-b", "main");
    await write(root, tree);
    git(root, "add", "-A");
    git(root, "commit", "-q", "--allow-empty", "-m", "first");
    await body(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export const APP: Tree = {
  "package.json": `{\n  "name": "app",\n  "dependencies": {\n    "zod": "^4.0.0"\n  }\n}\n`,
  "package-lock.json": `{\n  "name": "app",\n  "lockfileVersion": 3\n}\n`,
  ".github/workflows/ci.yml": "on: push\njobs:\n  check:\n    steps:\n      - run: npm test\n",
  "src/list.ts": `import { load } from "./store.js";\n\nexport function listItems() {\n  return load();\n}\n`,
  "src/store.ts": `export function load() {\n  return [];\n}\n`,
  "src/billing/invoice.ts": `export function total(rows: number[]) {\n  return rows.reduce((a, b) => a + b, 0);\n}\n`,
  "src/auth/login.ts": `export function login(user: string) {\n  return check(user);\n}\n`,
  "tests/list.test.ts": `import { test } from "node:test";\n\ntest("lists items", () => {\n  assert.equal(listItems().length, 0);\n  assert.ok(listItems());\n});\n`,
};

export const TASK = "Let people sort the item list by date, newest or oldest first.";

export const SORTED: Tree = {
  "src/list.ts": `import { load } from "./store.js";\nimport { byDate } from "./sort.js";\n\nexport function listItems(order = "newest") {\n  return load().sort(byDate(order));\n}\n`,
  "src/sort.ts": `export function byDate(order: string) {\n  return (a, b) => (order === "newest" ? b.date - a.date : a.date - b.date);\n}\n`,
};

export function change(path: string, removed: string[], added: string[], start = 5): string {
  return [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -${start},${removed.length} +${start},${added.length} @@`, ...removed.map((line) => `-${line}`), ...added.map((line) => `+${line}`)].join("\n");
}
