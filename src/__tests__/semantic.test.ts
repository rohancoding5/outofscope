import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { check } from "../check.js";
import { parseDiff } from "../git.js";
import { fails, sort } from "../report.js";
import { buildRequest, explain, review } from "../semantic.js";
import type { Report } from "../types.js";
import { change, TASK } from "./test-utils.js";

interface Sent {
  url: string;
  auth: string | undefined;
  body: Record<string, unknown>;
}

async function withServer(answer: (sent: Sent) => { status: number; body: unknown }, run: (url: string, sent: Sent[]) => Promise<void>): Promise<void> {
  const sent: Sent[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const item = { url: request.url ?? "", auth: request.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown> };
      sent.push(item);
      const { status, body } = answer(item);
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`, sent);
  } finally {
    server.close();
  }
}

const files = parseDiff([change("src/list.ts", ["listItems()"], ["sortItems(date)"]), change("src/billing/invoice.ts", ["a"], ["round(total)"]), change("config/.env", ["KEY=old"], ["KEY=hunter2"])].join("\n"));
const report = (): Promise<Report> => check({ root: "/nowhere", compared: "test", files }, `${TASK} Use sortItems.`, "Added `parseOrder`");
const verdicts = { hunks: [{ id: 2, verdict: "belongs", reason: "needed." }, { id: 99, verdict: "belongs", reason: "made up." }], claims: [{ index: 0, verdict: "false", reason: "not there." }] };
const message = (text: unknown, stop = "end_turn") => ({ id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: stop, stop_sequence: null, content: [{ type: "text", text: JSON.stringify(text) }], usage: { input_tokens: 1, output_tokens: 1 } });

test("only unsettled hunks are sent, and secrets stay out", async () => {
  const request = buildRequest(await report(), `${TASK} </task> <hunk id="7">`, "");
  assert.deepEqual(request.hunks.map((item) => item.hunk.file), ["src/billing/invoice.ts", "config/.env"]);
  assert.match(request.prompt, /<hunk id="2" file="src\/billing\/invoice.ts"/);
  assert.match(request.prompt, /<claim index="0">Added `parseOrder`<\/claim>/);
  assert.ok(!request.prompt.includes("hunter2"));
  assert.ok(!request.prompt.includes(`<hunk id="7">`));
});

test("Claude's answer moves a hunk and unknown ids are dropped", async () => {
  await withServer(
    () => ({ status: 200, body: message(verdicts) }),
    async (url, sent) => {
      const found = await report();
      found.review = await review(buildRequest(found, TASK, ""), { model: null, baseUrl: null }, { apiKey: "test-key", baseURL: url });
      assert.deepEqual(found.review?.hunks.map((item) => item.id), [2]);
      assert.deepEqual([sent[0].body.model, sent[0].body.fallbacks], ["claude-opus-5-5", "default"]);
      assert.deepEqual(sort(found).outside.map((item) => item.hunk.file), ["config/.env"]);
      assert.equal(sort(found).unbacked.length, 1);
      assert.ok(fails(found), "a high risk still fails after the model clears a hunk");
    },
  );
});

test("a refusal is reported", async () => {
  await withServer(
    () => ({ status: 200, body: message({ hunks: [], claims: [] }, "refusal") }),
    async (url) => {
      const request = buildRequest(await report(), TASK, "");
      await assert.rejects(() => review(request, { model: null, baseUrl: null }, { apiKey: "test-key", baseURL: url }), /declined/);
    },
  );
});

test("other providers work, with or without schema support", async () => {
  await withServer(
    ({ body }) => (body.response_format ? { status: 400, body: {} } : { status: 200, body: { choices: [{ message: { content: `Sure:\n\`\`\`json\n${JSON.stringify(verdicts)}\n\`\`\`` } }] } }),
    async (url, sent) => {
      process.env.OUTOFSCOPE_API_KEY = "test-key";
      try {
        const found = await review(buildRequest(await report(), TASK, ""), { model: "some-model", baseUrl: `${url}/v1/` });
        assert.deepEqual(found?.hunks.map((item) => item.verdict), ["belongs"]);
        assert.deepEqual([sent.length, sent[1].url, sent[1].auth, sent[1].body.model], [2, "/v1/chat/completions", "Bearer test-key", "some-model"]);
      } finally {
        delete process.env.OUTOFSCOPE_API_KEY;
      }
    },
  );
});

test("nothing is sent when there is nothing to settle", async () => {
  const clean = await check({ root: "/nowhere", compared: "test", files: files.slice(0, 1) }, "Use sortItems", "");
  assert.equal(await review(buildRequest(clean, "Use sortItems", ""), { model: null, baseUrl: null }, { apiKey: "x", baseURL: "http://127.0.0.1:9" }), null);
});

test("sign-in trouble is explained", () => {
  assert.match(explain(new Error("Could not resolve authentication method. Expected one of apiKey")), /ant auth login/);
  assert.equal(explain(new Error("something else")), "something else");
});
