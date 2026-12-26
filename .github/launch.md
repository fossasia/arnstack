# Arnstack first review trial

Ask developers to check one claim from a review against their own code. Use the drafts below only after the guide and feedback form are live. Choose channels that welcome project posts and have a maintainer available to answer questions.

## GitHub About

**Description** — 28 skills for coding agents. Review a commit, debug a regression or coordinate a feature across sessions in Codex, Claude Code, T3 Code and Antigravity.

Keep the current website and topics. Consider adding `code-review`, `debugging` and `t3-code` to help people find individual workflows.

## Day 1 · FOSSASIA community chat

> Have a recent commit you know well? We’re testing Arnstack’s review skill with FOSSASIA contributors. It asks your coding agent to follow a change into a caller or test. Open the line it cites. Would the check it suggests actually catch a regression?
>
> Try one project skill with Node.js 22.20+, npm and Git. The [command and prompt](https://fossasia.github.io/arnstack/#try) work without opening a PR. Use a repo your provider can access. Reply with one thing that worked or where you got stuck. Please leave out private code and logs.

## Day 3 · Show HN

**Title** — Show HN: Arnstack – 28 portable skills for coding agents

**URL** — https://github.com/fossasia/arnstack

**First comment**

> We built Arnstack to carry our review and debugging habits between projects and agents. The review skill is a Markdown procedure you can inspect at https://github.com/fossasia/arnstack/blob/main/skills/review/SKILL.md
>
> Here’s a small experiment. Pick a commit where you already know what could break. Ask your agent to review it as usual. Then in a fresh session with the same model, run the project review from https://fossasia.github.io/arnstack/#try
>
> Did either review find a caller the other missed? Which claims held up when you checked them? I’m interested in false positives too. Please keep private details out of replies.

## Day 5 · Bluesky

> Does your coding agent check who calls the code you changed? We built Arnstack’s review skill to trace one change to a caller or test. Try it on your last commit and check the line it cites. What did it miss?
>
> https://fossasia.github.io/arnstack/#try

## Follow up and measure

- Before posting, open the trial link on mobile, copy both blocks and verify that the feedback link opens the form. Record the release, date and baseline. Hold later posts if the install or skill fails.
- Within 48 hours of each post, answer replies in the same thread. For a blocker ask for the agent, version and failed step. Reproduce in a disposable repo, link the fix and invite a retry. Ask permission before quoting anyone.
- On days 7 and 14, count voluntary reports by furthest step reached, including installation failures. Count repeat use only when explicitly reported. Deduplicate replies about the same trial. Keep aggregate counts only, without telemetry, tracking links or lists of users.
- Aim for five reports with a checked result in two weeks. If two people hit the same blocker, address it before expanding outreach. If responses are sparse, ask the original thread which step was unclear. Share a short summary there with verified examples and unresolved misses.

| Date / channel | Reports | Blocked | Report received only | Checked once | Used again | Common friction / fix |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Day 7 | | | | | | |
| Day 14 | | | | | | |

Use [first run issues](https://github.com/fossasia/arnstack/issues?q=is%3Aissue%20%22%5BFirst%20run%5D%22%20in%3Atitle) and direct replies for outcomes. Stars, forks and npm downloads describe reach. They cannot establish how many people tried a skill or which post helped.

Reference snapshot on 25 December 2026 — 1,495 stars, 19 forks and 798 npm downloads for 17–23 December. Refresh before launch and compare equal seven-day windows. Run with Node.js 22.20+ and replace the inclusive dates for each window.

```sh
node --input-type=module - 2026-12-17 2026-12-23 <<'JS'
const [start, end] = process.argv.slice(2)
async function read(url) {
  const res = await fetch(url)
  if (!res.ok) throw Error(res.status + ' ' + url)
  return res.json()
}
const repo = await read('https://api.github.com/repos/fossasia/arnstack')
const npm = await read('https://api.npmjs.org/downloads/point/' + start + ':' + end + '/arnstack')
console.log({ asOf: new Date().toISOString(), stars: repo.stargazers_count,
  forks: repo.forks_count, start: npm.start, end: npm.end, downloads: npm.downloads })
JS
```
