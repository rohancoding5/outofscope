const STOP = new Set(
  `a about above after again all also although always am an and any are as at be because been before being below between both but by can cannot could did do does doing done down during each either else etc even ever every few for from further get gets getting give given go goes going got had has have having he her here hers him his how however i if in into is isn it its itself just keep let lets like look looks lot make makes making many may me might more most much must my need needs never no nor not now of off often on once one only onto or other our out over own per please put rather really same see seem seems she should since so some still such sure take than that the their them then there these they thing things this those though through to too two under until up upon us use used uses using very via want wants was way we well went were what when where whether which while who whom why will with within without won would yes yet you your md js ts py rs https http www com src self args kwargs true false none null undefined assert equal equals`.split(/\s+/),
);

const TASK_VERBS = new Set(
  `add added adding adds fix fixed fixes fixing bug bugs issue issues change changed changes changing update updated updates updating remove removed removes removing create created creates creating implement implemented implements implementing improve improved improves improving support supported supports supporting allow allowed allows allowing ensure ensures handle handled handles handling work works working feature code file files function functions method methods class classes new old correctly properly instead currently existing expected behavior behaviour problem task pr pull request please feat chore refactor closes bump bumped bumps upgrade upgraded upgrades drop dropped drops replace replaced replaces rename renamed renames move moved moves write writes written cover covers covered document documents documented extract extracted simplify simplified convert converted switch switched introduce introduced include includes included expose exposes exposed prevent prevents`.split(/\s+/),
);

const SAME = [
  ["auth", "login", "signin", "authentication", "authorization", "authenticate"],
  ["config", "configuration", "settings", "options"],
  ["db", "database"],
  ["docs", "readme", "documentation", "changelog"],
  ["test", "spec", "testing"],
  ["dependency", "deps", "package"],
  ["ci", "workflow", "pipeline"],
  ["css", "style", "stylesheet"],
  ["delete", "remove"],
  ["param", "parameter", "argument", "arg"],
  ["env", "environment"],
];

export function split(text: string): string[] {
  return (
    text
      .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, "$1 $2")
      .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1 $2")
      .toLowerCase()
      .match(/\p{L}[\p{L}\p{N}]*/gu) ?? []
  );
}

export function stem(word: string): string {
  let short = word;
  for (const ending of ["izations", "ization", "ations", "ation", "ators", "ator", "ating", "ated", "ates", "ate", "ings", "ing", "ies", "ers", "er", "ed", "es", "s", "y", "e"]) {
    if (word.endsWith(ending) && word.length - ending.length >= 3) {
      short = word.slice(0, -ending.length);
      break;
    }
  }
  return short.length > 3 && short.at(-1) === short.at(-2) ? short.slice(0, -1) : short;
}

const ALIAS = new Map<string, string>();
for (const group of SAME) for (const word of group) ALIAS.set(stem(word), stem(group[0]));

export function term(word: string): string {
  const short = stem(word);
  return ALIAS.get(short) ?? short;
}

export function sameAs(short: string): string[] {
  const all = [...ALIAS].filter(([, to]) => to === short).map(([from]) => from);
  return all.length ? all : [short];
}

export function terms(text: string): Set<string> {
  const found = new Set<string>();
  for (const word of split(text)) if (word.length > 1 && !STOP.has(word)) found.add(term(word));
  return found;
}

export function prose(text: string): string {
  return text.replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, " ").replace(/\bhttps?:\/\/\S+/g, " ");
}

export function topicTerms(text: string): Set<string> {
  const found = new Set<string>();
  for (const word of split(prose(text))) if (word.length > 1 && !STOP.has(word) && !TASK_VERBS.has(word)) found.add(term(word));
  return found;
}

const PATH = /(?:[\w@.-]+\/)+[\w@.*-]*[\w*]|\b[\w-]+(?:\.[\w-]+)*\.(?:[cm]?[jt]sx?|py|go|rs|rb|java|kt|swift|php|cs|cpp|cc|c|h|hpp|css|scss|html|vue|svelte|astro|json|ya?ml|toml|md|mdx|sql|sh|prisma|graphql|proto|tf|lock|txt|env)\b/g;

export function paths(text: string): string[] {
  const clean = text.replace(/\bhttps?:\/\/\S+/g, " ");
  return [...new Set((clean.match(PATH) ?? []).map((path) => path.replace(/^\.\//, "").replace(/\/$/, "")))].filter((path) => /[a-z]/i.test(path) && !/^(and|or|he|she|input|output|read|client|true|i)\/\w+$/i.test(path));
}

export function names(text: string): string[] {
  const found = new Set<string>();
  const clean = text.replace(/\bhttps?:\/\/\S+/g, " ");
  for (const [, quoted] of clean.matchAll(/`([^`\n]{2,80})`/g)) {
    const last = quoted.replace(/\(.*$/, "").match(/[\p{L}_$][\p{L}\p{N}_$-]*$/u)?.[0];
    if (last && last.length > 2 && !/\s/.test(quoted.trim().replace(/\(.*$/, "")) && paths(quoted).length === 0) found.add(last);
  }
  for (const [name] of clean.matchAll(/\b(?:[a-z]+(?:[A-Z][a-z0-9]*)+|[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)+|[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+)\b/g)) found.add(name);
  for (const [, name] of clean.matchAll(/\b([A-Za-z_]\w{2,})\(\)/g)) found.add(name);
  for (const [name] of clean.matchAll(/(?<![\w./-])[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]+)+(?![\w/-])/g)) if (name.length > 5 && paths(name).length === 0 && !/^(e\.g|i\.e|www\.)|\.(com|org|io|net|dev)$/i.test(name)) found.add(name);
  return [...found].filter((name) => !/^(GitHub|TypeScript|JavaScript|GitLab|PostgreSQL|MySQL|OpenAI|ChatGPT|NextJS|NodeJS|MacOS|macOS|iPhone|iPad|LinkedIn|YouTube)$/.test(name));
}

export function hasName(text: string, name: string): boolean {
  let at = text.indexOf(name);
  while (at !== -1) {
    const before = text[at - 1] ?? " ";
    const after = text[at + name.length] ?? " ";
    if (!/[\w$]/.test(before) && !/[\w$]/.test(after)) return true;
    at = text.indexOf(name, at + 1);
  }
  return false;
}
