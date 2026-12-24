# outofscope

Compares a diff with the task it was meant for. It shows changes that don't belong, risky changes nobody mentioned, and claims in the description that nothing in the diff backs up.

```
$ outofscope --task "Let people sort the item list by date" --description pr.md

outofscope checked 6 files, +11 -6, uncommitted changes
3 of 6 hunks fit the task, 3 look out of scope, 1 of 4 claims backed up

Looks out of scope
  src/auth.ts:1  +1 -0
    nothing in it matches the task

Claims the diff doesn't back up
  "No new dependencies"
    the diff says otherwise: the diff adds date-fns
  "Added tests for both orders"
    tests/list.test.ts changed, but no test or check was added to it

Risky changes the task doesn't mention
  [high] skipped test in tests/list.test.ts:2
    a test is now skipped
  [high] failure hidden in .github/workflows/ci.yml:5
    a failing step no longer fails the run
```

That output is shortened. It works on code from any agent or person, and the main checks run on your machine without an AI model.

## Why this exists

You ask an agent for one thing and get back a diff with eleven files in it. Most of it is what you asked for. Somewhere in there it also touched the login code, skipped a test that was in the way, and wrote a summary that says everything is covered.

Reading all of it carefully is slow, so people skim. A [2026 study of agent pull requests](https://arxiv.org/abs/2601.04886) looked at ones where the description didn't match the code. In 45% of those, the description claimed changes that were never made. I wanted something that tells me where to look first.

## Install

You need Node 18 or newer. You can run it without installing anything:

```bash
npx github:rohancoding5/outofscope --task "Let people sort the item list by date"
```

To get the `outofscope` command everywhere, clone it and link it:

```bash
git clone https://github.com/rohancoding5/outofscope.git
cd outofscope
npm install
npm link
```

## Usage

Check what an agent just did, before you commit it:

```bash
outofscope --task "Let people sort the item list by date"
```

Check a branch against a GitHub issue:

```bash
outofscope main...HEAD --task https://github.com/me/app/issues/12
```

Check a pull request's description too. With a pull request link as the task, it uses the issues that pull request closes:

```bash
outofscope main...HEAD --task https://github.com/me/app/pull/34 --description https://github.com/me/app/pull/34
```

Set `GITHUB_TOKEN` for private repos.

## Options

```
[range]              what to compare, such as main...HEAD (default: your
                     uncommitted changes, or the branch if there are none)
--task <task>        text, a file, or a GitHub issue link
--description <d>    text, a file, or a GitHub pull request link
--semantic           ask a model about the parts the rules couldn't settle
--model <name>       the model to ask (default: claude-opus-5-5)
--base-url <url>     use any OpenAI-compatible API instead of Claude
--strict             exit with 1 when something looks out of scope, risky or untrue
--markdown           print markdown
--json               print everything as JSON
```

## What it checks

**Scope.** Each changed part is compared with the files, names and words in the task. Words that are rare in your repo count for more. Changes that support a matching part, such as a new helper, its test or the dependency it imports, are kept with it.

**Risk.** CI, login and permission code, migrations, deploy files, lockfiles, new dependencies, instructions for AI agents, skipped tests, removed assertions, silenced warnings and safety checks that were switched off. If the task mentions the area, it moves to a separate list.

**Claims.** Statements like "added X", "removed Y" or "no new dependencies" are looked up in the diff. Things a diff can't show, like "all tests pass", are listed so you can ask for proof.

## Asking a model

`--semantic` sends the unsettled parts to a model along with the task, the description and some of the other changes for context. Its verdict is shown next to the rule's own reason, and it can't clear a risk warning. The contents of files that usually hold secrets, like `.env`, are left out.

It uses Claude by default:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
outofscope --task task.md --semantic
```

Any OpenAI-compatible API works too, including a local one. If it needs a key, put it in `OUTOFSCOPE_API_KEY`.

```bash
outofscope --task task.md --semantic --base-url http://localhost:11434/v1 --model <name>
```

Use a strong model for this. When I tried a 3B model on my laptop, it cleared a CI change that hid failing tests. The risk warning still showed, but its scope verdicts weren't worth much.

## In GitHub Actions

This writes the report to the run's summary page:

```yaml
name: outofscope
on: pull_request
permissions:
  contents: read
  issues: read
  pull-requests: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npx -y github:rohancoding5/outofscope "origin/$BASE...HEAD" --task "$PR" --description "$PR" --markdown >> "$GITHUB_STEP_SUMMARY"
        env:
          BASE: ${{ github.base_ref }}
          PR: ${{ github.event.pull_request.html_url }}
          GITHUB_TOKEN: ${{ github.token }}
```

The pull request has to say which issue it closes. Add `--strict` if you want it to fail the check.

## How well it works

I tested it on 202 bug fixes from ten open source Python projects, taken from [SWE-bench Lite](https://huggingface.co/datasets/princeton-nlp/SWE-bench_Lite). The issue was the task and the fix was the diff. Then I mixed an unrelated fix from the same project into each one.

| | All ten projects | Five I didn't tune it on |
|---|---|---|
| Clean diffs with something wrongly called out of scope | 8 of 202 | 1 of 46 |
| Unrelated parts called out of scope | 56% | 31% |
| Unrelated parts marked unclear | 36% | 59% |
| Unrelated parts that slipped through | 8% | 10% |

It is careful on purpose. When it isn't sure, it says so instead of accusing.

## Known limitations

- The rules match words and names. They don't understand code, so an unrelated change that uses the same vocabulary can slip through.
- Short tasks give it little to work with. "Fix the bug" won't get you a useful answer.
- A claim counts as backed up when the names and words in it are in the diff. That doesn't mean the code is correct.
- An unrelated edit in the same file or folder as the task is marked unclear, not out of scope.
- It reads English best.

## Development

```bash
npm install
npm test
```

## License

MIT
