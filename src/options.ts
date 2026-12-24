export interface Options {
  range: string | null;
  task: string | null;
  description: string | null;
  format: "text" | "json" | "markdown";
  strict: boolean;
  semantic: boolean;
  baseUrl: string | null;
  model: string | null;
}

export const HELP = `outofscope [range] --task <task> [--description <text>] [options]

compares a diff with the task it was meant for. It shows changes that don't
belong, risky changes nobody mentioned, and claims in the description that
nothing in the diff backs up.

  [range]              what to compare, such as main...HEAD (default: your
                       uncommitted changes, or the branch if there are none)
  --task <task>        text, a file, or a GitHub issue link. With a pull request
                       link, it uses the issues that pull request closes
  --description <d>    what the author says they did: text, a file, or a GitHub
                       pull request link
  --semantic           ask a model about the parts the rules couldn't settle
  --model <name>       the model to ask (default: claude-opus-5-5)
  --base-url <url>     use any OpenAI-compatible API instead of Claude, with the
                       key in OUTOFSCOPE_API_KEY if it needs one
  --strict             exit with 1 when something looks out of scope, risky or
                       untrue
  --markdown           print markdown, for a pull request or a CI summary
  --json               print everything as JSON
  --help               show this message

examples:
  outofscope --task "Let people sort the list by date"
  outofscope main...HEAD --task task.md --description pr.md --strict
  outofscope main...HEAD --task https://github.com/me/app/issues/12
`;

export function parseArgs(argv: string[]): Options | null {
  if (argv.includes("--help") || argv.includes("-h")) return null;
  const options: Options = { range: null, task: null, description: null, format: "text", strict: false, semantic: false, baseUrl: null, model: null };

  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].startsWith("--") && argv[i].includes("=") ? [argv[i].slice(0, argv[i].indexOf("=")), argv[i].slice(argv[i].indexOf("=") + 1)] : [argv[i], null];
    const value = (): string => {
      const next = inline ?? argv[++i];
      if (next === undefined || (inline === null && next.startsWith("--"))) throw new Error(`${flag} needs a value`);
      return next;
    };
    if (flag === "--task") options.task = value();
    else if (flag === "--description") options.description = value();
    else if (flag === "--model") options.model = value();
    else if (flag === "--base-url") options.baseUrl = value();
    else if (flag === "--semantic") options.semantic = true;
    else if (flag === "--strict") options.strict = true;
    else if (flag === "--json") options.format = "json";
    else if (flag === "--markdown") options.format = "markdown";
    else if (flag.startsWith("-")) throw new Error(`there is no option called ${flag}`);
    else if (options.range) throw new Error(`pass one range, not ${options.range} and ${flag}`);
    else options.range = flag;
  }

  if (!options.task?.trim() && !options.description?.trim()) throw new Error("pass --task with what the change was meant to do, see --help");
  if (options.baseUrl && !options.model) throw new Error("--base-url needs --model too");
  if (options.baseUrl && !URL.canParse(options.baseUrl)) throw new Error(`${options.baseUrl} isn't a web address`);
  return options;
}
