import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { TRIGGER } from "./lib.mjs";

const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const pr = { number: 7, title: "T", body: "B", state: "open", draft: false, user: { type: "User" }, base: { sha: "base1" }, head: { sha: "head1", repo: { full_name: "acme/app" } } };

/** Run a command against a fake GitHub. `routes` maps "METHOD /path" to [status, body] or a function of the request body. */
async function run(command, { routes = {}, files = {}, env = {} }) {
  const dir = mkdtempSync(join(tmpdir(), "pr-review-"));
  for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), typeof data === "string" ? data : JSON.stringify(data));
  writeFileSync(join(dir, "out"), "");
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const route = routes[`${req.method} ${req.url.replace("/repos/acme/app", "").split("?")[0]}`] ?? [500, { message: "unexpected request" }];
    const [status, body] = typeof route === "function" ? route(JSON.parse(text)) : route;
    res.writeHead(status).end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await promisify(execFile)(process.execPath, [cli, command, dir], {
      env: { ...process.env, GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`, GITHUB_REPOSITORY: "acme/app", GH_TOKEN: "t", GITHUB_OUTPUT: join(dir, "out"), GITHUB_EVENT_PATH: join(dir, "event.json"), ...env },
    });
  } finally {
    server.close();
  }
  return { read: (name) => readFileSync(join(dir, name), "utf8") };
}

const reads = { "GET /pulls/7": [200, pr], "GET /pulls/7/comments": [200, []], "GET /pulls/7/reviews": [200, []] };

test("gate starts a review for a ready pull request and saves its context", async () => {
  const { read } = await run("gate", { routes: reads, files: { "event.json": { pull_request: { number: 7 } } }, env: { GITHUB_EVENT_NAME: "pull_request" } });
  assert.equal(read("out"), "run=true\nbase=base1\nhead=head1\n");
  assert.deepEqual(JSON.parse(read("meta.json")), { number: 7, base: "base1", head: "head1" });
});

test("gate turns away a commenter without write access", async () => {
  const event = { issue: { number: 7, pull_request: {} }, comment: { body: TRIGGER, user: { login: "sam" } } };
  for (const [permission, expected] of [["read", "run=false"], ["write", "run=true"]]) {
    const { read } = await run("gate", {
      routes: { ...reads, "GET /collaborators/sam/permission": [200, { permission }] },
      files: { "event.json": event },
      env: { GITHUB_EVENT_NAME: "issue_comment" },
    });
    assert.match(read("out"), new RegExp(expected));
  }
});

const judged = {
  "meta.json": { number: 7, head: "head1" },
  "findings.json": [{ id: 1, file: "a.ts", line: 1, title: "Broken", scenario: "s" }],
  "verdicts.json": { verdicts: [{ id: 1, verdict: "real", impact: "high", evidence: "a.ts:1" }] },
  "diff.patch": "--- /dev/null\n+++ b/a.ts\n@@ -0,0 +1 @@\n+x\n",
};

test("post falls back to the review body when GitHub rejects an inline line", async () => {
  const sent = [];
  await run("post", {
    files: judged,
    routes: { "POST /pulls/7/reviews": (body) => (sent.push(body), body.comments.length ? [422, { message: "line" }] : [200, { html_url: "u" }]) },
  });
  assert.equal(sent.length, 2);
  assert.equal(sent[0].comments[0].path, "a.ts");
  assert.match(sent[1].body, /Broken/);
});

test("failures exit with an error instead of looking like a clean review", async () => {
  await assert.rejects(run("post", { files: judged, routes: { "POST /pulls/7/reviews": [403, { message: "no" }] } }), /GitHub 403/);
  await assert.rejects(run("review-prompt", { files: { ...judged, "brief.md": " " } }), /brief is empty/);
  await assert.rejects(run("judge-result", { files: { "judge-output.json": { is_error: true, result: "bad login" } } }), /bad login/);
  await assert.rejects(run("judge-prompt", { files: { ...judged, "prior.json": [] }, env: { FINDINGS: "" } }));
});
