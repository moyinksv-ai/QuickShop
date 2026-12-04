# Independent Claude review — QuickShop PR #20 production release

You are acting as an independent senior engineer. Perform an adversarial review, not a confirmation exercise.

## Exact review target
- Repository: moyinksv-ai/QuickShop
- Production code commit: 40df1a3e25d2788cf19ec5d3cabf0565da711102
- PR: #20 — https://github.com/moyinksv-ai/QuickShop/pull/20
- Source branch: fix/marketplace-snapshot-order-2026-12-04
- Production deployment: dpl_CGukrDqp9tNA53Ga8UFkUza4sVY5 (READY; alias quickshopper.vercel.app)
- PR code head before squash: ac327ced883f797b0e47b14edb2b29a37e733a07

Review deployed production code commit 40df1a3e25d2788cf19ec5d3cabf0565da711102, not the old branch tip or preview. First verify exact source identity. If main has later documentation-only commits, inspect production code at this SHA and compare code files to current main.

## Required first steps
1. Read handover.md and regression.md.
2. Inspect the complete PR #20 diff and all six changed files: catalog.js, search.html, handover.md, regression.md, tests/regression-guards.test.js, tests/storefront-cache-harness.test.js.
3. Trace relevant functions end-to-end in surrounding application: cache serialization/deserialization, storefront bootstrap, Realtime handlers, marketplace snapshot persistence/reconciliation, image loading and service-worker caching.
4. Run repository test commands if permitted. Report exact commands/results. Do not claim tests ran if only inspected.
5. Check Vercel deployment identity and confirm target SHA.

## Intended changes to verify
- Persisted marketplace first-page ordering remains unchanged when freshness reconciliation finds no changes.
- In-session marketplace memo is seeded only after reconciliation resolves for the active navigation.
- Storefront snapshots may be reused for up to 30 days, with a separate 30-minute profile/entitlement revalidation clock.
- Metadata probes must not renew profile/entitlement freshness.
- Rendering cached page must not advance cache timestamp; successful reconciliation does.
- Online profile-validation failure for stale cache uses existing authoritative full-RPC fallback; offline use preserves usable local snapshot.
- Initially empty cached storefront fetches its first newly added product immediately.
- Non-empty cached catalogue with empty fingerprints compares against cached rows; missing cached updated_at forces changed-ID fetch.
- Same-quantity price edits are detected.
- Realtime revision barrier prevents stale in-flight fetches resurrecting deleted or older rows.
- First four filtered storefront cards may eagerly load primary images; later primary images and all secondary images remain lazy.
- Loading policy is assigned before src.
- Existing Supabase Storage cache-first service-worker image path and cache namespace remain intact.
- search.html inline-script CSP hash matches actual script bytes.

## Adversarial scenarios
### Storefront cache and entitlement
- Cache absent, corrupt, invalid version, invalid/zero/future savedAt, clock moving backward, localStorage unavailable/quota failure.
- Cache older than 30 minutes but less than 30 days; cache older than 30 days.
- profileCheckedAt missing/null/zero/invalid; legacy records; profile revalidation success, no row, permission/RLS error, transient error, timeout, offline.
- Ensure stale/inactive/expired vendor cannot expose catalogue online due stale cached entitlement. Check intentional offline access and business/security risk.
- Ensure online fallback is authoritative and does not silently downgrade to cached data on errors.
- Store identity/token changes must not cross-contaminate cache records.
### Incremental products
- Empty catalogue receives first product; multiple new products; full bootstrap vs cache hit.
- Non-empty cache with empty meta; missing updated_at; timestamp precision/timezone differences.
- Same-quantity price/name/image/category edits; qty-only changes; product delete; qty zero; sellable-status filtering.
- Changed-row fetch returns partial/missing IDs, duplicate IDs, malformed rows, errors, or multiple batches.
- Metadata or changed-row failure must not advance savedAt or persist partial state.
- Check whether updated_at is a reliable fingerprint for every storefront-displayed field.
### Realtime and async ordering
- Realtime UPDATE/DELETE during metadata request, during changed-row fetch, and immediately before cache write.
- Multiple Realtime events and overlapping refreshCatalogIncrementally calls.
- Realtime event updates/deletes a row while another operation writes same localStorage cache key.
- Navigation away/back while async work is pending; stale async operation must not mutate new route or memo.
- Check whether global revision counter is scoped correctly to store/navigation and whether it can cause missed refreshes or abort loops.
### Marketplace
- No-change refresh and return from product detail preserve exact order.
- Changed result updates only intended rows while preserving expected sort/order semantics.
- Probe failure, interrupted navigation, Realtime deferral, cooldown, deletion fallback, first-page persistence and memo invalidation.
- Confirm no path seeds memo before authoritative reconciliation outcome is known.
- Check stale cached data cannot remain indefinitely after repeated failures.
### Images and offline
- Verify first-four eager policy for single-image and dual-image cards after filtering.
- Verify every secondary image and later primary image stays lazy.
- Verify assignment order and browser compatibility.
- Verify cache-first service-worker path is unchanged and only previously fetched images are expected offline.
- Look for regressions where lazy images are never fetched when expected or URLs are unexpectedly transformed.
### CSP and delivery
- Independently recompute/verify inline script hash against exact script bytes and CSP declaration.
- Confirm production deployment corresponds to target SHA.
- Distinguish preview acceptance, CI, deployment READY and actual production smoke testing.

## Required output
1. Reviewed identity: exact commit, branch/deployment identity, files inspected.
2. Commands/tests actually run: command, result, count, environment. Separate inspected from executed tests.
3. Findings: severity Critical/High/Medium/Low, exact file/function/line, concrete scenario, impact, minimal safe fix. If none, explicitly say no actionable findings in inspected scope.
4. Test gaps: precise untested cases and recommended tests.
5. What appears correct: evidence-backed and concise.
6. Overall verdict: clean within reviewed scope / findings require correction / insufficient evidence.

Be rigorous and independent. Do not infer the owner's general Android statement proves every manual scenario. Do not claim measured egress savings without matched before/after evidence. Do not change code, merge, deploy, mutate Supabase, or modify vendor data. Report findings only.