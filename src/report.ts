import { stripVTControlCharacters } from "node:util";
import type { Claim, Hunk, Placed, Report, Risk } from "./types.js";

const MAX_SHOWN = 12;

export const at = (hunk: Hunk): string => (hunk.line ? `${hunk.file}:${hunk.line}` : hunk.file);
const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? "" : "s"}`;
const size = (hunk: Hunk): string => `+${hunk.added.length} -${hunk.removed.length}`;

export interface Sorted {
  outside: Placed[];
  unclear: Placed[];
  inside: Placed[];
  formatting: Placed[];
  risks: Risk[];
  expected: Risk[];
  unbacked: Claim[];
  unseen: Claim[];
  backed: Claim[];
}

export function sort(report: Report): Sorted {
  const scope = (item: Placed): Placed["scope"] => {
    const verdict = report.review?.hunks.find((found) => found.id === item.hunk.id)?.verdict;
    return verdict === "belongs" ? "support" : verdict === "not_needed" ? "outside" : item.scope;
  };
  const status = (claim: Claim, index: number): Claim["status"] => {
    const verdict = report.review?.claims.find((found) => found.index === index)?.verdict;
    return verdict === "true" ? "backed" : verdict === "false" ? "missing" : claim.status;
  };
  const claims = report.claims.map((claim, index) => ({ claim, status: status(claim, index) }));
  const pick = (...wanted: Claim["status"][]): Claim[] => claims.filter((item) => wanted.includes(item.status)).map((item) => item.claim);
  return {
    outside: report.placed.filter((item) => scope(item) === "outside"),
    unclear: report.hasTask ? report.placed.filter((item) => scope(item) === "unclear") : [],
    inside: report.placed.filter((item) => ["task", "support"].includes(scope(item))),
    formatting: report.placed.filter((item) => scope(item) === "formatting"),
    risks: report.risks.filter((risk) => !risk.mentioned),
    expected: report.risks.filter((risk) => risk.mentioned),
    unbacked: [...pick("contradicted"), ...pick("missing"), ...pick("partly")],
    unseen: pick("uncheckable"),
    backed: pick("backed"),
  };
}

export function fails(report: Report): boolean {
  const { outside, risks, unbacked } = sort(report);
  return outside.length > 0 || risks.some((risk) => risk.level === "high") || unbacked.some((claim) => claim.status !== "partly");
}

const fileOf = (place: string): string => place.replace(/:\d+$/, "");

function readFirst(report: Report, sorted: Sorted): string[] {
  const places: string[] = [];
  const add = (place: string): void => {
    if (!places.some((item) => fileOf(item) === fileOf(place))) places.push(place);
  };
  for (const risk of sorted.risks) if (risk.level === "high") add(risk.where);
  for (const item of [...sorted.outside].sort((a, b) => b.hunk.added.length + b.hunk.removed.length - a.hunk.added.length - a.hunk.removed.length)) add(at(item.hunk));
  for (const item of [...sorted.inside].filter((item) => item.scope === "task").sort((a, b) => b.score - a.score)) add(at(item.hunk));
  return places.slice(0, 5);
}

interface Section {
  title: string;
  items: { head: string; body: string[] }[];
}

function sections(report: Report): Section[] {
  const sorted = sort(report);
  const hunk = (item: Placed): { head: string; body: string[] } => {
    const verdict = report.review?.hunks.find((found) => found.id === item.hunk.id);
    return { head: `${at(item.hunk)}  ${size(item.hunk)}`, body: [item.why, ...(verdict ? [`${report.review?.model}: ${verdict.reason}`] : [])] };
  };
  const claim = (item: Claim): { head: string; body: string[] } => {
    const verdict = report.review?.claims.find((found) => found.index === report.claims.indexOf(item));
    const label = item.status === "contradicted" ? "the diff says otherwise: " : "";
    return { head: `"${item.text}"`, body: [label + item.why, ...(verdict ? [`${report.review?.model}: ${verdict.reason}`] : [])] };
  };
  const risk = (item: Risk): { head: string; body: string[] } => ({ head: `[${item.level}] ${item.kind} in ${item.where}`, body: [item.detail] });
  const judged = report.placed.filter((item) => sorted.inside.includes(item) && report.review?.hunks.some((found) => found.id === item.hunk.id));
  const all: Section[] = [
    { title: "Read these first", items: readFirst(report, sorted).map((place) => ({ head: place, body: [] })) },
    { title: "Looks out of scope", items: sorted.outside.map(hunk) },
    { title: "Claims the diff doesn't back up", items: sorted.unbacked.map(claim) },
    { title: report.hasTask ? "Risky changes the task doesn't mention" : "Risky changes", items: sorted.risks.map(risk) },
    { title: "Couldn't tell if this belongs", items: sorted.unclear.map(hunk) },
    { title: `Moved into the task by ${report.review?.model}`, items: judged.map(hunk) },
    { title: "Claims a diff can't settle", items: sorted.unseen.map(claim) },
    { title: "Sensitive, but the task asks for it", items: sorted.expected.map(risk) },
  ];
  const needsLook = sorted.outside.length + sorted.unbacked.length + sorted.risks.length > 0;
  return all.filter((section) => section.items.length > 0 && (needsLook || section.title !== "Read these first"));
}

function summary(report: Report): string {
  const sorted = sort(report);
  const parts: string[] = [];
  if (report.hasTask) {
    parts.push(`${sorted.inside.length} of ${plural(report.placed.length, "hunk")} fit the task`);
    if (sorted.outside.length) parts.push(`${sorted.outside.length} look out of scope`);
    if (sorted.unclear.length) parts.push(`${sorted.unclear.length} unclear`);
    if (sorted.formatting.length) parts.push(`${sorted.formatting.length} only formatting`);
  }
  if (report.claims.length) parts.push(`${sorted.backed.length} of ${plural(report.claims.length, "claim")} backed up`);
  return parts.join(", ");
}

const heading = (report: Report): string => `${plural(report.files, "file")}, +${report.added} -${report.removed}, ${report.compared}`;

export function renderText(report: Report): string {
  const lines = [`outofscope checked ${heading(report)}`, summary(report), ""];
  for (const note of report.notes) lines.push(`note: ${note}`);
  if (report.notes.length) lines.push("");
  const found = sections(report);
  for (const { title, items } of found) {
    lines.push(title);
    for (const { head, body } of items.slice(0, MAX_SHOWN)) lines.push(`  ${head}`, ...body.map((line) => `    ${line}`));
    if (items.length > MAX_SHOWN) lines.push(`  and ${items.length - MAX_SHOWN} more, use --json to see them all`);
    lines.push("");
  }
  if (found.length === 0) lines.push("nothing stands out.", "");
  return stripVTControlCharacters(lines.join("\n")).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trimEnd();
}

const code = (text: string): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  const ticks = "`".repeat(Math.max(0, ...(flat.match(/`+/g) ?? []).map((run) => run.length)) + 1);
  return `${ticks}${flat.startsWith("`") || flat.endsWith("`") ? ` ${flat} ` : flat}${ticks}`;
};
const plain = (text: string): string => text.replace(/\s+/g, " ").replace(/([\\`*_[\]<>|#@])/g, "\\$1");

export function renderMarkdown(report: Report): string {
  const lines = ["### outofscope", "", `${heading(report)}. ${summary(report)}.`, ""];
  for (const note of report.notes) lines.push(`> ${plain(note)}`, "");
  const found = sections(report);
  for (const { title, items } of found) {
    lines.push(`**${title}**`, "");
    for (const { head, body } of items.slice(0, MAX_SHOWN)) lines.push(`- ${code(head)}${body.length ? `<br>${body.map(plain).join("<br>")}` : ""}`);
    if (items.length > MAX_SHOWN) lines.push(`- and ${items.length - MAX_SHOWN} more`);
    lines.push("");
  }
  if (found.length === 0) lines.push("Nothing stands out.", "");
  return lines.join("\n").trimEnd();
}
