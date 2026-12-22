// Commands run by .github/workflows/pr-review.yml. Usage: node cli.mjs <command> <context dir>
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as lib from "./lib.mjs";

const [command, dir] = process.argv.slice(2);
const env = process.env;
const skill = new URL("../../plugins/pr-review/skills/pr-review/", import.meta.url);
const template = (name) => readFileSync(new URL(name, skill), "utf8");
const read = (name) => readFileSync(join(dir, name), "utf8");
const readJson = (name) => JSON.parse(read(name));
const write = (name, data) => writeFileSync(join(dir, name), typeof data === "string" ? data : JSON.stringify(data, null, 2));
const output = (values) => {
  for (const [k, v] of Object.entries(values)) appendFileSync(env.GITHUB_OUTPUT, `${k}=${v}\n`);
};

async function github(path, { body, allow = [] } = {}) {
  const res = await fetch(`${env.GITHUB_API_URL ?? "https://api.github.com"}/repos/${env.GITHUB_REPOSITORY}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${env.GH_TOKEN}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
    },
    body: body && JSON.stringify(body),
  });
  if (!res.ok && !allow.includes(res.status)) throw new Error(`GitHub ${res.status} on ${path}: ${await res.text()}`);
  return { status: res.status, data: await res.json() };
}

async function all(path) {
  const items = [];
  for (let page = 1; ; page++) {
    const { data } = await github(`${path}?per_page=100&page=${page}`);
    items.push(...data);
    if (data.length < 100) return items;
  }
}

const commands = {
  async gate() {
    const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
    const eventName = env.GITHUB_EVENT_NAME;
    const isComment = eventName === "issue_comment";
    if (isComment && !event.issue.pull_request) return output({ run: false });
    const number = isComment ? event.issue.number : event.pull_request.number;
    const { data: pr } = await github(`/pulls/${number}`);
    let canWrite = false;
    if (isComment) {
      const { data } = await github(`/collaborators/${encodeURIComponent(event.comment.user.login)}/permission`, { allow: [404] });
      canWrite = ["admin", "write"].includes(data.permission);
    }
    const decision = lib.decide({ eventName, comment: event.comment?.body, pr, repo: env.GITHUB_REPOSITORY, canWrite });
    console.log(`${decision.run ? "Reviewing" : "Skipping"}: ${decision.reason}`);
    if (decision.run) {
      write("pr.md", lib.prText(pr));
      write("prior.json", lib.priorFindings(await all(`/pulls/${number}/comments`), await all(`/pulls/${number}/reviews`)));
      write("meta.json", { number, base: pr.base.sha, head: pr.head.sha });
    }
    output({ run: decision.run, base: pr.base.sha, head: pr.head.sha });
  },

  "brief-prompt"() {
    write("brief-prompt.txt", lib.briefPrompt({ template: template("brief-prompt.md"), base: readJson("meta.json").base, dir, pr: read("pr.md") }));
  },

  "review-prompt"() {
    const brief = read("brief.md");
    if (!brief.trim()) throw new Error("the context brief is empty");
    write("review-prompt.txt", lib.reviewPrompt({ base: readJson("meta.json").base, brief }));
    write("findings-schema.json", lib.FINDINGS_SCHEMA);
  },

  "judge-prompt"() {
    const findings = lib.parseFindings(env.FINDINGS);
    write("findings.json", findings);
    write("verdicts-schema.json", lib.VERDICTS_SCHEMA);
    write("judge-prompt.txt", lib.judgePrompt({ template: template("judge.md"), base: readJson("meta.json").base, dir, findings, prior: readJson("prior.json") }));
    if (!findings.length) write("verdicts.json", { verdicts: [] });
    output({ needed: findings.length > 0 });
  },

  // Claude's --output-format json wraps the schema-checked answer.
  "judge-result"() {
    const result = readJson("judge-output.json");
    if (result.is_error || !result.structured_output) throw new Error(`the judge failed: ${result.result ?? result.subtype}`);
    write("verdicts.json", result.structured_output);
  },

  async post() {
    const { number, head } = readJson("meta.json");
    const input = { findings: readJson("findings.json"), verdicts: readJson("verdicts.json").verdicts, diff: read("diff.patch"), head };
    const review = lib.buildReview(input);
    const path = `/pulls/${number}/reviews`;
    let res = await github(path, { body: review, allow: review.comments.length ? [422] : [] });
    if (res.status === 422) {
      console.log("GitHub rejected an inline position; posting the findings in the review body.");
      res = await github(path, { body: lib.buildReview({ ...input, inline: false }) });
    }
    console.log(`Posted ${res.data.html_url}`);
  },
};

if (!commands[command] || !dir) throw new Error(`usage: cli.mjs <${Object.keys(commands).join("|")}> <context dir>`);
await commands[command]();
