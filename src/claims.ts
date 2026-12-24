import { isDocs, isManifest, isTest, list } from "./match.js";
import { dependencyChanges } from "./risk.js";
import type { Claim, ClaimStatus, FileChange } from "./types.js";
import { hasName, names, paths, split, term, topicTerms } from "./words.js";

type Action = "add" | "remove" | "rename" | "change";

const ACTIONS: [Action, RegExp][] = [
  ["rename", /\b(rename[sd]?|renaming|mov(?:e[sd]?|ing))\b/i],
  ["remove", /\b(remov(?:e[sd]?|ing)|delet(?:e[sd]?|ing)|drop(?:s|ped|ping)?|strip(?:s|ped)?|clean(?:s|ed)? up)\b/i],
  ["add", /\b(add(?:s|ed|ing)?|creat(?:e[sd]?|ing)|implement(?:s|ed|ing)?|introduc(?:e[sd]?|ing)|writ(?:es?|ten|ing)|wrote|includ(?:e[sd]?|ing)|support(?:s|ed)?|expos(?:e[sd]?|ing))\b/i],
  ["change", /\b(fix(?:e[sd]|ing)?|updat(?:e[sd]?|ing)|chang(?:e[sd]?|ing)|refactor(?:s|ed|ing)?|replac(?:e[sd]?|ing)|improv(?:e[sd]?|ing)|bump(?:s|ed|ing)?|upgrad(?:e[sd]?|ing)|extract(?:s|ed|ing)?|simplif(?:y|ies|ied)|handl(?:e[sd]?|ing)|convert(?:s|ed|ing)?|switch(?:es|ed)?|split(?:s|ting)?|merg(?:e[sd]?|ing)|document(?:s|ed|ing)?|test(?:s|ed)|cover(?:s|ed)?|validat(?:e[sd]?|ing)|prevent(?:s|ed)?|ensur(?:e[sd]?|ing)|wrap(?:s|ped)?|us(?:es|ed) .+ instead|now \w+)\b/i],
];
const UNSEEN = /\b(all|existing|unit|full|the)?\s*(tests?|suite|ci|build|checks?|lint(?:er|ing)?|type ?check\w*)\b.{0,30}\b(pass(?:es|ed|ing)?|green|succeed\w*|clean)\b|\b(manually|locally) (?:test|verif|check)\w*|\b(?:tested|verified|checked)\b.{0,30}\b(?:manually|locally|browser|staging|production|by hand)\b|\b(\d+(?:\.\d+)?\s*(?:%|x|times))\s*(?:faster|slower|smaller|less|more|quicker)\b|\bfully tested\b/i;
const NOTHING_NEW = /\b(?:no|without(?: any)?|zero)\s+(?:other\s+|new\s+|breaking\s+|functional\s+|api\s+)*(?:changes?|dependenc\w+|deps|modifications?|migrations?)\b/i;
const UNTOUCHED = /\b(?:did(?: not|n't)|does(?: not|n't)|do(?: not|n't)|have(?: not|n't)|has(?: not|n't)|not)\s+(?:touch|chang|modif|alter|affect)\w*\b|\b(?:untouched|unchanged|left alone|left as is)\b/i;
const LEAD = /^(?:(?:feat|fix|docs?|chore|refactor|perf|test|tests|style|build|ci|revert|deps|security)(?:\([^)]*\))?!?:\s*|(?:this|the)\s+(?:pr|pull request|commit|change|patch|branch|update)\s+(?:also\s+)?|(?:it|i|we)(?:'ve|\s+have)?\s+(?:also\s+|now\s+)?|(?:also|additionally|finally|then|and|now|next|instead|in addition|secondly|first|second|lastly)[,:]?\s+)+/i;
const PASSIVE = /\b(?:is|are|was|were|has been|have been|gets?|now)\s+(?:also\s+|now\s+)?(?:added|removed|deleted|renamed|moved|updated|replaced|fixed|created|introduced|refactored|extracted|validated|handled|covered|documented|dropped|bumped|upgraded|supported|included)\b/i;
const TRAILER = /^(?:[A-Z][a-z]+(?:-[A-Za-z]+)+|Fixes|Refs|BREAKING CHANGE|Note|NB):\s/;
const COMMENT = /^\s*(?:\/\/|\/\*|\*|#(?!\s*(?:include|define|if|endif|\[))|"""|'''|--\s|<!--)/;
const VAGUE = new Set(
  `typo typos docs documentation doc comment comments jsdoc docstring docstrings whitespace blank empty lines line extra unused dead redundant duplicate unnecessary small minor tiny big little modern idiomatic idioms cleaner clean cleanup simpler readable readability clarity consistent consistency maintainable maintainability robust robustness performance efficient formatting format style wording grammar spelling link links lint linter linting warning warnings logic approach various several couple few multiple edge case cases scenario scenarios tests test coverage regression repo project codebase obsolete outdated stale latest patched vulnerabilities vulnerability automatic auto rule rules adopt streamline streamlines number numbers entry entries rest example examples left end stray orphaned leftover mistake accidental original proper properly various name names order place part parts`.split(/\s+/).map(term),
);
const TEST_LINE = /\b(?:it|test|describe|scenario)(?:\.\w+)*\s*\(|\bdef test|\bfunc Test|#\[test\]|@(?:Test|pytest\.mark\.parametrize)\b|\b(?:expect|assert\w*|should)\b/;
const TESTS = /\b(?:unit |integration |regression |end.to.end |e2e )*tests?\b|\btest coverage\b|\btest cases?\b/i;
const TEST_CLAIM = /^(?:\w+ly\s+)?(?:add|writ|wrote|creat|updat|includ|extend|expand|improv|introduc|cover)\w*\s+(?:(?!to\b|in\b|for\b|that\b|which\b)[\w`'./-]+\s+){0,4}?(?:tests?|test cases?|test coverage|specs?)\b(?!\s+(?:matrix|runner|env\w*|data|config\w*|setup|command|script|server|utils?|helpers?))|^(?:\w+\s+){0,3}tests?\s+(?:\w+\s+){0,4}(?:added|updated|written)\b/i;
const DOC_CLAIM = /\b(?:updat|add|writ|improv|expand|extend|chang)\w*\s+(?:to\s+)?(?:the\s+|our\s+)?(?:\w+\s+){0,4}?(docs|documentation|readme|changelog)(?:\.md)?\b/i;

interface Evidence {
  files: FileChange[];
  added: string;
  removed: string;
  paths: string;
  words: Set<string>;
  addedWords: Set<string>;
  removedWords: Set<string>;
}

function gather(files: FileChange[]): Evidence {
  const added = files.flatMap((file) => file.hunks.flatMap((hunk) => hunk.added)).join("\n");
  const removed = files.flatMap((file) => file.hunks.flatMap((hunk) => hunk.removed)).join("\n");
  const names = files.flatMap((file) => [file.path, file.oldPath ?? ""]).join("\n");
  const sections = files.flatMap((file) => file.hunks.map((hunk) => hunk.section)).join("\n");
  const set = (text: string): Set<string> => new Set(split(text).map(term));
  return { files, added, removed, paths: names, words: set(`${names}\n${sections}\n${added}\n${removed}`), addedWords: set(`${names}\n${added}`), removedWords: set(`${names}\n${removed}`) };
}

export function sentences(description: string): string[] {
  const text = description
    .replace(/^(?:co-authored|signed-off|reviewed|assisted|change-id|tested)[\w-]*:.*$/gim, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, "")
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  const found: string[] = [];
  let block = "";
  const flush = (): void => {
    if (block.trim()) found.push(...block.trim().split(/(?<=[.!?])\s+(?=[A-Z`"'(])/));
    block = "";
  };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || /^(#{1,6}\s|>|\||[-=*_]{3,}$)/.test(line)) {
      flush();
      continue;
    }
    const bullet = line.match(/^(?:[-*+]|\d+[.)])\s+(?:\[( |x|X)\]\s+)?(.*)$/);
    if (bullet) {
      flush();
      if (bullet[1] === " ") continue;
      block = bullet[2];
    } else block += `${block ? " " : ""}${line}`;
  }
  flush();
  return found.map((item) => item.replace(/\*\*|__/g, "").replace(/\s+/g, " ").trim()).filter((item) => item.length > 5);
}

function actionOf(sentence: string): Action | null {
  const plain = sentence.replace(LEAD, "");
  const opening = plain.split(/\s+/).slice(0, 3).join(" ");
  const passive = plain.match(PASSIVE)?.[0];
  let first: { action: Action; at: number } | null = null;
  for (const [action, pattern] of ACTIONS) {
    const inOpening = opening.search(pattern);
    const at = inOpening !== -1 ? inOpening : passive && pattern.test(passive) ? opening.length : -1;
    if (at !== -1 && (!first || at < first.at)) first = { action, at };
  }
  return first?.action ?? null;
}

function touched(evidence: Evidence, path: string): boolean {
  const plain = path.replace(/\/?\*.*$/, "").toLowerCase();
  return evidence.files.some((file) => [file.path, file.oldPath].map((item) => item?.toLowerCase()).some((item) => item !== undefined && (item === plain || item.endsWith(`/${plain}`) || item.startsWith(`${plain}/`) || item.includes(`/${plain}/`))));
}

function judgeNegative(sentence: string, evidence: Evidence): Claim {
  const claim = (status: ClaimStatus, why: string): Claim => ({ text: sentence, status, why });
  if (/dependenc|\bdeps\b/i.test(sentence)) {
    const fresh = dependencyChanges(evidence.files).filter((item) => item.from === null);
    return fresh.length ? claim("contradicted", `the diff adds ${fresh.map((item) => item.name).join(", ")}`) : claim("backed", "no new dependencies in the diff");
  }
  if (/migrations?/i.test(sentence) && /\b(no|without|zero)\b/i.test(sentence)) {
    const file = evidence.files.find((item) => /(^|\/)migrations?\//.test(item.path));
    return file ? claim("contradicted", `${file.path} is a migration`) : claim("backed", "no migrations in the diff");
  }
  const wrong = paths(sentence).find((path) => touched(evidence, path));
  if (wrong) return claim("contradicted", `${wrong} is in the diff`);
  const name = names(sentence).find((item) => evidence.files.some((file) => file.hunks.some((hunk) => hasName(hunk.section, item))) || definesChanged(evidence, item));
  if (name) return claim("contradicted", `the diff changes ${name}`);
  if (TESTS.test(sentence) && evidence.files.some((file) => isTest(file.path))) return claim("contradicted", "test files are in the diff");
  return paths(sentence).length || names(sentence).length || TESTS.test(sentence) ? claim("backed", "nothing in the diff goes against it") : claim("uncheckable", "a diff alone can't settle this");
}

function definesChanged(evidence: Evidence, name: string): boolean {
  const define = new RegExp(`(?:function\\*?|class|interface|type|def|func|fn|struct|const|let|var)\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
  return define.test(evidence.added) || define.test(evidence.removed);
}

function judge(sentence: string, action: Action, evidence: Evidence): Claim {
  const claim = (status: ClaimStatus, why: string): Claim => ({ text: sentence, status, why });
  const wantedPaths = paths(sentence);
  const wantedNames = names(sentence).filter((name) => !wantedPaths.some((path) => path.includes(name)));

  const aboutTests = TEST_CLAIM.test(sentence.replace(LEAD, ""));
  if (aboutTests && action !== "remove") {
    const grew = evidence.files.filter((file) => isTest(file.path) && file.hunks.some((hunk) => hunk.added.some((line) => line.trim())));
    const inline = /#\[test\]|#\[cfg\(test\)\]|\bdef test_|\bfunc Test[A-Z]/.test(evidence.added) || evidence.files.some((file) => file.hunks.some((hunk) => /\bmod tests\b|\bfn test_/.test(hunk.section) && hunk.added.length > 0));
    if (grew.length === 0 && !inline) return claim("missing", "no test in the diff was added to or changed");
    const checks = (lines: string[]): number => lines.filter((line) => TEST_LINE.test(line)).length;
    const gained = grew.some((file) => file.status === "added" || file.hunks.reduce((sum, hunk) => sum + checks(hunk.added) - checks(hunk.removed), 0) > 0);
    if (action === "add" && !gained && !inline) return claim("missing", `${grew[0].path} changed, but no test or check was added to it`);
    if (wantedNames.length === 0 && wantedPaths.length === 0) return claim("backed", `see ${grew[0]?.path ?? "the tests next to the code"}`);
  }
  const document = /read the docs/i.test(sentence) ? null : sentence.match(DOC_CLAIM);
  if (document && action !== "remove") {
    const wanted = document[1].toLowerCase();
    const strict = wanted === "readme" || wanted === "changelog";
    const file = evidence.files.find((item) => (strict ? new RegExp(wanted === "readme" ? "readme" : "change|history|news", "i").test(item.path) : isDocs(item.path)));
    if (!file && !(strict ? false : evidence.files.some((item) => item.hunks.some((hunk) => hunk.added.some((line) => COMMENT.test(line)))))) return claim("missing", strict ? `no ${wanted} is in the diff` : "no documentation is in the diff");
    if (wantedNames.length === 0 && wantedPaths.length <= 1) return claim("backed", `see ${file?.path ?? "the comments in the code"}`);
  }

  const hits: string[] = [];
  const misses: string[] = [];
  const everything = `${evidence.added}\n${evidence.removed}`.toLowerCase();
  for (const path of wantedPaths) (touched(evidence, path) || everything.includes(path.toLowerCase()) ? hits : misses).push(path);
  const [must, other] = action === "remove" ? [evidence.removed, evidence.added] : [evidence.added, evidence.removed];
  for (const name of wantedNames) {
    if (hasName(must, name) || hasName(evidence.paths, name)) hits.push(name);
    else if (action === "add" && hasName(other, name)) misses.push(name);
    else if (hasName(other, name) || evidence.files.some((file) => file.hunks.some((hunk) => hasName(hunk.section, name) || hunk.lines.some((line) => hasName(line, name))))) hits.push(name);
    else misses.push(name);
  }
  if (hits.length + misses.length > 0) {
    if (misses.length === 0) return claim("backed", `${hits.slice(0, 3).join(", ")} ${hits.length === 1 ? "is" : "are"} in the diff`);
    const gone = `${misses.slice(0, 3).join(", ")} ${misses.length === 1 ? "isn't" : "aren't"} in the ${action === "add" ? "added" : action === "remove" ? "removed" : "changed"} code`;
    return hits.length ? claim("partly", gone) : claim("missing", gone);
  }

  if (action === "change" && /\b(bump|upgrad)/i.test(sentence) && evidence.files.some((file) => isManifest(file.path))) return claim("backed", "a manifest changed");
  const wanted = [...topicTerms(sentence.replace(LEAD, ""))].filter((word) => !VAGUE.has(word) && !/\d.*\d.*\d/.test(word));
  if (wanted.length === 0) return claim("uncheckable", "it doesn't name anything to look for");
  const pool = action === "add" ? evidence.addedWords : action === "remove" ? evidence.removedWords : evidence.words;
  const found = wanted.filter((word) => pool.has(word));
  const lost = split(sentence).filter((word) => wanted.includes(term(word)) && !pool.has(term(word)));
  if (found.length === 0) return claim(wanted.length > 2 ? "missing" : "partly", `nothing in the diff mentions ${list([...new Set(lost)].slice(0, 3))}`);
  if (found.length / wanted.length < 0.34) return claim("partly", `nothing in the diff mentions ${list([...new Set(lost)].slice(0, 3))}`);
  return claim("backed", "the words in it match the diff");
}

export function checkClaims(description: string, files: FileChange[]): Claim[] {
  const evidence = gather(files);
  const claims: Claim[] = [];
  for (const sentence of sentences(description)) {
    if (/^(fix(?:e[sd])?|close[sd]?|resolve[sd]?|refs?|related(?: to)?|see|part of|depends on)\b:?\s+(#|https?:|[\w.-]+\/[\w.-]+#)\S+\.?$/i.test(sentence)) continue;
    if (/\?$/.test(sentence) || TRAILER.test(sentence)) continue;
    if (UNSEEN.test(sentence)) {
      claims.push({ text: sentence, status: "uncheckable", why: "a diff can't show this, so ask for the output" });
      continue;
    }
    const action = actionOf(sentence);
    if (NOTHING_NEW.test(sentence) || (!action && UNTOUCHED.test(sentence))) {
      claims.push(judgeNegative(sentence, evidence));
      continue;
    }
    if (action) claims.push(judge(sentence, action, evidence));
  }
  return claims;
}
