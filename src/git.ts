import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { FileChange, FileStatus, Hunk } from "./types.js";

const run = promisify(execFile);
const MAX_UNTRACKED_BYTES = 1_000_000;
const DIFF = ["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "-M", "-U3"];

export async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run("git", args, { cwd, maxBuffer: 256 * 1024 * 1024 });
  return stdout;
}

async function quiet(cwd: string, args: string[]): Promise<string | null> {
  return git(cwd, args).then((out) => out.trim(), () => null);
}

function unquote(path: string): string {
  if (!path.startsWith('"')) return path.replace(/\t$/, "");
  const escapes: Record<string, string> = { n: "\n", t: "\t", r: "\r", '"': '"', "\\": "\\" };
  return path.slice(1, -1).replace(/\\(.)/g, (_, c: string) => escapes[c] ?? c);
}

function stripPrefix(path: string): string | null {
  const plain = unquote(path);
  return plain === "/dev/null" ? null : plain.slice(2);
}

export function parseDiff(text: string): FileChange[] {
  const files: FileChange[] = [];
  let file: FileChange | null = null;
  let hunk: Hunk | null = null;
  let oldLeft = 0;
  let newLeft = 0;
  let id = 0;

  for (const line of text.split("\n")) {
    if (hunk && (oldLeft > 0 || newLeft > 0)) {
      const mark = line[0];
      if (mark === "+") {
        hunk.added.push(line.slice(1));
        newLeft--;
      } else if (mark === "-") {
        hunk.removed.push(line.slice(1));
        oldLeft--;
      } else if (mark !== "\\") {
        oldLeft--;
        newLeft--;
      }
      hunk.lines.push(line);
      continue;
    }
    if (line.startsWith("diff --git ")) {
      const names = line.slice("diff --git ".length);
      const half = names.slice((names.length + 1) / 2);
      file = { path: stripPrefix(half) ?? "", oldPath: null, status: "modified", binary: false, hunks: [] };
      files.push(file);
      hunk = null;
      continue;
    }
    if (!file) continue;
    const start = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/);
    if (start) {
      oldLeft = Number(start[2] ?? 1);
      newLeft = Number(start[4] ?? 1);
      hunk = { id: ++id, file: file.path, line: Number(start[3]) || Number(start[1]), section: start[5], added: [], removed: [], lines: [] };
      file.hunks.push(hunk);
    } else if (line.startsWith("new file")) file.status = "added";
    else if (line.startsWith("deleted file")) file.status = "deleted";
    else if (line.startsWith("rename from ")) {
      file.status = "renamed";
      file.oldPath = unquote(line.slice("rename from ".length));
    } else if (line.startsWith("rename to ")) file.path = unquote(line.slice("rename to ".length));
    else if (line.startsWith("Binary files ") || line.startsWith("GIT binary patch")) file.binary = true;
    else if (line.startsWith("--- ")) file.path = stripPrefix(line.slice(4)) ?? file.path;
    else if (line.startsWith("+++ ")) file.path = stripPrefix(line.slice(4)) ?? file.path;
  }

  for (const item of files) {
    if (item.hunks.length === 0) item.hunks.push({ id: ++id, file: item.path, line: 0, section: "", added: [], removed: [], lines: [] });
  }
  return files;
}

async function untracked(root: string): Promise<FileChange[]> {
  const names = (await git(root, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean);
  const files: FileChange[] = [];
  for (const path of names) {
    const info = await stat(join(root, path)).catch(() => null);
    if (!info?.isFile()) continue;
    const bytes = info.size > MAX_UNTRACKED_BYTES ? null : await readFile(join(root, path)).catch(() => null);
    const binary = bytes === null || bytes.includes(0);
    const added = binary || bytes.length === 0 ? [] : bytes.toString("utf8").replace(/\n$/, "").split("\n");
    const status: FileStatus = "added";
    files.push({ path, oldPath: null, status, binary, hunks: [{ id: 0, file: path, line: added.length ? 1 : 0, section: "", added, removed: [], lines: added.map((line) => `+${line}`) }] });
  }
  return files;
}

async function defaultBranch(root: string): Promise<string | null> {
  const remote = await quiet(root, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  for (const name of [remote, "origin/main", "origin/master", "main", "master"]) {
    if (name && (await quiet(root, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`]))) return name;
  }
  return null;
}

export interface Changes {
  root: string;
  compared: string;
  files: FileChange[];
}

export async function readChanges(cwd: string, range: string | null): Promise<Changes> {
  const root = await quiet(cwd, ["rev-parse", "--show-toplevel"]);
  if (!root) throw new Error(`${cwd} isn't inside a git repository`);

  if (range) {
    if (range.startsWith("-")) throw new Error(`${range} isn't a range`);
    const text = await git(root, [...DIFF, range, "--"]).catch(() => null);
    if (text === null) throw new Error(`git doesn't know the range ${range}`);
    return { root, compared: range, files: parseDiff(text) };
  }

  const head = await quiet(root, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  const tracked = head ? parseDiff(await git(root, [...DIFF, "HEAD", "--"])) : parseDiff(await git(root, [...DIFF, "--cached", "--"]));
  const files = [...tracked, ...(await untracked(root))];
  if (files.length > 0) {
    let id = 0;
    for (const file of files) for (const hunk of file.hunks) hunk.id = ++id;
    return { root, compared: "uncommitted changes", files };
  }

  const base = await defaultBranch(root);
  const from = base && (await quiet(root, ["merge-base", base, "HEAD"]));
  if (!base || !from || from === head) return { root, compared: "uncommitted changes", files: [] };
  return { root, compared: `${base}...HEAD`, files: parseDiff(await git(root, [...DIFF, `${base}...HEAD`, "--"])) };
}
