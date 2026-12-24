import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

interface GitHubItem {
  title: string;
  body: string | null;
  pull_request?: unknown;
}

export type Fetch = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const LINK = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/(issues|pull)\/(\d+)(?:[/?#].*)?$/;
const CLOSES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+(?:https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/issues\/|([\w.-]+)\/([\w.-]+)#|#)(\d+)/gi;

async function item(owner: string, repo: string, number: string, get: Fetch): Promise<GitHubItem> {
  const headers: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": "outofscope" };
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await get(`https://api.github.com/repos/${owner}/${repo}/issues/${number}`, { headers, signal: AbortSignal.timeout(15_000) });
  if (response.status === 404) throw new Error(`GitHub can't find ${owner}/${repo}#${number}${token ? "" : ", if it's private set GITHUB_TOKEN"}`);
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${owner}/${repo}#${number}${response.status === 403 && !token ? ", setting GITHUB_TOKEN raises the limit" : ""}`);
  return (await response.json()) as GitHubItem;
}

function text(found: GitHubItem): string {
  return `${found.title}\n\n${clean(found.body ?? "")}`.trim();
}

export function clean(body: string): string {
  return body.replace(/<!--[\s\S]*?-->/g, "").replace(/\r\n/g, "\n").trim();
}

async function local(value: string, cwd: string): Promise<string> {
  if (value.length < 1000 && !value.includes("\n")) {
    const path = resolve(cwd, value);
    const info = await stat(path).catch(() => null);
    if (info?.isFile()) return clean(await readFile(path, "utf8"));
    if (/^[\w./~-]+\.(md|txt|markdown)$/.test(value)) throw new Error(`there is no file at ${value}`);
  }
  return clean(value);
}

export async function loadTask(value: string, cwd: string, get: Fetch = fetch): Promise<string> {
  const link = value.trim().match(LINK);
  if (!link) return local(value, cwd);
  const [, owner, repo, , number] = link;
  const found = await item(owner, repo, number, get);
  if (!found.pull_request) return text(found);

  const closes = [...(found.body ?? "").matchAll(CLOSES)];
  if (closes.length === 0) throw new Error(`${owner}/${repo}#${number} is a pull request that doesn't say which issue it closes, so pass the task itself`);
  const issues = await Promise.all(closes.slice(0, 5).map((match) => item(match[1] ?? match[3] ?? owner, match[2] ?? match[4] ?? repo, match[5], get)));
  return issues.map(text).join("\n\n");
}

export async function loadDescription(value: string, cwd: string, get: Fetch = fetch): Promise<string> {
  const link = value.trim().match(LINK);
  return link ? text(await item(link[1], link[2], link[4], get)) : local(value, cwd);
}
