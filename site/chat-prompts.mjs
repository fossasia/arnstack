export const chatSkills = {
  plan: {
    example: 'Use Arnstack plan to turn the attached feature brief into an epic and a set of issues I can review.',
    steps: 'Describe who needs the change and give a before-and-after example. Trace that example through the affected components, saved data and likely failures. Identify existing work to reuse and workflows to protect. Recommend a choice for each significant tradeoff and pause for decisions that change scope. Draft the epic and one self-contained issue per phase in delivery order, with dependencies, acceptance criteria and checks.',
  },
  orchestrator: {
    example: 'Use Arnstack orchestrator to break down the attached project brief and check the work so far against it.',
    steps: 'Map every requirement to an observable outcome and group the work into phases. Give each task an owner role, files in scope, dependencies and a pass condition. Identify tasks that can proceed in parallel without editing the same files. Prepare separate instructions for a fresh plan review, implementation, independent review and testing. Compare the combined result with the original brief, reopen gaps and name the next unblocked task.',
  },
  build: {
    example: 'Use Arnstack build to implement the change in the attached issue as a patch against the supplied files.',
    steps: 'State what should change and what must keep working. Trace the affected path through shared callers and inspect a comparable implementation for patterns to reuse. Draft the smallest patch that meets the requirement, preserving unrelated edits. For a bug, include a deterministic test that fails for the original reason. List changed files and checks for the user-visible result, existing callers and side effects.',
  },
  debug: {
    example: 'Use Arnstack debug to diagnose the failure in the attached log and code and suggest a minimal fix.',
    steps: 'Reduce the failure to the smallest input with a clear expected and actual result. Trace the first wrong value back to its source and compare with a working case. Test one explanation at a time, naming the observation that would rule it out. If the failure cannot be reproduced, identify the missing evidence. For a confirmed cause, propose a minimal fix and checks for the failing case, a working path and any repeated effects on retry.',
  },
  design: {
    example: 'Use Arnstack design to improve the flow in these screenshots for someone using the feature for the first time.',
    steps: 'Walk through the task from the first visible cue to success. Compare the closest existing screen and reuse its controls, layout and patterns where possible. Propose specific labels and show what the user sees while loading, with no data, on error, on retry and on success. Check narrow and wide layouts, keyboard order, visible focus and accessible names. Identify which states still need a rendered check and give steps to reproduce them.',
  },
  test: {
    example: 'Use Arnstack test to turn the attached issue and diff into test cases with inputs and expected results.',
    steps: 'Map the acceptance criteria to cases with setup, actions and observable results. Include a failure, recovery and a previously working caller that shares the changed code. Check how often writes, events or notifications should occur, especially on retry. For regression tests, show why the old version should fail and the fix should pass. Match each supplied result to its revision and distinguish failures from blocked or skipped cases.',
  },
  review: {
    example: 'Use Arnstack review to check the attached diff for regressions. Trace a changed behavior to a caller or test and report findings only.',
    steps: 'Compare the change with its base and goal, checking correctness, data safety, retries and partial failures where relevant. Then trace side effects through existing callers, tests and any shared screens. For a plan, check for missing requirements, dependencies and rollback steps. Rank supported defects by impact with a file and line or plan step, trigger, consequence and minimal fix. Name the paths checked and any gaps, even if no defect is evident.',
  },
  verify: {
    example: 'Use Arnstack verify to check the completion claims in this summary against the attached diff and test output.',
    steps: 'Make a checklist with one row per requirement, the observable check, the revision, the evidence and a verdict of passed, failed or unverified. Read the complete results and exit status where available. For a bug, look for the original failure before the fix and a passing result afterward. Check existing callers and require rendered evidence for visual claims. Flag stale or incomplete results and name the smallest check that would close each gap.',
  },
  'file-pr': {
    example: 'Use Arnstack file-pr to draft a pull request title and description from this issue, diff and test output.',
    steps: 'Check for an existing pull request for this branch and compare the diff with the intended base and goal. Flag unrelated changes, risks to callers and unresolved defects. Draft a concise title in the project style and explain the user problem before the fix. Include relevant issue references, verification results, tests kept and review gaps, including any missing CodeRabbit check. Credit the tools and models known to have made the change.',
  },
  'babysit-pr': {
    example: 'Use Arnstack babysit-pr to triage the attached pull request checks and review threads. What still blocks a merge?',
    steps: 'Match checks and reviews to the latest supplied commit, including older threads that still apply. Separate code failures from flaky checks and verify bot findings against the diff. Suggest fixes or a reasoned reply for each open item. Check required approvals, pending reviews, draft status, conflicts and whether the branch is current. Give a verdict for this snapshot and the next check for the person merging it, without promising background monitoring.',
  },
  'full-stop': {
    example: 'Use Arnstack full-stop to prepare a handoff for me to merge the attached pull request once it is ready.',
    steps: 'Compare the diff with the goal and suggest minimal fixes for missing behavior. Check proof for the latest commit, existing callers, Antigravity review, required checks, approvals and unresolved feedback. Verify that the pull request is open, current, conflict-free, out of draft and outside auto-merge and any merge queue. Report the commit, evidence, risks and outstanding decisions. Stop before merge and leave the final action to the user.',
  },
  'full-send': {
    example: 'Use Arnstack full-send to assess this pull request and its checks. Give me a merge recommendation and the steps still needed.',
    steps: 'Match every change to proof on the latest commit and check for regressions in existing workflows. Require Antigravity review of the current behavior, passing required checks, completed bot reviews, resolved findings and no outstanding human change requests. Check that the branch is current and mergeable. List any blockers and the smallest fix or recheck for each. Describe the normal merge process without bypasses and require a confirmed merge commit before reporting completion.',
  },
  'work-later': {
    example: 'Use Arnstack work-later to prepare a fork-only pull request draft for the attached upstream issue and patch.',
    steps: 'Identify the upstream issue, intended target commit and designated fork. Keep both branches in the fork and propose a separate base at the upstream commit if the fork has diverged. Check the patch against the issue and draft a description that references it without closing keywords. Record both branch names, commit IDs, verification results and checks available only upstream. Leave the fork pull request open and unmerged, with no changes upstream.',
  },
  modernise: {
    example: 'Use Arnstack modernise to compare this older pull request with the recent changes on its target branch.',
    steps: 'Recover the original goal from the discussion, reviews and diff. Look for a newer solution, changed interfaces, moved code or behavior the old patch would restore. Lead with MODERNISE if the design still fits, REWORK if the goal needs a different approach, or CLOSE if the change is obsolete. Cite the decisive evidence. For an update, outline how to preserve recent changes during a rebase or rewrite and which callers to recheck.',
  },
  'agy-loop': {
    example: 'Use Arnstack agy-loop to check the attached Gemini review against the diff and prepare the next review round.',
    steps: 'Match each review to the exact diff and give each finding a stable ID, severity, location and impact. Verify each against the code and affected callers, then propose minimal fixes and checks for confirmed defects. Explain declined suggestions. If behavior changed or material findings remain, draft a read-only Gemini review request for the new diff, allowing up to three rounds by default or five for high-risk work. Missing Antigravity review, stale approval or unresolved defects leave the review incomplete.',
  },
  'leaving-pr-comments': {
    example: 'Use Arnstack leaving-pr-comments to draft a concise reply to the attached review thread using the diff and test results.',
    steps: 'Lead with the conclusion and cite the relevant code, behavior or check. Separate observed facts from judgment and name any action still needed. For a reply on behalf of the user, start with a GitHub NOTE callout containing a robot emoji and a bold line naming the actual model or host and who it represents. Omit the note if the user requests no attribution or no-att. Preview the complete Markdown with the reply outside the note and leave the thread unresolved.',
  },
  'reconcile-epic': {
    example: 'Use Arnstack reconcile-epic to compare this epic with its attached issues and pull requests and draft a progress update.',
    steps: 'Map each child issue to the epic criteria, dependencies and related pull requests. Trace merged changes to the intended branch, flagging work that only reached an intermediate branch or closed without delivery. Review each open diff against its own base and give a verdict of ready, changes needed or waiting. Draft a status table with evidence and the next action per child. Count only verified deliveries and identify the first dependency to unblock.',
  },
  learn: {
    example: 'Use Arnstack learn to check these project notes against the attached files and give me a short list of facts worth keeping.',
    steps: 'Compare each relevant note with current project files and cite the evidence. Separate confirmed conventions, preferences and decisions from stale claims, including commands that are declared but have no recorded result. For a correction, explain the cause and which check would have caught it. Return concise notes the user can save, keeping project facts separate from general preferences. Do not assume they persist across chats.',
  },
  handoff: {
    example: 'Use Arnstack handoff to turn this conversation into a brief I can paste into a fresh chat to continue the work.',
    steps: 'Start with the goal and a one-line status. Summarize decisions, constraints, work completed, checks and open questions that matter for the next session. Reference existing plans, files, issues and revisions instead of copying their contents. Remove personal and sensitive details. End with the first concrete next step and suggested Arnstack skills for the remaining tasks.',
  },
  takeover: {
    example: 'Use Arnstack takeover to pick up the attached unfinished patch and handoff. Show what remains and draft the next change.',
    steps: 'Reconstruct the original goal and later corrections, then compare the handoff with the latest diff, uncommitted work and review threads. Cite the source and revision for each material claim. Separate verified work from assumptions, conflicts and pending checks. Draft the smallest continuation that fits the current code, keeping new changes separate and preserving contributor credit. Explain how to recheck the original problem and related workflows.',
  },
  improve: {
    example: 'Use Arnstack improve to audit the attached project files and rank the most useful improvements. Keep the source unchanged.',
    steps: 'Map the project goals, structure, conventions and available checks. Look for evidence of bugs, missing coverage, performance problems and maintenance risks. Exclude duplicates and deliberate design choices. Rank findings by impact, effort and confidence, citing the relevant code and the risk of each fix. List product ideas and unaudited areas separately, then ask which findings to turn into standalone plans with dependencies and measurable checks.',
  },
  'in-your-own-words': {
    example: 'Use Arnstack in-your-own-words to restate the problem and goal in my brief before we start work.',
    steps: 'Describe the problem in your own words and explain who it affects. State the outcome the user wants and the constraints they gave. Separate any assumptions from explicit goals. Stop there so the user can correct the interpretation before work begins.',
  },
  teach: {
    example: 'Use Arnstack teach to explain the attached codebase to a new contributor. Walk me through one real request from start to finish.',
    steps: 'Start with what the system does, its users, inputs and outputs. Sketch the components, data stores and external services and explain what each owns. Trace one request or event through the code, including an error or retry path, citing files, functions and tests. Show where state changes and where a typical modification would go. End each lesson with a short prediction question and adapt the next explanation to the answer.',
  },
  'teach-coursework': {
    example: 'Use Arnstack teach-coursework to help me understand the attached assignment. Work through a smaller example and then let me try.',
    steps: 'Restate the deliverables and turn the rubric into checks while respecting the course rules. Connect a familiar example to the key concept and define any terms, symbols and units. Work through a small case step by step and check the result another way. Give a practice question, offer a hint first and use the answer to identify missing knowledge. Explain how the learner can verify their own work.',
  },
}
