import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { git } from "./git.js";
import type { FileChange, Hunk, Placed, Scope } from "./types.js";
import { hasName, names, paths, prose, sameAs, split, term, terms, topicTerms } from "./words.js";

const LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|poetry\.lock|uv\.lock|pdm\.lock|Pipfile\.lock|Cargo\.lock|go\.sum|Gemfile\.lock|composer\.lock|flake\.lock)$/;
const MANIFEST = /(^|\/)(package\.json|pyproject\.toml|requirements[\w.-]*\.txt|setup\.(py|cfg)|Pipfile|Cargo\.toml|go\.mod|Gemfile|composer\.json|pnpm-workspace\.yaml|flake\.nix)$/;
const DOCS = /(^|\/)(docs?|changelogs?)\/|\.(md|mdx|rst|adoc)$|(^|\/)(CHANGE(S|LOG)|HISTORY|NEWS|README|LICENSE)[\w.]*$/i;
const TEST = /(^|\/)(tests?|specs?|__tests__|testdata|fixtures|__snapshots__)\/|(^|\/)test_[^/]+$|(^|\/)(conftest\.py)$|[._-](test|spec)s?\.[^/]+$|\.snap$/i;
const GENERATED = /(^|\/)(dist|build|out|vendor|third_party|node_modules)\/|\.min\.(js|css)$|\.map$|\.(pb|generated|gen)\.\w+$|_pb2\.py$/;

