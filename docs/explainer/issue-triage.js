/* Scenes for "From problem report to pull request". Matches skills/orchestrator, skills/debug and skills/file-pr. */
Explainer.start({
  title: 'From a problem report to <em>a pull request</em>',
  lede: 'One small bug stays in one session. Several issues go to the orchestrator, which groups them, has the plan checked, gives each group one helper, verifies the evidence and asks fresh sessions to review and test the fix.',
  svgTitle: 'How Arnstack handles one issue or several',
  svgDesc: 'A line diagram. Three issues arrive. If there is one small bug, a single session finds it, locks it with a failing test, fixes it and proves it, then opens a pull request. If there are several issues, the orchestrator groups them, a fresh plan reviewer checks the plan, one sub-agent fixes each group, the orchestrator verifies each report, a fresh review session and a different fresh test session check the result. The reviewer runs deeper security checks when changes affect payments, rewards or sign-in, or when you ask. A pull request is opened and watched until it is ready for a person to merge.',
  viewBox: [760, 780],
  scenes: [
    ['A problem report arrives', 'Someone finds something broken and writes it down. Each written report is called an issue. Here are three.', 8],
    ['How many issues are there?', 'The answer picks the lightest route that still works. One small bug stays in one session. Several issues go to the orchestrator, which plans and checks but never edits code. More helpers are not always better.', 10],
    ['A lone bug stays in one session', 'One helper does it all, in order: find it, lock it with a test that fails first, fix it, prove it. The steps share the same few lines of code, so splitting them would only add hand-offs. If the proof fails, the session goes back to step 1.', 11],
    ['Several issues: read, sort, group', 'The orchestrator reads each issue and its linked pull requests once. It groups issues that share one cause, so they get one fix and one pull request. If two groups would edit the same files, they wait for each other.', 10],
    ['A fresh pair of eyes checks the plan', 'Before any fixing starts, a separate plan reviewer looks at the task list. It only reports. If it says no, the orchestrator revises the plan first. A single-item job skips this step.', 10],
    ['One helper per group fixes it', 'Each sub-agent gets one task in one mode. For bugs that mode is debug: reproduce, isolate, write the failing test first, then make the smallest fix. The effort setting caps how many run at once: economy 1, balanced 2, thorough 4.', 10],
    ['Prove it, then accept or send back', 'A report is a claim, not proof. The orchestrator compares the evidence with the original condition on the combined change. Three failed checks and the item is reported as rejected. Other work stays open.', 10],
    ['Fresh sessions look again', 'A fresh reviewer reports findings without editing. The reviewer runs deeper security checks when changes affect payments, rewards or sign-in, or when you ask. A different fresh session tests the fix.', 10],
    ['A pull request, ready for you', 'The flow ends at a pull request. Nothing is deployed, and nothing is merged unless you asked. full-stop stops at ready to merge. full-send also gets an outside review and merges. Not built yet: production alerts that become issues, deploy and monitor, and a cheaper model per mode.', 11],
  ],
  chain: [{ t: 'Report' }, { t: 'How many?' }, { t: 'Lone bug', loop: true }, { t: 'Group' }, { t: 'Plan check' }, { t: 'Fix' }, { t: 'Verify' }, { t: 'Fresh checks' }, { t: 'Pull request' }],
  chainUpTo: [1, 2, 3, 4, 5, 6, 7, 8, 9],
  noscript: 'This explainer needs JavaScript to animate. In short: one small bug stays in one session that finds it, tests it, fixes it, proves it and opens a pull request. Several issues go to an orchestrator that groups them, has the plan checked, assigns one sub-agent per group, verifies each report and asks fresh review and test sessions to check the result before a pull request is opened for a person to merge. The reviewer runs deeper security checks when changes affect payments, rewards or sign-in, or when you ask.',
  build(a) {
    const { at, S, INF, L, line, pk, node, st, pop, text, fns } = a;
    const P = {
      i42: 'M130 88C130 150 380 140 380 191', i43: 'M380 88V191', i57: 'M630 88C630 150 380 140 380 191',
      left: 'M350 225H150V304', right: 'M410 225H610V304',
      s1: 'M150 356V395', s2: 'M150 435V465', s3: 'M150 505V535', s4: 'M150 575V605', s5: 'M150 645V674',
      back: 'M130 625H44V415H130',
      led: 'M514 330H406', toRev: 'M354 330H176', revise: 'M170 352C200 385 335 385 366 352',
      ga: 'M610 356C610 390 260 380 260 418', gb: 'M610 356C610 390 500 380 500 418',
      upA: 'M260 442C260 480 380 470 380 494', upB: 'M500 442C500 480 380 470 380 494',
      rv: 'M305 520C230 520 150 540 150 584', tv: 'M455 520C530 520 610 540 610 584',
      r2pr: 'M150 636V674', t2pr: 'M610 636V660H150V674',
      pw: 'M176 700H354', wg: 'M406 700H580',
    };
    const FULL = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    const U3 = S[3];

    /* ---------- scene 0: issues arrive ---------- */
    const issues = [['i42', 130, '#42', 'Export ignores my filter'], ['i43', 380, '#43', 'Wrong on page 2'], ['i57', 630, '#57', 'Two receipt emails']];
    issues.forEach(([id, x, num, title], i) => node(id, x, 70, { shape: 'sq', text: num, T: at(0, .6 + .9 * i), hot: [0, 1], label: title, ly: -30 }));
    issues.forEach(([id], i) => st(id, at(0, 1.6 + .9 * i), at(0, 6.4), 'on'));
    pop('Each written report is an issue', 380, 150, at(0, 4.2), S[1] + 400, '', 'middle');

    /* ---------- scene 1: how many? ---------- */
    node('dec', 380, 225, { shape: 'd', icon: 'funnel', T: at(1, .2), hot: [1], label: 'How many issues?', sub: 'picks the lightest route', ly: 56, U: S[3] });
    line(P.i42, at(1, .2), .8e3, [1]); line(P.i43, at(1, .3), .8e3, [1]); line(P.i57, at(1, .4), .8e3, [1]);
    node('one', 150, 330, { shape: 'p', icon: 'window', ix: -68, text: 'One session', T: at(1, 1.6), U: U3, hot: [1, 2] });
    node('orch', 610, 330, { shape: 'p', icon: 'layers', ix: -68, text: 'Orchestrator', T: at(1, 1.8), hot: [1, 3, 4, 5, 6, 7, 8] });
    line(P.left, at(1, 1.4), .9e3, [1, 2], '', { U: U3 }); line(P.right, at(1, 1.6), .9e3, [1]);
    // First a single small bug, then three issues.
    pk(P.i42, at(1, 1.0), 1.0e3, '', 'card'); st('dec', at(1, 2.0), at(1, 2.8), 'on');
    pk(P.left, at(1, 2.6), 1.2e3, '', 'card'); st('one', at(1, 3.6), at(1, 5.0), 'on');
    pop('One small bug', 166, 282, at(1, 3.0), at(1, 5.2), 'ok', 'start');
    pk(P.i42, at(1, 5.4), 1.0e3, '', 'card'); pk(P.i43, at(1, 5.5), 1.0e3, '', 'card'); pk(P.i57, at(1, 5.6), 1.0e3, '', 'card');
    st('dec', at(1, 6.4), at(1, 7.2), 'on');
    pk(P.right, at(1, 6.8), 1.2e3, '', 'card'); st('orch', at(1, 7.8), at(2, 0), 'on');
    pop('Several issues', 626, 282, at(1, 7.0), S[2], '', 'start');

    /* ---------- scene 2: a lone bug stays in one session ---------- */
    const steps = [['find', 415, 'bug', 'Find it', 'reproduce with debug'], ['lock', 485, 'test', 'Lock it', 'a test that fails first'], ['fix', 555, 'git', 'Fix it', 'the smallest change'], ['prove', 625, 'check', 'Prove it', 'run it again, with verify']];
    steps.forEach(([id, y, ic, lab, sub], i) => node(id, 150, y, { icon: ic, r: 20, T: at(2, .4 + .3 * i), U: U3, hot: [2], label: lab, sub, side: 'r', sx: 34 }));
    node('pr', 150, 700, { icon: 'pr', T: at(2, 1.6), hot: [2, 8], label: 'Pull request', sub: 'file-pr' });
    [P.s1, P.s2, P.s3, P.s4].forEach((d, i) => line(d, at(2, .3 + .3 * i), .5e3, [2], '', { U: U3 }));
    line(P.s5, at(2, 1.6), .5e3, [2, 3, 4, 5, 6, 7, 8]);
    line(P.back, at(2, 5.2), 1.0e3, [2], 'back', { U: U3 });
    let t = at(2, 2.0);
    t = a.chain(t, [{ d: P.s1, dur: .6, node: 'find', hold: .6 }, { d: P.s2, dur: .5, node: 'lock', hold: .6 }, { d: P.s3, dur: .5, node: 'fix', hold: .6 }, { d: P.s4, dur: .5, node: 'prove', hold: .3 }], '', 'card');
    st('prove', t + .2e3, t + 1.6e3, 'warn');
    pop('If the proof fails: back to step 1', 734, 560, t + .2e3, t + 3.2e3, 'warn', 'end');
    pk(P.back, t + .3e3, 1.4e3, 'warn');
    st('find', t + 1.6e3, t + 3.2e3, 'on');
    t = a.chain(t + 3.0e3, [{ d: P.s2, dur: .45, node: 'lock', hold: .3 }, { d: P.s3, dur: .45, node: 'fix', hold: .3 }, { d: P.s4, dur: .45, node: 'prove', st: 'ok', hold: 5 }, { d: P.s5, dur: .5, node: 'pr', hold: 3 }], 'ok', 'card');
    pop('No plan review. No extra helpers', 734, 420, at(2, 2.4), at(2, 5.0), '', 'end');

    /* ---------- scene 3: read, sort, group ---------- */
    node('ga', 260, 430, { shape: 'w', T: at(3, 3.4), hot: [3, 4, 5, 6, 7, 8], label: 'Group A', sub: '#42 + #43', side: 'l', sx: 40 });
    node('gb', 500, 430, { shape: 'w', T: at(3, 4.0), hot: [3, 4, 5, 6, 7, 8], label: 'Group B', sub: '#57', side: 'r', sx: 40 });
    st('orch', at(3, .2), at(3, 3.4), 'on');
    pop('Reads each issue once', 734, 392, at(3, .5), at(3, 3.2), '', 'end');
    pk(P.i42, at(3, 0.3), .9e3, '', 'card'); pk(P.i43, at(3, .4), .9e3, '', 'card'); pk(P.i57, at(3, .5), .9e3, '', 'card');
    pop('#42 and #43 lose the same filter: one cause', 24, 478, at(3, 3.4), at(3, 7.0), 'ok', 'start');
    line(P.ga, at(3, 3.0), .8e3, [3, 5]); line(P.gb, at(3, 3.6), .8e3, [3, 5]);
    pk(P.ga, at(3, 3.6), 1.0e3, '', 'card'); pk(P.gb, at(3, 4.2), 1.0e3, '', 'card');
    pop('#57 is a different cause: separate files', 734, 478, at(3, 4.6), at(3, 7.0), 'ok', 'end');
    pop('Groups that touch the same files wait for each other', 380, 478, at(3, 7.2), at(3, 9.6), '', 'middle');

    /* ---------- scene 4: plan review ---------- */
    node('led', 380, 330, { icon: 'list', T: at(4, .2), hot: [4], label: 'Task list', sub: 'the ledger', ly: -52 });
    node('prev', 150, 330, { icon: 'eye', T: at(4, 1.0), hot: [4], label: 'Plan review', sub: 'fresh session', ly: -52 });
    line(P.led, at(4, .1), .7e3, [4]); line(P.toRev, at(4, .9), .7e3, [4]); line(P.revise, at(4, 5.0), .9e3, [4], 'back');
    pk(P.led, at(4, .6), .9e3, '', 'doc'); st('led', at(4, 1.4), at(4, 3.0), 'on');
    pk(P.toRev, at(4, 2.0), 1.0e3, '', 'card'); st('prev', at(4, 3.0), at(4, 5.2), 'warn');
    pop('Item 2 also edits the export code. Regroup', 380, 478, at(4, 3.2), at(4, 5.8), 'warn', 'middle');
    pk(P.revise, at(4, 5.2), 1.2e3, 'warn'); st('led', at(4, 6.2), at(4, 7.4), 'warn'); st('led', at(4, 7.4), at(4, 8.0), 'on');
    pk(P.toRev, at(4, 7.4), 1.0e3, '', 'card'); st('prev', at(4, 8.4), INF, 'ok'); st('led', at(4, 8.4), at(5, 0), 'ok');
    pop('Plan accepted', 380, 478, at(4, 8.6), S[5], 'ok', 'middle');

    /* ---------- scene 5: one helper per group ---------- */
    pk(P.ga, at(5, .6), 1.0e3, '', 'card'); pk(P.gb, at(5, 1.2), 1.0e3, '', 'card');
    st('ga', at(5, 1.6), INF, 'on'); st('gb', at(5, 2.2), INF, 'on');
    st('orch', at(5, .2), at(5, 1.4), 'on');
    pop('Each helper: debug mode, one task, its own files', 380, 478, at(5, 2.6), at(5, 6.6), '', 'middle');
    pop('Effort caps the helpers at once: 1, 2 or 4', 380, 478, at(5, 6.8), S[6], '', 'middle');
    text('1. reproduce  2. failing test  3. smallest fix', 380, 740, at(5, 3.0), [5], 'cl', 'middle', S[6]);

    /* ---------- scene 6: verify ---------- */
    node('ver', 380, 520, { shape: 'p', pw: 150, icon: 'check', ix: -40, text: 'Verify', tx: 14, T: at(6, .2), hot: [6, 7] });
    line(P.upA, at(6, .2), .7e3, [6, 7], '', { flow: false }); line(P.upB, at(6, .3), .7e3, [6, 7], '', { flow: false });
    pk(P.upA, at(6, 1.0), 1.1e3, '', 'card'); st('ver', at(6, 2.1), at(6, 2.9), 'on'); st('ga', at(6, 2.2), INF, 'ok');
    pk(P.upB, at(6, 1.8), 1.1e3, '', 'card'); st('ver', at(6, 2.9), at(6, 4.0), 'warn');
    pop('B: the old test still fails. Sent back', 734, 580, at(6, 3.0), at(6, 5.8), 'warn', 'end');
    pk(P.upB, at(6, 3.1), 1.1e3, 'warn', 'card', true); st('gb', at(6, 3.4), at(6, 4.6), 'warn'); st('gb', at(6, 4.6), at(6, 6.0), 'on');
    pk(P.upB, at(6, 6.0), 1.1e3, '', 'card'); st('ver', at(6, 7.1), at(6, 8.0), 'on'); st('gb', at(6, 7.2), INF, 'ok'); st('ver', at(6, 8.0), INF, 'ok');
    pop('Three failed checks: rejected', 734, 580, at(6, 8.2), S[7], '', 'end');

    /* ---------- scene 7: fresh sessions ---------- */
    node('rv', 150, 610, { icon: 'eye', T: at(7, .3), hot: [7, 8], label: 'Review', sub: 'fresh session', side: 'l', sx: 40 });
    node('tt', 610, 610, { icon: 'test', T: at(7, .7), hot: [7, 8], label: 'Test', sub: 'new session', side: 'r', sx: 40 });
    line(P.rv, at(7, .3), .8e3, [7, 8]); line(P.tv, at(7, .6), .8e3, [7, 8]);
    pk(P.rv, at(7, 1.2), 1.0e3, '', 'card'); pk(P.tv, at(7, 1.4), 1.0e3, '', 'card');
    st('rv', at(7, 2.4), at(7, 4.8), 'on'); st('tt', at(7, 2.6), at(7, 4.8), 'on');
    st('rv', at(7, 4.8), INF, 'ok'); st('tt', at(7, 4.8), INF, 'ok');
    pop('Review: reports only, edits nothing', 380, 660, at(7, 2.8), at(7, 5.4), '', 'middle');
    pop('Could a retry grant the reward twice?', 380, 660, at(7, 5.8), S[8], '', 'middle');

    /* ---------- scene 8: pull request ---------- */
    node('watch', 380, 700, { icon: 'eye', T: at(8, 2.4), hot: [8], label: 'Watch it', sub: 'checks and comments' });
    node('gate', 610, 700, { icon: 'person', shape: 'd', T: at(8, 4.4), hot: [8], label: 'Ready to merge', sub: 'full-stop: you merge', ly: 56 });
    line(P.r2pr, at(8, 0), .6e3, [2, 3, 4, 5, 6, 7, 8]); line(P.t2pr, at(8, .1), 1.2e3, [8]);
    line(P.pw, at(8, 2.0), .6e3, [8]); line(P.wg, at(8, 4.0), .6e3, [8]);
    pk(P.r2pr, at(8, .5), .8e3, 'ok', 'card'); pk(P.t2pr, at(8, .7), 1.8e3, 'ok', 'card');
    st('pr', at(8, 1.6), at(8, 5.6), 'on');
    pk(P.pw, at(8, 2.6), .9e3, '', 'card'); st('watch', at(8, 3.5), INF, 'ok');
    pk(P.wg, at(8, 4.6), 1.0e3, 'ok', 'card'); st('gate', at(8, 5.6), at(8, 8.0), 'warn'); st('gate', at(8, 8.0), INF, 'ok');
  },
});
