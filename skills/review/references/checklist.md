# Two-pass review

Adapted from gstack's pre-landing checklist. The reviewer reports findings only. Skip checks unrelated to the changed behavior. Treat prompts, templates and skill Markdown as executable instructions when assessing impact.

## Establish scope

Review the merge-base diff from the caller, including its selected uncommitted and new source. Use the caller's detected base, not a hardcoded branch. If the requested checkout or revision is unavailable, report the gap. Classify changes as documentation, CI and infrastructure, tooling, application or mixed. Check the actual shipped artifact and the acceptance criteria. A plan review instead checks coverage, dependencies, ownership, decisions and rollback before implementation.

## Pass one — correctness and data safety

- Check permissions, tenant boundaries and consent at each entry point, including cached results and retries. Treat model and tool outputs as untrusted data. Check validation before writes and external actions.
- Check state transitions for read-check-write races, duplicate events and late results. Concurrent updates can skip or double-apply transitions. Check cancellation while a request is pending, replay after a lost response and recovery after a partial write.
- Verify migrations, defaults, empty values, backwards compatibility and rollback. Trace every reader of a new enum value. Check that approval and evidence belong to the delivered revision.
- Look for a disabled check, weakened assertion or new bypass. Verify the failure case still fails. Check unbounded retries or paid work that can outlive a budget.

### Security checks

Deepen pass one when explicitly requested or when payments, rewards or sign-in are affected directly or indirectly. Keep both ordinary passes.

- Trace each affected entry point through callbacks, caches, queues and retries to the read, write or external action. Identify the actor, resource and tenant. Verify server-side permissions, tenant isolation and current consent at the point of use, including after revocation.
- Treat client, model and tool output as untrusted. Check validation against authoritative data before any write or external action. Check that denied, malformed or stale requests leave no unauthorized effects or sensitive data in responses, logs or caches.
- For payments and rewards, verify the account, amount, currency or points and eligibility. Check callback authenticity and confirm duplicate, concurrent or retried events cannot double-charge, double-credit or repeat a reversal.
- For sign-in, trace identity binding through callbacks and recovery. Check token expiry, single use where required, session rotation and invalidation on logout or revocation.

For each affected path, cite the control and evidence for an allowed and a denied or replayed case. Distinguish source inspection from tests run. State any unverified boundary and its consequence. For plans, specify the expected controls and test cases instead.

## Pass two — regressions and maintainability

**Trace existing behavior before giving a verdict.** Start with each changed contract, default or shared dependency. Find callers outside the feature, including jobs and other screens. Compare the base with the proposed behavior for a representative existing use. Follow side effects such as writes, notifications, cache updates and retries. Check for missing, repeated or reordered effects. Widen coverage when a shared dependency has several distinct uses.

Look for tests that would catch a break in those workflows. Run focused checks when permitted or cite the available evidence and specify what remains untested. Distinguish an intended change from a new regression or a pre-existing failure. For example, after fixing a filtered export, check that an unfiltered export still returns every authorized row and that retry creates only one download.

**When the UI can change**, find the nearest equivalent screen and its shared implementation. Compare layout, spacing, typography, controls, copy and loading, empty, error and keyboard behavior. Check whether an existing component, variant, hook or design token already covers the need. Inspect other consumers of changed shared components and global styles.

Prefer reuse or a small compatible extension. If the established pattern cannot meet a requirement, explain the constraint and check that existing uses remain intact. Cite a concrete mismatch or duplication and its impact. Personal styling preferences alone are insufficient. Use rendered evidence for visual claims and identify any states or viewports that could only be inspected in source.

### Further checks

- Check special values, module initialization, environment changes and ordering of side effects relative to early returns and errors. Compare widened or narrowed guards with the task.
- Trace repeated queries, nested scans, payload growth and avoidable model calls through representative inputs. Check error, loading and empty UI states, keyboard access and focus restoration when applicable.
- Verify new files reach the distribution, commands run on supported platforms, CI covers the path and tests distinguish a regression from a timing failure.
- For each confirmed problem inspect sibling commands, consumers and equivalent paths. Group related instances into one finding. Cite the highest demonstrated impact and the smallest correction. State which paths could not be verified.

A clean report requires the relevant checks above. Never invent findings to satisfy a quota. Leave edits and publication with the parent.
