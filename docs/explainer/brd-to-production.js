/* Scenes for "From a requirements document to a pull request". Every claim here matches skills/orchestrator
 * (see docs/explainer/approach.md). Dashed orange marks something planned and not built yet. */
Explainer.start({
  title: 'From a requirements document to <em>a pull request</em>',
  lede: 'Arnstack reads a business requirements document, splits a big one into phases, hands each task to a helper with one job, checks the evidence, and delivers each phase as its own pull request.',
  svgTitle: 'How Arnstack takes a requirements document to a pull request',
  svgDesc: 'A line diagram. A requirements document goes to the orchestrator, which picks the lightest path, writes a task list and splits it into phases. A fresh plan reviewer checks the plan. Sub-agents build the current phase, two at a time, and the orchestrator verifies each report. The pieces are integrated, then a fresh review session and a different fresh test session check the result. The reviewer runs deeper security checks when changes affect payments, rewards or sign-in, or when you ask. The phase becomes a pull request that is watched until it is ready, a person merges it, the phase is recorded as shipped and the next phase starts. Deploying, monitoring and cheaper models are planned and not built yet.',
  viewBox: [760, 740],
  scenes: [
    ['You hand over the requirements', 'A BRD (business requirements document) says what to build. Arnstack reads it once and treats it as a list of requirements, never as permission to do risky things. The orchestrator plans, assigns and checks. It never edits code.', 8],
    ['Pick the lightest path that works', 'A small job stays in one ordinary session. A team lead appears only when one area has several related tasks. Independent areas get one sub-agent each. More helpers are not always better.', 9],
    ['Plan it, in phases', 'The orchestrator writes a task list (the ledger): each item has an acceptance test and the files it owns. A big BRD is cut into phases. Each phase ships as its own pull request. With your permission it opens an epic issue and one issue per phase.', 9],
    ['A fresh session checks the plan', 'Before any code is written, a separate plan reviewer that did not write the plan looks for flaws and tasks that collide. It only reports. If it says no, the orchestrator revises the plan first.', 9],
    ['Sub-agents build the current phase', 'Each sub-agent gets one task, in one mode: build, debug or design. How many run at once depends on the effort setting: 1, 2 or 4. Later phases wait until this one ships.', 10],
    ['Check every report, never just trust it', 'A report is a claim. The orchestrator compares the evidence with the original condition on the real change, then accepts it or sends it back. Three failed attempts on one item and it is marked rejected.', 10],
    ['Put it together, then review and test it fresh', 'Fresh sessions review and test the integrated change. The reviewer runs deeper security checks when changes affect payments, rewards or sign-in, or when you ask. A code change invalidates the old checks.', 11],
    ['Deliver one pull request per phase', 'Only when you ask for it. The pull request says which epic it is part of and which phase issue it closes. Arnstack watches the automatic checks and review comments. With full-stop it stops at ready to merge and you merge.', 11],
    ['Record the phase, start the next', 'After the merge the phase is marked shipped, the epic is updated and the next phase starts from the updated main branch. The same loop runs again until the last phase ships.', 9],
    ['Planned, not built yet', 'Today the flow ends at the pull request. Deploying, watching production, an alert that becomes an issue and cheaper models per mode are ideas. Nothing here runs automatically.', 8],
  ],
  chain: [{ t: 'BRD' }, { t: 'Lightest path' }, { t: 'Plan' }, { t: 'Plan review' }, { t: 'Build' }, { t: 'Verify' }, { t: 'Review & test' }, { t: 'Pull request' }, { t: 'Ship' }, { t: 'Next phase', loop: true }],
  chainUpTo: [1, 2, 3, 4, 5, 6, 7, 8, 10, 10],
  noscript: 'This explainer needs JavaScript to animate. In short: a requirements document goes to an orchestrator that plans in phases, has the plan checked, assigns one task per sub-agent, verifies each report, has the result reviewed and tested by fresh sessions, opens one pull request per phase and records each phase after it merges. The reviewer runs deeper security checks when changes affect payments, rewards or sign-in, or when you ask.',
  build(a) {
    const { at, S, INF, L, line, pk, node, st, pop, text, chain, fns, clamp } = a;

    /* ---------- geometry ---------- */
    const WX = [170, 310, 450, 590];                  // build sub-agents
    const P = {
      brd: 'M104 70H284', toChips: 'M476 70H542', c12: 'M578 70H612', c23: 'M648 70H682',
      dir: 'M380 96C380 140 120 130 120 152', tl: 'M380 96V152', sub: 'M380 96C380 140 640 130 640 152',
      rev: 'M406 178H574', revise: 'M588 204C570 250 420 250 392 204',
      fan: x => `M380 204C380 244 ${x} 240 ${x} 276`,
      up: x => `M${x} 300C${x} 340 380 330 380 372`,
      integ: 'M380 424C380 456 340 450 340 482',
      toRev: 'M314 508H176', toTest: 'M366 508H504',
      rpr: 'M150 534V614', tpr: 'M530 534V596H150V614',
      pw: 'M176 640H304', wg: 'M356 640H480', gs: 'M540 640H664',
      loop: 'M716 640H744V70H718',
      d1: 'M176 640H304', d2: 'M356 640H484',
    };
    const U9 = at(9, 0);

    /* ---------- scene 0: the BRD arrives ---------- */
    const docHot = [0, 1, 2, 8];
    line('M-14-18H8L14-12V18H-14Z', at(0, .2), 1.2e3, docHot, 'doc', { flow: false, tf: 'translate(70 70)' });
    line('M8-18V-12H14', at(0, 1.2), .3e3, docHot, 'doc', { flow: false, tf: 'translate(70 70)' });
    [-6, 0, 6].forEach((y, k) => line(`M-8 ${y}H${k == 2 ? 2 : 8}`, at(0, 1.4 + .25 * k), .5e3, docHot, 'doc', { flow: false, tf: 'translate(70 70)' }));
    { const g = L(at(0, .4), docHot); a.E('text', { class: 't', x: 70, y: 118 }, g).textContent = 'BRD'; a.E('text', { class: 's', x: 70, y: 137 }, g).textContent = 'requirements'; }
    node('orch', 380, 70, { shape: 'p', icon: 'layers', ix: -68, text: 'Orchestrator', T: at(0, 2.0), hot: [0, 1, 2, 3, 5, 7, 8] });
    line(P.brd, at(0, 2.2), .9e3, [0, 1, 2, 8]);
    pk(P.brd, at(0, 3.4), 1.6e3, '', 'doc');
    st('orch', at(0, 5.0), at(1, 3.0), 'on');
    pop('Reads the BRD once', 398, 126, at(0, 5.3), at(1, .5), '', 'start');

    /* ---------- scene 1: the lightest path ---------- */
    const t1 = [at(1, .6), at(1, 1.0), at(1, 1.4)];
    node('dir', 120, 178, { icon: 'window', T: t1[0], U: S[2], hot: [1], label: 'One session', sub: 'small job' });
    node('lead', 380, 178, { icon: 'person', T: t1[1], U: S[2], hot: [1], label: 'Team lead', sub: 'one area, several tasks', optional: true });
    node('subs', 640, 178, { icon: 'ai', T: t1[2], U: S[2], hot: [1], label: 'Sub-agents', sub: 'independent areas' });
    [[P.dir, 0], [P.tl, 1], [P.sub, 2]].forEach(([d, i]) => line(d, t1[i] - 200, .9e3, [1], '', { U: S[2] }));
    [[P.dir, 0], [P.tl, 1], [P.sub, 2]].forEach(([d, i]) => pk(d, at(1, 1.6 + .15 * i), 1.1e3, '', 'card'));
    st('subs', at(1, 3.2), S[2], 'on'); st('dir', at(1, 3.2), S[2], '');
    pop('A small job stops here', 120, 280, at(1, 3.4), at(1, 8.6), 'warn', 'middle');
    pop('Only if an area needs one', 380, 280, at(1, 3.8), at(1, 8.6), '', 'middle');
    pop('This BRD has several areas', 640, 280, at(1, 4.2), at(1, 8.6), 'ok', 'middle');

    /* ---------- scene 2: plan in phases ---------- */
    node('led', 380, 178, { icon: 'list', T: at(2, 1.4), hot: [2, 3], label: 'Task list', sub: 'the ledger', side: 'l', sx: 40 });
    line(P.tl, at(2, .2), .9e3, [2, 3, 4, 5]);
    pk(P.tl, at(2, .9), 1.2e3, '', 'doc');
    st('led', at(2, 2.2), at(3, .6), 'on');
    text('Phases', 630, 44, at(2, 3.0), [2, 3, 4, 5, 6, 7, 8], 'cl');
    [560, 630, 700].forEach((x, i) => node('ph' + i, x, 70, { shape: 'sq', text: String(i + 1), T: at(2, 3.0 + .35 * i), hot: [2, 3, 4, 5, 6, 7, 8] }));
    line(P.toChips, at(2, 3.0), .6e3, [2, 3, 4, 5, 6, 7, 8]); line(P.c12, at(2, 3.5), .4e3, [2, 3, 4, 5, 6, 7, 8]); line(P.c23, at(2, 3.9), .4e3, [2, 3, 4, 5, 6, 7, 8]);
    [0, 1, 2].forEach(i => pk([P.toChips, P.c12, P.c23][i], at(2, 3.6 + .5 * i), .8e3, '', 'card'));
    st('ph0', at(2, 5.2), at(8, 1.2), 'on');
    pop('Epic and phase issues, if you allow', 734, 140, at(2, 5.4), at(2, 8.8), '', 'end');

    /* ---------- scene 3: plan review ---------- */
    node('prev', 600, 178, { icon: 'eye', T: at(3, .3), hot: [3], label: 'Plan review', sub: 'fresh session', side: 'r', sx: 40 });
    line(P.rev, at(3, .5), .8e3, [3]); line(P.revise, at(3, 4.4), .9e3, [3], 'back');
    pk(P.rev, at(3, 1.4), 1.1e3, '', 'card');
    st('prev', at(3, 2.5), at(3, 5.0), 'warn'); st('led', at(3, 5.3), at(3, 7.2), 'warn');
    pop('Revise: two tasks edit one file', 734, 270, at(3, 2.8), at(3, 5.6), 'warn', 'end');
    pk(P.revise, at(3, 4.6), 1.2e3, 'warn');
    st('led', at(3, 6.0), at(4, .4), 'on');
    pk(P.rev, at(3, 6.2), 1.1e3, '', 'card');
    st('prev', at(3, 7.2), INF, 'ok'); st('led', at(3, 7.2), at(4, .6), 'ok');
    pop('Plan accepted. Build can start', 734, 270, at(3, 7.4), at(3, 8.9), 'ok', 'end');

    /* ---------- scene 4: build ---------- */
    const mode = [['schema', 'build'], ['api', 'build'], ['ui', 'design'], ['fix', 'debug']];
    const startAt = [at(4, 1.4), at(4, 1.8), at(4, 5.4), at(4, 5.8)];
    WX.forEach((x, i) => {
      line(P.fan(x), startAt[i] - 700, .8e3, [4, 5]);
      const arr = startAt[i] + 1e3;
      pk(P.fan(x), startAt[i], 1e3, '', 'card');
      node('w' + i, x, 288, { shape: 'w', T: startAt[i] - 400, hot: [4, 5], label: mode[i][0], sub: mode[i][1], side: 'r', sx: 24, sy: -2 });
      st('w' + i, arr, INF, 'on');
    });
    pop('Two run at a time (balanced)', 380, 364, at(4, 2.6), at(4, 5.2), '', 'middle');
    pop('The next two start when slots free up', 380, 364, at(4, 5.4), at(4, 9.6), '', 'middle');

    /* ---------- scene 5: verify ---------- */
    node('ver', 380, 398, { icon: 'check', T: at(5, .2), hot: [5], label: 'Verify', sub: 'the orchestrator checks', side: 'r' });
    const rep = [at(5, 1.0), at(5, 1.6), at(5, 2.2), at(5, 2.8)];
    const accepted = [], sentBack = [];
    WX.forEach((x, i) => {
      const t0 = rep[i], arr = t0 + 1.0e3;
      pk(P.up(x), t0, 1.0e3, '', 'card');
      if (i === 2) {
        st('ver', arr, arr + 1.0e3, 'warn');
        st('w2', arr + .3e3, arr + 1.2e3, 'warn'); st('w2', arr + 1.2e3, at(5, 7.2), 'on');
        pk(P.up(x), arr + .3e3, 1.0e3, 'warn', 'card', true); sentBack.push(arr + .3e3);
        const again = at(5, 6.0);
        pk(P.up(x), again, 1.0e3, '', 'card'); st('ver', again + 1e3, again + 1.8e3, 'on');
        st('w2', at(5, 7.2), INF, 'ok'); accepted.push(again + 1.2e3);
      } else {
        st('ver', arr, arr + .7e3, 'on'); st('w' + i, arr + .1e3, INF, 'ok'); accepted.push(arr + .2e3);
      }
    });
    st('ver', at(5, 8.0), INF, 'ok');
    WX.forEach((x, i) => line(P.up(x), at(5, .4 + .1 * i), .7e3, [5], '', { flow: false }));
    pop('Evidence, not a story', 734, 372, at(5, 1.0), at(5, 9.0), '', 'end');
    { const g = L(at(5, .6), [5]);
      const a1 = a.E('text', { class: 'cl', x: 24, y: 402 }, g), b1 = a.E('text', { class: 'cl', x: 24, y: 424 }, g);
      fns.push(t => { a1.textContent = 'Accepted: ' + accepted.filter(x => x <= t).length + ' of 4'; b1.textContent = 'Sent back: ' + sentBack.filter(x => x <= t).length; }); }

    /* ---------- scene 6: integrate, review, test ---------- */
    node('int', 340, 508, { icon: 'merge', T: at(6, .2), hot: [6], label: 'Integration', sub: 'joins the pieces', ly: 50 });
    node('rev', 150, 508, { icon: 'eye', T: at(6, 1.4), hot: [6, 7], label: 'Review', sub: 'fresh session', ly: -56 });
    node('tst', 530, 508, { icon: 'test', T: at(6, 1.8), hot: [6, 7], label: 'Test', sub: 'another session', ly: -56 });
    line(P.integ, at(6, .1), .8e3, [6, 7]); line(P.toRev, at(6, 1.3), .7e3, [6, 7]); line(P.toTest, at(6, 1.7), .7e3, [6, 7]);
    pk(P.integ, at(6, .9), 1.0e3, 'ok', 'card'); st('int', at(6, 1.8), at(6, 2.6), 'on'); st('int', at(6, 2.6), INF, 'ok');
    pk(P.toRev, at(6, 2.4), .9e3, '', 'card'); pk(P.toTest, at(6, 2.6), .9e3, '', 'card');
    st('rev', at(6, 3.3), at(6, 5.0), 'on'); st('tst', at(6, 3.5), at(6, 7.4), 'on');
    // Review finds a gap. The affected item is reopened, fixed and checked again.
    st('rev', at(6, 5.0), at(6, 7.0), 'warn');
    pop('Could a retry charge the customer twice?', 380, 690, at(6, 1.6), at(6, 4.9), '', 'middle');
    pop('Review finds a gap. The item is reopened', 380, 690, at(6, 5.0), at(6, 7.2), 'warn', 'middle');
    pk(P.toRev, at(6, 5.2), .9e3, 'warn', 'card', true);
    pk(P.integ, at(6, 6.1), 1.0e3, 'warn', 'card', true);
    st('w1', at(6, 7.0), at(6, 8.4), 'warn'); st('w1', at(6, 8.4), at(6, 9.6), 'on'); st('w1', at(6, 9.6), INF, 'ok');
    pk(P.up(WX[1]), at(6, 7.0), 1.0e3, 'warn', 'card', true);
    pk(P.up(WX[1]), at(6, 8.5), 1.0e3, 'ok', 'card'); pk(P.integ, at(6, 9.5), .9e3, 'ok', 'card'); pk(P.toRev, at(6, 10.2), .6e3, 'ok', 'card');
    st('rev', at(6, 10.6), INF, 'ok');
    st('tst', at(6, 7.4), at(6, 9.5), 'ok'); st('tst', at(6, 9.5), at(6, 10.6), 'on'); st('tst', at(6, 10.6), INF, 'ok');
    pk(P.toTest, at(6, 9.7), .9e3, 'ok', 'card');
    pop('A changed checkout cancels old checks', 380, 690, at(6, 7.3), at(6, 10.9), '', 'middle');

    /* ---------- scene 7: pull request ---------- */
    const prHot = [7, 8];
    node('pr', 150, 640, { icon: 'pr', T: at(7, .2), U: U9, hot: prHot, label: 'Pull request', sub: 'one per phase' });
    node('watch', 330, 640, { icon: 'eye', T: at(7, 2.4), U: U9, hot: prHot, label: 'Watch checks', sub: 'CI and comments' });
    node('gate', 510, 640, { icon: 'person', shape: 'd', T: at(7, 4.4), U: U9, hot: prHot, label: 'Ready to merge', sub: 'a person says go', ly: 56 });
    node('shipped', 690, 640, { icon: 'seal', T: at(8, .4), U: U9, hot: prHot, label: 'Phase shipped', sub: 'flow ship' });
    line(P.rpr, at(7, 0), .8e3, prHot, '', { U: U9 }); line(P.tpr, at(7, .2), 1.2e3, prHot, '', { U: U9 });
    line(P.pw, at(7, 2.0), .6e3, prHot, '', { U: U9 }); line(P.wg, at(7, 4.0), .6e3, prHot, '', { U: U9 }); line(P.gs, at(8, .2), .6e3, prHot, '', { U: U9 });
    pk(P.rpr, at(7, .6), .9e3, 'ok', 'card'); pk(P.tpr, at(7, .8), 1.8e3, 'ok', 'card');
    st('pr', at(7, 1.7), at(7, 5.5), 'on');
    text('Part of the epic. Closes the phase issue.', 24, 726, at(7, 1.2), [7], 'cl', 'start', at(8, 0));
    pk(P.pw, at(7, 2.6), .9e3, '', 'card'); st('watch', at(7, 3.5), at(7, 4.6), 'on');
    // A failing check is fixed and pushed again.
    st('watch', at(7, 4.6), at(7, 6.0), 'warn'); pk(P.pw, at(7, 4.8), .9e3, 'warn', 'card', true);
    pop('A check fails: fix, push, check again', 734, 730, at(7, 4.6), at(7, 6.2), 'warn', 'end');
    pk(P.pw, at(7, 6.2), .9e3, 'ok', 'card'); st('watch', at(7, 7.2), INF, 'ok');
    pk(P.wg, at(7, 7.4), 1.0e3, 'ok', 'card');
    st('gate', at(7, 8.4), at(8, .2), 'warn');
    pop('full-stop: you merge. full-send merges it', 734, 730, at(7, 8.4), at(7, 10.9), '', 'end');

    /* ---------- scene 8: record it, start the next phase ---------- */
    st('gate', at(8, .2), INF, 'ok');
    pk(P.gs, at(8, .3), 1.0e3, 'ok', 'card'); st('shipped', at(8, 1.3), INF, 'ok');
    line(P.loop, at(8, 2.4), 1.8e3, [8], '', { U: U9 });
    pk(P.loop, at(8, 2.6), 3.0e3, 'ok', 'card');
    st('ph0', at(8, 5.7), INF, 'ok'); st('ph1', at(8, 5.9), INF, 'on');
    pop('Epic: 1 of 3 phases shipped', 734, 112, at(8, 5.8), S[9], 'ok', 'end');
    pop('Next phase starts from the updated main', 734, 140, at(8, 6.4), S[9], '', 'end');
    pk(P.toChips, at(8, 6.8), .8e3, '', 'card', true);

    /* ---------- scene 9: planned, not built yet ---------- */
    [['dep', 150, 'globe', 'Deploy', 'not built'], ['mon', 330, 'eye', 'Monitor', 'not built'], ['alert', 510, 'bug', 'Alert becomes an issue', 'today a person files it']].forEach(([id, x, ic, lab, sub], i) => {
      node(id, x, 640, { icon: ic, T: at(9, .4 + .4 * i), hot: [9], label: lab, sub, planned: true });
    });
    line(P.d1, at(9, 1.2), .6e3, [9], 'plan', { flow: false }); line(P.d2, at(9, 1.6), .6e3, [9], 'plan', { flow: false });
    pop('Not part of Arnstack today', 734, 596, at(9, 1.0), S[9] + 8e3, 'warn', 'end');
  },
});