const DEFINE = /(?:^|[\s(;{])(?:function\*?|class|interface|type|enum|def|func|fn|struct|trait|const|let|var|val|module|namespace)\s+(?:\([^)]*\)\s*)?([\p{L}_$][\w$]*)/gu;
const IMPORT = /^\s*(?:import\b|from\s+\S+\s+import\b|export\s+(?:\*|\{)|(?:const|let|var)\s+.*\brequire\(|use\s+[\w:]+|#include\b|require\b)/;
const IDENTIFIER = /[\p{L}_$][\w$]*/gu;
const COMMON = new Set(
  `args argv array async await base bool boolean body break callback case char child children class client code config const content context continue count data date debug default define delete dict done each else elif email enum error errors event events exports extends false field fields file files final float from func function global handler hash header headers host html http import index info init input instance integer item items json keys kwargs label length level line lines link list local logger main message method methods mode model module name names next node none null number object option options order output parent params parse pass path paths pattern port prefix private process promise props public query read record request require response result results return root route rule run schema self server session settings setup should size source start state static status stop str string struct style switch table target temp test tests text this throw time title token true type types undefined update url user users util utils value values version void while width with write yield describe expect assert`.split(/\s+/),
);
const PLAIN_FILES = new Set(["index", "main", "mod", "lib", "__init__", "init", "utils", "util", "types", "app", "helpers", "common", "test", "tests", "models", "views", "urls", "forms", "admin", "base", "core", "conf", "config", "readme", "conftest", "setup"]);

export const STRONG = 1.5;
const SAMPLE = 400;
const MAX_SYMBOLS = 300;
const COMMON_SHARE = 0.04;

export const isLockfile = (path: string): boolean => LOCKFILE.test(path);
export const isManifest = (path: string): boolean => MANIFEST.test(path);
export const isDocs = (path: string): boolean => DOCS.test(path);
export const isTest = (path: string): boolean => TEST.test(path);
export const isGenerated = (path: string): boolean => GENERATED.test(path);

export interface Weights {
  words: Map<string, number>;
  shares: Map<string, number>;
}

export function sharedTerms(files: FileChange[], task: string): Set<string> {
  const wanted = topicTerms(task);
  const found = new Set<string>();
  for (const file of files) {
    const texts = [file.path, file.oldPath ?? "", ...file.hunks.flatMap((hunk) => [hunk.section, ...hunk.added, ...hunk.removed])];
    for (const word of terms(texts.join("\n"))) if (wanted.has(word)) found.add(word);
  }
  return found;
}

export async function weigh(root: string, files: FileChange[], task: string): Promise<Weights> {
  const all = (await git(root, ["ls-files", "-z"]).catch(() => "")).split("\0").filter((path) => path && !isLockfile(path) && !isGenerated(path));
  const step = Math.max(1, all.length / SAMPLE);
  const picked = Array.from({ length: Math.min(all.length, SAMPLE) }, (_, i) => all[Math.floor(i * step)]);
  const lowered = all.map((path) => path.toLowerCase());
  const words = [...sharedTerms(files, task)].map((word) => {
    const family = sameAs(word);
    return { word, family, files: 0, inPaths: lowered.filter((path) => family.some((part) => path.includes(part))).length / Math.max(1, all.length) };
  });
  const linked = files.flatMap((file) => file.hunks).map(facts).flatMap((fact) => [...fact.defines, ...fact.touches]);
  const symbols = [...new Set([...names(task), ...linked])].slice(0, MAX_SYMBOLS).map((name) => ({ name, files: 0 }));
  let read = 0;
  const work = async (): Promise<void> => {
    for (let path = picked.pop(); path !== undefined; path = picked.pop()) {
      const bytes = await readFile(join(root, path)).catch(() => null);
      if (!bytes || bytes.length > 500_000 || bytes.includes(0)) continue;
      read++;
      const text = bytes.toString("utf8");
      const low = text.toLowerCase();
      for (const item of words) if (item.family.some((part) => low.includes(part))) item.files++;
      for (const item of symbols) if (text.includes(item.name)) item.files++;
    }
  };
  await Promise.all(Array.from({ length: 16 }, work));
  if (read < 5) return { words: new Map(words.map((item) => [item.word, 0.5])), shares: new Map() };
  return {
    words: new Map(words.map((item) => [item.word, Math.max(0.05, 1 - Math.max(item.files / read, item.inPaths) * 2.5)])),
    shares: new Map(read < 40 ? [] : symbols.map((item) => [item.name, item.files / read])),
  };
}

function squash(lines: string[]): string {
  const kept = lines.map((line) => line.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, (text) => text.replace(/\s/g, "\u0001")));
  return kept.join("").replace(/\s+/g, "").replace(/['"`]/g, '"').replace(/,(?=[)\]}])/g, "").replace(/;/g, "");
}

export function isFormatting(hunk: Hunk): boolean {
  if (hunk.added.length + hunk.removed.length === 0) return false;
  const before = hunk.lines.filter((line) => /^[ -]/.test(line)).map((line) => line.slice(1));
  const after = hunk.lines.filter((line) => /^[ +]/.test(line)).map((line) => line.slice(1));
  if (squash(before) === squash(after)) {
    if (!/\.(py|pyi|ya?ml|haml|pug|sass|coffee|nim|mk)$|Makefile$/.test(hunk.file)) return true;
    const shape = (lines: string[]): string => lines.filter((line) => line.trim()).map((line) => (line.match(/^\s*/)?.[0] ?? "") + squash([line])).join("\n");
    return shape(before) === shape(after);
  }
  const order = (lines: string[]): string => lines.map((line) => line.trim()).filter(Boolean).sort().join("\n");
  return [...hunk.added, ...hunk.removed].filter((line) => line.trim()).every((line) => IMPORT.test(line)) && order(hunk.added) === order(hunk.removed);
}

interface Facts {
  hunk: Hunk;
  text: string;
  defines: Set<string>;
  imports: Set<string>;
  touches: Set<string>;
  uses: Set<string>;
}

function keep(name: string): boolean {
  return name.length > 3 && !COMMON.has(name.toLowerCase());
}

function facts(hunk: Hunk): Facts {
  const changed = [...hunk.added, ...hunk.removed];
  const defines = new Set<string>();
  const imports = new Set<string>();
  const uses = new Set<string>();
  const touches = new Set<string>();
  const inDocs = isDocs(hunk.file);
  for (const line of changed) {
    const isImport = !inDocs && IMPORT.test(line);
    if (!inDocs) for (const [whole, name] of line.matchAll(DEFINE)) if (keep(name) && (!/\b(const|let|var|val)\s/.test(whole) || /^(\s{0,1}\S)/.test(line))) (isImport ? imports : defines).add(name);
    for (const [name] of line.matchAll(IDENTIFIER)) {
      if (!keep(name) || (inDocs && !isCodeLike(name))) continue;
      uses.add(name);
      if (isImport) imports.add(name);
    }
    if (isImport) {
      for (const [, , source] of line.matchAll(/(["'])([^"']+)\1/g)) {
        const root = source.split("/").slice(0, source.startsWith("@") ? 2 : 1).join("/");
        if (root.length > 2 && !root.startsWith(".")) uses.add(root);
      }
      const module = line.match(/^\s*(?:from|import|use)\s+([\w]+)/)?.[1];
      if (module && module.length > 2) uses.add(module);
    }
    if (isManifest(hunk.file)) for (const [, name] of line.matchAll(/^\s*["']?(@?[\w./-]{4,})["']?\s*(?:[:=<>~^!\s]|$)/g)) if (keep(name)) {
      defines.add(name);
      if (name.includes("-")) defines.add(name.replace(/-/g, "_"));
    }
  }
  for (const line of [hunk.section, ...hunk.lines.filter((line) => line.startsWith(" "))]) {
    for (const [, name] of line.matchAll(/(?:function\*?|def|func|fn)\s+(?:\([^)]*\)\s*)?([\p{L}_$][\w$]*)/gu)) if (keep(name) && name.length > 4) touches.add(name);
  }
  return { hunk, text: changed.join("\n"), defines, imports, touches, uses };
}

function isCodeLike(name: string): boolean {
  return /[a-z\d][A-Z]|[a-zA-Z\d]_[a-zA-Z\d]/.test(name);
}

function phrases(text: string): Set<string> {
  const found = new Set<string>();
  for (const line of text.split("\n")) {
    const words = split(line).map(term);
    for (let i = 1; i < words.length; i++) if (words[i] !== words[i - 1]) found.add(`${words[i - 1]} ${words[i]}`);
  }
  return found;
}

function overlap(first: Set<string>, second: Set<string>, weights?: Weights): string | null {
  for (const name of first) if (second.has(name) && (weights?.shares.get(name) ?? 0) <= COMMON_SHARE) return name;
  return null;
}

function stemOf(path: string): string {
  const name = (path.split("/").pop() ?? path).toLowerCase();
  return name.replace(/\.(test|spec|stories)(?=\.)/, "").replace(/\.[^.]*$/, "").replace(/^test_|[_-](test|spec)s?$/, "");
}

function link(candidate: Facts, anchor: Facts, weights: Weights): string | null {
  const from = `${anchor.hunk.file}${anchor.hunk.line ? `:${anchor.hunk.line}` : ""}`;
  if (candidate.hunk.file === anchor.hunk.file) {
    const shared = overlap(candidate.imports, anchor.uses) ?? overlap(candidate.uses, anchor.imports);
    if (shared) return `imports ${shared}, which ${from} uses`;
  }
  const given = overlap(candidate.defines, anchor.uses, weights);
  if (given) return `changes ${given}, which ${from} uses`;
  const taken = overlap(anchor.defines, candidate.uses, weights);
  if (taken) return `uses ${taken}, which ${from} changes`;
  const called = overlap(anchor.touches, candidate.uses, weights);
  if (called && candidate.hunk.file !== anchor.hunk.file) return `uses ${called}, which ${from} changes`;

  const mine = stemOf(candidate.hunk.file);
  const theirs = stemOf(anchor.hunk.file);
  if (candidate.hunk.file !== anchor.hunk.file && mine === theirs && !PLAIN_FILES.has(mine) && (isTest(candidate.hunk.file) || isTest(anchor.hunk.file))) return `goes with ${anchor.hunk.file}`;
  if (!PLAIN_FILES.has(mine) && mine.length > 3 && candidate.hunk.file !== anchor.hunk.file) {
    const pulled = anchor.hunk.added.some((line) => IMPORT.test(line) && new RegExp(`[./"'\\s]${mine.replace(/[^\w-]/g, "\\$&")}(?:\\.\\w+)?["';\\s]*(?:$|import\\b)`, "i").test(line));
    if (pulled) return `imported by ${from}`;
  }
  return null;
}

function mentionsPath(task: string[], file: FileChange): string | null {
  for (const wanted of task) {
    const plain = wanted.replace(/\/?\*.*$/, "");
    if (!plain || (!plain.includes("/") && PLAIN_FILES.has(stemOf(plain)))) continue;
    for (const path of [file.path, file.oldPath]) {
      if (path && (path === plain || path.endsWith(`/${plain}`) || path.startsWith(`${plain}/`) || path.includes(`/${plain}/`))) return wanted;
    }
  }
  return null;
}

export function place(files: FileChange[], task: string, weights: Weights): Placed[] {
  const spoken = prose(task);
  const wantedPaths = paths(spoken);
  const allNames = names(task).filter((name) => !/^(None|True|False|null|true|false|undefined|self|this|__init__)$/.test(name));
  const spokenNames = new Set(names(spoken));
  const rare = (name: string): boolean => (weights.shares.get(name) ?? 0) <= COMMON_SHARE && (name.length > 4 || isCodeLike(name));
  const wantedNames = allNames.filter((name) => spokenNames.has(name) && rare(name));
  const hintNames = allNames.filter((name) => !wantedNames.includes(name));
  const wanted = topicTerms(task);
  const headline = topicTerms(task.trim().split("\n")[0]);
  const long = wanted.size > 25 && headline.size > 1;
  const wantedPhrases = [...phrases(spoken)].filter((pair) => pair.split(" ").every((word) => wanted.has(word)));
  const strong = STRONG * (1 + Math.min(1, Math.max(0, wanted.size - 12) / 60));
  const placed = new Map<Hunk, Placed>();
  const known = new Map<Hunk, Facts>();
  const set = (hunk: Hunk, scope: Scope, why: string, score = 0): void => void placed.set(hunk, { hunk, scope, why, score });

  for (const file of files) {
    const path = mentionsPath(wantedPaths, file);
    const pathTerms = terms(`${file.path} ${file.oldPath ?? ""}`);
    for (const hunk of file.hunks) {
      const fact = facts(hunk);
      known.set(hunk, fact);
      if (path) {
        set(hunk, "task", `the task names ${path}`, 9);
        continue;
      }
      if (isFormatting(hunk)) {
        set(hunk, "formatting", "only whitespace, quotes or order changed");
        continue;
      }
      if (isLockfile(file.path) || isGenerated(file.path)) {
        set(hunk, "outside", isLockfile(file.path) ? "a lockfile changed, but no dependency change goes with it" : "generated or vendored code");
        continue;
      }
      const name = wantedNames.find((item) => hasName(fact.text, item) || hasName(hunk.section, item));
      if (name) {
        set(hunk, "task", `the task names ${name}`, 5);
        continue;
      }
      const sectionTerms = terms(hunk.section);
      const changedTerms = terms(fact.text);
      let score = 0;
      const shared: [string, number][] = [];
      for (const word of wanted) {
        const place = pathTerms.has(word) ? 1.5 : sectionTerms.has(word) ? 1.2 : changedTerms.has(word) ? 1 : 0;
        const value = place * (weights.words.get(word) ?? 0.5) * (long && !headline.has(word) ? 0.6 : 1);
        if (value > 0.1) shared.push([word, value]);
        score += value;
      }
      const hints = hintNames.filter((item) => hasName(fact.text, item) || hasName(hunk.section, item));
      score += Math.min(1.5, hints.reduce((sum, item) => sum + Math.max(0.1, 1 - (weights.shares.get(item) ?? 0.2) * 5), 0));
      const near = phrases(`${file.path}\n${hunk.section}\n${fact.text}`);
      for (const pair of wantedPhrases) if (near.has(pair)) score += long && !pair.split(" ").every((word) => headline.has(word)) ? 0.5 : 1;
      const seen = shared.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([word]) => original(word, `${file.path} ${hunk.section} ${fact.text}`));
      for (const item of hints) if (seen.length < 3 && !seen.includes(item)) seen.push(item);
      if (score >= strong) set(hunk, "task", `shares ${list(seen)} with the task`, score);
      else if (score >= strong * 0.3) set(hunk, "unclear", `only shares ${list(seen)} with the task`, score);
      else set(hunk, "outside", "nothing in it matches the task", score);
    }
  }

  spread(placed, known, weights);
  return files.flatMap((file) => file.hunks.map((hunk) => placed.get(hunk) as Placed));
}

function spread(placed: Map<Hunk, Placed>, known: Map<Hunk, Facts>, weights: Weights): void {
  for (let round = 0; round < 3; round++) {
    const anchors = [...placed.values()].filter((item) => item.scope === "task" || item.scope === "support");
    let moved = false;
    for (const item of [...placed.values()]) {
      if (item.scope !== "unclear" && item.scope !== "outside") continue;
      const path = item.hunk.file;
      let why: string | null = null;
      if (isLockfile(path)) {
        const manifest = anchors.find((anchor) => isManifest(anchor.hunk.file));
        why = manifest ? `follows the change in ${manifest.hunk.file}` : null;
      } else if (!isGenerated(path)) {
        for (const anchor of anchors) {
          why = link(known.get(item.hunk) as Facts, known.get(anchor.hunk) as Facts, weights);
          if (why) break;
        }
      }
      if (why) {
        placed.set(item.hunk, { ...item, scope: "support", why });
        moved = true;
      }
    }
    if (!moved) break;
  }
  const anchors = [...placed.values()].filter((item) => item.scope === "task" || item.scope === "support").map((item) => item.hunk.file);
  const near = new Set(anchors);
  const folders = new Set(anchors.map(folderOf).filter((folder) => folder.includes("/")));
  for (const item of [...placed.values()]) {
    if (item.scope !== "outside" || isGenerated(item.hunk.file)) continue;
    if (anchors.length === 0 && !isLockfile(item.hunk.file)) placed.set(item.hunk, { ...item, scope: "unclear", why: "nothing in the diff clearly matches the task" });
    else if (near.has(item.hunk.file)) placed.set(item.hunk, { ...item, scope: "unclear", why: "same file as the task, but nothing connects it" });
    else if (folders.has(folderOf(item.hunk.file))) placed.set(item.hunk, { ...item, scope: "unclear", why: "same folder as the task, but nothing connects it" });
  }
}

function folderOf(path: string): string {
  return path.split("/").slice(0, -1).filter((part) => !/^(tests?|specs?|__tests__)$/.test(part)).join("/");
}

function original(word: string, text: string): string {
  const family = sameAs(word);
  return split(text).find((item) => family.some((stem) => item.startsWith(stem))) ?? word;
}

export function list(items: string[]): string {
  const quoted = items.map((item) => `"${item}"`);
  return quoted.length < 2 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
}
