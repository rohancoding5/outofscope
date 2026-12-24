import { isDocs, isGenerated, isLockfile, isManifest, isTest } from "./match.js";
import type { FileChange, Hunk, Risk } from "./types.js";
import { paths, terms, topicTerms } from "./words.js";

interface FileRule {
  kind: string;
  level: Risk["level"];
  path: RegExp;
  detail: string;
  words: string[];
}

const FILE_RULES: FileRule[] = [
  { kind: "ci", level: "high", path: /(^|\/)\.github\/(workflows|actions)\/|(^|\/)(\.gitlab-ci\.yml|Jenkinsfile|azure-pipelines\.yml|\.travis\.yml|bitbucket-pipelines\.yml)$|(^|\/)\.(circleci|buildkite)\//, detail: "changes what runs in CI", words: ["ci", "workflow", "action", "pipeline", "github"] },
  { kind: "agent rules", level: "high", path: /(^|\/)(CLAUDE|AGENTS|GEMINI)(\.local)?\.md$|(^|\/)(\.claude|\.cursor|\.codex|\.gemini|\.windsurf|\.agents)\/|(^|\/)(\.cursorrules|\.windsurfrules|\.mcp\.json)$|(^|\/)\.github\/copilot-instructions\.md$/, detail: "changes what AI agents are told or allowed to do in this repo", words: ["agent", "claude", "cursor", "codex", "gemini", "copilot", "mcp", "skill", "prompt"] },
  { kind: "secrets", level: "high", path: /(^|\/)\.env(\.(?!example|sample|template)[\w.]+)?$|\.(pem|key|p12|pfx|keystore)$|(^|\/)(id_rsa|id_ed25519|credentials\.json|\.npmrc|\.pypirc|\.netrc)$/, detail: "a file like this often holds secrets", words: ["env", "secret", "credential", "key", "certificate"] },
  { kind: "migration", level: "high", path: /(^|\/)(migrations?|migrate|alembic\/versions)\/.+\.(sql|py|rb|js|ts|php|go)$|(^|\/)schema\.(prisma|sql|rb)$/, detail: "changes the database structure", words: ["migration", "schema", "database", "column", "table", "db"] },
  { kind: "access", level: "high", path: /(^|[/_.-])(auth|oauth2?|login|sessions?|permissions?|rbac|acl|csrf|cors|jwt|crypto|encryption|passwords?|sso|saml|security)([/_.-]|$)/i, detail: "code that decides who can get in or what they can see", words: ["auth", "session", "permission", "security", "csrf", "cors", "jwt", "token", "password", "access", "role", "crypto"] },
  { kind: "deploy", level: "medium", path: /(^|\/)(Dockerfile[\w.-]*|docker-compose[\w.-]*\.ya?ml|compose\.ya?ml|Procfile|fly\.toml|vercel\.json|netlify\.toml|wrangler\.(toml|jsonc?)|serverless\.ya?ml|Chart\.yaml)$|\.tf(vars)?$|(^|\/)(k8s|kubernetes|helm|terraform|deploy)\//, detail: "changes how this gets built or deployed", words: ["docker", "deploy", "container", "terraform", "kubernetes", "infra", "hosting"] },
  { kind: "tooling", level: "medium", path: /(^|\/)(tsconfig[\w.-]*\.json|\.?eslint[\w.-]*|\.prettierrc[\w.]*|biome\.jsonc?|ruff\.toml|\.flake8|mypy\.ini|tox\.ini|pytest\.ini|jest\.config\.\w+|vitest\.config\.\w+|\.pre-commit-config\.yaml|\.golangci\.ya?ml|rustfmt\.toml|clippy\.toml|\.editorconfig|\.gitignore|\.gitattributes)$/, detail: "changes the rules the code is checked against", words: ["lint", "eslint", "prettier", "tsconfig", "typescript", "config", "format", "gitignore", "ruff", "mypy", "strict"] },
];

interface LineRule {
  kind: string;
  level: Risk["level"];
  line: RegExp;
  detail: string;
  files?: RegExp;
  words: string[];
}

const LINE_RULES: LineRule[] = [
  { kind: "skipped test", level: "high", line: /\b(?:it|test|describe|suite|context)\.(?:skip|todo|failing|fixme)\b|(?:^|\s)x(?:it|describe|test)\s*\(|@(?:pytest\.mark\.(?:skip|xfail)|unittest\.(?:skip|expectedFailure)|Disabled|Ignore)\b|\bpytest\.skip\(|\bt\.Skip(?:f|Now)?\(|#\[ignore/, detail: "a test is now skipped", words: ["skip", "flaky", "disable", "quarantine"] },
  { kind: "focused test", level: "high", line: /\b(?:it|test|describe|suite|context)\.only\s*\(|(?:^|\s)f(?:it|describe)\s*\(/, detail: "only this test will run, so the rest are silently left out", words: [] },
  { kind: "check turned off", level: "medium", line: /eslint-disable|biome-ignore|@ts-(?:ignore|nocheck)|#\s*type:\s*ignore|#\s*noqa|#\s*pylint:\s*disable|\/\/\s*nolint|#\[allow\(|@SuppressWarnings|rubocop:disable/, detail: "a warning was silenced instead of fixed", words: ["lint", "eslint", "ignore", "suppress", "noqa", "warning"] },
  { kind: "safety turned off", level: "high", line: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED|\bverify\s*=\s*False\b|InsecureSkipVerify\s*:\s*true|--no-verify\b|dangerouslySetInnerHTML|--dangerously-skip-permissions|\bcsrf_exempt\b/, detail: "a safety check is turned off or bypassed", words: ["certificate", "tls", "ssl", "csrf", "verify"] },
  { kind: "failure hidden", level: "high", line: /continue-on-error\s*:\s*true|\|\|\s*true\s*$|allow_failure\s*:\s*true|\bset \+e\b/, files: /\.(ya?ml|sh|bash|json)$|(^|\/)(Makefile|Jenkinsfile|Dockerfile)/, detail: "a failing step no longer fails the run", words: [] },
];

const ASSERT = /\b(?:expect|assert\w*|should)\b\s*[.(]|^\s*assert\s|\bt\.(?:Error|Fatal)f?\(|\brequire\.\w+\(t\b/;

const place = (hunk: Hunk, offset = 0): string => (hunk.line ? `${hunk.file}:${hunk.line + offset}` : hunk.file);

function addedLines(hunk: Hunk): { text: string; offset: number }[] {
  const found: { text: string; offset: number }[] = [];
  let offset = 0;
  for (const line of hunk.lines) {
    if (line.startsWith("-") || line.startsWith("\\")) continue;
    if (line.startsWith("+")) found.push({ text: line.slice(1), offset });
    offset++;
  }
  return found;
}

const NOT_PACKAGES = new Set(["name", "version", "description", "main", "module", "types", "typings", "type", "license", "author", "homepage", "private", "node", "npm", "pnpm", "yarn", "bun", "python", "edition", "rust-version", "requires-python", "packageManager", "url", "directory"]);

export interface DependencyChange {
  name: string;
  from: string | null;
  to: string | null;
  where: string;
}

function entries(lines: string[], file: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const line of lines) {
    const match = file.endsWith(".json")
      ? line.match(/^\s*"(@?[\w./-]+)"\s*:\s*"((?:[\^~<>=*v\d]|npm:|workspace:|file:|git|https?:|latest|catalog:)[^"]*)"/)
      : file.endsWith("go.mod")
        ? line.match(/^\s*(?:require\s+)?([\w.-]+\.[\w./-]+)\s+(v[\w.+-]+)/)
        : /requirements[\w.-]*\.txt$/.test(file)
          ? line.match(/^\s*([A-Za-z][\w.-]*)(?:\[[^\]]*\])?\s*((?:[=<>~!]=?.*)?)$/)
          : (line.match(/^\s*["']([A-Za-z][\w.-]*)(?:\[[^\]]*\])?\s*([=<>~!]=?[^"']*)["']/) ?? line.match(/^\s*([A-Za-z][\w-]*)\s*=\s*(?:\{.*?version\s*=\s*)?["']([\^~<>=*\d][^"']*)["']/));
    if (match && !NOT_PACKAGES.has(match[1])) found.set(match[1], match[2].trim() || "any");
  }
  return found;
}

export function dependencyChanges(files: FileChange[]): DependencyChange[] {
  const changes: DependencyChange[] = [];
  for (const file of files) {
    if (!isManifest(file.path)) continue;
    const before = entries(file.hunks.flatMap((hunk) => hunk.removed), file.path);
    const after = entries(file.hunks.flatMap((hunk) => hunk.added), file.path);
    for (const name of new Set([...before.keys(), ...after.keys()])) {
      const from = before.get(name) ?? null;
      const to = after.get(name) ?? null;
      if (from === to) continue;
      const hunk = file.hunks.find((item) => [...item.added, ...item.removed].some((line) => line.includes(name))) ?? file.hunks[0];
      changes.push({ name, from, to, where: place(hunk) });
    }
  }
  return changes;
}

export function findRisks(files: FileChange[], task: string): Risk[] {
  const risks: Risk[] = [];
  const wanted = topicTerms(task);
  const spoken = terms(task);
  const named = paths(task);
  const isMentioned = (path: string, words: string[]): boolean => named.some((item) => path === item || path.endsWith(`/${item}`)) || words.some((word) => [...terms(word)].some((item) => wanted.has(item) || spoken.has(item)));
  const add = (level: Risk["level"], kind: string, where: string, detail: string, mentioned = false): void => void risks.push({ level, kind, where, detail, mentioned });

  for (const file of files) {
    if (isGenerated(file.path)) {
      add("medium", "generated", file.path, "generated or vendored code, so check where it came from", isMentioned(file.path, []));
      continue;
    }
    if (isLockfile(file.path)) {
      if (!files.some((other) => isManifest(other.path))) add("high", "lockfile", file.path, "the lockfile changed but no manifest did", isMentioned(file.path, ["lockfile", "dependency", "upgrade", "bump"]));
      continue;
    }
    const test = isTest(file.path);
    if (!test && !isDocs(file.path)) {
      const rule = FILE_RULES.find((item) => item.path.test(file.path));
      if (rule) add(rule.level, rule.kind, place(file.hunks[0]), rule.detail, isMentioned(file.path, rule.words));
    } else {
      const rule = FILE_RULES.find((item) => item.kind === "agent rules" && item.path.test(file.path));
      if (rule) add(rule.level, rule.kind, place(file.hunks[0]), rule.detail, isMentioned(file.path, rule.words));
    }
    if (isDocs(file.path)) continue;

    if (test && file.status === "deleted") add("high", "deleted test", file.path, "a whole test file is gone", isMentioned(file.path, []));
    else if (test) {
      const before = file.hunks.flatMap((hunk) => hunk.removed).filter((line) => ASSERT.test(line)).length;
      const after = file.hunks.flatMap((hunk) => hunk.added).filter((line) => ASSERT.test(line)).length;
      if (before > after) add("high", "fewer checks", place(file.hunks[0]), `${before - after} fewer assertion${before - after === 1 ? "" : "s"} than before`, isMentioned(file.path, []));
    }
    for (const rule of LINE_RULES) {
      if (rule.files && !rule.files.test(file.path)) continue;
      if (/test$/.test(rule.kind) && !test) continue;
      const spots = file.hunks.flatMap((hunk) => {
        const old = hunk.removed.filter((line) => rule.line.test(line)).length;
        return addedLines(hunk).filter(({ text }) => rule.line.test(text)).slice(old).map(({ offset }) => place(hunk, offset));
      });
      if (spots.length) add(rule.level, rule.kind, spots[0], spots.length > 1 ? `${rule.detail}, and ${spots.length - 1} more like it in this file` : rule.detail, isMentioned(file.path, rule.words));
    }
  }

  for (const { name, from, to, where } of dependencyChanges(files)) {
    const mentioned = task.toLowerCase().includes(name.toLowerCase());
    if (from === null) add("high", "new dependency", where, `adds ${name} ${to}`, mentioned);
    else if (to === null) add("medium", "removed dependency", where, `removes ${name}`, mentioned);
    else add("medium", "dependency version", where, `moves ${name} from ${from} to ${to}`, mentioned);
  }

  const rank = (risk: Risk): number => (risk.mentioned ? 2 : 0) + (risk.level === "high" ? 0 : 1);
  return risks.sort((a, b) => rank(a) - rank(b));
}
