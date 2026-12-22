import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as lib from "./lib.mjs";

const skillFile = (name) => readFileSync(new URL(`../../plugins/pr-review/skills/pr-review/${name}`, import.meta.url), "utf8");
const repo = "acme/app";
const pr = { state: "open", draft: false, user: { type: "User" }, head: { repo: { full_name: repo } } };
const decide = (over) => lib.decide({ eventName: "pull_request", pr, repo, canWrite: false, ...over }).run;

test("ready pull requests are reviewed; drafts, bots, forks and closed ones are not", () => {
  assert.equal(decide(), true);
  assert.equal(decide({ pr: { ...pr, draft: true } }), false);
  assert.equal(decide({ pr: { ...pr, user: { type: "Bot" } } }), false);
  assert.equal(decide({ pr: { ...pr, state: "closed" } }), false);
  assert.equal(decide({ pr: { ...pr, head: { repo: { full_name: "other/app" } } } }), false);
  assert.equal(decide({ pr: { ...pr, head: { repo: null } } }), false);
});

test("a comment starts a review only with the trigger and write access, never on a fork", () => {
  const ask = { eventName: "issue_comment", comment: lib.TRIGGER, canWrite: true };
  assert.equal(decide(ask), true);
  assert.equal(decide({ ...ask, pr: { ...pr, draft: true } }), true);
  assert.equal(decide({ ...ask, canWrite: false }), false);
  assert.equal(decide({ ...ask, comment: "nice work" }), false);
  assert.equal(decide({ ...ask, comment: `> ${lib.TRIGGER}` }), false);
  assert.equal(decide({ ...ask, pr: { ...pr, head: { repo: { full_name: "other/app" } } } }), false);
});

test("hidden comments and CodeRabbit's summary are removed from the PR text", () => {
  const rabbit = "<!-- This is an auto-generated comment: release notes by coderabbit.ai -->\n## Summary\nnoise\n<!-- end of auto-generated comment: release notes by coderabbit.ai -->";
  assert.equal(lib.prText({ title: "T", body: `Goal\n<!-- hidden -->\n${rabbit}` }), "T\n\nGoal");
  assert.equal(lib.prText({ title: "T", body: null }), "T");
});

test("only this reviewer's comments count as earlier findings", () => {
  const body = `${lib.MARKER}\nBroken`;
  const comments = [
    { user: { type: "Bot" }, body, path: "a.ts", line: null, original_line: 4 },
    { user: { type: "User" }, body, path: "b.ts", line: 1 },
    { user: { type: "Bot" }, body: "other bot", path: "c.ts", line: 1 },
  ];
  const reviews = [{ user: { type: "Bot" }, body: `${lib.MARKER}\n\nOff-diff defect\n\n<details>rejected</details>` }];
  assert.deepEqual(lib.priorFindings(comments, reviews), [{ file: "a.ts", line: 4, text: "Broken" }, { text: "Off-diff defect" }]);
});

test("prompts are built from the skill's own files", () => {
  const brief = lib.briefPrompt({ template: skillFile("brief-prompt.md"), base: "abc123", dir: "/ctx", pr: "Title" });
  assert.match(brief, /git diff abc123\.\.\.HEAD/);
  assert.doesNotMatch(brief, /\bBASE\b/);
  const judge = lib.judgePrompt({ template: skillFile("judge.md"), base: "abc123", dir: "/ctx", findings: [], prior: [] });
  assert.match(judge, /Keep a finding only if all five hold/);
});

test("the review prompt matches the one in SKILL.md", () => {
  const paragraphs = lib.reviewPrompt({ base: "<base>", brief: "x" }).split("\n\n").slice(0, 2);
  for (const p of paragraphs) assert.ok(skillFile("SKILL.md").includes(p), `SKILL.md no longer contains: ${p}`);
});

const diff = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -10,3 +10,4 @@ fn
 ten
-old
+eleven
+++ twelve
 thirteen
\\ No newline at end of file
diff --git a/gone.ts b/gone.ts
--- a/gone.ts
+++ /dev/null
@@ -1 +0,0 @@
-x
diff --git a/new.ts b/new.ts
--- /dev/null
+++ b/new.ts
@@ -0,0 +1 @@
+x
`;

test("commentable lines are the new side of each hunk", () => {
  const lines = lib.commentableLines(diff);
  assert.deepEqual([...lines.keys()], ["a.ts", "new.ts"]);
  assert.deepEqual([...lines.get("a.ts")], [10, 11, 12, 13]);
  assert.deepEqual([...lines.get("new.ts")], [1]);
});

const finding = (id, line = 11, file = "a.ts") => ({ id, file, line, title: `t${id}`, scenario: `s${id}` });
const verdict = (id, v, impact = "none") => ({ id, verdict: v, impact, evidence: `e${id}` });
const build = (findings, verdicts, inline) => lib.buildReview({ findings, verdicts, diff, head: "abcdef123", inline });

test("real findings go inline, off-diff ones go in the body, and nothing is dropped", () => {
  const review = build(
    [finding(1), finding(2, 99), finding(3), finding(4), finding(5), finding(6), finding(7)],
    [verdict(1, "real", "low"), verdict(2, "real", "high"), verdict(3, "wrong"), verdict(4, "pre-existing"), verdict(5, "already reported"), verdict(6, "not a defect")],
  );
  assert.equal(review.event, "COMMENT");
  assert.deepEqual(review.comments.map((c) => [c.path, c.line]), [["a.ts", 11]]);
  assert.match(review.body, /2 confirmed defects/);
  for (const id of [2, 3, 4, 5, 6, 7]) assert.match(review.body, new RegExp(`t${id}\\b`));
  assert.match(review.body, /The judge returned no verdict/);
});

test("without inline comments, confirmed findings survive a body that is cut short", () => {
  const findings = [finding(1), { ...finding(2), title: "x".repeat(70_000) }];
  const review = build(findings, [verdict(1, "real", "low"), verdict(2, "wrong")], false);
  assert.deepEqual(review.comments, []);
  assert.match(review.body, /s1/);
  assert.match(review.body, /Cut short/);
  assert.ok(review.body.length < 65_536);
});

test("a clean review says so, and conflicting verdicts are an error", () => {
  assert.match(build([], []).body, /No new confirmed defects/);
  assert.throws(() => build([finding(1)], [verdict(1, "real", "low"), verdict(1, "wrong")]), /two verdicts/);
});

test("model text cannot ping people, embed images or hide text", () => {
  assert.equal(lib.clean("hi @ari `@click`"), "hi @\u200bari `@click`");
  for (const text of ["![x](http://a) <!-- z -->", '<img src="http://a">', "`a\n\n<img>`", "``a` <img>"]) assert.doesNotMatch(lib.clean(text), /!\[|</);
  assert.equal(lib.clean("`a<b>` and ``c`<d>``"), "`a<b>` and ``c`<d>``");
});

test("a malformed review is an error, not a clean result", () => {
  assert.throws(() => lib.parseFindings(""));
  assert.throws(() => lib.parseFindings("{}"), /findings list/);
  assert.equal(lib.parseFindings('{"findings":[{"file":"./a.ts","line":1}]}')[0].file, "a.ts");
});
