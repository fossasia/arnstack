# Changelog

## [1.2.1](https://github.com/fossasia/arnstack/compare/v1.2.0...v1.2.1) (2026-12-29)


### Performance Improvements

* **flow:** share repeated context across ready assignments ([#53](https://github.com/fossasia/arnstack/issues/53)) ([0fcab06](https://github.com/fossasia/arnstack/commit/0fcab0615b1e3542460d293f01e7eb3fb8c7480a))

## [1.2.0](https://github.com/fossasia/arnstack/compare/v1.1.0...v1.2.0) (2026-12-29)


### Features

* **cli:** offer to update Arnstack when a newer version is available ([#45](https://github.com/fossasia/arnstack/issues/45)) ([4198481](https://github.com/fossasia/arnstack/commit/419848139f79f4cda26a53de9e70c347900ced7f))
* **docs:** publish downloadable agent skills and a runnable AI review example ([#28](https://github.com/fossasia/arnstack/issues/28)) ([4606523](https://github.com/fossasia/arnstack/commit/46065239a00a270c5cf04b88b7b6c6852eaea7a1))
* **queue:** run and review coding tasks in isolated Git worktrees ([#37](https://github.com/fossasia/arnstack/issues/37)) ([94cae43](https://github.com/fossasia/arnstack/commit/94cae438714509320de41b3a5f8cf5272f325379))
* **review:** deepen security checks for payments, rewards and sign-in ([#30](https://github.com/fossasia/arnstack/issues/30)) ([4012814](https://github.com/fossasia/arnstack/commit/4012814b4c66d71ba051b87ff86808fc51c76425))
* **skills:** add agent history, compute, tool latency and eval workflows ([#40](https://github.com/fossasia/arnstack/issues/40)) ([dde3535](https://github.com/fossasia/arnstack/commit/dde3535c1b18be23b66259b9a71d5addfd94aba4))
* **skills:** audit redundant code, triage backlogs and review test value ([#43](https://github.com/fossasia/arnstack/issues/43)) ([8fb0bf7](https://github.com/fossasia/arnstack/commit/8fb0bf7010b9c36d1a33cd5ae71a5d8fe2814f8c))
* **skills:** measure runtime, application costs and CI performance ([#41](https://github.com/fossasia/arnstack/issues/41)) ([9b72b6a](https://github.com/fossasia/arnstack/commit/9b72b6a576d08fd7a78e75616f9a3a8ec924dd88))


### Bug Fixes

* **cli:** report the installed version and suggest available updates ([#24](https://github.com/fossasia/arnstack/issues/24)) ([dff1316](https://github.com/fossasia/arnstack/commit/dff131662f8e1b729900e2a58a02c2dcb017aa36))
* **install:** install single skills anywhere and keep existing Codex hooks working ([#44](https://github.com/fossasia/arnstack/issues/44)) ([a14ff08](https://github.com/fossasia/arnstack/commit/a14ff08fe12bb29c6d19489c6f90850f2572f8a8))
* **memory:** keep dollar signs in promoted team rules ([#50](https://github.com/fossasia/arnstack/issues/50)) ([5ff9395](https://github.com/fossasia/arnstack/commit/5ff93958875b52910c0972a57a376e6311498e59))
* **memory:** keep simultaneous team rule promotions from losing edits ([#51](https://github.com/fossasia/arnstack/issues/51)) ([3b5cc2d](https://github.com/fossasia/arnstack/commit/3b5cc2d2596881f2529db167bcc6e37396750388))
* **memory:** learn project decisions and global preferences across agents ([#27](https://github.com/fossasia/arnstack/issues/27)) ([63a8d24](https://github.com/fossasia/arnstack/commit/63a8d243fc6986dcc76b1f43b945d9aa7270b270))
* **memory:** retry replacing memory files on Windows instead of dropping the write ([#49](https://github.com/fossasia/arnstack/issues/49)) ([83e15c9](https://github.com/fossasia/arnstack/commit/83e15c9ebbdac261040f15b2aa439df9b61a9568))
* **orchestrator:** continue unattended runs through verified delivery ([#29](https://github.com/fossasia/arnstack/issues/29)) ([402586b](https://github.com/fossasia/arnstack/commit/402586bde61e4dd4cd8fb034266e1cb9579578ec))


### Performance Improvements

* **context:** send less repeated memory and smaller assignment briefs ([#52](https://github.com/fossasia/arnstack/issues/52)) ([c3e6692](https://github.com/fossasia/arnstack/commit/c3e669257747e7e8b96618a4a3b7c17629fed73e))

## [1.1.0](https://github.com/fossasia/arnstack/compare/v1.0.0...v1.1.0) (2026-12-20)


### Features

* add global and per-project memory shared across agents ([#22](https://github.com/fossasia/arnstack/issues/22)) ([6eb2982](https://github.com/fossasia/arnstack/commit/6eb2982899853e9284eb42086fd6ebf24ec47d33))
* discover shared APIs and coordinate cross-repository migrations with Arnstack Connect ([#21](https://github.com/fossasia/arnstack/issues/21)) ([d9f4e93](https://github.com/fossasia/arnstack/commit/d9f4e9344421483d758caa0a4f0119c116f3cab1))
* make orchestrator recovery replay-safe and refresh Orca support ([#20](https://github.com/fossasia/arnstack/issues/20)) ([2cb98d8](https://github.com/fossasia/arnstack/commit/2cb98d8c3f3972058e74fe51a63bb62fe4ab79ef))


### Bug Fixes

* keep orchestration checks valid across commits and recover stale attempts ([#23](https://github.com/fossasia/arnstack/issues/23)) ([326c9a2](https://github.com/fossasia/arnstack/commit/326c9a20d6673e92be68fee4ffd646b009b9cbe0))
* prevent the orchestrator from closing incomplete goals ([#18](https://github.com/fossasia/arnstack/issues/18)) ([5957a3c](https://github.com/fossasia/arnstack/commit/5957a3cfb2aec6eff7554c4ef8745d729d651b82))
