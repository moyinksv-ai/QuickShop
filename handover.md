## 2026-12-23 — PR #42 verification and documentation boundary

At the live refresh immediately before this documentation-only update, PR #42 was open, draft and unmerged on `fix/reliable-image-decoding-offline-pipeline`, based on `main` at `aacaa059492a661a5c6f47c831e6118fe2a3b3e0`. The last checked PR head was `6328a74dc3fbc1f8fe3bb6643532bae50eb2ca5f`; it contains documentation-only changes. The latest code-bearing commit remains `09529d4cc0bee03aaed990c263bdf6d2fc3bf031`. Do not label the code-bearing commit as the latest PR head.

On the last checked head, Boot/navigation run `51234082335` completed successfully. Regression guards run `51234082364` had completed the regression test step successfully and was still running the undefined-identifier step. Isolated PostgreSQL validation run `51234082577` was still running in its disposable test environment. The earlier complete passing workflow set on `06465cfc314342c7dfc081222374ddee4d57f1a8` is retained in the historical verification entry below. These documentation edits do not change application code; consult the live PR for the final branch head and its latest workflow results.

Vercel and Netlify preview notifications had reported Ready for the preceding documentation-only revision. No production migration, data/configuration change, merge or production deployment was performed. Android/PWA owner acceptance and independent review remain outstanding. Keep PR #42 draft and unmerged.

---

## 2026-12-22 — PR #42 Group 1 remediation (active; not merged)

**Repository:** `moyinksv-ai/QuickShop`  
**PR:** [#42](https://github.com/moyinksv-ai/QuickShop/pull/42) — remains draft/open  
**Branch:** `fix/reliable-image-decoding-offline-pipeline`  
**Base:** `aacaa059492a661a5c6f47c831e6118fe2a3b3e0`  
**Latest code commit before this documentation update:** `09529d4cc0bee03aaed990c263bdf6d2fc3bf031`

### Group 1 client-side remediation now implemented

1. **Applied-only product acknowledgement:** `collectConfirmedProductApplications` accepts only RPC rows with `status === 'applied'`. Only those product rows patch same-vendor storefront snapshots or acknowledge their queue action. Coalesced older sibling actions are acknowledged only alongside an applied replacement. Rejected, missing and unprocessed rows remain queued.
2. **Transient isolation stop:** row-by-row isolation remains restricted to known non-transient validation errors. A transient failure stops further isolation; later unsent actions are not acknowledged.
3. **Sync lock ownership:** pull runs own their lock and blocking overlay by run ID. An old account's late completion cannot clear a newer run's lock/overlay. Timeout cleanup remains owner-guarded.
4. **Durable image-reference handoff:** after the product/listing RPC confirms the uploaded image, the live product/edit state is rebased to the durable URL first. A read-write IndexedDB transaction then rewrites queued actions for the same owner/product away from the staged Blob ref and deletes the Blob only if no queued action anywhere still references it. If the transaction fails, the Blob and queue references remain recoverable. A newer image selection is never overwritten unless its slot still points to the exact completed ref.
5. **Whole-run account-change abort:** account identity is checked before and after product Storage/RPC, product deletes, sales, notes, stock and sale/reversal mutations. Account-change errors propagate through per-group catches and stop later mutation groups; final queue acknowledgement is also account-guarded. This is client-side protection only; it cannot bind the JWT actor during an in-flight server request.
6. **In-flight product/delete rebase:** queued follow-up edits/deletes are rebased to the returned server version. The authoritative `serverUpdatedAt` is published to local state before awaiting IndexedDB rebases, so a delete queued during those awaits captures the correct server version.

### Verification on code head `09529d4`

- **Regression guards:** run `51030381581` / workflow run #1942 — **304 tests passed, 0 failed**; JavaScript undefined-identifier check passed.
- **Boot and navigation reliability:** run `51030382081` / workflow run #309 — passed, including JavaScript syntax checks and the boot/regression test command.
- **Public-store migration validation:** run `51030381580` / workflow run #444 — still in progress at the time of this note. This is a separate existing migration test using a disposable PostgreSQL environment; it does not apply migrations to production.
- New production-helper tests cover mixed applied/rejected product results, rejected newest coalesced edits, durable Blob handoff with fake IndexedDB, protection of newer image selections, in-flight add/edit delete rebasing, account-change error propagation, and stale-run lock ownership.
- The account-switch tests verify production guard placement and error propagation, but a full browser-level account-switch test across every mutation category and owner Android/PWA acceptance are still outstanding.

### Remaining release gates (not part of this client-only Group 1 pass)

- **S3 server idempotency:** the product upsert RPC still needs a server-side idempotency contract for lost responses/concurrent requests. No migration or RPC change is included.
- **S12 server actor binding:** client checks cannot close the gap between a check and the JWT-authenticated server request. A server-enforced expected-actor check is still required before claiming complete cross-account write isolation.
- Complete conflict-resolution/recovery UX remains outstanding.
- Owner Android/PWA acceptance remains required: account switching during upload/pull, online/offline add/edit, two-slot image replace/clear, reconnect/retry, queued delete during in-flight edit, and no vendor workflow regressions.
- Independent review of the final diff remains required before merge.

### Separate migration-history reconciliation (deliberately deferred)

- Production migration history contains 49 rows, each with a stored SQL statement. The 29 rows without matching repository migration files are recoverable from those stored statements.
- The two public-store migrations have timestamp/version-ID mismatches, but their normalized SQL content matches the corresponding repository files.
- This is not a Group 1 blocker and remains read-only work. Do not rewrite the ledger, rename/replay migrations, or mutate production without a separate plan and explicit approval.

**Safety:** no production migration, data/configuration change, merge or production deployment has been performed. Keep PR #42 draft/unmerged until the remaining release gates and owner acceptance are complete.

---

## 2026-12-21 — Active priority: product image pipeline reliability and expired-vendor social identity

**Status:** implementation is on branch `fix/reliable-image-decoding-offline-pipeline`; not merged or deployed. Base main was `aacaa059492a661a5c6f47c831e6118fe2a3b3e0`. Owner approved proceeding with this work. Preserve production stability and do not merge/deploy without owner approval.

### Owner requirements
- Think end-to-end across selection, decoding, compression, local persistence, product mutation, Storage upload, marketplace/storefront propagation, service-worker caching and offline restoration.
- The same product image must be safe to select/save while online or offline.
- Avoid regressions in vendor inventory, product editing, marketplace visibility, offline queueing, Storage policy, and Supabase egress.
- Expired vendors retain business identity/branding in WhatsApp social previews, but no product data or product image may be exposed.
- The user reported intermittent image decoding: first selection after signing into a different test account failed with “The selected image could not be opened”; a second attempt worked.

### Changes currently on branch
1. `appss.js`: after `createImageBitmap` fails, the Image/Blob-URL fallback now tries an independent FileReader data-URL read if Blob-URL decoding fails. It does not loosen MIME checks or bypass JPEG re-encoding.
2. `inventory.js`: product images are staged in IndexedDB for both online and offline sessions. Product selection no longer uploads directly to Supabase before the product mutation is durably queued. Existing `indexeddb_sync.js` remains responsible for Storage upload before the atomic `qs_upsert_products_and_listings_v3` RPC.
3. `inventory.js` and `indexeddb_sync.js`: validate the staged image's vendor ownership before queueing and again before Storage upload. Product queueing checks the signed-in owner before and after the IndexedDB queue transaction.
4. `api/store.js`: an active but expired vendor can retain their public business name, tagline and avatar/default branding in crawler metadata. Product lookup is skipped entirely for expired vendors. Inactive profiles remain non-previewable. Ordinary browser navigation still avoids the extra metadata query.
5. Regression tests cover the independent decoder fallback, local-first staging online/offline, account-bound product queueing, and expired-vendor identity-only metadata.

### Verified architecture facts to preserve
- The existing offline image store is IndexedDB `pending_images`; queued product actions carry `localImageRefs`, not binary Blobs.
- Sync uploads staged image Blobs with `upsert: true`, then commits product + marketplace listing through `qs_upsert_products_and_listings_v3`.
- Local image Blobs are cleared only after the RPC confirms the product row was applied; sync patches the local product to the durable Storage URL.
- Marketplace product snapshots and the service worker image cache are separate. Snapshot data can be restored offline even when lazy-loaded image URLs were never fetched/cached. The service worker currently caches images opportunistically in `qs-images-v4.0`; do not solve this by downloading all 60 marketplace images or broadening catalogue fetches. A bounded visible-card cache design remains outstanding.
- Product image compression remains JPEG, max width 1024px, quality 0.7, optimized Blob max 5 MiB. Avatar compression remains a separate 400px/0.85 path; its post-compression 5 MiB guard is still outstanding.
- Storage bucket `user_images` remains public for public product/avatar URLs. The 5 MiB server-side size limit and JPEG-only MIME restriction have not been applied.
- Live/repository migration history remains mismatched (20 repo migration files vs 49 live history records with timestamp/name discrepancies). Do not run `supabase db push` or apply an untracked production bucket change before reconciliation.

### Remaining acceptance before merge
- Wait for all CI checks on the final branch head.
- Owner Android test: same image selected after account login; image preview; create and edit product while online; create and edit while offline; close/reopen PWA; reconnect and confirm image + product sync.
- Test account switching with a staged unsaved image; verify another account cannot queue or upload it.
- Test transient Storage failure and product RPC failure: image Blob and queued mutation must remain for retry; no duplicate object or lost product image.
- Verify two-photo upload, replacement, removal, existing remote images, and vendor-owned cleanup.
- Verify WhatsApp preview for expired vendor uses only identity/tagline/avatar/default and makes no product-row request.
- Offline marketplace image snapshot gap remains a separate bounded-cache task and is not yet fixed.
- Avatar pipeline alignment and bucket size/MIME configuration remain outstanding; do not mix in a database migration until migration history is reconciled.

No production configuration, Supabase schema, migration ledger, data, Storage bucket settings, or deployment has been changed.
 
## 2026-12-20 — PRIORITY 1: Marketplace vendor exposure fairness (active investigation; read-only; implementation NOT approved)

**Resume this as the first unfinished QuickShop task when the owner returns to QuickShop**, unless the owner explicitly changes priority. This section was added after the owner temporarily paused QuickShop to work on the separate Portfolio repository. It captures the exact marketplace work that was active before that interruption.

### Owner's goal

The marketplace home feed currently gives prominence to recently created/updated canonical products. The owner wants vendors to have a fairer opportunity to appear in the first-page product snapshots. This is a product-discovery and allocation problem, not a request to give every vendor exactly the same number of cards regardless of catalogue size.

The intended balance is:
- Vendors with larger catalogues may reasonably receive more opportunities because they have more products to offer.
- A vendor with a small catalogue must still have a meaningful, recurring chance of appearing.
- A vendor with a large catalogue must not dominate the feed simply because it has many products or recent updates.
- Keep canonical product cards and existing customer-facing marketplace behaviour. Do not turn the feed into duplicate vendor cards or change the product-detail/vendor-choice model without a separate product decision.
- Design for growth in vendors and products. Do not solve today's sample by hardcoding vendor names, fixed vendor counts or arbitrary per-vendor limits.

The owner explicitly highlighted that the recent Supabase cached-egress reduction is important and must remain intact. Cost, query volume, scalability, rollback and regression risk are part of the design—not afterthoughts.

### Current verified code path and findings

Repository: `moyinksv-ai/QuickShop`  
Current `main` at the time of this handover update: `7b3ab0830d7df627e1d8114e4e0967c9f89ed28e` (PR #41 merge, 2026-12-20). Re-fetch the branch head before acting.

The read-only source audit was performed against `search.html` on that main revision:

1. Home feed page size is `_RECENT_PAGE = 60` (currently around line 777).
2. `loadRecent(false)` queries `qs_market_products_v2`, selects canonical product-card fields, orders by `created_at DESC`, and requests the first 60 rows (currently around lines 1952–1956). Therefore, the candidate pool is already limited to the 60 newest canonical products before the ordering helper runs.
3. `weightedShuffle(items)` (around lines 1732–1758) is not vendor-fairness logic. It scores product completeness:
   - HTTPS image present;
   - at least one vendor (`vendor_count >= 1`);
   - price present.
   Complete products go into the highest bucket; remaining products are put into lower buckets. It uses `Math.random()` to shuffle within each bucket, then concatenates the buckets from highest to lowest score. `vendor_count` is only used as a completeness check; it does not allocate feed exposure across individual vendors.
4. At the time of the previous read-only data audit, the observed 60-product candidate sample contained **52 products associated with FTV QUICKSHOP and 8 with ALL'S Signature**. The audit also observed **12 eligible vendors**, meaning only two vendors were represented in that sampled first page. Treat these as audit-time observations, not guaranteed current live metrics; re-check before quoting them as current.
5. This means the existing shuffle can change the order of products, but cannot create vendor fairness: it runs only after the newest-60 candidate pool has already been selected, and it has no per-vendor allocation step. Vendors whose products do not enter that pool cannot benefit from a shuffle.

### Existing snapshot, freshness and egress behaviour — preserve

The current marketplace cache/freshness design is deliberate and must not be casually rewritten:

- First-page home snapshot is stored in localStorage under `qs_market_snapshot_v1:home`.
- Snapshot maximum age is 30 minutes (`MARKET_CACHE_MAX_AGE`); the freshness probe TTL is 15 seconds (`MARKET_FRESHNESS_TTL`).
- A persisted snapshot is rendered immediately on return. Its stored order is retained; an unchanged feed is not reshuffled on every refresh/re-entry.
- `fetchMarketFreshness()` performs a lightweight check against `qs_market_offers_v2`, using offer count plus the newest `offer_updated_at` watermark.
- If freshness is unchanged, the existing snapshot is retained and only its probe timestamp is refreshed.
- If offers changed, `reconcileMarketChangedProducts()` identifies affected canonical IDs and fetches changed canonical cards in batches of 100. The result is merged with cached cards and sorted by `created_at DESC`.
- When the offer count changes, there is no usable previous watermark, or the changed-ID set exceeds 1,000, the code rebuilds only the visible authoritative first page. The offer-count check matters because deletions have no tombstone and vendor activation can expose an older listing.
- Concurrent lifecycle reconciliations share `_marketReconcilePromise`; do not introduce overlapping duplicate probes.
- Product-detail vendor offers are fetched only after the shopper actually opens a product (`_prefetchProduct` / `_prefetchCache`). Do not reintroduce touchstart prefetching: Android fires touchstart for scroll gestures too, causing unnecessary offer reads for products never opened.
- Marketplace live freshness is debounced and deferred while a product-detail route is open. Preserve that navigation and freshness behaviour.
- Category products are a separate path: `_CAT_PAGE = 16`, currently ordered by `vendor_count DESC` then `created_at DESC`. Do not silently change category ranking/pagination as part of a home-feed fairness change; first establish whether the owner wants the same policy there.

The owner has recently observed a substantial reduction in cached Supabase egress. No new billed-egress comparison was made during this fairness audit. Do not claim a measured cost saving for a proposed algorithm until it is actually measured.

### Direction considered — not yet a final design or owner-approved implementation

The previous investigation proposed exploring **vendor-aware, diminishing-return allocation**, with deterministic rotation and canonical product cards retained. The principle is proportional opportunity rather than strict equality: catalogue size can influence a vendor's share, but additional catalogue size should have diminishing influence so one high-volume vendor cannot consume most of the visible feed.

This is only a design direction. No formula, weight, cap, ranking policy, rotation interval, SQL change or client algorithm has been approved. Do not treat it as permission to implement.

A key unresolved issue is candidate-pool reach: applying a vendor-aware reorder to the existing newest-60 rows may still exclude vendors whose products are older than those 60. Simply increasing the client-side fetch size could increase egress and memory use and is not an acceptable default solution. Investigate whether the existing database aggregate/view can support a bounded, vendor-aware candidate selection or another efficient approach without fetching the entire catalogue. Confirm what vendor identity/distribution data is actually available in the current view before proposing an implementation.

The design review must compare at least:
- whether it can give every eligible vendor a recurring opportunity without promising mathematically identical exposure;
- how catalogue size affects opportunity, including small- versus large-catalogue vendors;
- whether it can operate on bounded server-side/aggregate data rather than downloading more products;
- whether ordering is deterministic/stable across unchanged snapshots and does not make the feed jump on refresh;
- how newly listed products, edits, deletions, vendor activation/deactivation and category filters affect fairness;
- pagination/Load More behaviour and whether later pages remain coherent;
- query count, rows/bytes transferred, cache hit behaviour and likely Supabase egress impact;
- how the approach can be tested with unequal catalogue sizes and a growing vendor population.

### Hard constraints for the next session

- **Read-only first.** Continue the audit and explain the trade-offs in plain language before asking the owner to approve an implementation.
- No code changes, branch creation, database migration, RPC/view/index change, production data write, Supabase setting change, merge or deployment for this fairness task until the owner explicitly approves the proposed design and implementation scope.
- Preserve the existing egress/cache/freshness improvements. Do not fetch the whole marketplace catalogue just to calculate fairness.
- Do not add per-card vendor-offer queries, prefetch offers for cards that were not opened, or add a new Realtime channel for fairness.
- Do not add impression counters, impression events, analytics writes or other per-view database writes as a shortcut.
- Do not introduce a new paid service, recurring infrastructure cost or extra Supabase project/branch requirement.
- Do not hardcode FTV QUICKSHOP, ALL'S Signature, today's 12-vendor count, or any observed sample distribution.
- Keep canonical product identity, product detail, vendor offers, cart/WhatsApp ordering, existing snapshot persistence, freshness reconciliation, category pagination and lazy image behaviour intact unless a separately approved change proves necessary.
- Test behaviour and invariants, not source-string presence alone. Include unequal catalogue-size fixtures and regression coverage for cache stability, pagination, changed products and deletions.
- The payment/subscription mismatch remains explicitly deferred. Do not reopen it while working on marketplace fairness.

### Exact next step

Start by briefly restating the findings above in plain language and confirming that no fairness implementation has been made. Then continue the read-only audit of the current `qs_market_products_v2` / `qs_market_offers_v2` definitions and their underlying SQL/view logic, available vendor-level fields, current eligible-vendor distribution and the least-expensive bounded selection options. Re-fetch the current main/PR/working-tree state first. Present a recommended approach with scalability, fairness and egress trade-offs, plus behavioural regression cases. **Stop for the owner's approval before implementation.**

### Release/documentation context

- PR #41, “Polish QuickShop interaction, sync rendering and scroll stability”, was merged on 2026-12-20 as `7b3ab0830d7df627e1d8114e4e0967c9f89ed28e`. It includes the prior interaction/motion work and behavioural tests. GitHub confirms the merge; do not infer physical-device acceptance or a production deployment status from the merge alone—re-verify those independently.
- The older 2026-12-18 handover entry below describes that work as “not merged”. That status is superseded by PR #41's merge recorded here; retain the older entry as historical context rather than rewriting the history.
- This new marketplace-fairness priority does not close, reorder or replace any other unfinished handover item. All pre-existing pending tasks and their recorded statuses below this section remain in place. Resume them only after this new priority is completed or the owner explicitly reprioritizes.

---

## 2026-12-18 — Interaction and motion quality pass (implementation in review; not merged)

- Base: PR #40 merge SHA `e9c7b044bbc060724f82fd61c8cffa1025d56814`; this branch is isolated from production.
- Scope: preserve QuickShop's visual identity while improving auth action styling/focus/disabled states, accessible toast feedback, local-first sync rendering, and storefront/marketplace detail-overlay scroll restoration.
- Confirmed fixes: `#btnVerifyReset` was omitted from the auth primary-button selectors and therefore inherited generic white button styling. It now shares the brand primary treatment and consistent hover/active/focus/disabled behaviour. Toasts expose status semantics and wrap long messages without overflowing narrow screens. The sync completion path now refreshes only the active Home, Inventory or Notes view rather than rebuilding all panels and modal state. Catalogue body-scroll restoration is deferred until the fixed-body lock has been removed for a frame, reducing native/browser restoration races.
- Sync remains authoritative: cloud reconciliation, pending mutation protection, post-pull queue recheck, persistence and freshness logic are unchanged. Cart quantity updates already update existing cart rows in place; this pass does not replace that behaviour.
- Changed files: `appss.js`, `catalog.js`, `styless.css`, `tests/sync-startup.test.js`, `tests/catalog-scroll-restoration.test.js`. No database, Supabase configuration, production data, payment, URL allocation, service-worker or catalogue query/egress policy changes.
- Automated CI and real-device QA are pending. Specifically verify fast storefront/marketplace scroll, opening and closing product detail repeatedly, return position, quantity changes, checkout handoff, auth reset button and feedback spacing on a narrow Android screen; desktop auth layout remains part of QA. Do not merge or deploy without explicit owner approval.

# QuickShop Engineering Handover

## 2026-12-17 — Authentication OTP/password-reset visibility correction (implementation active; not merged)

- Starting point: verified production main at PR #39 merge SHA `63ce2c570e5bdd36a59d11d7c82233d1e28361dd`; production deployment `dpl_68TymL4g3DqDvYc4KokdyqoeU6Ev` is READY for that exact SHA.
- Active branch: `fix/auth-otp-screen-visibility-2026-12-17`. Implementation is isolated from production; no merge, production deployment, Supabase setting, database migration or data change is authorized.
- Confirmed root cause: `showResetVerifyForm()` and `showVerificationNotice()` add `qs-auth-pending` plus `qs-show-auth`, but first-paint CSS also hid `#loginScreen` whenever `qs-auth-pending` was present. The parent auth surface was therefore hidden even while the child OTP/reset panel was displayed. The same conflict affects signup verification.
- Correction: keep `qs-auth-pending` for interrupted OTP/reset flows, but let it suppress only the vendor shell/navigation. Introduce `qs-auth-transition-pending` exclusively for A→B account switching; it masks the old vendor shell and landing while the new identity's local state initializes, without conflating that state with OTP persistence.
- The transition marker is cleared on successful new-account initialization, unverified-account routing, sign-out, and the canonical Home transition. Existing generation-scoped callback protections and session activation ownership remain unchanged.
- Regression coverage: real-JSDOM computed-style tests verify signup/reset auth visibility, hidden landing/vendor surfaces, account-transition masking, stale `mode-app` precedence, and shell reveal only after transition completion. Existing account-switch, auth startup, navigation, and OTP restoration guards remain in place.
- Changed files: `appss.js`, `index.html`, `qs-init.js`, `tests/entry-mode-overlay.test.js`, `tests/regression-guards.test.js`, `tests/boot-reliability.test.js`. No catalogue, egress, storefront, payment, service-worker, Supabase or production configuration code is changed.
- CI and owner Android testing are pending. No manual/extra Vercel preview has been requested. Once the branch is stable, open a draft PR for GitHub regression workflows; inspect any automatically-created preview only if needed. Do not merge or deploy without explicit owner approval.
## 2026-12-15 — PR #39 landing/pricing refresh and account-transition hardening (merged and production-released)

- PR #39 merged on 2026-12-15 as `63ce2c570e5bdd36a59d11d7c82233d1e28361dd`; production Vercel deployment `dpl_68TymL4g3DqDvYc4KokdyqoeU6Ev` is READY for that exact SHA. The workstream preserves the existing QuickShop identity.
- Approved landing promise: **“Your shop. Your products. One link.”** Both hero and closing brand line must use the plural “products”.
- Public offer remains **₦3,000 every three months**. Account setup and product preparation can happen before activation; the first quarterly payment activates the store and covers the first three months. There is no separate activation charge. Founder-tier terms are not advertised.
- Marketplace is described as an additional discovery surface and explicitly marked as being in trial; no guaranteed sales, buyer volume or unsupported metrics are claimed.
- Share Catalog's customer-facing amount and WhatsApp confirmation copy were aligned to ₦3,000 quarterly. Payment RPCs, subscription checks, activation/renewal logic, entitlements, database/schema, production data and catalogue/egress behaviour were not changed.
- Account transition hardening: auth callbacks carry a generation token so a delayed callback cannot resume after a newer sign-in/sign-out (including same-user reauthentication). When the authenticated identity changes, the prior shell is masked and its in-memory state cleared immediately. The new account's own local snapshot and UI are initialized before `mode-app` is exposed. OTP verification no longer sets session-active state or exposes the shell directly; the verified Supabase auth-state event owns that transition.
- Behavioural regression coverage exercises deferred A→B callback completion, same-user generation invalidation and sign-out invalidation. Integration guards verify OTP/login cannot expose the shell early and that local state precedes shell exposure.
- PR #39 is merged and production-released. Do not infer that physical Android account-switch QA or desktop landing-page acceptance has been completed unless separately recorded.
- The prior PR #39 preview deployment was built for the previous head and is immutable. A push to this branch may cause the Git integration to create one updated preview automatically; no additional/manual preview deployments should be created. Record the exact new head and preview status once GitHub/Vercel reports them.

**Updated:** 2026-12-17
**Repository:** `moyinksv-ai/QuickShop`  
**Latest application release:** `63ce2c570e5bdd36a59d11d7c82233d1e28361dd` (PR #39 squash merge; production deployment `dpl_68TymL4g3DqDvYc4KokdyqoeU6Ev` READY for exact SHA).
**PR #38:** `72a37d30811504b802230b7cd5748b0b8d26e168` merged and production-released; buyer-friendly storefront presentation polish. Production Vercel deployment `dpl_7oj5LW8p82N3CXZsuN3EuQFHpMDe` is READY for the exact merge SHA; production aliases include `quickshopper.vercel.app` and `quickshoppify.vercel.app`. Android preview acceptance is confirmed by the owner. Desktop/laptop visual acceptance remains outstanding. The tagline is wrapped and subordinate; storefront content width, responsive product grid, product cards, category labels, price emphasis, add-to-cart controls and matching loading skeletons were refined. No catalogue queries, cache/freshness/Realtime, Supabase egress, cart state, WhatsApp ordering, store URL allocation/legacy aliases, service-worker caching, schema/data or production settings were changed.  
**PR #36:** `1be79215a83fce796e5b528596bf396fd5f74ffb` merged storefront startup isolation; production deployment `dpl_HmeVjFkgAyjDCMpbjDDnfKDHVx1V` is READY and owner-confirmed Android smoke passed 2026-12-14.  
**PR #35:** `1bb8305c8659a3b2e8ff76b2f00c18089e0d2a38` merged separator-free public store URLs. Production migration `20261212051255` (`separator_free_public_store_slugs`) is applied; the exact disposable test-account allocation `moyinks-vybez` was cleared while legacy `profiles.slug` remained unchanged. Owner confirmed the generated URL is `/moyinksvybez`. Production Vercel deployment `dpl_7HrQJ4dPHb2QqrdPsMjveTmW3qCT` is READY for the exact merge SHA.  
**PR #34:** `bc38735949e330f0458e39c735b1fdb51e78bf99` merged existing-vendor QuickShop Store Upgrade. Owner confirmed authenticated preview behaviour worked as expected. Exact PR-head CI passed: Regression guards #1649 (260/260), Boot/navigation #213, and isolated public-store migration validation #151. No migration or production data backfill. Production Vercel deployment `dpl_CbTXSJVagm9yyUqt4zPdTT2ot7kv` is now **READY** and its recorded GitHub source SHA exactly matches the merge commit; production aliases include `quickshopper.vercel.app` and `quickshoppify.vercel.app`. A post-deployment HTTP/functional smoke check remains outstanding.  
**PR #33:** `9350e1b8378cde7ff7bbfd88ac55d35f5c44afc1` merged clean public store URLs, permanent public slugs, legacy-link compatibility and crawler metadata. Production Supabase migration `20261211161000_clean_public_store_identity.sql` is applied; final production Vercel deployment `dpl_FNmfBd884dPEe4VEUeqBTHooyXgF` is READY for docs-only main SHA `579a39180f02392319a5d39ca8d874efe3c0a09a`.  
**PR #32:** `bbf50d445f9c0b9cbe094be2c209a04b3c93abb5` merged the premium marketplace-to-WhatsApp ordering experience; production deployment `dpl_GgpeDy3Ap1ACvVc5KME6rLRAUCfY` was confirmed READY for the merge SHA.  
**PR #31:** `fd78737fbec9333ebfc6572d2b8c5f0bc5f9ee8e` merged barcode decoding handoff, duplicate protection and flashlight; owner confirmed physical Android testing passed.  
**Release rule:** Never merge, deploy, or apply a production schema change without explicit user approval.

> This file is the first document a new engineering session must read. It supersedes conversational assumptions, not the detailed history in `document.md` and `regression.md`. Re-fetch branch heads, files, preview deployment and tests before acting; never assume a remembered SHA or preview is still current.
## Historical planning checkpoint — landing-page positioning and vendor onboarding (superseded by PR #39)

- Preserve QuickShop's existing identity, recognisable brand and visual character. This is a message and presentation refresh, not a rebrand or generic website redesign.
- Lead with the supplied QuickShop Marketing Strategy's primary line: **“All your products. One link.”** Supporting message: give products a proper home online; share one link on WhatsApp, Instagram and anywhere customers find the seller.
- Preserve the existing emotional/vendor-first character of “Your shop, your profit in your pocket” as supporting brand language where accurate. The new primary promise is the one-link catalogue; exact hierarchy and placement remain for owner approval.
- Landing-page purpose: explain the seller problem, show real QuickShop product/storefront proof, explain current capabilities honestly, make pricing clear, answer practical questions, and guide a vendor from signup and email verification through first setup, product publishing, activation/payment and sharing the public store link.
- Primary audience: sellers already using WhatsApp and Instagram. QuickShop is the organised product home behind those channels, not a replacement for them. Marketplace discovery remains a supporting channel while the marketplace is in trial mode. Do not promise guaranteed sales, a large buyer audience, automatic social posting or unverified capabilities.
- Current recorded standard pricing decision: **₦3,000 quarterly**. The first 10 free-for-life offer has ended. Two remaining founder-tier places retain ₦1,500 once-for-life where applicable and must not be advertised publicly. No double activation fee. No approved handover decision supports ₦2,500 for the first three months or ₦1,500 monthly. Do not silently substitute either proposal or change payment/activation logic; owner approval is required to change the recorded offer.
- A separate older audit note recorded inconsistent legacy copy: the landing page said ₦1,500/month, Share Catalog said ₦1,500 once-for-life, and the activation RPC granted 30 days. Treat that as a historical discrepancy, not the current approved offer; the later explicit pricing decision of ₦3,000 quarterly supersedes those old copy references. It explains why old wording must be checked before reusing it.
- The handover records an activation wall/payment flow and a historical audit finding that the activation RPC grants 30 days. That historical implementation finding does not, by itself, establish the current public pricing/renewal offer. Before writing precise activation or renewal copy, verify current production payment amount, entitlement duration, renewal interval, payment confirmation/admin process and whether a separate activation fee exists.
- The supplied `QuickShop Marketing Strategy` (2026-12-14) recommends this landing structure: promise; seller problem; solution; real customer storefront proof; audience/use cases; pricing; FAQs; final CTA. Use real QuickShop screenshots and vendor examples only with permission.
- This was a planning checkpoint only when written. PR #39 subsequently implemented the approved landing-page and quarterly-pricing copy changes; see the 2026-12-15 active-workstream entry below. No payment, activation or entitlement logic was changed.


## 2026-12-14 — PR #37 merged and production-released

- PR #37 merge SHA: `408772d87418fd878e3b654736acb647d573d581`; production Vercel deployment `dpl_7Wir2FwobLUCcB6Gq4m8nw6Vk7h1` is READY for the exact SHA. Production aliases include `quickshopper.vercel.app`.
- Vendor-first identity presentation is live: tagline before store name, stronger two-line store name, vendor-only browser/social title, and vendor-focused store-link card. This is the released baseline; subsequent work may refine the storefront but must preserve URL identity and legacy-link compatibility.
- No database migration or production data change was part of PR #37.

## Historical implementation record — PR #38 buyer-friendly public storefront polish (merged; see current release entry above)

- Active branch: `design/premium-storefront-buyer-experience-2026-12-14`, based directly on main `408772d87418fd878e3b654736acb647d573d581`.
- Requested correction: restore the tagline to its former supporting position after the store name and status row. Keep it wrapped, small, subdued and visually secondary.
- Visual refinement in `catalog.js`: retain the existing dark QuickShop identity; give the storefront search/filter/results area a consistent content width; keep a comfortable two-column product grid on phones, expand to three columns at 620px and four at 980px; refine product-card surfaces, category labels, price emphasis and add-to-cart controls. Loading skeletons follow the same responsive grid.
- Added `tests/storefront-presentation.test.js` to exercise emitted CSS and guard tagline hierarchy/wrapping and responsive product-grid/card treatment.
- No changes to product/catalogue queries, cache/freshness/Realtime, Supabase egress, cart state, WhatsApp ordering, store URL allocation/legacy aliases, service-worker caching, schema/data or production settings.
- Historical pre-merge checkpoint only; superseded by the merged/production-released PR #38 entry above. Android preview acceptance is confirmed; desktop/laptop visual acceptance remains outstanding.


## Historical checkpoint — PR #36 storefront startup isolation (merged and production-released; see current release entry above)

- Active branch: `fix/public-store-startup-isolation-2026-12-12`; PR #36 targets `main`. Latest application-code/test head: `0418e51fa34d42d62f945fda14946ba5a931aabc`; current branch/PR head after docs-only reconciliation: `45f48b92ef37f2893fc55b31bc482fe3483ad15c`, based directly on main `1bb8305c8659a3b2e8ff76b2f00c18089e0d2a38` (0 commits behind).
- Root cause: the first inline script classified legacy `?store=`/`?token=` routes but not clean `/<public_slug>` paths. The API already injected `qs-cat-early`, but the inline script ignored it and still applied `mode-app` + `qs-startup-pending` when `qs_session_active=true`. CSS then allowed the vendor shell to appear, and the vendor-only boot-recovery watchdog could show its reconnect panel on a public storefront.
- A second recovery path used the same generic heading for storefront bundle failures and timed out after 15 seconds. A timed-out script could still load later while leaving the Retry panel on top.
- Fix on PR #36: classify lowercase alphanumeric one-segment store paths before first paint; let storefront CSS override later vendor-mode toggles; the 12-second watchdog now reports a storefront-specific failure only if `qs-init.js` itself has not initialized, while the 20-second vendor watchdog excludes catalog routes. Catalog bundle timeout is 30 seconds; actual load errors get a storefront-specific heading; late script success clears a stale recovery panel.
- Follow-up signed-in preview issue: the customer catalogue started `get_vendor_phone` concurrently but then awaited that optional RPC before hiding the product skeleton and rendering products. This was a real unbounded render dependency; an authenticated session may introduce token-refresh/network delay, although the precise runtime cause on the owner's device was not independently observable. The phone lookup now resolves in the background via `Promise.resolve(thenable).then(...)`; catalog rendering does not wait for it, and WhatsApp uses the saved number if/when it arrives (otherwise the existing generic WhatsApp fallback remains). Added `tests/catalog-phone-nonblocking.test.js` with deferred-promise success/failure behaviour tests.
- Because the application shell was already previewed with v2.1.16, this follow-up bumps only the app-shell cache to `qs-v2.1.17` and versions the clean-route loader/catalog script query strings to `2.1.17`, so an already-controlled preview/PWA cannot retain the older catalogue bundle.
- Added real-index JSDOM tests for clean URLs with saved vendor session, signed-out state, and stale auth intent; mutation guard; CSS late-toggle assertion; plus behavioural watchdog, late-script recovery and route-specific title tests.
- Follow-up Regression guards #1722 passed **269/269** tests and undefined-identifier checks; isolated public-store migration validation run #221 passed. Earlier PR #36 boot/navigation checks passed on the startup-isolation implementation before the catalog phone lookup follow-up.
- Exact application-code/test-head Vercel preview deployment `dpl_HgewJQ8nJrL5L8YxXSC6Dywy36Ur` is READY for `0418e51fa34d42d62f945fda14946ba5a931aabc`: `https://quickshopper-mukgs4usi-moyinks-projects-5a3815db.vercel.app/`; test route is `/moyinksvybezz`. Later commits are documentation-only.
- `catalog.js` changes only optional `get_vendor_phone` RPC sequencing: it resolves in the background and cannot delay catalog rendering. No changes to storefront product queries, local snapshot, lightweight metadata reconciliation, vendor-scoped Realtime, marketplace snapshot/freshness logic, `search.html`, or `indexeddb_sync.js`. No Supabase schema/data changes. `sw.js` changes only the app-shell cache version to `qs-v2.1.17`; image and marketplace cache names/strategies remain unchanged. No measured billed-egress comparison was made.
- At the time of this checkpoint, owner Android/PWA smoke testing and release approval were outstanding. Superseded: PR #36 was subsequently merged and production-released; the owner confirmed public storefront, vendor login and store navigation on Android on 2026-12-14.

## 2026-12-12 — PR #34 merged: existing-vendor QuickShop Store Upgrade

- PR #34 was marked ready and squash-merged into `main`: `bc38735949e330f0458e39c735b1fdb51e78bf99`. The PR is closed and merged.
- Owner completed authenticated preview QA and confirmed the existing-vendor invitation and Settings flow worked as expected.
- Exact pre-merge PR head: `8708a9b8b2dc3ffba45a48698412fb886b0f1760`. Regression guards run #1649 passed **260/260** tests; undefined-identifier lint passed. Boot/navigation reliability run #213 passed. Isolated public-store PostgreSQL migration validation run #151 passed. No production database was accessed or changed by that isolated validation.
- Scope: eligible pre-cutoff existing active vendors only; non-blocking post-login invitation; Settings attention marker and persistent Settings entry; reuse existing business-name and WhatsApp fields; preserve existing permanent public slugs and legacy UUID/slug/token links; allocate a new clean slug only after explicit vendor confirmation through the existing authenticated allocator.
- Dismissal remains a presentation preference in Auth user metadata, not authorization. The login lookup is gated by immutable Auth created_at and dismissal state, runs once per user per page lifetime, and does not block app startup or catalogue/storefront sync.
- Phone handling preserves saved values when blank, validates international format without guessing a country code, rejects Nigerian local-prefix and trunk-zero formats, and continues to resolve customer WhatsApp destinations through the existing `get_vendor_phone` path.
- No schema migration, direct `public_slug` write, vendor backfill, production data mutation, production configuration change, or catalogue/egress/service-worker change was part of PR #34.
- Vercel production deployment `dpl_CbTXSJVagm9yyUqt4zPdTT2ot7kv` subsequently reached **READY** for the exact merge SHA `bc38735949e330f0458e39c735b1fdb51e78bf99`; production aliases include `quickshopper.vercel.app` and `quickshoppify.vercel.app`. A post-deployment HTTP/functional smoke check remains outstanding.
- The historical PR #34 in-progress and end-of-session sections later in this file describe earlier states and are superseded by this completed-release entry.

## 2026-12-11 — PR #33 clean public store URLs and social previews (merged and production-released)

- Merge SHA: `9350e1b8378cde7ff7bbfd88ac55d35f5c44afc1`. The final docs-only main SHA is `579a39180f02392319a5d39ca8d874efe3c0a09a`.
- Migration `supabase/migrations/20261211161000_clean_public_store_identity.sql` is applied to production project `wicpvvypqpaljuexmczi`; migration history records `20261211163153`. Read-only verification confirmed the security-invoker view, least-privilege `public_slug` access, allocator/resolver grants and both profile triggers. No public slug backfill occurred; allocation is lazy on vendor share/upgrade.
- Production deployment `dpl_FNmfBd884dPEe4VEUeqBTHooyXgF` is READY with production aliases. The PR merge deployment was `dpl_2vPZk87FUkMV26ZoPJnc2LnNmc2k`.
- Exact application head `083df3e5817eecccc0b76bc71dc4fab9f2e74623`: 249 regression guards passed, undefined-identifier lint passed, boot/navigation reliability passed on browser-code head `2d94dc721de96047451bef60bcc7af454b07f48b`, and isolated PostgreSQL 16 migration validation passed (including concurrent allocation and stale-client legacy-alias preservation).
- Rollback compatibility is important: the legacy alias trigger restores an established `slug` if an older app tries to clear it, rather than rejecting the whole profile update. Keep the additive schema and clean-route handler/rewrites while any clean URLs may have been shared.
- No real vendor slug was allocated by migration/backfill. Actual production crawler HTTP response and physical Android/iPhone Safari acceptance remain unverified. Do not claim those tests passed.


## Completed implementation — barcode scanner result routing, duplicate prevention and flashlight (2026-12-10)

- PR #31 is merged to `main` as `fd78737fbec9333ebfc6572d2b8c5f0bc5f9ee8e`; the owner confirmed physical Android scanner and flashlight testing passed.
- The implementation uses native BarcodeDetector handoff with ZXing fallback, duplicate protection, explicit unknown-product Add Product action, and capability-gated torch control on the active stream.
- The merge did not itself initiate a production deployment. Do not infer production deployment status from the merge.
- The earlier branch/preview/test notes below are historical implementation records, not an active branch or outstanding scanner release gate. Do not reopen absent a new reproducible failure.

## Completed release — vendor listing public-read RLS hardening (2026-12-10)

### Original exposure and resolution
- Production Supabase project: `wicpvvypqpaljuexmczi`.
- Before the release, `public.qs_vendor_listings` had a blanket `qs_listings_read_all` policy (`FOR SELECT TO public USING (true)`), exposing every listing row to anonymous and authenticated API roles. PR #29 replaced it with the eligibility-scoped `qs_listings_read_eligible` policy.
- Read-only production count: 644 listing rows: 467 currently eligible vendor rows, 169 rows belonging to inactive vendors, 8 orphan rows with no matching profile, and 0 expired-but-active rows. Thus 177 rows are outside the current active-vendor marketplace entitlement boundary.
- `qs_market_eligible_vendors_v2` defines eligibility as `is_active = true` and (founder OR no expiry OR expiry >= now()). The applied RLS predicate mirrors that exact rule.
- `qs_market_offers_v2` and `qs_market_product_category_membership_v2` are security-invoker projections. Public and authenticated clients read these curated views; the browser does not query `qs_vendor_listings` directly for marketplace browsing.
- The canonical registration path does contain a direct authenticated owner update of `qs_vendor_listings.image_url` in `canonical.js`. Product sync also writes listing rows through the authenticated `qs_upsert_products_and_listings_v3` SECURITY DEFINER RPC. Product deletion RPCs remove the vendor's own rows.
- Existing `qs_listings_write_own` is an ALL policy scoped by `auth.uid() = vendor_id`; it also provides an authenticated vendor's own-row access, including if their store becomes inactive. It must remain intact.

### Applied isolated change
- Migration: `supabase/migrations/20261210065029_restrict_public_vendor_listing_reads.sql`.
- Drops only `qs_listings_read_all` and replaces it with a SELECT policy for `anon, authenticated` requiring the matching vendor profile to be active and founder/unexpired.
- Leaves table grants unchanged because the security-invoker marketplace views need underlying SELECT access. Leaves `qs_listings_write_own`, all RPCs, product/storefront views, vendor data, and client code unchanged.
- Automated contract test: `tests/vendor-listings-rls-migration.test.js`.
- Read-only live role-simulation script: `tests/vendor-listings-rls-live-verification.sql`. It checks anonymous filtering, authenticated non-owner filtering, and authenticated owner access for a real inactive vendor, inside a read-only transaction rolled back at the end.
- **Production migration applied with owner approval:** Supabase migration history records version `20261210065029` as `restrict_public_vendor_listing_reads`. The repository migration filename is aligned to that exact version to prevent a duplicate re-application on future deploys.
- Rollback, if the migration is later applied: drop `qs_listings_read_eligible` and recreate `qs_listings_read_all` as `FOR SELECT TO public USING (true)`. Only do so if the owner requests rollback; this restores the original exposure.

### Scope and regression invariants
- Public marketplace browsing must continue to work through the existing invoker views for active eligible vendors.
- Anonymous and non-owner authenticated callers must not see listing rows for inactive, expired, or orphan vendors.
- An authenticated vendor must still see/update their own listing row through the existing owner policy, even if the vendor is inactive.
- Do not alter marketplace offer/category projections, storefront stock/image eligibility, egress/cache behaviour, product sync RPCs, or product/sales mutation semantics.
- Do not revoke table grants in this change; that would break security-invoker views and/or owner operations.

---


## Add Product draft lifecycle hotfix — 2026-11-07

- Branch: `hotfix/add-product-draft-lifecycle`; PR #8 merged into `main` on 2026-11-07. Merge commit: `e1b25695af50c6ee390eb15f9c4a0a9a1f45f6a9`.
- Confirmed causes: shared panel cleanup called `hideAddForm()` while the workspace was already closed; that function saved default cost/quantity values before checking visibility. The draft-content predicate counted those remembered defaults as real content. Pending autosave timers were not cancelled by discard/removal, allowing a removed draft to be written back.
- Hotfix changes: make closed-workspace cleanup a no-op; only persist drafts containing meaningful product information (name, barcode, price, description, or image); centralize autosave cancellation and invoke it during clear/discard/remove/restore; guard scheduled saves to the open add workspace; restore saved field values without scheduling an unnecessary immediate rewrite.
- Scope: `inventory.js`, regression guard tests, and this handover note only. No schema, Supabase, product, stock, sales, auth, referral, or vendor-account mutations.
- Additional confirmed regression during preview: the first hotfix edit left orphaned lines/braces in `hideAddForm()`; `inventory.js` therefore failed to parse and the entire inventory IIFE did not execute, leaving the inventory view blank and controls inert. Corrected surgically in commit `a668ad2b605e39eafbebac308f6fddf762fd8277`; no draft-lifecycle logic was otherwise changed by that correction.
- A syntax regression guard was added in commit `bb1136c2867f7a9c5dfc97979ccacbc50ff48d27`, using `vm.Script` to parse `inventory.js` as part of the test suite.
- Latest PR-head verification: GitHub Actions run `42361862489` (run #300) completed successfully; the regression suite passed. The latest PR preview deployment `dpl_FrVQsfh5dDSBTtdZf7DdWtgB9g29` reached `READY` for source commit `47b1e7f9841783ab6689e5d7c107a281f6c9f9d5`. The user confirmed all preview tests passed.
- PR #8 merged successfully. Production deployment `dpl_E3Q1dbczVXkQ9eWic7oonKPXoGas` is `READY` for exact `main` merge commit `e1b25695af50c6ee390eb15f9c4a0a9a1f45f6a9`, with production aliases including `quickshopper.vercel.app`.
- A rollback branch `backup/main-before-pr8-2026-11-07` preserves the exact pre-PR8 main SHA `3d68545d507da9b8d1466edda9d8b8d5a565daaa`. Previous production deployment `dpl_6WmW9mzGsyJcYgMLFGH49nayG87q` is `READY` for that same SHA. For fast recovery, roll back Vercel to that deployment; source-control recovery is to revert merge commit `e1b25695af50c6ee390eb15f9c4a0a9a1f45f6a9`.
- PR #8 changed only `inventory.js`, regression tests, `handover.md`, and `regression.md`; no schema/Supabase/product/stock/sales/auth/referral/vendor-account data mutations. No database rollback is required.
- The user confirmed all preview checks passed **and subsequently confirmed the post-merge production smoke test passed**. Do not treat production smoke as outstanding unless a new regression is reported.
- Device-local recovery note: already-created phantom drafts may remain in a vendor's localStorage. The new meaningful-content validation prevents cost/quantity-only records from prompting; do not bulk-delete vendor storage or touch server data.
- Rollback: revert the hotfix commit; no database rollback required.

## 0. Immediate priorities — current status 2026-12-12

1. **PR #34 is merged.** Main is `bc38735949e330f0458e39c735b1fdb51e78bf99`. Do not continue work on the merged feature branch or reopen the store-upgrade implementation absent a reproducible defect.
2. **Verify the PR #34 production deployment.** Vercel deployment `dpl_CbTXSJVagm9yyUqt4zPdTT2ot7kv` was BUILDING for the exact merge SHA at the last check. Confirm READY and exact source SHA, then perform safe post-deployment smoke checks. No production Supabase migration or data backfill is expected for PR #34.
3. **Preserve PR #33 clean public URLs**, legacy UUID/slug/token compatibility, secure lazy slug allocation and crawler metadata. Reopen only on new evidence.
4. **Preserve PR #32 marketplace-to-WhatsApp ordering**, PR #31 scanner/flashlight, PR #29 vendor-listing RLS, and the earlier onboarding, CSV, privacy and catalogue egress/freshness decisions.
5. **After deployment verification**, choose the next workstream from measured user/business impact. Do not infer a new priority from stale historical notes below.
6. Earlier security follow-ups remain separate. Supabase leaked-password protection remains a Free-tier limitation; GraphQL visibility warnings require object-by-object review.

## 1. Product, workflow and non-negotiable engineering rules

QuickShop is an active vendor/buyer marketplace PWA built with GitHub, Vercel previews and Supabase. The user is building it as a serious income-generating product. They prefer a professional, modern, restrained product experience—not a wholesale redesign when asking for operational improvements.

### Working discipline
- Read current source, history, live schema/config where relevant, and tests before writing.
- Establish exact branch HEAD and compare it with `main`; never infer state from old conversation summaries.
- Use a dedicated feature branch for each coherent workstream. Do not create multiple competing branches for one incremental fix.
- Preserve working behaviour. Make the smallest change that fixes the proven root cause.
- Trace async JavaScript and event lifecycles atomically: entry point → state → effect/listener → network request → response → render/cache.
- Identify affected surfaces and edge cases before implementation; explicitly inspect logged-out and logged-in vendor flows.
- Add/update automated regression guards and manual QA instructions before considering a fix complete.
- Run relevant tests, syntax checks, `git diff --check`, and inspect the complete diff. Test the Vercel preview on mobile, especially Android browser navigation.
- A passing source-pattern test or Vercel READY status is not sufficient evidence of correctness.
- Preserve rollback safety. Record exact commits, branch, preview, checks and known limitations.
- Never merge or deploy production without the user's explicit approval.
- Do not ask the user to repeat context already in this handover. The user is on ChatGPT Free and often uses a small Android phone; batch independent read-only work efficiently, but do not batch risky edits or omit verification.
- Keep communication clear: state what is proven, what is only a hypothesis, what was changed, what remains, and whether user action is required. Do not leave the user stranded after tool limitations/timeouts.

### Product/business facts
- The first-10-vendors free-for-life offer is finished.
- The remaining two founder-tier vendors are still eligible for ₦1,500 once-for-life. Do not advertise this scarcity offer on the landing page.
- Next standard price selected by the user: ₦3,000 quarterly.
- No double activation fee. Do not re-open pricing unless asked.
- User wants public posts about genuine engineering improvements; do not exaggerate results or claim measured savings without measurements.

## 2. WP10 — Add Product workspace and form

> **Status correction — 2026-12-10 (supersedes the historical open-WP10 notes below):** The core WP10 workspace, draft lifecycle, and Back behaviour have been implemented and incorporated into `main`. Do not reopen WP10 as an unfinished workstream based on the older notes in this section.
>
> - **Draft save/resume and explicit discard confirmation:** merged in PR #8 on 2026-11-07; merge commit `e1b25695af50c6ee390eb15f9c4a0a9a1f45f6a9`. The vendor-scoped device-local draft is offered through Resume/Clear controls when Add Product is reopened. The workspace does not automatically reopen after a page refresh; the vendor returns to the restored app view and can reopen Add Product to resume or clear the draft.
> - **Workspace Back and browser/device Back:** current `main` includes the workspace-aware Back handling and history/view restoration. The workspace's own Back control closes it; browser/device Back is handled separately by the app history path.
> - **Draft lifecycle hotfix:** current `main` prevents closed-workspace cleanup from creating phantom drafts, excludes remembered defaults from meaningful-draft detection, and cancels pending autosaves during discard/removal/restore.
> - **Later Add Product UX work:** current `main` includes background-scroll locking and exact scroll restoration, a single inner scroll surface with safe-area padding, no automatic Android keyboard on open, and rapid-reopen protection.
> - **Save/queue ordering:** current `main` commits Add/Edit Product mutations to IndexedDB before applying the live local state. Bulk CSV import is a separate path and remains explicitly documented as a follow-up; do not conflate it with WP10.
> - **Deferred, not outstanding WP10 blockers:** a broad form/transition redesign and inventory-header hierarchy polish were not part of the core WP10 delivery. Keep them as separately prioritized UX work, not as evidence that draft persistence or Back is still unfixed.
>
> The older branch/preview observations and “must re-verify” status below are historical investigation records. They must not override this current-main status. Reopen any delivered behaviour only if new reproducible evidence shows a regression.

### Historical implementation checkpoint (superseded; retained for audit trail)
- Branch: `design/quickshop-ui-refinement`
- Last previously reported commit: `e616e21b2f55377f6c57cf1658051b2a8db3d52b` (re-fetch current branch HEAD; do not assume this is still HEAD).
- Previously reported Vercel preview: https://quickshopper-bst883j2s-moyinks-projects-5a3815db.vercel.app (verify it still corresponds to the current branch commit).
- Previous report: Vercel READY; 34/34 regression tests passed; real mobile/browser QA still pending.
- The latest repository comparison observed during this handover: branch is 9 commits ahead of `main`, 0 behind. Changed files included `appss.js`, `document.md`, `index.html`, `inventory.js`, `styless.css`, and `tests/regression-guards.test.js`. Re-run comparison before any write.

### Historical preview observations (resolved by later work; retained for audit trail)
The user manually opened the WP10 preview and confirmed:
1. Add Product screen is now full-screen. **This is good and should be preserved.**
2. Entered values do not appear after a page refresh. The user expects draft progress to be saved/resumable, so determine whether this is a real persistence defect or a draft not being restored/rendered.
3. The page's own Back button does not work.
4. Refreshing the Add Product page navigates back to Home.
5. Navigating back to Inventory and tapping Add Product does not open a fresh/resumable Add Product screen with the expected draft prompt.
6. Expected behaviour: leaving the Add Product page via its Back control should tell the vendor their progress has been saved (non-disruptive confirmation). When they tap Add Product again, they should be offered **Continue draft** or **Clear draft**. Clearing must require an intentional action/confirmation and must not silently discard work.
7. Browser/device Back must not be used to control form-field progression. The earlier agreed direction was explicit in-form navigation (e.g. arrows/next controls) for field progression; page navigation/back is separate.
8. User asks whether progress can be saved and resumed; this is approved in principle, but implementation must be robust and maintainable. Avoid complex persistence unless its lifecycle and isolation are proven.

### Historical investigation checklist (use only if a delivered behaviour regresses)
- Trace Add Product route entry, refresh/deep-link handling, history state, app shell routing and Back button handler.
- Trace draft creation, debounce/autosave, storage key, user/vendor scoping, hydration order, validation, image/file handling, successful save cleanup and explicit discard.
- Determine why refresh falls back to Home and why the Back control is inert. Do not paper over by adding another navigation handler without identifying competing handlers.
- Check new and existing vendors; logged-in vendor identity changes; logout/login as another account; multiple tabs; browser refresh; browser Back/Forward; PWA standalone; offline/online; interrupted upload; image picker/app switching; failed validation; save failure; successful product creation; duplicate submission.
- Drafts must never leak across vendors/accounts. Do not store sensitive credentials. Decide whether image blobs can safely persist in the chosen storage; if not, clearly preserve text/metadata and explain image re-selection without losing other fields.
- Avoid a draft being deleted on refresh, route change, failed upload, or auth restoration. Clear only after confirmed successful product creation or explicit user discard.
- Keep existing add/edit product logic, scanner, validation, image fields, offline sync queue and inventory semantics intact unless the exact change requires a reviewed adjustment.

### Image-first product creation idea (product exploration, not yet approved implementation)
The user is exploring a simpler bulk-friendly flow:
- Let vendors choose a creation method based on whether they already have product pictures.
- A picture-first path could resemble WhatsApp: select/take a photo first, then type a caption/description; the caption becomes the product details/description shown under the product.
- Retain the existing details-first path for vendors who prefer entering the name/details before selecting pictures.
- The goal is less friction, easier onboarding and adding many products, not a generic redesign.
- This is a product proposal only. Do not implement until the existing Add Product flow and draft persistence are understood, and UX/data mapping, image handling, multiple-photo behaviour, product name/description/price/quantity requirements, validation, upload failure/retry, and bulk creation implications have been assessed.
- Do not assume WhatsApp-style caption should replace the product name. Determine the cleanest mapping and ask the user if a product decision materially affects data or UX.
- Any new path must feed the existing canonical product creation/save pipeline, not fork business logic.

### Historical scope notes
- WP10-B: Add Product workspace and add-only autosave; shared product form moved into workspace while preserving existing save logic.
- Existing scanner, validation, image fields and offline sync queue reportedly preserved.
- Drafts reportedly isolated by user, resumable/discardable and cleared after successful creation. The user's latest test indicates this behaviour is not working end-to-end; verify source and actual preview rather than trusting prior claims.
- Remaining WP10-C: browser/device Back and history navigation root-cause investigation.
- WP10-D: form redesign.
- WP10-E: inventory header hierarchy.
- R5: save path reportedly contains an awaited pending-change operation without an outer catch. Re-inspect current code and decide whether this is still present and how to handle safely.

## 3A. Egress investigation status — 2026-11-08

### Supabase Usage evidence supplied by the user
- Current billing cycle shown: **22 Oct 2026 → 22 Nov 2026** on the Free Plan.
- Supabase Usage Summary shows **Cached Egress: 6.803 / 5 GB (136%)**, with **1.80 GB overage**.
- Normal **Egress: 0.356 / 5 GB (7%)**.
- The Egress daily chart shows a large **29 Oct** total-traffic spike and a particularly large **1 Nov** cached-egress spike.
- Cached Egress daily tooltip showed **2.984 GB on 1 Nov 2026**.
- The visible Egress chart tooltip on 29 Oct showed Storage Egress 40.077 MB (61.6%), PostgREST Egress 22.476 MB (34.5%), Auth 168.787 KB (0.3%), and Realtime 2.359 MB (3.6%). This tooltip is for total egress on 29 Oct, not the 1 Nov cached-egress spike.
- The user reports that the Usage UI does not expose a further per-service breakdown for the 1 Nov cached-egress spike from the available chart.
- This proves the organization has exceeded the Free Plan cached-egress allowance and that cached egress is the dominant usage category in the current billing cycle. It does **not** by itself prove which QuickShop route/resource caused the spike.

### Operational interpretation
- The immediate objective is to reduce **future** egress before the Supabase restriction warning date of **14 Nov 2026**, not to recover already-consumed bandwidth.
- Do not delete vendor/product data, images, or database records merely to reduce egress.
- Treat preview traffic as real Supabase traffic when previews point at the production Supabase project. A new Vercel preview deployment itself is not inherently the problem; the requests made by that preview are what matter.
- Marketplace remains a high-priority hypothesis because it repeatedly fetches public catalogue data/images and has previously observed reload/invalidation behaviour. It is not yet a proven root cause.
- The Free Plan warning does not mean QuickShop is permanently ended on 14 Nov. If usage is corrected, the restriction risk can be reassessed; if a restriction is applied, upgrading or waiting for the next billing reset are separate recovery paths. Do not promise uninterrupted service without checking the current Supabase account status.

### Investigation branch / safety
- Branch: `investigate/supabase-egress-catalogue-2026-11-07`
- Branch base: `cebdac1976ce2423b386d48cd8bd2969ba01aa06`
- The production RLS policy migration was applied with owner approval. Verification used `BEGIN READ ONLY` transactions and `ROLLBACK`; no vendor/product/listing records, storage objects, application code, or client configuration were changed.
- Next evidence target: quantify marketplace/catalogue request counts and response bytes by journey; inspect Storage image requests and image dimensions; trace duplicate catalogue fetches, realtime-triggered reloads, pageshow/visibility refreshes, service-worker behavior, and preview traffic.
- Only after the request/byte source is established should a surgical optimization be implemented.

## 3. Urgent workstream — Supabase egress, marketplace and catalogue caching

### User's goal
Optimize QuickShop's operating cost to the barest practical level while retaining the aura and reliability of a high-quality marketplace. Do not change layouts or visual identity merely to optimize. Make unnecessary work difficult to trigger and correctness easy to verify.

The marketplace should not fetch the same unchanged catalogue/images on every refresh. Existing **Load More** remains the explicit mechanism for requesting more products. Product order must be stable. Vendor changes should be detected cheaply and only necessary data refreshed.

### Evidence already collected (not final diagnosis)
Supabase project ref: `wicpvvypqpaljuexmczi` (QuickShop).
- Available sampled edge logs: approximately 3,616 Storage image GETs and ~623.61 MiB estimated response content.
- Most sampled image requests were under `/storage/v1/object/public/user_images/...`.
- About 98.5% of sampled requests were marked CDN cache HIT.
- Sampled database REST response bytes were almost zero.
- This is log-window content-length estimation, **not** the authoritative billed egress total.
- User saw a day above 2 GB approximately 2–3 days before the initial Nov 6 investigation (likely around Nov 3–4, but verify exact date and timezone). The sampled 24-hour logs did not cover that historical day. Retrieve official Supabase Usage daily breakdown and distinguish cached vs uncached egress/services before attributing the incident.
- Do not state that cached responses are free. Confirm current billing definitions/plan and usage for this project.

### Source-level findings already observed on `design/quickshop-ui-refinement` (re-fetch and verify exact current code)
1. `search.html` marketplace feed uses a `weightedShuffle()`/quality-bucket mechanism with `Math.random()`. Its first-page memo is in-memory only; a fresh page load loses it. This explains random product rearrangement across refreshes. It does not by itself prove the egress spike.
2. `sw.js` marketplace-table handling was observed as network-first: cached successful responses are stored, but online refresh still requests Supabase. Existing cache does not currently guarantee an offline/cache-first hit on normal reload.
3. `search.html` has `pageshow` and `visibilitychange` freshness handling. On qualifying returns it clears in-session product memo/prefetch state, marks stores unloaded, then schedules route reload after ~220ms.
4. A PostgreSQL changes subscription on the whole `products` table can trigger the same broad cache invalidation/route reload. Determine subscription filter, event volume and intended behaviour; do not remove realtime blindly.
5. Marketplace surfaces include home feed, categories, store listings, search results and product detail. Audit each separately.
6. `qs_active_stores_v2.last_product_update` was observed as NULL in its definition/result, so it cannot currently be assumed to be a reliable freshness cursor.
7. `qs_get_store` is an existing public storefront fast path returning store profile and available products together; fallback fetches profile and products separately. Preserve access rules and response contract.
8. Public catalogue views and `qs_get_store` were observed to exclude `qty <= 0`; marketplace offers view also filters unavailable stock. These are existing business rules.
9. Storefront `catalog.js` has its own product loading and realtime behaviour, including a vendor-filtered subscription; it must be audited separately.
10. Authenticated vendor app has its own cloud sync. A visibility return after its five-minute throttle may sync products, sales, notes, categories and audit logs. Preserve this system and test logged-in vendors browsing their own catalogue/marketplace.
11. Marketplace product cards did not visibly set explicit lazy image loading in the inspected sections; verify exact current rendering and network behaviour before changing.
12. Public vendor storefront may load all available products rather than page them; measure real payloads and assess backwards-compatible pagination. Do not change without understanding shared links/cart behaviour.

### Required scope and edge cases — inspect BEFORE any fix
- Logged-out marketplace visitor, logged-in buyer/vendor, vendor viewing their own public catalogue, vendor viewing another vendor's catalogue, and account switching.
- Cold return (new browser/session), hot return (same tab/app after backgrounding), refresh, Back/Forward, PWA standalone, multiple tabs, offline/online restoration, slow/failed network.
- Home feed, category feed, search, store list, product detail, public vendor storefront, authenticated vendor inventory/catalogue, cart and checkout.
- New canonical product vs new vendor offer on an existing canonical product. A new offer may not create a new canonical product; notification logic must not miss it.
- Edited name/details/price/images, quantity/stock change, sold out, deleted, vendor inactive/suspended/entitlement change, offer added/removed, vendor ownership/visibility changes.
- Pagination under concurrent inserts/deletes/edits; stable order with unique tie-breaker; no duplicates/skips; Load More fetches only next page.
- Cart correctness: updated price/stock, quantity caps, removed/deleted/sold-out item behaviour and existing vendor/source context.
- Image cache key/versioning, public URL stability, compression/resizing, lazy loading, browser cache headers, CDN cache hit/miss and origin/billed egress. Don't mutate image URLs without reviewing old cached URLs and upload pipeline.
- Realtime subscriptions: scope/filter, duplicate subscriptions, event bursts, debounce/coalescing, cleanup on navigation, cross-vendor blast radius. Realtime should ideally signal that a freshness check is needed, not force every client to refetch the whole catalogue.
- Service-worker cache strategy, cache versioning, stale-while-revalidate vs network-first vs cache-first, invalidation and logout/account separation. Never serve private vendor data from shared public cache.
- Supabase RLS, view/function grants, public RPC response shape, pagination and indexes. Any schema migration requires separate review and explicit approval where risk warrants it.
- Browser storage limits/eviction, stale cache fallback, clock skew and first-visit baseline. A lightweight freshness signal must be authoritative and inexpensive.

### Desired user experience
- On return to marketplace, show valid cached catalogue immediately, preserving the customer's place/order where appropriate.
- Run a lightweight, cheap change check rather than re-downloading all product rows/images.
- If relevant new products/offers have been added, show a subtle, non-intrusive, dismissible prompt/dropdown such as “Some vendors added new products” with an explicit “View new arrivals” action. Do not interrupt browsing or force an update.
- Existing catalogue remains usable when prompt is dismissed. Do not repeat the same prompt on every render; persist an appropriate seen/dismissed watermark per user/session/device without leaking accounts.
- “View new arrivals” fetches only relevant new items and integrates them without silently reshuffling the existing catalogue.
- Existing Load More remains deliberate and fetches only the next page.
- Edits, stock changes, sold-out items, deletions and vendor eligibility changes must remain correct and visible according to existing business rules; do not treat them as “new arrivals.”
- The same correctness must apply when a logged-in vendor browses marketplace and their own/another public catalogue. Authenticated app sync remains separate and must not be broken.

### Architecture direction (hypothesis, not permission to implement blindly)
- First establish measured baseline request counts/bytes for each user journey.
- Fix deterministic ordering and pagination first where it affects cache correctness.
- Evaluate persistent browser/service-worker cache for public catalogue responses, including safe freshness validation.
- Use cheap authoritative catalogue revision/change feed or timestamps only after confirming reliable data model. Current `last_product_update` field was observed NULL and is not sufficient.
- Consider targeted invalidation and coalesced realtime signals, not whole-feed reloads on every product event.
- Apply image lazy loading, appropriately sized derivatives and stable versioned URLs only after tracing image upload and display pipeline.
- Redis is **not** the first step. Browser/CDN caching and query/request reduction are separate. Add Redis only if measured repeated shared server-side queries justify the extra service, cost, invalidation complexity and operational burden.

## 4. Regression guardrails required

Add tests for actual invariants, not brittle source-string presence alone:
- deterministic ordering for identical dataset; unique tie-breaker;
- pagination cursor/order has no duplicates/skips under defined concurrent-change semantics;
- first visit fetches intended first page once;
- hot/cold return does not trigger duplicate full catalogue loads;
- refresh reuses valid cache and performs only the agreed lightweight freshness check;
- Load More fetches only the next page;
- new canonical product and new offer on existing canonical product are detected correctly;
- edits update fields; stock change caps cart; sold-out/deleted products disappear; vendor eligibility remains enforced;
- one vendor event cannot cause unnecessary broad refetches for unrelated vendors;
- subscriptions are deduplicated and cleaned up;
- public cache cannot leak authenticated/private data across users or accounts;
- logged-in vendor marketplace and own/other storefront paths work;
- images lazy-load and use appropriate stable cache keys without stale-image bugs;
- offline fallback and online recovery work;
- service-worker cache version changes and invalidation work;
- Add Product draft is isolated by account, survives refresh/navigation as designed, restores predictably, and clears only after success/explicit discard;
- Back button and browser/device Back are distinct and both behave correctly;
- no regression to scanner, validation, image uploads, offline sync, stock, cart, checkout, referrals or auth.
Keep deterministic automated tests plus a written manual Android/mobile preview checklist. Record actual request counts and response sizes before/after; don't claim savings without measurements.

## 5. Documentation and public engineering log

- `handover.md` (this file): first-read operational context, current state, priorities, exact stopping point, acceptance criteria, unresolved questions and next actions.
- `document.md`: product behaviour/architecture decisions and durable design principles. Inspect its current actual content before assuming it is a product spec; it was previously titled “QuickShop Regression Guardrails,” so consider correcting its role/name only after review.
- `regression.md`: regression history, release gates and manual/automated test results.
- Maintain a dated engineering work log (create only after checking whether one already exists) with evidence, hypothesis vs confirmed root cause, changes, commits, preview, tests, metrics and rollback notes.
- Maintain a public-story/evidence section: problem, user/business impact, investigation, tradeoffs, verified implementation, measured result and safeguards. This feeds future X/LinkedIn posts and portfolio case study. Never publish secrets, user data, internal credentials, or unverified claims.

Portfolio supplied by user: https://moyinks.vercel.app. A previous attempt to retrieve it failed; retry later, do not claim it has been reviewed until successfully inspected.

## 6. Exact next actions for the next engineer/session

1. Read this file, then `document.md`, `regression.md`, and relevant tests.
2. Confirm the post-PR #8 production deployment `dpl_E3Q1dbczVXkQ9eWic7oonKPXoGas` still serves merge SHA `e1b25695af50c6ee390eb15f9c4a0a9a1f45f6a9`; production aliases include `quickshopper.vercel.app`.
3. Complete safe production smoke checks with read-only or authorized test-vendor access. Do not create/edit/sell/restock against a paying vendor's real records.
4. Start the next isolated workstream: Supabase egress, marketplace and catalogue caching (§3). Read `document.md`, `regression.md`, and relevant tests; inspect the current source on main, then create a dedicated branch.
5. First obtain official Supabase Usage daily breakdown for the historical >2 GB day (verify exact date/timezone and service/category), then measure request counts/response sizes for cold/hot marketplace, category/search, product detail, public storefront and logged-in vendor journeys.
6. Trace current service-worker caching, pageshow/visibility refresh, realtime subscriptions, pagination/order, image request/cache headers, public RPC/view payloads and authenticated sync. Keep this read-only until the measured root cause and blast radius are documented.
7. Produce an evidence-backed baseline, edge-case matrix, proposed smallest safe change, rollback plan and test plan before implementation. Ask the user only for product decisions or risky actions that cannot be safely inferred.
8. Implement in small isolated commits, add deterministic regression tests, inspect full diff, deploy preview, test on mobile, report verified outcomes and measured before/after metrics.
9. No further production merge/deploy without explicit approval.

## 7. Status truth table at handover

| Item | Status |
|---|---|
| WP10 full-screen Add Product workspace | User confirmed visually good |
| WP10 draft persistence/resume | Hotfix merged in PR #8; user confirmed preview QA passes; production deployment READY; authenticated production smoke check pending |
| WP10 page Back control | User confirmed latest preview checks pass; production smoke check pending |
| WP10 refresh/deep-link route persistence | User reports refresh returns to Home |
| WP10 return to Inventory then Add Product | User reports it does not open expected draft/resume/clear choice |
| WP10 mobile/browser QA | User confirmed latest preview tests pass; production smoke check pending |
| WP10-C/D/E | Not complete / re-verify |
| Marketplace randomized ordering | Previously found in source; re-verify current branch |
| Service worker network-first marketplace table strategy | Previously found; re-verify current branch |
| Marketplace pageshow/visibility refresh invalidation | Previously found; re-verify current branch |
| Whole-products realtime invalidation | Previously found; re-verify scope and effects |
| `qs_active_stores_v2.last_product_update` | Previously observed NULL; re-check live schema |
| Official 2+ GB historical egress root cause | Unknown; historical Usage breakdown required |
| Redis need | Not established; do not add yet |
| Portfolio review | Not completed; prior retrieval failed |
| PR #8 production release | Merged as `e1b25695af50c6ee390eb15f9c4a0a9a1f45f6a9`; Vercel READY; rollback branch/deployment preserved |

**Do not treat any item marked “previously found” as verified in the current checkout until re-fetched.**


## Latest WP10 follow-up — product-save feedback (2026-11-07)

- Current reviewed baseline before this follow-up: `design/quickshop-ui-refinement` at `c4076129ec8e0b5d82cf2aa77c267bd777e0d852`; preview deployment was READY at `https://quickshopper-12bbuz14f-moyinks-projects-5a3815db.vercel.app`.
- User confirmed the Add Product draft save/resume flow and its Back confirmation were fixed, then reported a separate regression: pressing Save clears the form fields without visible confirmation.
- Confirmed cause: global `appToast` used z-index `99999`, while Add Product workspace uses `1000000` and the highest CSS overlay found is `1000001`. Toasts were being generated beneath the workspace. This affected creation success, edit success, validation, and upload feedback.
- The product creation flow mutates app state, calls `addActivityLog()` (which synchronously flushes local state through `saveState()`), then awaits IndexedDB queue insertion. Queue sync to Supabase runs asynchronously. Do not label the toast as proof of completed remote sync.
- The follow-up raises the global toast above all CSS overlays, clarifies create/edit success copy, and adds regression guards. See the 2026-11-07 entry in `regression.md`.
- Required preview QA: add a valid product and confirm a visible success toast; edit a product and confirm visible update feedback; submit invalid values and confirm validation feedback; trigger an image upload failure safely and confirm the error remains visible. Also recheck draft resume/Back confirmation so the shared toast layer does not obscure other workspace behaviour.
- Automated tests and Vercel deployment status must be checked for the exact new commit. The user must confirm the preview. Main and production remain untouched.


### Latest verification note — 2026-11-07

- Toast-layering fix commit: `f73fb0a234c94c8f9ecdf9c8a4f5de7760d71dea`; test-pattern correction commit: `a78fab9ad46a6ae8c0cb66c01c0962988aed96d8`.
- Preview for `a78fab9` reached Vercel READY: `https://quickshopper-hweok8clw-moyinks-projects-5a3815db.vercel.app`.
- CI run #277 exposed one stale pre-existing draft test assertion (it expected an old inline save call); 37/38 tests passed, with the only failure at the outdated assertion. The current source saves via `hideAddForm()` before clearing; update the assertion to this actual contract and verify a new CI run.
- No physical-device or authenticated runtime QA has yet been performed for the toast fix. User confirmation is still required. Main and production remain untouched.


## 2026-11-08 — Read-only egress tracing checkpoint

### Repository state verified
- Current investigation branch HEAD at the start of this checkpoint: `7ce9fd91d53114951a94a4e4c4a4a443f29129bd`.
- Current `main` HEAD: `4e1026766a84553b454bc6e9ca3353d2b966656d`.
- Immediately before this documentation update, GitHub comparison showed 5 commits ahead / 0 behind `main`; only `handover.md` and `regression.md` differed. The current comparison must be re-fetched after this update. Merge base remains `cebdac1976ce2423b386d48cd8bd2969ba01aa06`.
- No application code, SQL, schema, storage object, Supabase configuration, or vendor-data changes were made in this tracing pass.

### Static request-lifecycle findings — proven from current source
- **Marketplace initial product load:** `search.html` calls `qs_market_products_v2` once for the first page (`range(0, ...)`) and renders the returned product images. Product-card images do **not** set a native `loading="lazy"` attribute, so the current source does not intentionally defer those image requests.
- **Marketplace detail prefetch:** `renderProductCard()` starts `_prefetchProduct(item)` on `touchstart`, which queries all matching `qs_market_offers_v2` rows for that canonical product and caches the promise in `_prefetchCache` (bounded to 60 entries). Opening the detail view reuses that promise in-session; `invalidateMarketCaches()` clears it, so a qualifying freshness/lifecycle refresh can make a later tap fetch offers again. A direct `?product=<slug>` route separately looks up the product row from `qs_market_products_v2` before opening detail. These are source-confirmed request paths; their response sizes and actual user frequency remain unmeasured.
- **Marketplace image loading:** product-card images are assigned `src` immediately and do not set native lazy loading. This differs from the public storefront product cards, which set the first image eager and subsequent images lazy (or lazy for a single image). Do not infer image bytes from card count; actual browser transfer and cache behavior still need measurement.
- **Request attribution limitation:** the 2026-11-07 Supabase log sample contained 233 PostgREST log rows, but the available PostgREST attributes only exposed `path=/` rather than the individual REST/RPC path or response bytes. Realtime logs likewise exposed service-internal connection/replication events, not a reliable count of application `products` change events. Those logs cannot identify which QuickShop client journey issued a request or quantify per-RPC payload bytes.
- **Marketplace category:** `qs_market_products_by_category_v2` is paginated with `range`; Load More is the explicit append path. The first category page is memoized only in memory and is lost on refresh.
- **Marketplace product detail:** a card touch can prefetch `qs_market_offers_v2`; opening detail reuses that promise. The detail path therefore adds an offers request when it was not already prefetched, in addition to the listing-page request that supplied the card.
- **Marketplace freshness:** the page subscribes to every `public.products` INSERT/UPDATE/DELETE through `qs-market-products-live-v2`. Any event invalidates both in-memory product/offer caches and schedules `routeFromURL()` after 220 ms. `pageshow`, `visibilitychange` and `online` can also schedule the same refresh (with a 5-second lifecycle throttle). This is a confirmed full catalogue re-fetch mechanism, not yet a measured egress total.
- **Marketplace ordering:** the first-page result is fetched by `created_at` but then shuffled with `Math.random()`. This makes the visual order unstable between independently fetched pages/refreshes and complicates any future cache/pagination design.
- **Public storefront/catalogue:** `catalog.js` uses `qs_get_store` as a fast path and receives the store profile plus an array of products in one RPC response. If that RPC is unavailable it falls back to a full `public_catalog_products` query (or the `products` table) ordered by name. The storefront therefore has a single full-product-list download on normal initialization rather than explicit product pagination.
- **Storefront realtime:** each public storefront subscribes to `products` filtered by its vendor ID; every product change causes `fetchProducts()` and re-renders the **entire** product list. This is a separate potential amplification path from marketplace freshness.
- **Storefront images:** current storefront product/detail images use the original public Storage URLs. The source does not apply the marketplace `imgTransform()` helper; the marketplace helper is also disabled on the Free plan. The storefront sets `loading="lazy"` for secondary/detail images in several places, but the initial product card/list rendering must still be treated as image-heavy until measured in a real browser.
- **Service worker:** `sw.js` treats Supabase API calls as network-only, except marketplace REST views which are network-first with cached response fallback. Supabase public Storage image GETs use cache-first handling. This means the SW can reduce repeat image transfers on a controlled client after an image is cached, but it does not prevent the initial Storage request and does not cache authoritative catalogue API responses while online.

### Read-only Supabase log evidence — 2026-11-07 00:00Z through 2026-11-08 00:00Z
- Storage logs recorded **525 successful GET requests** with **29,941,524 bytes** of response content length in the sampled 24-hour window. This is a log sample, not the Supabase billed Cached Egress total.
- Of those Storage GETs, **133 requests / 28,309,399 bytes** had referer `https://quickshopper.vercel.app/`. The root URL is also the public storefront route when `?store=...` is present, so this is strong evidence that public storefront/catalogue image delivery is a major current source of Storage traffic. It is not sufficient to attribute every byte under that referer exclusively to product images.
- The same sampled window contained **no Storage GETs with a `search.html` referer**. This does not prove marketplace traffic is absent historically; it only means the marketplace was not represented in this particular 24-hour Storage-log sample.
- The root-referer sample includes repeated successful 200 responses for the same large original images. Several individual files were fetched twice; examples include roughly 390 KB, 328 KB, 317 KB and 300 KB files, each with two logged GETs. The duplicate 200s are evidence of repeated origin/CDN-facing requests in the log stream, but are not by themselves proof of billed egress because the log does not expose Supabase billing/cache-hit attribution.
- Storage responses advertise `cache-control: max-age=3600`, and the sampled GETs were all HTTP 200; the available Storage log fields do not expose a definitive billed-cache-hit flag. Do not equate these log bytes with the 2.984 GB cached-egress billing bar.
- PostgREST logs in the sampled window expose only `path=/` for the observed entries, so the available log stream cannot currently provide reliable per-RPC/REST response-byte attribution for the marketplace/storefront catalogue queries. The source trace therefore remains the reliable evidence for request multiplicity, while browser Network capture is still required for actual response-byte measurements per journey.

### Revised evidence ranking
1. **Confirmed:** Cached Egress is the cost problem (6.803 GB / 5 GB for the current billing cycle; 2.984 GB on Nov 1).
2. **Confirmed:** Public storefront/catalogue Storage traffic is substantial in the sampled 24-hour log window (28.3 MB under the production root referer, within 29.94 MB total logged Storage GET response bytes).
3. **Confirmed:** Storefront realtime can re-download the full vendor catalogue after every matching product mutation.
4. **Confirmed:** Marketplace freshness can invalidate and re-fetch the catalogue on products realtime events, pageshow, visibility changes and online transitions.
5. **Not proven:** The exact cause of the 2.984 GB Nov 1 billing spike, and the exact proportion attributable to marketplace versus public storefront/catalogue versus other Supabase resources.

### Next read-only measurement step
Use a browser Network capture against a protected preview or controlled test session and record per journey: request URL/RPC, initiator, status, transfer/encoded bytes, decoded size when available, and Storage image count/bytes. Specifically compare a cold marketplace load, refresh, Back/Forward return, product detail, cold public storefront, storefront Back/Forward, and a controlled product update that triggers the storefront realtime listener. Do not change caching, schema, Storage URLs, or realtime behavior until those measurements identify the dominant request/byte path.


### 2026-11-08 — Cached egress attribution materially improved (read-only)

**Window:** 2026-11-07 07:00:00Z → 2026-11-08 07:00:00Z (24 hours). Project: `wicpvvypqpaljuexmczi`.

Supabase's unified `edge_logs` contain `request.path`, `request.headers.referer`, `response.headers.content_length`, `response.headers.cf_cache_status`, `response.status_code`, and user-agent fields. This is more useful for cached Storage egress than `storage_logs` alone, because CDN cache hits are visible at the gateway while not necessarily reaching the Storage origin log.

- Production referer `https://quickshopper.vercel.app/`: **2,188 public Storage image requests**, **275 distinct image URLs**, **399,071,202 gateway response-content bytes (~380 MiB)** with `cf_cache_status=HIT`.
- Same production referer: **70 image MISS requests**, **15,545,377 response-content bytes (~14.8 MiB)**.
- One anonymized `user_images/<owner-folder>/` group: **68 distinct image URLs**, **1,980 HIT requests**, **351,585,456 bytes (~335 MiB)**. Do not put the owner-folder ID in user-facing summaries or docs.
- Across all observed referers in this window, public Storage image HITs total **2,305 requests / 445,396,711 bytes (~424.8 MiB)**; image MISSes total **81 requests / 16,400,147 bytes (~15.6 MiB)**.
- One preview deployment referer contributed **187 HIT requests / 159 unique image URLs / 38,368,607 bytes (~36.6 MiB)**. Other previews contributed smaller amounts. Preview traffic is real Supabase usage when previews point to production Supabase.
- Production API paths: `POST /rest/v1/rpc/qs_get_store` appeared 46 times (plus 35 OPTIONS preflights); `GET /rest/v1/public_catalog_products` appeared 12 times. `GET /rest/v1/qs_market_products_v2` appeared twice from production referer and five times from one preview referer; `qs_market_offers_v2` appeared twice from that preview. This window therefore points much more strongly to public storefront image delivery than marketplace listing reads, but does not prove marketplace was not responsible for the earlier Nov 1 spike.
- Production cached image requests include Android Chrome and iPhone Safari user agents. This is not only a preview/developer artifact.
- Across the 275 distinct production image URLs, one copy of each response totals **60,399,763 bytes (~57.6 MiB)**; mean file size ~219.6 KB, largest ~455 KB. The 399 MB total is repeated CDN-hit delivery across requests/visits, not 275 unique files alone.

**Billing interpretation:** Supabase's current Egress documentation defines Cached Egress as egress served from its CDN via cache hits and says it typically applies to Storage Smart CDN; the Billing FAQ says cached egress applies only to Storage. This makes the `cf_cache_status=HIT` public Storage image traffic a strong direct explanation for cached-egress consumption. Gateway `content_length` sums are still observational log bytes, not an invoice-meter reconciliation; do not report them as exact billed usage or savings. References: https://supabase.com/docs/guides/platform/manage-your-usage/egress and https://supabase.com/docs/guides/platform/billing-faq.

**Source-level mechanism confirmed in main (`catalog.js`, SHA `a25727ec67ca3de27403716f2c977c4da8f72d6f`):**
- `qs_get_store` is the fast path and returns profile + products in one call; fallback fetches the full `public_catalog_products` list.
- `renderGrid()` builds a card for every filtered product in `allProducts`; the public storefront has no product-page pagination at this render stage.
- In `buildCard()`, single-image cards use `loading='lazy'`; dual-image cards set the first image's `src` immediately and `loading='eager'`, while only the second image is lazy. This means every dual-image product card can eagerly request its first original image when the full grid is rendered, even when far below the initial viewport.
- `sw.js` uses cache-first for public Storage image URLs, which can avoid repeat downloads on the same browser after a successful cache fill. It cannot prevent each new visitor/browser from making its first request for each image.
- The observed 68-image/1,980-hit concentration is consistent with many mobile visits to a large public catalogue. It is not yet proven that all 68 correspond to first images of dual-image cards; avoid stating that as fact until safely mapped.

**Current strongest conclusion:** public storefront catalogue images, particularly the 68-image high-repeat group, are the dominant observed cached-egress path in this 24-hour sample. This is a substantially stronger attribution than the earlier Storage-origin-only sample, which missed most CDN cache-hit traffic. It still does not prove the exact cause of the Nov 1 historical 2.984 GB daily spike.

**Next read-only step:** quantify the distribution of product image sizes at upload/source and verify whether the high-repeat 68-image group maps to first images of dual-image catalogue cards, without exposing owner IDs or modifying vendor records. Then prepare a minimal, reversible image-loading/size proposal. Do not change runtime behavior until scope and regression tests are reviewed.


### 2026-11-08 — Image upload pipeline cross-check

- `inventory.js` calls the shared `compressImage(file)` before upload, then stores the result as JPEG in `user_images`.
- Main `appss.js` defines `compressImage(file, maxWidth = 1024, quality = 0.7)`; it downsizes only when width exceeds 1024 px and encodes JPEG at quality 0.7.
- Main `catalog.js` `safeImgSrc()` returns a valid HTTPS URL unchanged; public storefront cards therefore use the stored original uploaded JPEG URL, not a resized thumbnail/transform URL.
- The 68-image high-repeat group has **12,914,017 bytes (~12.3 MiB)** across one copy of its 68 files, but gateway logs observed **351,585,456 bytes (~335.2 MiB)** delivered across 1,980 CDN HIT requests — a 27.23× delivery multiple for this window.
- Existing upload compression means the immediate, lower-risk investigation target is card image request timing/visibility and repeated visitor loads, not blindly changing upload quality or replacing stored originals. Do not reduce upload dimensions/quality without image-quality review and vendor-facing regression checks.


### 2026-11-08 — Read-only cross-check of the high-repeat image folder

- A read-only aggregate query against `storage.objects` and `public.products` for the anonymized owner folder visible in the highest-repeat edge-log image paths returned **230 stored Storage objects**, **108 product rows whose primary `image_url` points into that folder**, and **1 product row whose secondary `image_url2` points into it**.
- The 68 distinct image URLs seen in the 24-hour edge-log sample are therefore a subset of a larger product-image collection, not proof that the catalogue has exactly 68 products or that all 68 were dual-image/eager cards.
- Since single-image storefront cards are marked `loading='lazy'`, a plausible explanation is that visitors load a subset of the larger catalogue as they browse/scroll, and many separate visitors request the same popular images. The edge logs do not identify individual browser sessions, so this remains an interpretation rather than a proven per-session journey.
- This cross-check reinforces that the high-repeat group is product-image traffic, but it does **not** isolate eager loading as the cause. Keep the dual-image eager behavior as a separate code-level concern; do not attribute the 351.6 MB group to it without a controlled capture.


## 2026-11-12 — Fetch-trigger audit and baseline plan

### Current status
- No runtime code was changed during this audit. The work remains read-only on `investigate/supabase-egress-catalogue-2026-11-07`.
- The audited marketplace surface is `search.html`; the audited public vendor storefront is `catalog.js`.
- Before any TTL, realtime, incremental-update, or cache implementation, the next step is to establish a repeatable request/response-size baseline for eight named journeys. Do not claim savings until before/after measurements exist.

### Marketplace trigger audit — verified
1. **Marketplace first load:** route initialization enters `loadHome()` and `loadRecent(false)`, fetching the recent marketplace product page. Home page size is currently 60 records.
2. **Marketplace return/resume:** lifecycle handlers including `pageshow`, `visibilitychange`, and reconnect handling can enter the marketplace freshness path. The current design can invalidate in-memory memo/prefetch state and route through the current URL, causing a fresh authoritative marketplace request rather than a cheap freshness check.
3. **Marketplace realtime:** the marketplace products subscription listens broadly to `products` changes and can call `scheduleMarketRefresh()`, which invalidates client caches and re-routes the current marketplace URL. This can produce another full route-level data fetch.
4. **Marketplace product detail:** opening a product uses cached/prefetched `qs_market_offers_v2` when available; touchstart can prefetch the same offer set before the click. Direct product-slug navigation can first query `qs_market_products_v2` to resolve the slug.
5. **Marketplace search:** `qs_find_canonical_v2` RPC is used for search results.
6. **Marketplace category:** `qs_market_products_by_category_v2` is paginated with `range()`, currently 16 records per page. Load More is user-controlled and must not be silently converted into an all-products fetch.
7. **Marketplace stores:** the Stores tab is lazy-loaded. All stores use `qs_active_stores_v2`; category stores use `qs_market_stores_by_category_v2`, limited to 50.

### Public storefront trigger audit — verified
- **Initial fast path:** `qs_get_store` can return store/profile data and the complete available product list in one RPC response.
- **Fallback initialization:** profile resolution can query public profile/share-link data and then fetch the complete product list from the public catalogue/products path. A phone lookup may run concurrently when needed.
- **Vendor realtime:** `catalog.js` subscribes to `products` INSERT/UPDATE/DELETE events filtered by the current vendor `user_id`. Every matching event currently calls `fetchProducts()`, replacing the complete local product list and re-rendering the catalogue. This is a confirmed full-list refetch trigger.
- **Storefront lifecycle:** unlike the marketplace, the audited storefront does not currently use the same `pageshow`/`visibilitychange`/online full-refresh machinery. Do not apply a generic lifecycle TTL to storefront without proving a redundant trigger first.

### Confirmed navigation regression to preserve during this work
Marketplace vendor handoff creates storefront URLs containing `store`, `pid`, `from=market`, and `market_product`. The storefront intentionally opens the product detail when `pid` is present. The URL remains capable of carrying that `pid`, so refreshing the storefront after a Marketplace → vendor product → WhatsApp handoff can reopen the originating product detail instead of leaving the user at the vendor catalogue. This is a URL/state lifecycle defect, not a Supabase freshness issue. It must be fixed separately and covered by regression tests.

### Baseline measurement rule
The next investigation step is a request → response-size baseline for eight journeys: (1) marketplace first load, (2) marketplace return/resume, (3) marketplace realtime-triggered refresh, (4) marketplace product detail, (5) storefront first load, (6) storefront realtime-triggered catalogue refresh, (7) Marketplace → storefront handoff, and (8) storefront refresh after that handoff.

Capture, where available: request count, HTTP method, URL/path or RPC identity, response status, response Content-Length/encoded transfer bytes, decoded response size if available, timing, cache status, initiating browser event/function, payload row/item count, and repeated-request count. Separate PostgREST/API bytes from Supabase Storage image bytes. For Storage, record URL/object identity where safe, HIT/MISS status, response bytes, and image request count. Do not use log-observed response-content bytes as a billing-meter reconciliation.

For each journey run a clean baseline against the same current production-like catalogue and viewport. Repeat enough times to distinguish first-load from warm-cache behavior. Record median and total request bytes, not only one run. Compare preview candidate vs the same journey on the unchanged baseline branch/main. Also compare Storage image bytes independently from API bytes. Do not interpret a lower request count as a win if response bytes or correctness regress.

### Comparison and acceptance principles
- **Primary:** total Supabase response bytes per journey, split into API/PostgREST, RPC, Realtime and Storage/CDN where measurable.
- **Secondary:** request count, duplicate/refetch count, time to usable catalogue, and cache HIT/MISS behavior.
- **Correctness gates:** new/edited/deleted products still appear appropriately; filters/search/pagination remain correct; vendor-scoped realtime still updates stock/product state; cart and product detail state remain intact; Marketplace → storefront Back/Keep Shopping/WhatsApp flows remain intact; refresh after Marketplace handoff does not reopen the old product.
- Do not merge a cost optimization merely because a single synthetic run is smaller. Require repeatable before/after evidence and no regression in authoritative stock/checkout behavior.

### Explicit non-goals for the first baseline/experiment
- Do not change database schema/RPC contracts.
- Do not introduce Redis or another external cache as a first response.
- Do not redesign marketplace pagination.
- Do not remove realtime merely to reduce traffic.
- Do not change image upload quality based only on current egress evidence.
- Do not combine the first TTL experiment with incremental realtime updates or the separate lazy-image experiment. Keep experiments isolated so causality remains measurable.

## 2026-11-13 — Storefront incremental freshness implementation

### Implemented on investigation branch
- Runtime change is limited to catalog.js plus the regression guard test and these documentation updates. No Supabase schema, RPC, RLS, Storage, product, stock, sales, auth, referral, or vendor-account data was changed.
- The public storefront now keeps a scoped, versioned browser catalogue cache (qs_catalog_cache_v1:<store/token>). Cached product data is rendered immediately on repeat opens instead of always downloading the complete catalogue first.
- Freshness is checked with a lightweight products query returning only id, updated_at, and qty. This is deliberately separate from the logged-in vendor IndexedDB/offline sync path; the existing IndexedDB schema and pending-sync semantics were not modified.
- When freshness metadata detects changes, only changed/new product IDs are fetched. Products that disappear from the sellable qty > 0 set are removed locally. The full catalogue remains the bootstrap/recovery path.
- Existing storefront Realtime remains optional as a fast path. A Realtime INSERT/UPDATE row is applied directly to the local catalogue; DELETE removes by ID. Only an incomplete event payload falls back to a single-product fetch. The old event handler's full fetchProducts() + full-grid replacement path was removed.
- Cached storefront state is written back after incremental reconciliation and after direct Realtime updates.
- The initial bootstrap avoids a duplicate full product fetch: its first metadata pass seeds updated_at/qty fingerprints without re-downloading product rows.
- No attempt was made to make the storefront fully offline-write capable. Offline product-image creation remains a separate future workstream.

### Verification
- Investigation branch remains 21 commits ahead / 0 behind main after the PR/docs/runtime work. Re-check the exact comparison before any merge.
- Draft PR #9: https://github.com/moyinksv-ai/QuickShop/pull/9.
- Latest commit: fb404835867f24fcd5baa8d88bb4e6883ec47bf3.
- GitHub Actions regression run #331 / ID 43361409456: success; regression-guard job completed successfully.
- Vercel preview for the exact latest commit: https://quickshopper-k1ypcjwf4-moyinks-projects-5a3815db.vercel.app, deployment dpl_8dW3n3ESUcYXWD2MJi759PnxCpGK, READY.
- This deployment readiness plus CI success establishes build/test status, but browser-level mobile QA is still required before merge. No main merge is authorized.

### Remaining preview acceptance focus
1. Open a vendor storefront normally and verify first-load catalogue/checkout behaviour is unchanged.
2. Reload/reopen the same storefront and confirm cached products appear immediately; DevTools Network should show the lightweight metadata request rather than another complete qs_get_store product payload when the cache is warm.
3. Change one product on an authorized test vendor, keep the storefront open, and verify only that product changes in the UI. Do not mutate a paying vendor's live inventory merely for this test.
4. Set a product to zero stock/remove it and verify it disappears and any cart quantity is reconciled.
5. Add a product and verify it appears without a full catalogue refresh.
6. Test Marketplace → Storefront handoff, Back/Keep Shopping, product detail and WhatsApp checkout.
7. Test Android browser refresh/offline read behaviour. The service worker remains network-first for Supabase data; the new storefront cache is an application-level fast-start/freshness cache, not an authority override.

### Engineering decision
The egress investigation now moves from measurement-only mode to targeted cost optimization. The primary target is no longer "prove every byte first"; it is "stop unnecessary complete catalogue transfers while preserving server-authoritative freshness." The next meaningful work should be QA and measurement of this implementation, not another open-ended audit.

## Next-batch investigation — vendor stock/cost visibility and storefront absence

User raised a product-operability risk: hiding stock and cost from the vendor workflow may cause vendors to forget to maintain them. A product with missing/invalid stock or cost can consequently fail storefront eligibility or appear absent, even though the vendor believes the product exists.

Treat this as a **next-batch investigation**, not an assumption that the current root cause is confirmed.

### Required investigation
- Trace the exact storefront eligibility predicate from vendor save → database/RPC → public catalogue query → storefront rendering.
- Identify whether missing stock, zero stock, missing price/cost, invalid values, unpublished/listing state, image requirements, or another field can suppress a product.
- Compare the vendor's visible product state with the server-authoritative storefront eligibility state.
- Determine whether the vendor UI currently makes required storefront-driving fields sufficiently obvious.
- Prefer a product-state/status explanation over silently hiding a product. If a product is excluded, the vendor should be able to understand why.
- Consider a clear vendor-side readiness indicator such as "Ready for storefront", "Out of stock", or "Needs price/stock" rather than relying on hidden fields.
- Preserve the storefront's cost/egress optimization; do not solve this by restoring unnecessary full catalogue downloads.

### Safety requirement
Do not change storefront eligibility or vendor product semantics until the existing save/listing logic and public query predicate have been traced. Paying vendor data must not be mutated merely to test this hypothesis.


## Vendor sync traffic investigation — 2026-11-13

Findings: Supabase edge logs showed repeated get_my_products pulls and qs_upsert_products_and_listings_v2 calls within the same short activity windows. Code tracing identified two independent causes: IndexedDB queue writes scheduled an immediate sync on every transaction completion, while indexeddb_sync.js also scheduled syncs from online, auth, pageshow, and visibilitychange. The isSyncing flag only prevents overlap; it does not coalesce a trigger that arrives immediately after a prior sync finishes. syncCloudData() also has multiple callers, and its existing 5-minute freshness guard existed only in the visibility handler, so other automatic callers could still start a full vendor pull.

Safe fix implemented on branch investigate/supabase-egress-catalogue-2026-11-07: queue/lifecycle triggers now share a 750 ms debounce scheduler, coalescing rapid IndexedDB writes and lifecycle events without changing the queued payload or RPC batching. Automatic syncCloudData() pulls now have a 15-second cooldown; explicit user-driven refresh, manual sync, and initial authenticated reconciliation remain forced. No product fields, save semantics, RPC/database functions, IndexedDB data model, or vendor behavior were changed.

Regression guard added to verify the scheduler/cooldown and preserve forced manual sync. Next QA: exercise rapid product save/restock/delete, app switch/resume, reconnect, and manual refresh; compare edge-log request counts before/after. Pay particular attention to whether one logical product action produces one qs_upsert_products_and_listings_v2 call and whether automatic lifecycle events stop producing duplicate get_my_products calls within 15 seconds.


## 2026-11-17 — Marketplace image-transfer optimization: safe first step

- Confirmed current marketplace product-card images are assigned original public Storage URLs because `_IMG_TRANSFORM = false`; server-side Storage resizing is therefore not enabled.
- Implemented one deliberately narrow browser-side optimization on `investigate/supabase-egress-catalogue-2026-11-07`: marketplace product-card images now use native `loading="lazy"` and `decoding="async"`.
- Existing shimmer, `onload`, error handling, original-URL fallback, card sizing, object-fit styling, and image URL resolution are unchanged.
- This is an image-request reduction measure, not an image-compression change. It does not alter uploaded vendor originals or storefront visual quality.
- Do **not** change the current upload compression quality from JPEG 0.7 to 0.5 merely to reduce egress. File quality, pixel dimensions, and transfer size are separate levers. The next image experiment should compare representative display variants at controlled dimensions and qualities (for example 0.80 / 0.75 / 0.65 / 0.55), using actual browser transfer bytes and visual inspection before selecting a production value.
- Preferred future image architecture: retain the vendor original and generate purpose-sized display variants (card, detail, larger view) rather than serving one compressed asset everywhere. Do not enable Supabase Storage image transforms until plan availability and expected byte savings are verified.
- Supabase remains unavailable for live egress validation at this checkpoint. Therefore no claim of measured savings is made from this change.
- Regression guard now verifies marketplace card lazy loading/async decoding and preservation of the original-image fallback.
- Main remains untouched; this branch must be preview-tested before any merge.



## 2026-11-21 — Trigger → request → response-size baseline evidence

- Current baseline branch: `optimize/market-refresh-coalescing-2026-11-20`, 2 commits ahead / 0 behind `main`. No production merge or Supabase mutation was performed.
- Supabase project ref: `wicpvvypqpaljuexmczi`.
- A read-only Supabase unified-log check for **2026-11-13 00:00–24:00 UTC** provides the strongest historical request/response evidence currently available. This is log-observed gateway response content, not the authoritative billing meter.
- Production-origin public Storage image traffic for that day: **4,691 GET requests / 373 distinct image objects / 1,057,823,351 response-content bytes (~1.01 GB)**. Of these, **4,462 HIT requests / 1,010,988,925 bytes (~965 MB)** and **229 MISS requests / 46,834,426 bytes (~44.7 MB)**.
- The same production referer generated **6** first-page `qs_market_products_v2` requests with `offset=0&limit=60`, **10** `qs_find_canonical_v2` RPC requests, **145** legacy `qs_find_canonical` RPC requests, **1** category-page request, **1** stores-page request, and **23** `qs_market_offers_v2` product-detail offer requests in that window. REST response `content_length` was not populated for these database requests in the sampled gateway logs, so their response bytes cannot be responsibly reconstructed from this field.
- Repeated-image evidence is strong but trigger attribution is not yet complete: several individual image objects were requested **23–24 times** between approximately 08:25 and 23:22 UTC. The logs expose origin/referer and request timing, but cross-origin Storage requests often carry only the site origin as referer, so the log alone cannot prove whether each repeat came from marketplace lifecycle refresh, storefront opens, multiple visitors, or browser-level cache behavior.
- Current source inspection confirms marketplace cards use native `loading="lazy"` and currently leave `_IMG_TRANSFORM = false`; therefore the marketplace is presently requesting original Storage object URLs rather than Supabase render/image transformations. This is an important cost/image-size finding but is **not yet an approved image-quality optimization**.
- A current read-only log check for **2026-11-20 08:00 UTC → 2026-11-21 08:00 UTC** shows the Supabase project returning **HTTP 402** for application PostgREST requests, including `qs_get_store`, `public_catalog_profiles`, and `profiles`. This blocks a fresh live request baseline right now. OPTIONS requests still return 200. Do not interpret current absence of successful data requests as proof that the app has no traffic; it is consistent with the project restriction state.
- Therefore the baseline is **partially established**: Storage request/response volume is measurable historically, marketplace API trigger paths are source-confirmed, but a clean eight-journey before/after byte baseline still requires successful Supabase service responses and browser-level resource timing. No TTL, realtime redesign, schema change, or image recompression should be shipped solely from the current evidence.


## 2026-11-22 — Live Supabase trigger/request correlation after project recovery

- Supabase project `wicpvvypqpaljuexmczi` is currently `ACTIVE_HEALTHY`.
- A deliberate live test was performed after recovery: product edit attempts, marketplace browsing/scrolling, refresh, storefront browsing, and product-detail browsing. The relevant log window is approximately **08:40–09:05 UTC**.
- The live edge-log window shows **9 GET** requests to `qs_market_products_v2` and **66 GET** requests to `qs_market_offers_v2` between 08:53–08:59 UTC, plus **3** and **45** OPTIONS respectively. These are gateway request counts; the gateway `content_length` field is blank for these database responses, so database response bytes are **not** inferred from this sample.
- Storage logs in the same 08:53–08:59 window show **92 `storage.object.get_public` GETs / 19,140,654 logged response bytes (~18.25 MiB)** and **92 `storage.object.info_public` requests / 45,435 bytes**. These are log-observed response bytes, not a billing-meter reconciliation.
- Product-edit attempts occurred earlier: `qs_upsert_products_and_listings_v2` returned HTTP 400 / SQL state `P0001` repeatedly at 08:43–08:50 UTC. This is a separate confirmed vendor-save error pattern and must not be attributed to marketplace egress without further causal evidence.
- The products table is confirmed in the `supabase_realtime` publication, so the marketplace subscription can receive products-table changes. However, the available `realtime_logs` did **not** expose a reliable application-level products-change delivery event during the test window. Therefore the live data does **not** yet prove `products UPDATE → Realtime delivery → browser refresh` for the 08:53/08:57 marketplace request bursts.
- The timing currently favors the safer interpretation that the observed marketplace request bursts are user navigation/refresh/detail activity unless browser-side initiator/resource timing or a more specific Realtime event correlation proves otherwise.
- No Supabase schema/config/data mutation was made during this correlation pass. No freshness architecture redesign has been shipped.
- PR #11 remains draft and unmerged. Its current branch is `optimize/market-refresh-coalescing-2026-11-20`; latest branch commit after the CSP preservation fix is `c564a187fd9718d13bfcce0780843d5aa4bb4734c`.

### Current engineering decision
Do not broaden the Realtime change yet. The strongest next measurement is browser-side resource timing/initiator capture for the same controlled journeys, especially to distinguish a lifecycle/realtime-triggered `routeFromURL()` from ordinary navigation. The surgical product-detail coalescing change remains isolated and should be validated independently.



## 2026-11-25 — Next-release freshness + auth/navigation regression work

- New branch: `next-release-freshness-regressions-2026-11-25`, based on the current marketplace optimization branch; PR #12 is draft and **must not be merged to main yet**.
- Marketplace first-page freshness now has a persisted browser snapshot (`qs_market_snapshot_v1:home`) with a 30-minute cache age and a 15-second freshness-probe cooldown.
- The no-change path renders the persisted first-page snapshot immediately, then checks `qs_market_offers_v2` using a lightweight exact offer count + latest `offer_updated_at` probe. If unchanged, the existing card payload is retained and the full `qs_market_products_v2` first-page payload is not downloaded.
- Changed offers are mapped to affected canonical IDs and only those canonical cards are fetched in bounded batches. A decrease in total offer count is treated conservatively as a possible deletion/tombstone case and falls back to the authoritative first-page query rather than leaving stale cards visible.
- The current architecture is intentionally conservative about deletions: the existing aggregation view has no durable tombstone/change-log. Do not claim mathematically perfect deletion reconciliation until a durable change feed or equivalent server-side version/change-set exists. The implemented common path eliminates the expensive full-card payload when nothing changed and limits ordinary updates to affected canonical cards.
- Offline behavior: a valid persisted marketplace snapshot remains renderable when the freshness probe fails. Freshness failure does not erase the cached marketplace or force a network error state.
- Storefront already has the corresponding scoped local cache + lightweight `products(id, updated_at, qty)` metadata check + bounded changed-ID fetch path. Preserve that implementation; do not replace it with the marketplace cache mechanism.
- Vendor history regression found: `appss.js` previously replaced/pushed history states with bare `{ qsView: ... }`, discarding `qs-init.js`'s `qsScreen` landing/auth state. The next-release branch now merges vendor view state into the existing history state instead. This is intended to prevent vendor Back navigation from losing the landing/auth boundary.
- Sign-out regression found: Supabase local sign-out fires `SIGNED_OUT` immediately before its best-effort server revocation completes. The next-release branch records `qs_show_auth_after_signout` **before** calling `signOut({ scope: 'local' })`, so the explicit signed-out destination cannot race the auth event.
- No Supabase schema/config/data mutation was made for this work. No production deployment or merge was performed.
- PR #12 preview is available and must be behaviorally tested before release.


## 2026-11-26 — Current continuation: CI guard fix + service-worker image review

- Current branch: `next-release-freshness-regressions-2026-11-25`.
- PR #12 remains draft and unmerged; production remains untouched.
- Current branch head is `2d8d9467aa247b1b60cfa7f7ed45f11f16fb1bd7`, 22 commits ahead of `main` at the verified comparison point.
- The previous failed Regression guards run (#400 / ID 45514141536) was reproduced from its logs. The failure was a **regression-guard syntax error**, not an application/runtime regression: `assert.doesNotMatch(appSource, /history.replaceState({ qsView: restoredView }/)` was parsed as an unterminated regular expression. No tests executed in that run.
- The guard was corrected surgically to use literal `String.includes()` assertions for the three forbidden bare-history-state patterns. The underlying vendor-history invariant was preserved.
- `sw.js` was inspected on both the current branch head and `main`; the file is byte-for-byte identical at this point. It already has a dedicated `qs-images-v4.0` cache and explicitly allows Supabase Storage object URLs through the Supabase network-only bypass so product images can reach the cache-first image handler.
- QuickShop image uploads currently use timestamp/random filenames ending in `.jpg`, so the existing image-extension matcher does match the production upload format.
- Marketplace product cards intentionally use native `loading="lazy"`. Therefore a persisted marketplace snapshot does **not** imply that every offscreen image has previously been downloaded and placed in the browser image cache. This is a likely explanation for offline cards whose images were never viewed online, but it is not yet proof of the exact observed main-branch offline symptom.
- Do not solve this by eagerly downloading the entire marketplace image set: that would work against the Supabase egress objective. The safer invariant remains opportunistic cache-first delivery for images the browser has actually fetched.
- Exact-head Vercel deployment for `2d8d9467aa247b1b60cfa7f7ed45f11f16fb1bd7` is READY. Deployment ID: `dpl_9KCaTWzPqxVfvKS7AjLXvyFnXQYQ`; preview alias: `quickshopper-git-next-release-69fe11-moyinks-projects-5a3815db.vercel.app`.
- The GitHub Actions workflow is configured for both push and pull_request, but no new workflow run is currently exposed for the connector-created commit. Therefore CI is **not yet verified** on the corrected exact head. Do not call the branch CI-green until GitHub reports a successful run for `2d8d9467aa247b1b60cfa7f7ed45f11f16fb1bd7`.
- No production deployment, Supabase schema/config/data mutation, or merge was performed.


## 2026-11-26 — CI guard follow-up + CSP correction

- Run #405 / ID 45792464601 executed the regression suite on the PR merge ref and reached the tests successfully: **42 passed, 5 failed**.
- All five failures were inspected. Four were brittle source-guard assertions using unescaped regex parentheses/braces for literal source text; they did not indicate application regressions. Those guards were converted to literal `includes()` checks.
- The fifth failure was substantive: the marketplace router inline-script SHA-256 was not present in `search.html`'s CSP. The current inline scripts were hashed directly from the checked-in source; the CSP contained stale hashes. The two current hashes are now recorded in `search.html`, restoring the CSP invariant rather than weakening the guard.
- `sw.js` remains unchanged from `main`; the image-cache finding remains the lazy-loading/opportunistic-cache interaction described in the previous entry. No speculative eager image prefetch was added.
- Current branch head: `0c2ab8a8306423bb7f5bc0092d064ce3e6ed46cd`. PR #12 remains draft/unmerged. Production remains untouched.
- No fresh GitHub Actions run is exposed yet for this latest connector-created head, so CI is **not declared green**. The last completed run is #405 above. Static source verification of the corrected guards and CSP has been completed.


## 2026-11-28 — PR #12 recovery, exact-head verification, and next-phase handoff

### Repository identity and recovery correction
- The canonical repository is **`moyinksv-ai/QuickShop`**. The earlier failed recovery attempts queried the wrong owner (`Moyinks/QuickShop`); their 404 responses were not evidence that PR #12 or its branch had been deleted.
- PR #12: https://github.com/moyinksv-ai/QuickShop/pull/12
- Title: **Next release: safe marketplace freshness and navigation regressions**.
- State at this checkpoint: OPEN, DRAFT, UNMERGED; GitHub reports mergeable.
- Head branch: `next-release-freshness-regressions-2026-11-25`.
- Verified head SHA before this documentation-only continuation: `52379bf6fc16696b2ff9110f70d649f9290216e9`.
- Verified base: `main` at `10de99a4fba6644f4fa3d0256b33aacf0170d091`.
- Exact comparison: **31 commits ahead / 0 behind main**, five changed files before this documentation update: `appss.js`, `handover.md`, `regression.md`, `search.html`, and `tests/regression-guards.test.js`.
- The PR head includes the regression-guard correction commit `52379bf6fc16696b2ff9110f70d649f9290216e9`; it was not missing or lost.
- No branch recreation, reset, force-push, merge, production deployment, or Supabase mutation was performed during recovery.

### Exact-head CI and preview evidence
- GitHub Actions **Regression guards run #417**, run ID `46026811859`: completed **success** for exact PR head `52379bf6fc16696b2ff9110f70d649f9290216e9`, event `pull_request`.
- The same exact SHA also has push run #416 / ID `46026801215`: completed **success**.
- Earlier failures remain part of the audit trail, not the current result: #405 / ID `45792464601` had 42 passed / 5 failed; #415 / ID `45793117403` had 44 passed / 3 failed. The literal-string guard corrections and CSP digest correction were followed by the successful #416/#417 runs. Do not describe old failures as current unresolved CI failures.
- Vercel deployment for the exact head: ID `dpl_Da3smtgFMLVSHZaLDZoDSKphi4bt`, state **READY**, Git metadata confirms branch and SHA above. Preview alias: https://quickshopper-git-next-release-69fe11-moyinks-projects-5a3815db.vercel.app
- The PR also contains a Netlify deploy-preview notification for the same SHA: https://deploy-preview-12--quickshopperapp.netlify.app (deploy record `6b09a41fa12f7d56182818d8`). Treat the Vercel preview as the canonical target for the next smoke-test pass unless the owner explicitly chooses otherwise.
- CI success and deployment READY establish automated checks/build availability only. **They do not establish browser behavior, mobile usability, or measured Supabase egress savings. Manual preview smoke testing remains outstanding.**

### What PR #12 changes — scope to validate, not assume
1. **Marketplace first-page snapshot:** persisted, versioned snapshot key `qs_market_snapshot_v1:home`; 30-minute snapshot age; 15-second freshness-probe cooldown.
2. **Unchanged marketplace path:** render the stored first-page cards immediately, then query lightweight `qs_market_offers_v2` freshness metadata (exact count + latest `offer_updated_at`). If unchanged, do not download the full `qs_market_products_v2` first page again.
3. **Changed marketplace path:** map changed offers to canonical product IDs and fetch affected cards in bounded batches. If total offer count decreases, take the conservative authoritative first-page fallback because the current aggregation view does not provide durable tombstones/change history. Do not promise perfect deletion detection for every possible same-count mutation.
4. **Offline fallback:** if the freshness probe fails, preserve/render the valid stored marketplace snapshot; do not erase it or make network freshness failure blank the catalogue.
5. **Storefront:** preserve its existing scoped cache + lightweight `products(id, updated_at, qty)` metadata check + bounded changed-ID fetch. Do not replace it with the marketplace implementation.
6. **Vendor history:** `mergeVendorHistoryState(view)` preserves existing history fields (including the landing/auth screen state) while adding `qsView` and `qsVendorApp`.
7. **Sign-out:** write `qs_show_auth_after_signout` before `supabase.auth.signOut({ scope: 'local' })`, because local `SIGNED_OUT` fires before the server revocation completes.
8. **Product-detail refresh:** preserve the earlier coalescing guard so a products-table event does not tear down/re-route an already-open product detail.
9. **Service worker:** `sw.js` was confirmed byte-for-byte identical to main at the reviewed checkpoint. Do not change it as part of the current preview QA or image-sizing work without new evidence.

### Mandatory preview smoke test — next immediate task
Use the exact Vercel preview above on Android/mobile and, where possible, desktop responsive view. Use a dedicated authorized test vendor/account and test products only. Do not edit a paying vendor's real inventory to manufacture events.

**A. Marketplace request/freshness behavior**
- Cold first load: verify cards, deterministic order, search/category/Stores behavior, Load More, product details and offer display.
- Warm revisit with no data change: cached first page should appear immediately; inspect Network/Resource Timing and confirm the lightweight freshness probe occurs but the full first-page card payload does not.
- Repeat refresh/revisit inside the 15-second probe cooldown and after it expires; record exactly which requests happen. Do not mistake browser memory cache for absence of a Supabase request.
- Change one test-vendor offer/product while marketplace is open: verify only the affected canonical card(s) reconcile; unrelated cards remain stable.
- Exercise deletion/out-of-stock and offer-count decrease: verify conservative full-page fallback happens where intended and no stale sellable card remains.
- Exercise same-count edits and multiple changed IDs; ensure batching and merge order are correct.
- Product-detail open + product update/realtime event: detail must remain open and correct; returning to listing must reveal the latest state.
- Confirm filters, pagination and Load More are not accidentally reset or silently converted to an all-products fetch.

**B. Storefront and handoff**
- Cold storefront load; warm revisit unchanged; single product edit; add product; stock-to-zero/removal; and restore network after offline.
- For unchanged warm revisit, confirm lightweight metadata request rather than a complete catalogue payload.
- Marketplace → product detail → vendor storefront → Back/Keep Shopping → WhatsApp/order path.
- Refresh after the Marketplace handoff: remain on the intended vendor storefront/current listing state; do not reopen the old originating product detail unless a direct vendor URL intentionally includes a product ID.
- Verify product ordering, stock labels, cart quantity reconciliation, image fallbacks, dual-image swipe/lightbox and realtime updates.

**C. Vendor navigation/auth regressions**
- Vendor Home → Settings/payment/activation wall → system Back: remain inside vendor app and return to the correct vendor view; do not unexpectedly fall through to public landing.
- Explicit sign-out: ends at visible signed-out/auth destination, not blank screen or stale vendor app.
- Refresh after sign-out: must remain signed out and must not resurrect the app.
- Test browser Back/Forward and cold reload separately; history behavior can differ between these paths.
- Test slow network and repeat on Android browser/PWA if possible.

**D. Offline behavior**
- With marketplace/storefront first visited online, go offline and revisit. Confirm cached metadata/products remain usable and network failure does not wipe them.
- Distinguish cached product metadata from cached image assets. Lazy images never requested by that browser may not exist in `qs-images-v4.0`; this is expected under opportunistic caching.
- Do not demand that every marketplace image is offline-available unless a bounded image-prefetch policy is separately designed and measured.
- Reconnect and confirm reconciliation occurs without duplicate refresh storms or stale state.

**E. Evidence to capture**
For each journey, record preview SHA/URL, device/browser, online/offline state, exact action sequence, request path/RPC, method/status, request initiator, count, transferred bytes/decoded bytes where available, response rows, image URL/bytes, and observed UI state. Keep API/RPC and Storage image traffic separate. Compare against main using the same test account/catalogue, viewport, network and cache state. Use browser Resource Timing/DevTools where available and correlate with Supabase logs; gateway log bytes are not automatically billing-meter bytes.
- Pass criteria are both correctness and lower measured bytes on the unchanged warm path. A smaller request count alone is insufficient.
- No production merge until the owner has reviewed the evidence and explicitly authorizes it.

### Image resizing/layout work — approved investigation, not yet an implementation
The user wants image display to become more standard and consistent across Marketplace and Storefront while reducing transfer bytes from serving original images at display size. Visual character should remain familiar; no dramatic redesign, quality loss, or inconsistent card geometry.

Verified current facts:
- Marketplace `search.html` has `_IMG_TRANSFORM = false`; `imgTransform()` currently returns original public Storage URLs. Marketplace card images use `loading="lazy"` and `decoding="async"`.
- Storefront `safeImgSrc()` currently preserves the original public Storage URL; no storefront thumbnail transform is applied.
- Upload path currently compresses originals (historical source audit: max width 1024 px, JPEG quality 0.7). Do not lower upload quality globally as a shortcut.
- Keep `sw.js` untouched; the existing image cache is per-browser and opportunistic.

Required next investigation/design:
1. Inspect actual CSS/container dimensions and image aspect ratios for Marketplace cards, Storefront cards, product detail, and any secondary image/lightbox. Define consistent image slots/object-fit behavior without changing the overall visual identity.
2. Measure representative source image intrinsic dimensions, encoded bytes, format, and actual rendered CSS dimensions at common Android viewport sizes. Include portrait, landscape, square, transparent/PNG if supported, high-detail and low-light examples.
3. Derive output pixel dimensions from actual display slot dimensions × devicePixelRatio, with a defensible cap. Pixel count scales with width × height; if both dimensions are scaled by factor `s`, pixels scale by `s²`. For example, a 0.5 linear scale produces 0.25 pixel count, not 0.5; encoded byte savings are content/codec dependent and must be measured rather than assumed.
4. Compare purpose-sized variants (card thumbnail, product detail, larger/lightbox) against original using actual encoded transfer bytes and perceptual inspection. Test multiple formats/quality levels; do not assume a fixed JPEG quality or that 0.5 is acceptable.
5. Prefer retaining the original as the canonical vendor asset and deriving display variants. Never destructively overwrite the vendor original. Determine whether the current Supabase plan supports Storage image transformation and calculate actual cost/egress trade-offs before enabling it. If transform pricing is unavailable/uneconomic, evaluate pre-generated derivatives or another safe variant pipeline.
6. Use responsive `srcset`/`sizes` or equivalent only when the chosen URL variants are real, stable, and supported by the current hosting/storage configuration. Ensure cache keys/versioning invalidate old variants safely.
7. Compare bytes per viewed card and per journey, not just one image file. Lazy loading, correct slot sizing and CDN cache behavior affect aggregate savings.
8. Preserve loading shimmer, async decoding, error/original fallback, image ordering, dual-image gestures, lightbox, accessibility/alt text, offline opportunistic cache and image freshness. Do not eagerly download every image.
9. Add regression guards for stable image slot/aspect-ratio behavior, selected variant URL, fallback to original, no accidental eager loading, and no mutation of original uploads. Validate Android low-bandwidth behavior and actual visual quality before proposing merge.

### Release decision at this checkpoint
- PR #12 is still a **draft release candidate**, not approved for merge.
- Automated regression checks on exact head are green; preview deployment is READY.
- Manual smoke testing, request/byte measurements, and user acceptance are still required.
- Main and production remain untouched. Any documentation update should remain on this PR branch. Keep image resizing as a separate measured change after PR #12's current runtime fixes are smoke-tested, unless the owner explicitly chooses a combined but isolated commit series.


---

## 2026-11-28 — PR #12 regression investigation and fixes in progress

**Release boundary:** All fixes below are being made on the existing PR #12 branch, `next-release-freshness-regressions-2026-11-25`. Do not merge or deploy to production until CI and the user's Android preview retest pass. No production data, schema, storage policy, or Supabase configuration was changed.

### Evidence gathered from the user's Android test and Supabase logs

- Production `qs_upsert_products_and_listings_v2` calls returned repeated HTTP 400 responses between approximately 13:08 and 13:14 UTC on 2026-11-28.
- PostgreSQL recorded the specific exception `Product id belongs to another vendor` from line 81 of `qs_upsert_products_and_listings_v2(jsonb)`. The SQL ownership guard is correct and must not be weakened.
- Production Storage recorded an image upload to `user_images` returning HTTP 200 at 13:14:19 UTC. The product/listing RPC then failed at 13:14:25 and 13:14:42. Therefore the image binary upload can succeed while the product row that references it fails to sync.
- Preview requests for `qs_upsert_products_and_listings_v2` returned HTTP 204 and `get_my_products` returned HTTP 200 during the later preview test. No preview Storage upload request was present in the inspected log window, so a preview image-selection/compression failure is not yet proven to be a Storage rejection.

### Root causes identified

1. **Storefront refresh replayed the marketplace-selected product.** Marketplace vendor links include `pid`; `catalog.js` auto-opens that product every boot. The URL retained `pid`, so refreshing the vendor storefront replayed the product-detail overlay. Fix: capture and consume `pid` once for `from=market`, using `history.replaceState` to remove only `pid`; preserve `store`, `from`, and `market_product`. Direct vendor `?pid=` links remain unchanged.
2. **Landing/auth and vendor tab history competed for the same popstate.** `qs-init.js` handled a preserved `qsScreen` before `appss.js`, stopping the vendor listener. Also, app view restoration pushed duplicate states. Fix: while `mode-app` is active, leave popstate to `appss.js`; restore all valid vendor tabs including Home without pushing a duplicate; only seed vendor history when `qs_session_active` is true; at the authenticated history boundary, ask for sign-out confirmation and restore the current view on cancel.
3. **Explicit sign-out marker was consumed too early.** `SIGNED_OUT` called `handleAuthLogout()`, which removed `qs_show_auth_after_signout` before the reload. Fix: only consume the marker when `options.initialLoad` is true. A shared guarded `requestSignOut()` now serves Settings and the Back boundary and labels the signed-out history entry as auth.
4. **IndexedDB pending actions were not account-scoped.** `getAllPending()` returned every browser queue item and the worker submitted all of them using the currently logged-in user's ID. This can send an old vendor's product ID under another vendor and trigger the database's correct ownership exception. Fix: stamp new actions with their originating `userId`; filter queue reads and sync by the active user; claim legacy non-destructive actions only when their entity is present in that user's local snapshot; claim legacy delete actions only after a user-scoped RLS query confirms the row belongs to that user; leave ambiguous actions queued and report them rather than risk cross-account writes. Keep the database ownership guard intact.
5. **Manual Sync Now pushed the queue twice.** It called `syncPendingToSupabase()` directly and then `syncCloudData()`, which pushes again. Fix: one push+pull pass over pending changes only (no full-catalog requeue), with separate push/pull success reporting. Concurrent callers now await the same in-flight sync result; an in-flight operation is never reported as a successful upload.
6. **Image replacement failure erased the existing image preview.** Fix: retain the current image if a replacement fails; reset the second image input so the same file can be selected again; provide explicit decode/read/compression error messages instead of an opaque event string.

### Files changed in PR #12

- `appss.js`: authenticated history ownership, Back-boundary sign-out confirmation, sign-out marker lifecycle, one-pass manual sync, image preparation diagnostics.
- `qs-init.js`: defer popstate ownership to the vendor app while authenticated.
- `catalog.js`: one-time marketplace `pid` consumption.
- `indexeddb_sync.js`: per-user queue ownership, conservative legacy claiming, coalesced in-flight sync.
- `inventory.js`: preserve existing image when replacement upload fails; reset image picker inputs.
- `tests/regression-guards.test.js`: guards for the regressions above.
- `handover.md` and `regression.md`: this investigation and test requirements.

### Important compatibility / release cautions

- Legacy IndexedDB rows without an owner are not blindly assigned to whichever vendor logs in. Non-destructive legacy actions are claimed only when their item ID exists in the active user's local snapshot. Ambiguous or destructive legacy actions remain untouched and cause Sync Now to report an incomplete sync. This is intentional fail-closed behavior; verify the displayed count during preview retest. Do not delete or clear those rows as a workaround.
- The Storage 200 proves at least one production image upload succeeded; it does not prove the preview image picker is fixed. Preview image selection must be retested with the same Android device and a normal JPG/PNG/WebP image. If no Storage POST appears, inspect the now-specific client-side decode/read error.
- The SQL function `qs_upsert_products_and_listings_v2` and its ownership exception are not to be changed for this fix.
- CI has not yet been re-verified after the latest commits. Check PR #12 head, run all workflow jobs, and inspect the exact preview deployment before requesting retest.

### Required Android retest before merge

1. Sign in, open Inventory, press Android Back. Expect a sign-out confirmation, not landing. Cancel; the same inventory view must remain. Navigate Home → Inventory; Back should return Home; Back again should ask to sign out.
2. Confirm Sign Out in Settings and through the Back confirmation. Expect the login/auth screen after the reload, with the Home route still accessible. Refresh; it must remain on auth, not silently return to landing or reopen Inventory.
3. From marketplace, open a vendor product, confirm the selected product detail opens once, refresh the vendor page, and confirm the vendor product grid appears. Verify Back to Marketplace returns to the originating product.
4. Edit an existing product, select a replacement image, save, and confirm both image and product data persist. Repeat with the second image slot and with the same image selected twice. A failed replacement must preserve the old image.
5. Edit a product without adding an image. Confirm background sync completes once. Press Sync Now and verify no success toast appears if any batch fails or legacy actions remain unassigned. Verify another account's queued actions are not sent as the current vendor.
6. Confirm marketplace/storefront snapshots, incremental freshness, and offline cached rendering remain intact.

**Current state:** changes are committed to the PR #12 branch; CI and browser/device validation remain outstanding. No merge or production deployment is authorized.


### Additional hardening after the first green run (2026-11-28)

- Manual Sync Now no longer re-enqueues every local product. It pushes only the current vendor's pending queue and then performs its pull. This avoids turning a no-change manual sync into a full-catalog write.
- Pending queue sync coalesces concurrent callers and requests a follow-up pass if a new action is added while a batch is in progress. An offline push returns `ok: false`; it cannot be reported as a completed upload.
- Cloud pull/sync calls for the same vendor now await one shared result. A different account cannot inherit that result. Offline/not-ready cloud sync returns `pullOk: false`, so the manual button cannot display success for a skipped operation.
- Legacy delete actions can be migrated only after an RLS-scoped query confirms that the target row belongs to the currently authenticated vendor. If ownership cannot be proven, the action remains queued and the sync reports incomplete.
- Image decoding no longer rejects a valid image solely because an Android content provider supplied a generic MIME type. The browser must successfully decode the actual bytes; failure then receives a specific error.

The later commits above supersede the earlier CI statement. Re-check CI and Vercel against the final branch HEAD before asking for another Android test.


### Verification snapshot — 2026-11-28 13:43 UTC

- Runtime code commit: `07d8c6f6eab6ea4f6391b9f414685b68bc3b15b6`.
- GitHub Actions Regression guards run #483: **51 passed, 0 failed**.
- Vercel preview for that exact runtime commit: `dpl_GAZNP8zjfwTRq1hXVA4KQQxmu7TL`, state `READY`; page fetch returned HTTP 200.
- Preview URL: `https://quickshopper-6fmf9nwtw-moyinks-projects-5a3815db.vercel.app`.
- This verifies build, source guards, deployment metadata and public page reachability. It does **not** verify authenticated Android vendor workflows or actual image selection; user retest remains mandatory.
- PR #12 remains open/draft/unmerged. No production deploy, Supabase schema/policy change, or vendor-data mutation has occurred.


### Final sync consistency pass (2026-11-28)

- `syncCloudData` now re-checks the current vendor's IndexedDB queue after the cloud pull/reconciliation. If edits arrived during the pull, it flushes them before returning the sync result. This closes the race where a manual Sync Now could await an earlier push, report success, and then show a later background upload failure for an edit queued during the pull.
- The login recovery path now receives the initial pull result and bulk-requeues local products only when the pull succeeded, the initial pending push did not fail, and the cloud product count is exactly zero. It no longer rewrites the whole local catalog on every login.
- Manual Sync Now also no longer requeues every local product; it uses the pending queue only.


### User retest findings and next-release corrections (2026-11-28)

The user's latest Android preview retest confirms:
- Sign-out now lands on the auth screen; Sync Now works.
- Marketplace to storefront handoff and refresh no longer reopen the selected detail.
- Image selection intermittently fails with "the selected image cannot be read from this device", but succeeds on a subsequent attempt.
- The auth Home control is visually too quiet and did not respond reliably immediately after sign-out.
- A closed product-detail heading briefly bleeds into the storefront grid on initial scroll.
- Vendor stock can differ from the public storefront after an edit and refresh.

Code inspection established the storefront staleness window: the cached storefront skipped metadata reconciliation for 15 seconds after a recent probe. A stock edit during that window could leave the old snapshot on refresh. The server's atomic product/listing RPC updates the listing timestamp, so the public offer freshness signal is available. The correction is to probe compact product metadata on every full storefront page entry, while still fetching only changed product rows.

The sync path now also patches same-origin storefront cache entries with the qs_catalog_cache_v1 prefix for the matching vendor only, and only after qs_upsert_products_and_listings_v2 succeeds. The patch replaces or removes only the affected product and its metadata, preserving all unrelated cached products. Failed RPCs do not touch the public cache. Zero-stock products are removed from the sellable snapshot.

Additional UI/image corrections:
- Image compression now prefers URL.createObjectURL(file) to avoid Android's intermittent FileReader-to-base64 read path; FileReader remains a compatibility fallback. Object URLs are revoked after decode.
- The auth Home button now invokes the canonical landing transition directly rather than relying on a prior history entry.
- Closed detail overlay uses hidden visibility and disabled pointer events, and becomes visible only while open, preventing its content from bleeding through the grid.
- Product detail title typography has been strengthened; auth Home button has a clearer high-contrast surface.

Important verification boundary: these are source-level corrections committed to PR #12. They do not prove that the user's specific stock edit now refreshes correctly until the latest preview is tested on Android. Do not merge or deploy production until CI, preview deployment, and the focused Android retest pass.


### Verification — stock freshness and Android follow-up (2026-11-28)

- Runtime source commit: bbfbcbbc2adf57fee8902db03b0c8f8c8ff0bfe3.
- GitHub Actions Regression guards run #508: **56 passed, 0 failed** on the runtime source commit.
- Vercel preview for the exact runtime commit: deployment dpl_8ViN9d74v65LxAum4UAktKjEvKpa, state READY.
- Preview URL: https://quickshopper-2ok50grzk-moyinks-projects-5a3815db.vercel.app
- Authenticated Android verification of the new atomic stock patch, Blob URL image path, auth Home action, and detail-overlay bleed remains outstanding.
- PR #12 remains draft/open/unmerged. No production deployment and no Supabase schema, policy, or vendor-data mutation was performed.


### Marketplace stale-card retest + Supabase request-log review (2026-11-28)

User observed a marketplace card still visible after its last vendor listing became unavailable; tapping it showed "No vendor on QuickShop is selling this right now."

#### Confirmed root cause in source
- `reconcileMarketChangedProducts()` detected a falling active-offer count and returned `null`, with a comment claiming it would fall back to the authoritative page.
- Neither caller performed that fallback. `loadRecent()` and `scheduleMarketRefresh()` both treated `null` as "do nothing", leaving the old first-page snapshot visible.
- `qs_market_offers_v2` filters out `products.qty <= 0`, so removed listings have no tombstone in the delta query. A canonical detail lookup can correctly return an empty offer list while the old card remains in localStorage.
- Corrected in PR #12: on a falling offer count, fetch only the authoritative visible first page from `qs_market_products_v2`, replace the persisted first-page snapshot and UI, and preserve the incremental path for ordinary updates.

#### Request logs (production Supabase project, requests originated from PR preview)
Window: 2026-11-28 15:23–15:34 UTC, referer filtered to the preview deployment `quickshopper-2s0uy3du6...`.
- `qs_market_products_v2`: 5 GETs. Two identical first-page 60-row requests occurred 340 ms apart; two identical changed-ID (20 IDs) requests occurred 304 ms apart; one slug lookup. This points to duplicate initial/lifecycle and overlapping reconciliation work.
- `qs_market_offers_v2`: 104 canonical-ID detail/prefetch GETs across 53 distinct canonical-ID queries, plus 17 watermark GETs and 10 delta GETs. 56 OPTIONS preflights were also logged for the view.
- At least one canonical-ID lookup returned an empty JSON array (HTTP 200, content length 2, Content-Range */*), consistent with the no-vendor message.
- The 17 watermark GETs used the same exact-count/latest-timestamp query. `writeMarketSnapshot()` did not persist `probedAt`, so the 15-second freshness cooldown was ineffective after reading the snapshot again.
- The 104 canonical-ID queries were initiated by card `touchstart` prefetch. On Android, touchstart also occurs for scroll gestures; this was fetching vendor offers before a card was actually opened.
- Corrected in PR #12: authoritative first-page fallback for offer-count decreases; persist `probedAt`; coalesce overlapping snapshot reconciliations; suppress initial non-BFCache `pageshow` refresh that can duplicate the initial load; remove touchstart prefetch; start offer lookup on actual click and select only fields used to render vendor choices.
- These changes are intended to reduce unnecessary offer queries while retaining authoritative detail fetch on actual product open.

#### Important storefront metadata permission failure — unresolved release blocker
- In the same preview window, `GET /rest/v1/products?select=id,updated_at,qty&user_id=...` returned HTTP 401 four times (the broader 6-hour window showed 23 such failures).
- Postgres logs explicitly report `permission denied for table products` for the anon role. The table has no anon SELECT grant; the RLS policy alone does not grant SQL privileges.
- `public_catalog_products` is an existing anon-readable view with the public active-product projection, but it currently omits `updated_at`. The current storefront incremental metadata code therefore cannot work for public visitors, and the changed-row fetch against `products` is also invalid.
- Do NOT grant anon SELECT on the base `products` table. Safe correction needs a migration to append `updated_at` to the existing `public_catalog_products` view, then switch both metadata and changed-row reads to that public view. No such migration or database change has been made yet.
- PR #12 must not be merged until this is corrected and verified. The migration needs to be created with Supabase CLI and reviewed; production remains unchanged.

#### Sync log signal
- In the same preview window, `qs_upsert_products_and_listings_v2` had 3 POST requests returning HTTP 204, consistent with the user's report that Sync Now is now working.
- Earlier 400/P0001 "Product id belongs to another vendor" errors were still present in the broader log window at 13:08–13:14 UTC; these predate the latest 3 successful preview upserts and should remain in the regression watch.
- PostgREST also emitted several "Thread killed by timeout manager" system log entries around 15:23–15:30 UTC. They are not directly correlated to a specific QuickShop REST path in the available logs; do not attribute them to the new marketplace logic without further evidence.

No production deployment, SQL grant, schema mutation, or vendor-data mutation was performed in this log review.


### Verification after marketplace stale-card/request fixes (2026-11-28)

- Latest app-code commit tested: `4ed6ac21df2151ff803681ff8c14aac8b38b3ca7` (the subsequent commits only updated handover/regression documentation).
- GitHub Actions run #530: **59 tests passed, 0 failed**.
- Exact-app-commit Vercel deployment: `dpl_EobHUowprYQihQKSJc7XCjiHdeZR`, state READY.
- Preview URL: https://quickshopper-c8r1zkpkb-moyinks-projects-5a3815db.vercel.app
- PR #12 remains open/draft/unmerged.
- The storefront public metadata permission blocker remains unresolved and must be fixed with a reviewed migration before merge. No Supabase schema/grant/data changes have been made.



### Public storefront freshness permission fix (2026-11-28)

The user ran the reviewed SQL in the Supabase Dashboard for project `wicpvvypqpaljuexmczi`. The follow-up verification query returned:

- `anon_can_read_updated_at = true`
- `anon_has_full_table_select = false`
- `view_exposes_updated_at = true`
- `view_security_options = {security_invoker=true}`

A direct information_schema check also confirmed that `public_catalog_products.updated_at` is `timestamp with time zone`. This confirms the intended narrow permission boundary: anonymous clients can read the freshness timestamp through the public projection without receiving table-wide SELECT on `products`.

PR #12 client correction:
- `fetchCatalogProductMeta()` now selects only `id, updated_at, qty` from `public_catalog_products`.
- `fetchCatalogProductsByIds()` now fetches changed rows from `public_catalog_products`, retaining the 100-ID batch bound and active-stock filtering provided by the view.
- The changed-row projection now matches the view exactly and no longer requests `created_at`, which is not exposed by the view. Changed IDs are fetched in complete sequential batches of at most 100 (not truncated after the first 100), and mapped cache rows retain `updated_at` so a Realtime update does not force a redundant changed-row read on the next revisit.
- Public storefront bootstrap no longer falls back to the protected `products` base table if the public view fails. It returns the view error instead of issuing a predictably unauthorized request.
- Regression guards now require both freshness paths to use the public view and prohibit `.from('products')` in the standalone storefront client.

The live database change was applied manually through Dashboard SQL Editor because the user is working from a phone and cannot run the CLI. It does not yet have a corresponding committed Supabase migration file or migration-history entry. Do not fabricate or insert a migration-history row. When CLI access is available, reconcile the exact live DDL into a proper version-controlled migration and verify migration history before future schema deployments. The live SQL is the previously reviewed GRANT SELECT (updated_at) plus CREATE OR REPLACE VIEW definition; do not broaden grants.

Latest client/test commits:
- `catalog.js`: `35b9945cf9c06c4336906b29d117c3e4031cf0d7`
- `tests/regression-guards.test.js`: `c9c0e671da5ebd6089d8adaa9c77e9b5fc5ce582`

This source-level correction is not yet a release verification. Run CI and deploy a fresh preview for the latest branch head, then verify on Android that a cached storefront with no changes retains its cached payload, a single changed product fetches only that product, a zero-stock product disappears, and the view requests return successfully without any anon request to `/rest/v1/products`. Preserve the vendor IndexedDB/offline path and same-origin atomic cache patching. PR #12 remains open/draft/unmerged; no production deployment is authorized.


---

## PWA update propagation implementation — 2026-11-28

- Branch: fix/pwa-safe-update-rollout-2026-11-28, based directly on production main SHA 8d247c8c3ec6a911eeacde4042e84d16886bcd92.
- The proposed update protocol keeps existing app-shell, image, and marketplace cache names unchanged. It does not purge the previously cached offline shell.
- When a previously controlled page receives a new service-worker controller, the page sends its same-origin script and stylesheet URLs to the new worker. The worker fetches each with cache reload and replaces only successfully refreshed entries in the existing app-shell cache.
- Only after all listed app-shell assets refresh successfully does the page show a visible Update / Later notice. Reload is user initiated and additionally checks for an open Add Product workspace, product edit, visible modal, or focused form control; the confirmation warns the vendor to save work first.
- First-time service-worker control does not show an update notice. Offline update failures keep the current page and existing offline cache; an online event retries the refresh.
- This protocol still requires Android/PWA preview testing, including first install, existing installation update, interrupted/offline asset refresh, Add Product open, product edit open, visible modal, and normal reload. Do not merge or deploy before those tests and explicit approval.


---

## Consolidated production follow-up telemetry — 2026-11-28

### Offline queue ownership conflict
- Production Postgres logs recorded 16 P0001 errors between 13:08:57 and 13:14:42 UTC across 15 sessions/processes. All raised Product id belongs to another vendor from qs_upsert_products_and_listings_v2(jsonb).
- The RPC's global-ID conflict path checks products.user_id against auth.uid() and raises instead of overwriting another vendor. The ownership boundary is working; do not relax it.
- Logs do not expose the conflicting product ID, request body, or authenticated vendor ID, so the exact IndexedDB action and originating device are not proven.
- Current main source stamped new IndexedDB queue actions from getQueueOwnerId(), which used authenticated app identity first but fell back to cached qs_last_user_id and qs_user_cache. This could misattribute a new write if app auth identity was not yet ready during an account transition.
- The consolidated release candidate removes those fallbacks. When no authenticated app identity is available, the action remains unassigned and can only be claimed by the existing guarded legacy-claim logic. Existing queue rows are not rewritten or deleted.

### Latest 24-hour API observations
- Production-origin marketplace reads: 69 successful GETs to qs_market_offers_v2 and 6 successful GETs to qs_market_products_v2 in the observed 24-hour log window. These are request counts, not bytes or a controlled before/after comparison.
- public_catalog_products: 7 metadata-only reads were observed from a preview origin; no production-origin request appeared in this 24-hour sample. Do not claim the production storefront population has exercised the new view path.
- Base-table products metadata requests: 9 total across production and preview origins, all selecting only id, updated_at, qty; 5 returned 401 and 4 returned 200. Current main catalog.js uses public_catalog_products for storefront metadata, not the base products table. The requests may be stale client code or another client path; logs do not establish which. The 401 responses are permission denials, not successful data transfers.
- REST response content_length was absent for the product metadata requests and most marketplace responses. A reliable database egress byte total cannot be calculated from these logs.

### Latest 24-hour Storage observations
- storage.object.get_public: 154 HTTP 200 image-object downloads, 153 distinct object URLs, 26,413,267 declared response bytes (about 26.4 MB), average about 171.5 KB per response.
- Only one object URL appeared twice in the 154 downloads. This is consistent with the cache reducing repeat fetches for the same image URL in this sample, but does not prove an overall percentage saving.
- storage.object.info_public: 428 HTTP 200 metadata/info requests, 220 carrying conditional validators, 211,436 declared bytes. These are object-info responses, not image-body downloads.
- No matched pre-release window with comparable vendor activity is available, so no percentage or absolute egress savings claim is justified.

### Release boundary
- The consolidated changes are on fix/pwa-safe-update-rollout-2026-11-28 and are included in draft PR #14.
- The branch preserves the existing three service-worker cache names, adds same-origin shell refresh before an explicit update prompt, and uses authenticated app identity only for new queue ownership.
- No Supabase SQL, schema, RLS, RPC, Storage policy, vendor data, or production deployment changes were made.
- CI and preview build are required but not a substitute for Android installed-PWA update testing. Do not merge or deploy without explicit user approval.


## 2026-11-28: first-rollout-safe PWA update strategy (PR #14 follow-up)

- The earlier page-to-worker `QS_REFRESH_APP_SHELL` handshake was insufficient for the first update of existing production installs: their currently running `qs-init.js` predates that message listener. Do not reintroduce a dependency on old pages understanding new update messages.
- The candidate worker now validates the root app document and `search.html`, discovers their same-origin script and stylesheet references, and adds the known dynamic scripts from `qs-init.js` (`catalog.js`, `indexeddb_sync.js`, `share-catalog.js`, `appss.js`, `canonical.js`, `inventory.js`).
- It fetches every required same-origin app-shell asset with cache revalidation and rejects installation if any required document/asset fails or returns an opaque response. Only after all network fetches succeed does it write the refreshed shell entries into the existing `qs-v2.1.10` cache and call `skipWaiting()`.
- The app-shell cache identity remains unchanged; image and marketplace caches are not opened or purged by the install preflight. Failed network preflight leaves the existing app-shell cache untouched and does not activate the new worker.
- The page no longer sends a first-rollout refresh message. Existing old pages need not participate and are never force-reloaded. On the first rollout, the refreshed shell is picked up on the next normal reload/navigation; because old bootstrap code has no update banner, it may not show an update notice until the user revisits. Subsequent updates can show the user-controlled Update/Later banner from the new bootstrap.
- This is safer for old installed clients but still requires actual Android PWA lifecycle QA. Source-level simulation does not prove browser cache semantics, Vercel routing, offline update retry, or multi-tab behaviour.
- Cache writes occur only after all fetches pass. Cache API write/quota failure during the final write phase is not a transactional rollback; test on target browsers and consider a versioned staged-cache design only if it can preserve all existing offline entries without introducing a larger migration risk.
- No merge, production deployment, cache purge, Supabase change, or vendor-data mutation is authorized by this work.


## 2026-11-30: PR #15 concurrency + offline image reliability — current release state

- Active release branch: `fix/concurrency-offline-image-reliability-2026-11-30`; PR #15 remains open/unmerged.
- Current head: `610dd34febdcabbc522565c0447b77d9b938310a`.
- Exact-head CI run #676 passed **72/72 regression guards**.
- Exact-head Vercel preview is READY: `https://quickshopper-obio164er-moyinks-projects-5a3815db.vercel.app`.
- No production merge/deploy has been performed.

### Confirmed fixes

1. **Two-device product edit race:** product upserts now carry the server `updated_at` they were based on; v3 atomically rejects stale updates instead of silently overwriting a newer edit. Conflicted local edits remain quarantined/preserved.
2. **Concurrent stock/sales race:** restock, sale, and sale reversal are semantic server-side deltas with row locking and durable idempotency request IDs. The old read→absolute-write→verify retry race is removed.
3. **Legacy sale/reversal request IDs:** old queued rows may contain the 20-character QuickShop sale ID rather than a PostgreSQL UUID. Sync now generates a UUID once and persists it into that queue row before the v3 RPC, so retries reuse the same idempotency key.
4. **New-product offline images:** the add-product flow previously cleared `_pendingLocalImageRefs` before the queued product mutation captured them. That is now fixed by snapshotting the durable image refs first and clearing them only after the queue has captured them.
5. **Online-but-degraded image upload:** normal small-image uploads still use the existing optimization and standard Storage upload; transient failures fall back to an IndexedDB Blob queue. The Blob remains until the product RPC confirms the row, and retry uploads use the same path with `upsert: true`.
6. **Sale reversal idempotency:** the source migration now validates an already-recorded reversal request against the exact sale/product/quantity. A separate migration `20261130000300_harden_sale_reversal_idempotency.sql` is included because the earlier v3 migration is already recorded as applied in Supabase. This new migration has **not** been applied to production by this session.

### Important legacy-queue interpretation

- The reported **41 unassigned pending actions** are not safely attributable merely because another vendor is currently logged in. New rows are durably user-scoped. Legacy rows without an owner are claimed only when local entity evidence or an explicit user-scoped cloud ownership query proves ownership.
- Ambiguous legacy rows remain quarantined rather than being silently assigned to the current account. This prevents cross-vendor writes.

### Additional audit result / residual risk

- Product **delete** remains an unconditional server-side delete by product ID in `qs_delete_products_v2`. That means a device holding an old delete intent could theoretically delete a newer edit made on another device. This is a genuine concurrency gap and should be addressed with a version-aware delete RPC before claiming the entire mutation surface is concurrency-complete.
- Notes also use ordinary upsert-by-ID without an optimistic version guard, so simultaneous edits to the same note can last-write-wins. Notes are lower-risk than inventory, but this is a real analogous race.
- These two are not being silently called fixed by PR #15. Do not merge this branch as if every mutable entity now has conflict protection unless these residual risks are deliberately accepted or addressed in a follow-up.

### Release gate

Before merge, apply `supabase/migrations/20261130000300_harden_sale_reversal_idempotency.sql` to the live Supabase project and verify the resulting function definition. Then perform the required Android preview tests:
- phone A + phone B edit the same product from the same account;
- one offline, one online, then reconnect;
- concurrent restock/sale/undo;
- new product with image while offline;
- image upload while browser reports online but Storage request fails/transiently disconnects;
- image survives reload/app switch and later sync;
- vendor A/B queue isolation;
- logout/login account switching;
- confirm no full catalogue rewrite is triggered by these flows.

Do not merge or deploy production until the user explicitly approves after this gate.


## 2026-11-30 follow-on concurrency and mobile image audit

Latest follow-on release branch: `fix/concurrency-offline-image-reliability-2026-11-30` (PR #15). Check the current PR head before testing; the branch has continued past the original 72-guard checkpoint.

### Live Supabase migrations applied and verified

The following additive migrations are now recorded in the live project `wicpvvypqpaljuexmczi`:

- `20261130085331` — `harden_sale_reversal_idempotency`
- `20261130090623` — `versioned_product_deletes_and_notes`
- `20261130091259` — `bind_sale_reversal_request_ids`
- `20261130091412` — `fix_sale_reversal_result_record`
- `20261130091818` — `delete_product_sales_atomically`

The sale-reversal function is SECURITY DEFINER with an empty search_path; only authenticated can execute it. Sale reversal request IDs are now bound to a specific sale in `product_sale_reversals_v3`. A transactional test caught and fixed a result-record type mismatch in the earlier function body. A same-request retry was then verified to return the same quantity without applying stock twice; an ID already used by another stock mutation is rejected.

The versioned delete/note functions are SECURITY DEFINER with an empty search_path; execute is authenticated-only. `qs_mutation_requests_v3` has RLS enabled and no anon/authenticated table grants.

Transactional SQL tests were run inside BEGIN/ROLLBACK for:
- note insert/update/retry, stale note update conflict, and note deletion retry;
- product delete compare-and-delete, stale-version rejection, and cross-owner rejection;
- product deletion with sales-history deletion in the same transaction;
- sale reversal success/retry, stock quantity exactly once, and unrelated stock request ID rejection.

These tests rolled back their test rows. No vendor records were intentionally changed by the tests.

### Additional code fixes in PR #15

- Product deletion now uses `qs_delete_product_v3` with expected `updated_at` and a durable request ID. A stale delete conflicts instead of deleting a newer edit.
- Product deletion removes that product's sales history, vendor listing and product in one transaction. The old client-side fan-out of `removeSale` reversal actions has been removed; reversing sales while deleting the product was an invalid ordering.
- Legacy sale-reversal queue entries whose sale is already gone are treated as completed, preventing endless retries and duplicate stock adjustments.
- Notes no longer write directly through `saveState`. They use versioned upsert/delete RPCs; stale edits are quarantined and local content is preserved.
- Pending note mutations are protected from cloud-pull overwrite. Local-only legacy notes are migrated into the queue as insert-only attempts; an existing cloud ID conflicts rather than being overwritten.
- Follow-up delete actions in the same offline batch adopt the server version returned by the preceding applied edit/create.
- Offline image references are retained in validated local state and in Add Product draft v2; v1 drafts remain readable.
- On reload, product and draft image previews are reconstructed from the IndexedDB Blob, not a stale `blob:` URL.
- A new product's image Blob is not cleared when the form is reset before the queue write. Product state stores its local image refs so previews can be restored.
- Repeated offline edits coalesce to the newest product image set; superseded Blob references are retained until the newest product write is confirmed, then cleaned.
- When editing, replacing/clearing a pending image no longer destroys the old Blob before the edited product write is confirmed.
- Source photos up to 20 MB are accepted before optimization; the optimized JPEG is still capped at 5 MB. This is important for larger iPhone camera originals.

### Remaining release constraints

- CI source regression guards are not a substitute for physical device tests.
- Android two-device concurrency and offline image scenarios still require a real-device pass on the exact latest Vercel preview.
- iPhone Safari/PWA must also be tested physically: photo library/camera selection (including large JPEG/HEIC originals), draft resume, app background/resume, IndexedDB Blob restoration, and upload retry after reconnect.
- No merge or production frontend deployment has been authorized. The backend migrations above are additive and already applied; do not re-run them.
- Do not describe the system as conflict-free. Conflicting product/note writes are safely quarantined, but a user-facing three-way merge/resolution workflow remains a separate enhancement.


### 2026-12-01 follow-up: inventory mutations rolling back after sync
A real client bug was found in the release candidate after reviewing the exact sync path. Restock actions were queued with `uid()`, but `uid()` is intentionally a shortened text ID, while the atomic stock RPC requires a UUID request ID. Therefore the optimistic restock changed local state but could fail validation before reaching Supabase. The same unsafe request-ID construction existed in sale/undo stock queueing and has been corrected to the durable UUID helper.

A second protection was added at the cloud-pull boundary: successful stock/sale/product RPCs already return the authoritative `server_updated_at`. Product state now persists that value, and cloud reconciliation refuses to replace a local confirmed mutation with an older cloud `updated_at`. This protects the immediate post-sync pull from rolling a confirmed local server version backward.

Release rule: do not merge PR #15 yet. Re-run the exact online/offline restock, sale, undo and product-edit acceptance tests, especially the immediate manual Sync Now / pull-to-refresh case, then the physical Android two-device and iPhone acceptance matrix.


---

## 2026-12-01 — Production PR #16 verification and sync rollback investigation

### Production baseline (read-only verified)
- Production release commit: `15b87edf4530c116756035a79b7d225eb1843ff1` (PR #16, squash merge).
- `main` was verified identical to this production commit at the start of the follow-up investigation.
- Vercel production deployment: `dpl_39QU3rKYrz2JtWMJCxJLDZQnEYQc`, READY, serving `quickshopper.vercel.app`.
- App-shell cache namespace in the release: `qs-v2.1.11`; service worker registration uses `updateViaCache: 'none'`.
- Supabase project: `wicpvvypqpaljuexmczi`.
- Migration `fix_record_sale_stock_result_assignment` applied; migration history version `20261201114248`.
- Live `qs_record_sale_v3(jsonb, uuid)` uses explicit typed assignment from `qs_apply_stock_delta_v3` result columns. Execute is granted to `authenticated`, not `anon` or `PUBLIC`.
- No sale/product rows were altered by the verification work.

### Post-release report and investigation findings
The user reported that after accepting the app update, a sale still reverted after reload and product updating/editing displayed the generic “An unexpected error occurred. See console.” toast.

Confirmed source defects:
1. `appss.js` sales reconciliation preserved only local sales older than the 90-day cloud window, then replaced recent sales with cloud rows. It did not preserve queued `addSale` actions or suppress cloud rows with a queued `removeSale` action. A cloud pull could therefore remove an uncommitted sale from local state or resurrect a sale awaiting undo.
2. `indexeddb_sync.js` stock sync had a literal backslash-n embedded in a line comment immediately before `var requestId = await ensureActionRequestId(act)`. The declaration was therefore part of the comment; a stock action could reach the RPC path with an undefined `requestId`. The old regression guard matched the declaration text without checking that it was executable code.

Log evidence:
- Repeated `22P02` errors (`invalid input syntax for type uuid`) and `400` calls to `qs_record_sale_v3` occurred before the migration was applied.
- The available Supabase log window contained no corresponding post-migration sale RPC error. This does not prove the user's latest browser attempt reached the RPC.
- The generic toast is emitted by the global `unhandledrejection` handler in `appss.js`; it is not a specific Supabase error message.
- Vercel runtime error lookup returned no server runtime errors for the latest hour. This does not capture browser-side JavaScript exceptions on the user's phone. The exact client exception/stack remains unconfirmed.

### Isolated follow-up branch (not production)
- Branch: `fix/sync-reconciliation-rollback-2026-12-01`
- Base: production `main` / `15b87edf4530c116756035a79b7d225eb1843ff1`
- Changes on this branch:
  - Added a pure sales reconciliation helper that retains queued `addSale` payloads (including recovery from the durable queue if local state lost the row), preserves historical local sales, and suppresses queued `removeSale` rows from cloud results.
  - Restored the stock request-ID declaration as an executable statement.
  - Added regression tests for both cases, including a runtime test of the sales reconciliation helper and a guard that checks the stock declaration is a standalone code line.
- No production deployment, merge, database migration, or vendor-data mutation was performed for this branch.
- The generic product-edit/update rejection still requires the exact browser-side exception stack before assigning a root cause. Do not label it fixed based only on the two confirmed source corrections.

### Required validation before any merge
1. Run the full regression suite and syntax checks against the branch.
2. Inspect the Vercel preview and verify the exact branch assets are served.
3. Test sale → successful sync → reload; ensure exactly one sale and the reduced quantity remain.
4. Test undo sale → sync → reload; ensure the sale is not resurrected and stock is restored exactly once.
5. Test existing-product edit → sync → reload and verify product/listing values.
6. Test restock and stock adjustment → sync → reload; verify authoritative quantities.
7. Confirm pending IndexedDB rows clear only after successful server acknowledgement; failed rows remain queued and visible.
8. Verify offline queue, multi-device version checks, image Blobs, and marketplace/storefront freshness remain intact.
9. Do not merge or apply another Supabase migration without explicit user approval.


### Follow-up: queue-write / reconciliation race closed on the investigation branch
A deeper timing gap was found in the PR #16 boundary: UI mutation handlers can change local state, then `addPendingChange` awaits `getDb()` before it even opens the IndexedDB write transaction. A cloud pull already in progress could therefore take its pending-action snapshot before the new row existed.

The investigation branch now:
- Registers each pending queue write synchronously before awaiting IndexedDB open.
- Exposes a wait barrier and a stable pending-action snapshot helper. The helper waits for in-flight queue writes, reads the queue, and retries if another write began during that read.
- Uses stable snapshots in both the queue push path and the cloud reconciliation path before deciding which local records are protected.
- Retains the separate sales merge protection for queued sale additions and removals.
- Fixes the stock request-ID declaration that was accidentally inside a comment.

Validation on the branch:
- `node --check appss.js`, `node --check indexeddb_sync.js`, and `node --check inventory.js` passed.
- Full `node --test --test-reporter=tap tests/regression-guards.test.js`: **91 tests passed, 0 failed**.
- These are source/simulation tests, not a live vendor workflow test. A Vercel preview and controlled end-to-end test are still required.


### PWA delivery requirement for this follow-up
- Because this branch changes app-shell JS, it also bumps `sw.js` from `qs-v2.1.11` to `qs-v2.1.12`.
- This is required to make the service-worker script change and reliably trigger an update check for already-installed clients after a future approved production release.
- The cache namespace bump is included in the branch regression guard. The deployed production worker remains `qs-v2.1.11` until an approved merge/deployment.


### Product add/edit exception identified in source
A further deterministic browser-side failure was found in `inventory.js`:
- `expectedUpdatedAt` was declared with `const` inside the edit-only branch, then read later in the shared queue-building block. Editing an existing product therefore reaches a `ReferenceError` before `addPendingChange` is called.
- `_queuedLocalImageRefs` was declared with `const` inside the add-only branch, then read later in the shared queue-building block. Creating a new product therefore also reaches a `ReferenceError` before the queue write.
- Both variables are now declared in the enclosing async handler scope and assigned inside their respective branches.
- A regression guard now checks the scope arrangement. This explains the generic `unhandledrejection` toast from the app source; the browser console stack itself was not captured remotely.


## 2026-12-02 — offline mutation UX and authoritative sync semantics

### Release-safe mutation state machine

The vendor-facing rule is now explicit:

1. **Local mutation:** product/sale/stock change is applied immediately to the local state so offline work remains usable.
2. **Durable queue:** the mutation is persisted to IndexedDB before it can be considered safely recoverable. If queue persistence fails, the UI must not imply that the change is safely queued.
3. **Sync attempt:** when connectivity is available, the durable mutation is sent to Supabase.
4. **Transient failure:** network/offline/timeout/HTTP 408/425/429/5xx failures keep the mutation queued. The vendor is told that the change is saved on the device and that QuickShop will try again later. It must not be silently discarded.
5. **Authoritative server rejection:** validation, insufficient stock, missing/deleted resource, stale compare-and-set version, or another deterministic business rejection is not labelled a network problem. The mutation must not be blindly retried forever; existing conflict-specific recovery remains authoritative.
6. **Server acceptance:** the server's returned version/timestamp and authoritative stock result become the source of truth. A later stale cloud read must not roll that confirmed state backwards.

This is deliberately **not** “local always wins.” Local state owns the pending mutation until the server acknowledges it; after acknowledgement, the server version is authoritative.

### Implemented in recovery branch

- `indexeddb_sync.js`: transient sync errors are classified and returned as `retryable`, with the affected failed batches recorded separately.
- `appss.js`: transient sync failures now use a friendly retry-later message instead of the generic cloud-sync failure message; deterministic failures are not mislabelled as network failures.
- `appss.js`: existing server-version protection remains in force, so an older cloud row cannot overwrite a newer server-confirmed local mutation.
- `tests/regression-guards.test.js`: guards cover transient retry classification, authoritative server-version handling, offline local visibility and the requirement that durable queue persistence succeeds.
- No Supabase schema/data change was made for this UX hardening.
- No production merge or deployment was performed.

### Important operational distinction

A successful **cloud write** is authoritative only when the server response confirms the write. A request that times out after reaching the server is ambiguous; the durable request ID/idempotent server path must be retried safely rather than assuming failure or creating a duplicate.



## 2026-12-02 — confirmed product RPC failure from read-only Supabase logs

### Current branch and preview state
- Active branch: `fix/sync-reconciliation-rollback-2026-12-01`.
- Base/main: `15b87edf4530c116756035a79b7d225eb1843ff1`.
- Branch remains 31 commits ahead and 0 behind main at the time of this investigation.
- This work is preview-only. Do not merge or deploy production without explicit approval.
- Latest branch changes in this pass: `appss.js` now decides its sync toast only after the post-pull queue recheck; manual Sync Now suppresses the internal toast and renders its own final result. A regression guard was added.

### Confirmed root cause of red “Sync incomplete — products”
Read-only logs were inspected for the connected QuickShop Supabase project on 2026-12-02. Repeated PostgreSQL errors show:
- SQLSTATE `42702` — `column reference "id" is ambiguous`.
- Function: `public.qs_upsert_products_and_listings_v3(jsonb)`.
- Context: line 111 at SQL statement (some earlier entries report line 74).
- The internal SQL is the product insert ending in `ON CONFLICT (id) DO NOTHING`.
- The function returns `TABLE(id text, status text, server_updated_at timestamptz)`; PL/pgSQL therefore has an output variable named `id`, colliding with the unqualified conflict target.
- The actual products primary-key constraint is confirmed to be `products_pkey`.
- Safe SQL correction for a new migration: replace only that insert conflict target with `ON CONFLICT ON CONSTRAINT products_pkey DO NOTHING`. Preserve the rest of the live function body, function signature, SECURITY DEFINER/search_path, and existing grants. Do not use a broad `#variable_conflict use_column` workaround.
- This explains the all-or-nothing product batch failure and why local vendor inventory can show a new product that has not reached the server/storefront.

### Other database facts checked
- `get_my_products()` is `RETURNS SETOF products` and selects the full product row, so `updated_at` is part of its result. The earlier hypothesis that this RPC might omit `updated_at` is disproven.
- `qs_apply_stock_delta_v3`, `qs_record_sale_v3`, and `qs_reverse_sale_v3` definitions were read. The stock delta RPC uses row locking, a durable request UUID and returns authoritative quantity/timestamp.
- No PostgreSQL ERROR entries for the stock/sale RPCs were found in the inspected 24-hour window. This does not prove the Android restock path is healthy; its console error is still needed. PostgREST timeout-manager messages occurred in the same period, but cannot be attributed specifically to restock.
- No SQL was executed that changes schema/data. No migration was applied. Supabase access in this investigation was read-only.

### Confirmed client-side stock ordering hazard
- Product upsert rows carry absolute `qty` snapshots.
- The same sync pass sends product upserts before atomic sale/stock deltas.
- If a local sale changes quantity 10→9 and a metadata edit queues that product snapshot before sync, the product upsert can write 9 and the sale RPC then applies -1 again, producing 8. This is an independent correctness defect to fix deliberately.
- Do not blindly replace every quantity write with a delta. New product creation needs its initial quantity, and explicit inventory quantity edits need a clearly modelled stock intent. Inspect the edit UI and mutation creation path before designing the payload contract.

### Sync messaging correction
- The previous internal retry/success toast ran before the post-pull queue recheck, so it could report an earlier transient failure even if the follow-up push recovered.
- This pass moved the internal outcome toast after the post-pull recheck and added a `suppressToast` option for Sync Now to avoid duplicate internal/manual messages.
- Added a regression test asserting final outcome ordering and manual toast suppression.
- Re-run CI on the current branch head before sharing a refreshed preview URL.

### Required next work — do not skip
1. Generate a proper Supabase migration using the Supabase CLI (the CLI was not installed in the investigation environment, and an attempted npx bootstrap timed out). Do not hand-invent a migration filename. The migration should `CREATE OR REPLACE` the exact live `qs_upsert_products_and_listings_v3(jsonb)` body with only the qualified constraint correction above.
2. Do not apply that migration to the connected production project. It must be reviewed and tested in an isolated staging Supabase project/branch first. Existing vendor data must not be touched.
3. Add a SQL regression check that invokes the RPC with a valid new-product row and an existing-product update in a transaction/isolated test DB, asserting no 42702 and verifying both product and listing effects.
4. Trace product edit quantity semantics and implement a safe split between metadata updates, initial stock and explicit stock adjustments. Preserve server-side row locks and request-id idempotency.
5. Re-run the product push/pull, sale, reversal and restock behavioural harness against the corrected SQL. Then ask the owner to test on Android preview.


## 2026-12-02 — Product upsert DB defect and stock ordering correction
- Live `qs_upsert_products_and_listings_v3(jsonb)` was confirmed to fail with SQLSTATE `42702` because its output parameter `id` conflicted with `ON CONFLICT (id)`. Corrected in migration `20261202140208_fix_product_upsert_conflict_and_stock_delta`.
- The same migration adds optional `stock_delta` handling for existing-product updates. When supplied, the RPC changes quantity relative to the locked server quantity; this prevents a metadata edit carrying an already-decremented absolute local quantity from double-applying a sale.
- Existing-product updates remain CAS-protected by `expected_updated_at`, row-locked, and reject resulting negative stock.
- New product inserts retain absolute initial `qty` semantics; explicit stock changes continue to use the existing stock-intent RPC.
- Client product-edit queue now calculates `stockDelta = editedQty - pre-editQty` and sends it as `stock_delta`. Metadata-only edits therefore send zero delta.
- Production migration was applied and verified at the function-definition level; no vendor data was changed.


## 2026-12-03 sale/restock queue boundary correction

### Confirmed root cause
- `appss.js` is an IIFE and defines `noteUid()`, but it called `app().newRequestId` in `doAddStock()`, `doSell()`, and the undo-restock branch of `undoLastFor()`.
- The `app()` bridge exists only inside the separate `inventory.js` IIFE; it is not visible in `appss.js`. `index.html` has no element with `id="app"` to create a named-element global.
- `doAddStock()` built its queue action before its try/catch and after changing local quantity, so the ReferenceError could escape before the queue call.
- `doSell()` called the same undefined helper inside a catch, so the sale could remain locally visible without an IndexedDB action.
- The queue owner is obtained separately and safely from `window.__QS_APP.getUser()` inside `indexeddb_sync.js`; `addPendingChange()` copies that ID to `storedAction.userId` when the authenticated app identity is available. Do not replace this owner-binding logic with a cached last-user hint.

### Client correction on branch
- Use the in-scope RFC-4122 `noteUid()` for request IDs on restock, sale, undo-restock, and undo-sale actions.
- Queue each operation before mutating local stock/sales or showing a success toast. A missing queue API, rejected IndexedDB write, or null queue result now produces a visible error and leaves the local business state unchanged.
- Validate sale/restock quantities before queueing.
- Undo operations also queue their compensating action before changing local state.
- Service-worker app-shell cache version bumped to `qs-v2.1.13`; image and marketplace cache names are unchanged.
- Added an executable VM harness for sale, restock, and both undo paths, including queue-failure behavior and UUID request IDs.
- CI now runs all `tests/*.test.js` and an ESLint `no-undef` pass over tracked JavaScript files.

### Recovery and data-integrity boundary
- Do not automatically reconstruct or replay sales/restocks from localStorage or device snapshots. Local snapshots can be stale, partially overwritten, or contain an action already applied to cloud under another request ID.
- Before any recovery, compare the vendor's confirmed local sale IDs / timestamps and quantities with cloud `sales` rows and stock mutation request IDs, and reconcile the product quantity against an independently verified physical count or vendor ledger.
- A recovery tool must use the original sale ID and original request ID where available, query for an existing cloud row/mutation before replay, and rely on server-side unique constraints/idempotency. Never replay a stock delta solely because the local row is absent from a single query.
- Recovery remains read-only/investigation-only until the owner explicitly approves a per-vendor reconciliation plan. Never clear IndexedDB or overwrite local state to "repair" this incident.

### Verification status
- GitHub Actions on exact application commit `1b432b408839bd5092822bdf5cb2da0b91ace500`: Regression guards passed (108/108) and ESLint `no-undef` passed across tracked JavaScript.
- Vercel preview reached READY for the tested candidate. The user confirmed all four manual preview checks passed on the designated test vendor: restock, sale, undo-restock, and undo-sale, including persistence through sync/refresh.
- The user explicitly approved merging PR #19 after these checks. No production database migration, vendor-data mutation, queue clearing, or historical replay is part of this correction.


## 2026-12-03 — PR #19 release decision

- PR #19 (`fix/queue-sale-restock-actions-2026-12-03`) fixes the `app()` cross-IIFE ReferenceError at the sale/restock UI queue boundary. Queue-before-mutation semantics, authenticated queue ownership, UUID request IDs, queue-failure handling, VM action tests, full test discovery, and tracked-JavaScript `no-undef` lint are required invariants.
- Exact application commit tested by the user: `1b432b408839bd5092822bdf5cb2da0b91ace500`. GitHub Actions run `47055323245` completed successfully. The user manually confirmed all four preview checks passed: restock, sale, undo-restock, and undo-sale, with data surviving sync/refresh.
- Release acceptance is therefore satisfied. Preserve these invariants in future changes; do not weaken or delete the executable action harness or lint gate. Any future change to these handlers or queue boundary must rerun the action harness and manual acceptance matrix.
- Recovery remains separate: do not automatically replay historical sales/restocks or clear IndexedDB. Any reconciliation requires per-vendor evidence and explicit approval.


## 2026-12-04 — PWA acceptance, marketplace order correction, and current egress baseline

### PWA acceptance
- The user tested the installed QuickShop PWA update on a real device and reported that it worked as expected. Treat the PWA lifecycle gate as passed. No service-worker changes are included in the current PR #20 branch.

### Marketplace unchanged-snapshot ordering regression — PR #20
- Source review found that `loadRecent()` read the persisted first-page snapshot and immediately called `weightedShuffle(_snapshot.items.slice())`. This randomly changed card order on every refresh/re-entry even when the freshness probe returned no catalogue changes.
- Corrected on `fix/marketplace-snapshot-order-2026-12-04`: render the saved snapshot order directly, seed the in-session `home` memo from it, and preserve that memo when a successful freshness result reports no change. Changed-data reconciliation still updates the grid.
- Updated the exact inline-script CSP SHA-256 hash and added a regression guard for the unchanged-snapshot ordering invariant.
- PR #20 is draft only. Head `9edd0e07c70b2f9789c81d7effea84b0e629b472`; CI run #890 passed; Vercel preview `dpl_J7EYckukZFjx7KmBF8x55pewWGeR` is READY. Android acceptance must verify repeated refresh and marketplace return from product detail preserve order when no product changes. Do not merge without user approval.

### Read-only Supabase baseline — 2026-12-03 06:44Z through 2026-12-04 06:44Z
- Project `wicpvvypqpaljuexmczi` is `ACTIVE_HEALTHY`.
- Production-origin public Storage image responses in edge logs: 212 HTTP 200 CDN HIT GETs / 48,411,595 declared response bytes, plus 4 HTTP 200 MISS GETs / 843,960 bytes. Another 211 conditional HTTP 304 HIT responses declared zero response bytes. Combined observed image-body responses are about 49.3 MB decimal. Preview-origin image responses are separate: 13 HTTP 200 HIT GETs / 1,341,944 bytes and 9 HTTP 304 HITs / zero bytes.
- A read-only join of product `image_url` and `image_url2` references to `storage.objects` found 640 distinct referenced image objects totalling 112,039,174 stored bytes; average 175,061 bytes, median 162,880, p90 321,410, p95 364,880, maximum 455,037. This is the current referenced image corpus, not daily egress. Storage metadata has size/content-type/cache fields but no image dimensions, so visual-size optimization still needs actual image inspection.
- Production-origin API counts in this log window included 3 `qs_get_store` POSTs, 5 `public_catalog_products` GETs, 1 `qs_market_products_v2` GET, 1 `qs_market_offers_v2` GET (HTTP 206 freshness probe), and 8 `get_my_products` POSTs. There was one `qs_upsert_products_and_listings_v2` 204 and one `qs_upsert_products_and_listings_v3` 200. Gateway `content_length` was absent/zero for these PostgREST responses, so database response bytes cannot be calculated from this sample.
- Four production `get_my_products` pulls occurred between 06:32:18Z and 06:33:20Z without a matching product-upsert request in that minute. This is a signal to correlate with sync triggers, not proof of a loop: initial auth, pull-to-refresh, and manual Sync Now intentionally use forced sync and bypass the 15-second automatic cooldown. Preview-origin tests also contributed 8 pulls in the 07:15–07:20Z window.
- The image traffic sample is not comparable to the historical Nov 13 high-traffic day without matched visits/activity. Do not state that egress fell by a percentage or that these counts represent all billing egress.

### Current source-level findings to carry forward
- **Marketplace:** `search.html` persists the first page for 30 minutes and uses a 15-second freshness-probe cooldown. A no-change probe avoids the full first-page query; changed canonical products are fetched by ID. PR #20 fixes the separate random reshuffle of the persisted snapshot. Broad products Realtime events still schedule a refresh, but the persisted freshness path/coalescing should remain intact.
- **Public storefront:** baseline `main` uses a 30-minute localStorage cache. After that age `readCatalogCache()` returns a miss and `initCatalog()` calls `qs_get_store`, returning the full active-product JSON array. PR #20 extends the snapshot's hard retention to 30 days, revalidates the public profile/entitlement after 30 minutes, and continues the compact `id, updated_at, qty` probe on every page entry. Changed IDs are fetched in batches of 100; removed/out-of-stock IDs are dropped. Cache age is advanced after successful metadata reconciliation, not merely by rendering the cached data. If online profile revalidation fails, the existing full RPC bootstrap remains the fallback; offline can use the saved snapshot. This design remains unaccepted until preview tests pass.
- **Entitlement safety:** `qs_get_store` calculates effective active status using `is_active`, founder status, and `subscription_expires`. Any stale-cache extension must revalidate current profile/entitlement through the public profile projection before treating cached products as current; do not simply remove the 30-minute expiry. The existing `public_catalog_profiles` projection exposes the required profile fields, and `public_catalog_products` exposes active-stock rows plus `updated_at`. Do not grant anon access to the base `products` table.
- **Vendor sync:** `indexeddb_sync.js` has a 750 ms queue/lifecycle debounce. `appss.js` has a 15-second automatic `syncCloudData` cooldown and a 5-minute visibility throttle, but initial auth, pull-to-refresh, and manual Sync Now call with `force: true`. Each real `syncCloudDataInternal()` pass currently fetches all `get_my_products` rows plus sales (90 days), notes, categories, and up to 200 audit logs. Keep queue-before-mutation and PR #19 action tests intact. Do not weaken explicit sync or offline semantics to reduce reads.
- **Images:** upload compression is `compressImage(file, maxWidth = 1024, quality = 0.7)` and stores JPEG. Server-side Supabase image transformation remains disabled (`_IMG_TRANSFORM = false`; source comment says it requires a Pro plan). Marketplace cards and storefront single-image products are lazy-loaded; before PR #20, the first image of every dual-image storefront product was eager. Current inventory has 87 in-stock dual-image products across 16 vendors (median 2, p90 9, maximum 47 in one store). PR #20 now limits eager primary images to the first four products in the filtered grid; all later primary images and every secondary image are lazy. The SW still caches cross-origin Supabase Storage images cache-first in `qs-images-v4.0`; only images actually fetched while online can be available offline. Do not lower JPEG quality, change image transforms, or alter SW image caching until dimensions, rendered sizes, and visual quality are measured.

### Next investigation steps
1. Run CI and inspect the latest preview for the PR #20 stale-cache changes; test first-product insertion from an empty store, expired/inactive subscription gating, offline cache fallback, and changed/removed product reconciliation.
2. Complete PR #20 Android preview acceptance; no merge until the user approves.
3. After cache behavior is accepted, correlate clustered `get_my_products` calls with actual sync triggers and measure image rendered dimensions before considering compression changes.
3. Correlate the 4 clustered `get_my_products` requests with actual UI/sync triggers; distinguish forced user actions from automatic lifecycle sync. The gateway logs do not identify the initiating JS call or response bytes.
4. Measure the PR #20 storefront lazy-image behavior first. Then obtain source-image dimensions and rendered card dimensions before comparing any preview-only transform/variant for visual clarity and byte savings. Preserve originals and never overwrite existing vendor objects.
5. Keep request counts, response bytes, and controlled user journeys separate; no before/after savings claim without comparable activity windows.

No Supabase schema, RLS, RPC, Storage object, vendor data, IndexedDB, or production configuration was changed during this read-only baseline and PR #20 preparation.


## 2026-12-04 — Storefront stale-cache revalidation and empty-catalogue correction

- Production baseline `main` used `CATALOG_CACHE_MAX_AGE = 30 minutes`. A revisit after that interval discarded the saved catalogue and invoked `qs_get_store`, which returns the complete active product JSON array. This is the stale-cache full-payload path being optimized.
- A source audit found `initCatalog()` unconditionally called `writeCatalogCache()` on every cache hit before the metadata request completed. That refreshed `savedAt` even when the authoritative metadata probe subsequently failed. PR #20 removes that premature write; a cached snapshot's age advances only after successful metadata reconciliation (or an authoritative realtime row update).
- PR #20 extends hard local snapshot retention to 30 days, keeps the existing 30-minute threshold for fresh profile/entitlement revalidation, and continues the compact `public_catalog_products(id, updated_at, qty)` probe on every storefront entry. A stale online cache first fetches only the public profile projection, including `is_active`, `is_founder`, and `subscription_expires`, before the entitlement gate. If this profile request fails while online, the code falls back to the existing `qs_get_store` full bootstrap; when offline it retains the local snapshot. No anon grant to base `products` was added.
- Supabase verification: `public_catalog_profiles` and `public_catalog_products` are both `security_invoker=true` views. `public_catalog_profiles` exposes the profile/entitlement fields used by the storefront; `public_catalog_products` exposes only active-stock product rows. Read-only queries executed under the `anon` role successfully read the two projections (76 profiles and 465 active-stock product rows at inspection time); no grants or policies were changed. The `qs_get_store` RPC is SECURITY INVOKER and computes effective entitlement server-side. Product upsert v3 and stock-delta v3 explicitly update `products.updated_at`; stock changes therefore participate in the metadata fingerprint.
- Another correctness bug was found: the bootstrap shortcut treated any empty metadata array as proof that a full product payload was already loaded. A genuinely empty cached store could gain its first product, but the next freshness pass would only save its fingerprint and fail to fetch it. PR #20 now uses the bootstrap shortcut only when the in-memory full catalogue is non-empty; an empty cached catalogue treats current IDs as additions and fetches them immediately.
- Regression requirements: stale profile validation must occur before the soft entitlement gate; online profile-validation failure must retain the authoritative RPC fallback; offline cache fallback must remain possible; cache age must not advance before a successful metadata probe; first product insertion into an empty store must be fetched on that first reconciliation; all changed rows remain batched by 100; deleted/out-of-stock products must still be removed.
- Preview acceptance must include an empty-store-to-first-product transition, a store with an expired/inactive entitlement, an online cache older than 30 minutes with no product changes (no full `qs_get_store` payload), one changed product, one removed/out-of-stock product, and offline fallback. Use only the designated test vendor/test products; no production data changes.


### Executable storefront reconciliation harness — 2026-12-04
- Added `tests/storefront-cache-harness.test.js`, which extracts and executes the actual `refreshCatalogIncrementally()` function with controlled client/cache stubs.
- Cases: first product added to a truly empty cached catalogue is fetched immediately; non-empty full bootstrap seeds metadata without duplicate product fetch; removed/out-of-stock row is removed; failed metadata probe does not advance cache; failed changed-ID fetch does not persist partial reconciliation.
- CI run #919 is the first run including this harness. Do not treat the previous run #913 as covering this new test file.


### CI harness correction — 2026-12-04
- First execution of the new VM harness (run #919) passed 115 tests and failed two assertions because deepStrictEqual compares VM-created arrays with realm-specific prototypes. The application behavior was correct; the harness assertions were changed to compare serialized values.
- Rerun #925 passed all 117 tests and no-undef lint on exact head `d60e31103dbfff123c7ff3083330b18c0da417ab`. Preview `dpl_7r5X9igHHLD5x4Aj2HL9s6ArB1KY` is READY for this exact code/test commit.


## 2026-12-04 — PR #20 cache correctness hardening

- Independent review confirmed that a non-empty cached catalogue with empty fingerprints could be mistaken for a fresh full bootstrap. The reconciliation path now receives an explicit bootstrap flag. Only a genuine full bootstrap seeds fingerprints from the server without fetching; a cache hit derives its baseline from cached product timestamps and forces rows with missing cached timestamps through the changed-ID fetch.
- Product snapshot age and entitlement revalidation age are now separate. savedAt advances after successful product reconciliation; profileCheckedAt advances only after a successful profile check (or fresh authoritative bootstrap). Legacy cache entries without profileCheckedAt use their prior savedAt as the initial check time.
- Realtime events increment a catalogue revision. A metadata/changed-row reconciliation that overlaps a newer Realtime event aborts before writing its older snapshot, preventing a fetched pre-delete row from resurrecting a deleted product.
- Marketplace first-page memoization is deferred until the persisted snapshot's reconciliation resolves for the active navigation. If product-detail navigation interrupts the probe, returning Home cannot treat the unverified snapshot as a completed in-session memo; overlapping navigation can join the shared reconciliation promise.
- New executable tests cover cached non-empty/empty-fingerprint recovery, price edits with unchanged quantity, Realtime delete during an in-flight fetch, and independent profile-check timestamps. A marketplace regression guard verifies deferred memo seeding.
- No Supabase schema/RPC/RLS, vendor data, IndexedDB, Storage objects, or service-worker code/cache namespace was changed. Android acceptance and exact latest Vercel preview verification remain release gates.


## 2026-12-04 — PR #20 merged and deployed

- Owner explicitly approved merge after reporting Android preview testing completed and working as expected.
- PR #20: https://github.com/moyinksv-ai/QuickShop/pull/20; branch fix/marketplace-snapshot-order-2026-12-04; code head ac327ced883f797b0e47b14edb2b29a37e733a07.
- Squash merge commit on main: 40df1a3e25d2788cf19ec5d3cabf0565da711102. GitHub reported merged successfully.
- PR-head Regression guards workflow run #957 (47298354472) passed before merge. Merge-commit push workflow run #958 (47304458772) also passed.
- Vercel production deployment dpl_CGukrDqp9tNA53Ga8UFkUza4sVY5 is READY; its Git metadata identifies branch main and exact SHA 40df1a3e25d2788cf19ec5d3cabf0565da711102. Production aliases include quickshopper.vercel.app.
- Owner acceptance statement: “I have completed Android testing. Worked as expected as far as I know.” This is recorded as owner-reported preview acceptance; no per-scenario results were supplied. Do not claim a fresh production smoke test was performed.
- Next required independent review: Claude must inspect deployed main at this exact SHA, verify the fixes and tests in the actual mainline source, and report concrete findings. No Claude review result is available yet.


## 2026-12-05 — Independent Claude review outcome

- Claude supplied a completed review of production code commit `40df1a3` (full SHA recorded above). Claude states current main `7a619f2` differs from the production code commit only in documentation files: `CLAUDE_REVIEW_PR20.md`, `handover.md`, `regression.md`.
- Claude reports: `node --test tests/*.test.js` on Node 22 passed 123/123 (8 queue, 105 guards, 10 storefront); ESLint `no-undef` with CI globals clean; CSP hashes recomputed and both inline scripts allowed; 19 executable adversarial probes passed. Claude notes CI uses Node 20. 15 mutation tests caught all mutations, but 8 were caught only by string-match guards. `initCatalog`, Realtime handler, marketplace reconcile and image loading were inspected but not executed. Do not conflate Claude's local Node 22 run with CI's Node 20 environment.
- Claude's environment could not independently fetch production deployment bytes or verify Vercel deployment identity. Our earlier Vercel connector lookup reported deployment READY and Git source SHA equal to `40df1a3e25d2788cf19ec5d3cabf0565da711102`; keep these as two separately sourced statements.
- **F1 Medium:** Realtime event during page-entry metadata/changed-row probe increments revision; `refreshCatalogIncrementally` returns `interrupted`; caller around `catalog.js` ~3406 ignores result. A newly added product may remain hidden until a later visit. Suggested bounded retry once or twice with short delay. Reproduce and add executable test before fix.
- **F2 Low–Medium:** cache key is slug but profile revalidation fetches by cached store ID. Claude reports `appss.js:7006` nulls slug when business name changes; returning buyer may continue seeing old catalogue under old link. If slug can be reassigned, buyer could see another vendor's catalogue. Slug reuse was not verified. Verify schema, uniqueness, rename/reassignment behavior before deciding a slug-based revalidation query and cache invalidation.
- **F3 Low/design:** stale cache (>30 min) with `navigator.onLine === true` and failing fetch is not served; buyer sees error. No request timeout. This aligns with the explicit no-silent-downgrade policy but means offline fallback works only when browser reports offline. Decide whether a bounded timeout/fallback is safe without weakening entitlement checks.
- **F4 Low/hygiene:** two apparently dead CSP hashes remain (`ZMH39…`, `kn/kVYY…`); verify exact usage before removal. Single-image card path uses `images[0]` without `safeImgSrc`; this predates PR #20 and is not a PR #20 regression.
- Claude considers `updated_at` a sound fingerprint only if every writer uses the relevant RPCs; database triggers/writer coverage were not verified.
- Claude says C1–C3 from earlier review are fixed; cache timestamp corruption/clock skew, failures not advancing cache, same-quantity price edits, deletion, first-product bootstrap, independent profile clock, first-four image loading and marketplace memo behavior appear correct within reviewed scope.
- **Recommended test gaps:** executable `initCatalog` stale-cache tests for success/no row/online error/offline; metadata-phase interruption; missing `updated_at` forcing fetch; profile-clock non-renewal; 100-ID (Claude also recommends 250-ID batching) batching; image loading; marketplace reconcile/memo seeding; retry-after-interrupt; slug remap. Resolve batch size from actual implementation before writing the assertion.
- **Verdict:** findings require correction; no critical finding and no rollback recommended. Claude made no repository changes. F1/F2 are follow-up work candidates, not yet fixed or approved for production. No measured egress savings were established.


## 2026-12-05 — boot/navigation reliability fix branch

Focused branch: `fix/boot-navigation-reliability-2026-12-05`, based on verified `main` `4175a78da6170fc4ebcbcdd3c3015d8ad84580ac`.

Scope: startup/auth visibility, bounded session initialization, dynamic script load recovery, service-worker navigation timeout/fallback, reduced-motion navigation, and executable regression tests. Marketplace freshness, Supabase schema/data, IndexedDB queues, storage objects, image cache namespace, and production deployment are explicitly out of scope.

Safety behaviour: a timed-out or rejected online session check is not treated as signed out and does not expose the vendor shell. The auth-state listener is registered before the initial session read and remains active for late events. Offline vendor-shell fallback is allowed only when the browser is offline and the cached identity ID exactly matches `qs_last_user_id`. A recovery surface offers a reload without clearing local data.

Validation target: run `node --test tests/boot-reliability.test.js tests/regression-guards.test.js`, inspect the full branch diff, and test landing → marketplace → Back → refresh, online auth delay/failure, offline cached vendor launch, storefront script failure, and navigation timeout on Android. A Vercel preview is for user testing only; no merge or production promotion is authorized by this work.


## 2026-12-05 — Storefront reconciliation, slug identity and startup recovery follow-up

- Focused branch: `fix/storefront-reconciliation-slug-and-loading-2026-12-05`, rebased onto `main` after PR #21 merge `d4a17987599aaa6b7c982ad04384a1f60188affe`. PR #21 is now merged; the owner has confirmed Android acceptance of the boot/navigation preview.
- F1 reproduction: `refreshCatalogIncrementally()` returns `interrupted: true` when the Realtime revision changes during metadata or changed-row fetch. The page-entry caller previously ignored that result. The follow-up retries exactly once after 180 ms, rebuilding the baseline from current in-memory products so rows already applied by Realtime are not needlessly fetched again. The existing revision barrier remains authoritative; a second interruption is returned without another retry.
- F2 evidence: account business-name changes set `profiles.slug = null`; `share-catalog.js` later creates a new slug when sharing again. The live database has a unique index on `profiles.slug`, but it does not reserve a released slug forever. `qs_get_store(text)` resolves the current slug owner. The old cache path keyed by requested slug previously trusted the cached `storeId` and revalidated only that ID, so a reused old slug could show the former owner's cached products.
- F2 correction: before rendering a slug-keyed cache, query only `public_catalog_profiles(id)` for the requested slug. Matching owner keeps the cache; missing slug shows invalid-link state; a different owner invalidates the old cache and follows the normal authoritative slug/RPC resolution path. Online lookup failure also refuses to show unverified slug cache; offline continues to use the saved snapshot. UUID and token cache paths are unchanged. This adds one small identity lookup on slug-cache hits, not a catalogue payload.
- Storefront startup: the marketplace's `Order on WhatsApp` CTA is an anchor to the vendor storefront route. The WhatsApp cart checkout itself remains a direct `window.open(wa.me)` user-gesture action and owns no spinner. The storefront's initial skeleton waits for the Supabase client; its previous timeout text inferred total network loss from `navigator.onLine === false`, which is not proof that all network access is unavailable.
- Startup correction: replace the single Supabase CDN script with a same-origin loader that tries the pinned jsDelivr bundle, then the same pinned version on unpkg, with a 7-second bound per source. If both fail, the existing storefront timeout shows a neutral service-connection error rather than falsely claiming there is no internet. No Supabase query, schema, credentials, service-worker namespace or image-cache policy is changed.
- Regression coverage: executable tests cover metadata-phase retry, changed-row-phase Realtime deletion retry, retry hard limit, slug lookup query shape and owner classification, plus both CDN fallback paths and accurate startup messaging. CI must run all `tests/*.test.js` and syntax/no-undef checks before preview acceptance.
- Android preview acceptance: owner confirmed the Android checks passed on the branch preview. Additional Realtime race-window tests remain covered by CI. from a marketplace vendor card's `Order on WhatsApp` CTA on a normal connection; confirm storefront skeleton resolves into the correct vendor catalogue, no false no-network message appears, and WhatsApp checkout opens only after the buyer presses Checkout. Also test an offline cached storefront, a vendor slug rename followed by another vendor claiming the old slug, and a Realtime add/delete during freshness reconciliation.
- Safety: no production data or Supabase schema was modified. This follow-up remains preview-only until the refreshed CI and preview checks pass; no Supabase schema/data changes were made.


## 2026-12-06 — Onboarding, boot, entitlement and cache audit follow-up

### Verified release baseline
- Verified `main` at `a91a4cb04000e5dae37ab9346bfb9baec0195271`.
- Verified production alias `quickshopper.vercel.app` deployed that exact SHA (READY deployment `dpl_5tEtNewL8cBfFKrm8MmRUoNV8wnS`).
- No production database writes, migrations, merges or production deployments were performed during this audit.
- Read `handover.md`, `regression.md` and `CLAUDE_REVIEW_PR20.md`; historical top-level entries contain older SHAs, so the verified repository/deployment SHA above supersedes them.

### Audit branch
- Branch: `fix/onboarding-boot-entitlement-audit-2026-12-06` (created from the verified main SHA).
- Startup state is now separate from `qs-auth-pending`: only a returning vendor with `qs_session_active` gets `qs-startup-pending`; OTP/reset state no longer triggers the startup surface. Storefront and first-time landing entries do not receive the startup blocker.
- Auth startup recovery is limited to the returning-vendor startup state; script-load recovery is route-aware.
- Sync uses a 15-second bounded caller promise, invalidates late local application, and only blocks when the vendor has neither usable local data nor a successful initial-sync marker. Existing local data gets a non-blocking status toast. The timeout does not abort every already-issued queue/Supabase HTTP request; do not describe it as network cancellation.
- Service-worker navigation timeout is now 15 seconds and applies only when a route-correct cached fallback exists. Marketplace routes cannot fall back to vendor `index.html`.
- Cached slug identity and current profile/entitlement now use one 5-second abortable profile query. Offline cache use skips the network identity check; online failure does not authorize an unverified slug cache.
- Marketplace first-page reconciliation performs an authoritative refresh on either increase or decrease in eligible offer count, covering activation of vendors whose existing listing timestamps predate the current freshness cursor.
- Added migration `20261206070000_enforce_public_catalog_activation_gate.sql` to make the directly readable `public_catalog_products` view apply the same active/founder/expiry gate as `qs_get_store`. **Migration is committed to the branch only and has NOT been applied to Supabase.** Apply only after owner review/approval.

### Tests and preview
- GitHub Actions run `47617699997`: 160/160 tests passed; JavaScript undefined-identifier lint passed.
- Added real-index jsdom entry-mode tests, OTP separation and mutation check; sync timeout/local-data tests; slow-navigation and route-fallback tests; slug query/timeout tests; marketplace activation-freshness tests; migration guard tests.
- Vercel preview deployment for branch SHA `822558b669a71ccc92f49388535777a3d1a38e62` is READY: `quickshopper-h12zfxurw-moyinks-projects-5a3815db.vercel.app`. Preview does not apply the SQL migration.
- No Android/real-device smoke test has been performed for this branch.

### Remaining audit findings / owner decisions
- The public projection currently exposes in-stock products for inactive vendors until the new migration is applied. Read-only DB snapshot counted 101 such products and 8 products without a matching profile; marketplace eligibility views themselves showed zero inactive/expired vendor leaks.
- Signup trigger creates the profile with defaults and does not copy submitted name/business metadata. The subsequent profile RPC depends on `auth.uid()`; if email confirmation leaves signup without a session, the submitted business name can be lost. Live Auth confirmation settings were not available to verify.
- Stock/cost fields are hidden by default in Add Product; zero quantity passes validation and is excluded from public catalog/marketplace.
- Pro report range, CSV export and barcode scanner have no observed client-side entitlement gate. Do not change plan boundaries without owner decision.
- Landing page says ₦1,500/month while Share Catalog copy says ₦1,500 once-for-life; the activation RPC grants 30 days. Payment claims remain pending after activation, and no admin rejection action was found in the current UI/API.
- Marketplace snapshot now handles offer-count increases in code; the new test covers an older timestamp becoming eligible.
- Sentry/Chart.js are synchronous in `index.html`. Simply adding `defer` is unsafe because `qs-init.js` synchronously injects the vendor app scripts before deferred head scripts execute. Defer/lazy-load only with a dependency-aware loader change.
- No price/plan changes, admin claim workflow changes, real-device checks, migration application or production data changes were performed.


### Add Product queue ordering follow-up
- The Add Product form now commits the durable `addProduct`/`updateProduct` action to IndexedDB before mutating live product state. Queue failure leaves the form, draft and offline-image references intact; a post-commit local apply failure is reported separately because the action is already safely queued.
- The shared helper is covered by executable queue-success, queue-failure, queue-rejection and post-commit-apply-failure tests.
- **Bulk CSV import remains a separate path** and still calls `app().importProduct` before its queue write. It was not changed in this PR because safe batch idempotency/partial-failure semantics need a dedicated test and design. Do not claim all product-import paths are queue-before-mutation until that is addressed.


### Final validation update — Add Product queue ordering included
- Latest application-code SHA: `ee5aea0344e3f83544a3deb8f59b1b4923ae9315`.
- GitHub Actions run `47618172504`: 165 tests passed, 0 failed; JavaScript undefined-identifier lint passed. Boot/navigation reliability run `47618176130` passed.
- Vercel preview for that application-code SHA is READY: `quickshopper-5f73abz8y-moyinks-projects-5a3815db.vercel.app`.
- Add Product/Edit Product form mutations now follow durable IndexedDB queue commit. Queue failure preserves the form and offline-image refs. Bulk CSV import remains a separate queue-order follow-up.
- This validation does not include Android/real-device testing and does not include applying the public-catalog SQL migration.


## Owner priority — restore the complete first-time QuickShop journey (2026-12-06)

**Owner confirmed Supabase email confirmation is enabled.** Treat this as a verified production setting, not an unknown.

### Signup/profile risk and current fix in PR #23
- Supabase `auth.signUp()` stores `full_name` and `business_name` in `auth.users.raw_user_meta_data`. With email confirmation enabled, signup has no authenticated session; `upsert_my_profile` uses `auth.uid()`, so the signup-time profile RPC cannot reliably write the profile.
- The auth trigger creates the profile row with defaults but does not copy submitted name/business metadata. Before this patch, the signup handler ignored the false result from `setUserProfile` and continued to the verification notice; after OTP, `handleAuthUser` did not hydrate the missing fields.
- PR #23 removes the pre-verification profile RPC. Once a verified `INITIAL_SESSION`/`SIGNED_IN` is received, it reads the existing profile, fills only missing profile fields from the durable auth user metadata, and bounds this setup wait to 5 seconds so a slow profile RPC cannot strand first login. It retries on a later login if the profile update fails.
- The profile RPC payload now includes only explicitly supplied fields. Migration `20261206120000_preserve_omitted_profile_fields.sql` makes `upsert_my_profile` preserve omitted columns instead of replacing them with NULL. **This migration is branch-only and has NOT been applied to production.** Review and approve it before merging the application code.
- Metadata is profile display data only; never use `user_metadata` for plan, activation, referral payout, or other authorization decisions.

### Add Product form / scrolling
- Cost price and stock quantity are now expanded by default for both Add and Edit Product; the vendor can still collapse the row manually. Last-used values remain preserved.
- The Add Product workspace now locks background page scrolling, restores the exact previous scroll position on close, resets its own scroll position on open, uses a single momentum-enabled inner scroll surface with safe-area padding, and does not automatically summon the Android keyboard when opening. Desktop pointer devices retain first-field focus.
- A rapid reopen cancels the pending close timer so a stale close callback cannot hide the reopened workspace.
- This is a targeted scrolling/first-use improvement, not a general animation redesign.

### Required end-to-end journey before production release
Run on a real Android device, including a cold browser tab and installed PWA where possible:

1. **Public entry:** open the landing page from a clean session; it paints without waiting for auth and has no returning-vendor blocker.
2. **Landing → marketplace:** open the marketplace; verify loading, empty/error and populated states; open a marketplace card to `/?store=<id>`.
3. **Marketplace → storefront:** storefront renders without the startup or sync blocker; test active/founder, inactive/expired soft gate, zero products and zero stock.
4. **Storefront → marketplace → landing:** browser Back and the visible home/landing navigation return to the correct prior surface without reopening the wrong product/store route or blanking the page.
5. **Signup:** start from landing, optionally through `/r/<code>`; verify referral capture survives navigation/reload. Test required name/email/password validation, optional business name, duplicate email and repeated taps.
6. **Email verification:** signup must not depend on a session or profile RPC before verification. Verify valid, wrong, expired and resent codes; test verification on the same device and a different device. After verification, confirm the auth metadata hydrates `profiles.name` and `profiles.business_name`, and referral attribution resolves once.
7. **First authenticated boot:** dashboard and inventory become usable even if profile hydration or first sync is slow; no indefinite spinner, no blank panel, no false no-network message. Confirm initial local state and cloud sync complete or report a recoverable state.
8. **First product:** open Add Product; confirm Cost & stock is visible, page scrolling is natural, keyboard does not unexpectedly open, and Save works online and offline. Verify queue-before-mutation, offline image persistence, sync, refresh, and eventual storefront/marketplace eligibility.
9. **Return/sign out:** navigate among vendor views, back to landing, sign out, reload, and sign in again. Confirm the auth screen and return path are correct and no stale overlay blocks the public page.

### Deferred interaction-design follow-up (not part of this patch)
- Audit the app's form open/close, modal presentation, button press feedback and panel transitions as one coherent interaction language. Aim for consistent timing/easing, no layout jumps, stable scroll anchoring and reduced-motion support. Do not introduce a broad transition framework or redesign as part of the current onboarding fix.
- The owner's phrase "semantic conversation" needs clarification before translating it into an implementation spec; preserve the stated goal of a uniform feel without guessing at the design system.

### Owner's product direction
- Restore the reliability and quality of the full live product before shifting focus to positioning and landing-page readjustment. The next positioning work should reflect the current product capabilities and real vendor usage, not the older early-stage landing copy.


### Latest onboarding follow-up validation — 2026-12-06
- Branch head: `98fc198175f74ebe8c9084dc9994b34bb802971b`; base `main` remains `a91a4cb04000e5dae37ab9346bfb9baec0195271`.
- GitHub Actions run `47620516076`: **177 tests passed, 0 failed**; JavaScript undefined-identifier lint passed. Boot/navigation run `47620516024` passed.
- Vercel preview for this exact head is READY: `quickshopper-i4kssie79-moyinks-projects-5a3815db.vercel.app`.
- The profile hydration migration and public catalogue activation migration are both committed to the PR branch only. Neither has been applied to production.
- No Android/real-device smoke test has been run; the full public-to-first-vendor journey above remains a release gate.


### Storefront first-paint follow-up — 2026-12-06
- The entry-mode test now covers the marketplace CTA route (`?store=...&from=market`) and direct vendor catalogue (`?store=...`) with `qs_session_active=true` as well as a clean visitor. This is the previously missing persisted-vendor-session/public-customer-route combination.
- The test verifies the early `qs-cat-early` route guard prevents the generic startup overlay and that the catalogue shell's own product skeleton is built before waiting for the Supabase client.
- It also guards the marketplace CTA handoff, the bounded jsDelivr → unpkg Supabase loader fallback, and the neutral storefront data-service error wording. The storefront loading skeleton is intentional; it is not the generic vendor startup overlay.
- Latest branch head: `d86ae56c3d00171e8515794c5050f1d16bde3076`; regression CI: 179/179 passed, lint passed; boot/navigation workflow passed; exact-head Vercel preview READY.
- This is automated entry/shell coverage, not a real Android animation/performance test. The marketplace-to-storefront navigation remains a document navigation followed by the storefront skeleton; no new shared-element or crossfade transition was introduced.


### Critical public-storefront regression found and corrected — 2026-12-06
- Owner reported that opening a vendor from marketplace flashed the landing page and exposed landing/vendor interactions (including a floating checkout/cart surface) over the customer storefront.
- Root cause: the early inline route-classifier in `index.html` had been changed to set `qs-cat-early`, but the Content Security Policy still contained the previous SHA-256 hash. Browsers therefore rejected the classifier before it could set the class. The landing page was eligible to paint during the interval before `catalog.js` injected its own `body.qs-cat` styles.
- Corrected the CSP hash to the exact SHA-256 of the current inline route-classifier: `sha256-IRjU6lBPCk7EgCADGvFxJ9He9WLVX/EI/yS9aW7SBgY=`.
- Added a regression guard that hashes every inline script in `index.html` and verifies that each exact hash is present in `script-src`. Also verifies that public catalog entries with a pre-existing vendor session hide the landing, login, vendor app, and bottom navigation surfaces at first paint.
- Latest code commit before documentation update: `521c27e8246065a99932aba1cab2a19f95ee9ee1`; regression suite and undefined-identifier lint passed. Do not release until exact-head preview is rechecked and owner confirms the marketplace → product → vendor storefront → checkout flow on Android.
- This is a correction to the prior "spinner removal" change: do not treat hidden generic overlay as success unless the public route guard is executing under the production CSP and all unrelated surfaces remain hidden.


## 2026-12-06 — signed-out auth persistence and Supabase access audit

### Auth/navigation follow-up
- The sign-out flow now persists `qs_auth_screen_intent` in `sessionStorage` before Supabase local sign-out and same-path reload.
- The early inline route classifier reads that intent before first paint and applies `qs-show-auth`, so the landing page cannot flash while the signed-out auth screen initializes.
- The canonical landing/Home transition clears the intent. A successful verified sign-in also clears it. Interrupted OTP/password-reset state remains governed by its existing persistent markers.
- Regression coverage checks early auth restoration, no generic startup overlay, landing hidden state, CSS auth visibility rule, sign-out intent, cold reload decision and clearing on Home/successful login.
- The auth route is per-tab/session, not a global redirect: a fresh tab without an explicit auth intent still starts on landing.

### Migration corrections — branch only; not applied
- `20261206070000_enforce_public_catalog_activation_gate.sql` now updates both direct `products` table catalogue RLS policies (`anon` and `authenticated`) as well as the public catalogue view. The previous live policies allowed qty-positive products to be selected directly without checking vendor activation/expiry; this bypassed the view-level gate. New policies require active + founder/unexpired eligibility. Owner policies remain separate so vendors can still access their own records.
- `20261206120000_preserve_omitted_profile_fields.sql` now uses a PL/pgSQL auth.uid() guard, preserves omitted partial-patch fields, revokes anon/PUBLIC execution from the profile upsert, and restricts user-scoped profile/product/listing SECURITY DEFINER RPCs to authenticated callers.
- Do not apply these migrations until the owner explicitly authorizes the production schema change. They have not been applied in this work.

### Access/security audit snapshot (read-only)
- Vercel team membership for the QuickShop project: one confirmed team member, role OWNER. The five configured project environment keys include `ADMIN_PASSWORD_HASH` and `SUPABASE_SERVICE_KEY`; they are marked secret and were inspected with values masked. The listed environment variables were created/last edited by that same owner.
- The admin UI uses the server-side `ADMIN_PASSWORD_HASH` gate; `admin_users` currently contains zero rows and is not the mechanism authorizing this admin UI. The service key is consumed by `api/admin.js` server-side.
- Supabase Auth currently has 81 user records, 78 email-confirmed. Therefore QuickShop does not literally have only one app account; vendor/customer sign-in accounts already exist. This is distinct from Vercel project/admin access.
- Supabase security checks returned no critical findings. Warnings include GraphQL schema visibility for public/authenticated roles. Reviewed policies show public product/profile/marketplace fields are exposed intentionally, while vendor sales, referral and payout rows are scoped by RLS. The anon profile column grants do not include profile email or phone_number. Public product column grants do not include cost.
- The live `products_anon_catalog` and `products_authenticated_catalog` policies were only `qty > 0`; this is the direct catalogue activation-gate bypass now corrected in the pending migration.
- `get_vendor_phone(uuid)` remains publicly executable to support public storefront WhatsApp contact; it returns the active vendor contact number by store ID. This is intentional public business-contact data.
- Supabase organization membership enumeration is not available through the connected project tools, and Vercel Security Review findings could not be retrieved (API returned 404). Do not claim a complete audit of every Supabase organization member or every possible compromise path.
- Admin API has a 600 ms delay for invalid tokens; no durable server-side rate limiter was found in the inspected handler. Use a long random admin password and rotate it if ever shared/exposed.

- The pending profile/security migration also revokes direct anon/PUBLIC execution from user-scoped profile/product/listing SECURITY DEFINER RPCs and trigger-only SECURITY DEFINER helpers. The intentional public `get_vendor_phone(uuid)` contact RPC is retained but now applies the same active/founder/unexpired entitlement filter.
- Supabase Auth's leaked-password protection setting is currently disabled. Recommend enabling it in Supabase Auth password-security settings; this was read-only audited and not changed.


## 2026-12-06 — Marketplace image eligibility (production migration applied)

- Confirmed live root cause: `qs_market_offers_v2` filtered on `p.qty > 0` but did not require `image_url` or `image_url2`. A product edit could therefore leave an image-less in-stock offer eligible for marketplace aggregation.
- Added migration `20261206183000_marketplace_require_product_images.sql`. It updates only `qs_market_offers_v2` and `qs_market_product_category_membership_v2`, requiring at least one non-empty image URL alongside stock. This also excludes image-less products from search results and product-category browsing through the dependent aggregate views/RPC.
- Deliberately did not change `public_catalog_products`, storefront queries, product owner reads, or stock eligibility. Storefront remains stock-based and may show products without images.
- Applied the three release migrations to Supabase production in order: `enforce_public_catalog_activation_gate`, `preserve_omitted_profile_fields`, `marketplace_require_product_images`. All returned success.
- Live verification after application: marketplace offers 356; offers without either image 0; canonical marketplace products 352; marketplace category memberships 225; invalid/image-less category memberships 0. Storefront public catalogue still returns 364 in-stock rows, including 1 without an image. This confirms the marketplace-only rule and unchanged storefront behavior.
- The offer count changed from 357 to 356, so existing marketplace freshness reconciliation detects the eligibility change and rebuilds the authoritative first page; no new client fetch loop or broad catalogue reload was introduced.
- Regression CI passed for the exact branch head. Android auth journey was confirmed by the owner earlier; this image eligibility update is database-view-only plus migration/test files. Verify a marketplace refresh on Android if convenient.


## Completed release — free-tier privacy and GraphQL hardening (2026-12-10)

- PR #30 `security/free-tier-hardening-2026-12-10` was squash-merged with owner approval as `d0aaf18ae100bb53fb56eed7854b699a046949dd`. The exact main migration file is `supabase/migrations/20261210090000_free_tier_privacy_hardening.sql`.
- Supabase production project `wicpvvypqpaljuexmczi`: migration `20261210081905_free_tier_privacy_hardening` applied successfully and appears exactly once in migration history.
- Immediately ran `tests/free-tier-privacy-live-verification.sql` through the read-only SQL executor. It completed without exception and returned no rows; the script uses `BEGIN READ ONLY`, role simulations for anon/authenticated, and `ROLLBACK`.
- Verified by the script: authenticated cannot directly SELECT `profiles.phone_number` but retains UPDATE; public `get_vendor_phone(uuid)` and authenticated `get_my_profile()` remain executable; anon cannot directly access `share_links`; the legacy catalog token path has the exact-token/expiry `resolve_share_link(text)` RPC; private vendor tables have no anon grants; `share_link_requests` is inaccessible to anon/authenticated while service_role retains SELECT/INSERT; owner image metadata policy and public `user_images` bucket remain; private referral-code backing table and constrained resolver remain intact.
- Client signup and password-reset checks now require 8 characters; existing sign-in remains compatible with 6-character legacy passwords. Owner confirmed the Supabase Auth server-side minimum has also been set to 8. Leaked-password protection remains unavailable on the Free plan; it was not enabled.
- The authenticated INSERT policy on `qs_canonical_products` was deliberately preserved pending a separate evidence-based decision. Do not silently revoke it.
- GitHub commit status for merge SHA reports Vercel deployment completed successfully. A fresh physical Android storefront/share-link/vendor-profile smoke test was not performed in this release; do not claim device verification.
- No customer/vendor rows were modified by the migration or verification. No paid Supabase features or branches were used.


## 2026-12-10 — Premium marketplace-to-WhatsApp ordering experience (implementation in progress)

- Owner explicitly authorized implementation of Stages 1–3 together, with a meticulous incremental/review-first approach.
- Feature branch: `design/premium-marketplace-ordering-flow-2026-12-10`, based on main `778389121510c5786f15ee3c8f9771c5863aca0e`.
- Scope: (1) marketplace product detail and vendor offers in `search.html`; (2) selected-product overlay in `catalog.js`; (3) cart drawer, sticky cart bar and checkout visual continuity in `catalog.js`.
- Marketplace seller CTA is now accurately labelled “View product & order”; it still navigates to the selected product in the vendor catalog and does not bypass the cart/WhatsApp checkout flow.
- Visual changes strengthen product imagery without cropping (contain fit), typography, spacing, offer-card hierarchy, primary/secondary actions, quantity controls, stock presentation, cart rows, totals, and checkout actions. Reduced-motion and small-screen overrides are included.
- This is presentation-only: no DB/schema/migration, Supabase/RPC, stock, cart persistence, WhatsApp message, route semantics, share-token, service-worker, or cache/egress logic was intentionally changed. The marketplace inline-script CSP allowlist was updated with the exact new SHA-256 after the CTA label edit changed the script hash; the regression suite caught and verified this requirement.
- Existing behavior to preserve and re-test: marketplace offer loading and Back/search context; marketplace-to-catalog selected-product deep link; cart seeding and store scoping; quantity/stock bounds; keep-shopping and cart review; cart item removal and totals; WhatsApp recipient/message/total; browser/device Back; direct and legacy share links; public catalog first-paint guard.
- Regression guards run #1415 passed on application head `898b777ab47143ca5d4bba29a3999353cefec845`: 229/229 tests passed and undefined-identifier lint passed. An earlier run #1411 correctly caught the changed inline marketplace router CSP hash; the exact computed hash was added and run #1415 then passed.
- Vercel preview `dpl_d7DTHUJxXCHdzTXJuyF1aDayjcWs` is READY for exact head `898b777ab47143ca5d4bba29a3999353cefec845`; Netlify deploy preview #32 also succeeded. This establishes deployment/build health, not visual QA.
- Visual/browser QA on real Android and iPhone Safari remains outstanding. The available web page opener could not inspect the protected preview; owner must inspect the preview visually before release. No merge or production deployment without explicit owner approval.



## 2026-12-11 — Marketplace sticky navigation and product-detail spacing correction

- Owner visual QA found the Products / Active Stores tab bar scrolled away with the marketplace content. Updated `#main-tab-bar` to remain sticky at `top: 60px`, immediately below the fixed-height sticky header, with an opaque background and elevated stacking order. The category/search rail remains in normal document flow and scrolls away.
- Tightened the marketplace product detail vertical composition: image area now uses a 16:10 frame capped at 260px (220px on very narrow phones), reduced Back/image/name/meta/vendor spacing and card padding, and shortened the detail-state footer gap. Product detail remains naturally scrollable; the vendor list has no fixed height or hidden overflow, so every vendor remains reachable.
- Added regression guards for sticky tab positioning and compact-but-scrollable multi-vendor detail layout. No script, routing, CSP hash, data, Supabase, cart, stock, WhatsApp, service-worker, or cache/egress behavior changed.
- Exact application/test head before this documentation refresh: `72e13874765e29478d20abb6250f932dcc0a7e03`. GitHub Regression guards run #1422 passed: 231/231 tests, 0 failures; undefined-identifier lint passed. Vercel preview `dpl_HZGeMiMBCmvrPQ6JWu5JYoddGMtd` is READY for that exact head. Owner should recheck sticky tabs and multi-vendor detail on the preview before merge.
- PR #32 remains open and draft. No merge or production deployment is authorized by this correction.


## 2026-12-11 — PR #32 merge and production deployment confirmation

- PR #32 `Premium marketplace-to-WhatsApp ordering experience` was squash-merged into `main` as `bbf50d445f9c0b9cbe094be2c209a04b3c93abb5`.
- Vercel production deployment `dpl_GgpeDy3Ap1ACvVc5KME6rLRAUCfY` reached READY and its recorded GitHub source SHA exactly matches the merge commit.
- The historical implementation-in-progress and draft-PR notes above describe the state before merge; retain them as chronology, not as current release status.
- The next agreed workstream is clean public vendor URLs, stable public store identity and crawler-readable social previews. No implementation or production schema changes have been made for that workstream yet.
- Preserve legacy `?store=`, `?token=` and UUID links; keep vendor phone numbers out of newly generated URLs and metadata; do not change production schema or deployment without explicit owner approval.


## 2026-12-11 — Clean public store URL implementation (in progress; not released)

- Isolated branch: `feat/clean-public-store-urls-social-previews-2026-12-11`, based directly on PR #32 production merge `bbf50d445f9c0b9cbe094be2c209a04b3c93abb5`.
- Added a separate permanent `profiles.public_slug` identity. Allocation is lazy on first share, authenticated, serialized with a transaction advisory lock, collision-safe with numeric suffixes, strips phone-length digit runs, rejects reserved paths and UUID-shaped names, and cannot be directly changed by ordinary profile updates.
- The legacy `profiles.slug` column and existing `qs_get_store` resolver remain unchanged. A database trigger also prevents stale cached clients from clearing or reassigning an established legacy slug; first-time NULL-to-value assignment remains allowed. Clean paths use a separate `qs_get_public_store` RPC, so a new public slug cannot shadow an older `?store=` alias even if the text is equal.
- New share links use `https://quickshopper.vercel.app/<public_slug>` and contain no phone query parameter. The storefront ignores legacy `phone=` query values for recipient selection and continues to resolve the saved vendor number through `get_vendor_phone`; old UUID, slug and token URLs still use their existing resolution paths.
- Business-name edits no longer clear the legacy slug. The public slug is independent of the editable business name and remains stable.
- Added `public-store-route.js`, path-aware `qs-init.js` / `catalog.js` routing, a Vercel `/:slug` rewrite, and `api/store.js` for crawler-only metadata lookup. Browser navigations do not incur an extra metadata query; crawler metadata uses only the anon key and public views, checks the existing activation/expiry gate, and never includes phone data.
- Clean public cache entries use a separate namespace from legacy slug cache entries. The service-worker app-shell cache is bumped to `qs-v2.1.15`; clean-route HTML and catalogue bootstrap scripts use query-versioned script URLs to avoid stale pre-feature code on first open under an older installed service worker. Offline navigation only uses an exact cached clean-route document and never substitutes the vendor landing page.
- Added route, metadata/privacy, migration-contract, cache-isolation and boot/offline regression tests. CI still needs to run on the final PR head; no test result is implied by this note.
- Migration file staged at `supabase/migrations/20261211161000_clean_public_store_identity.sql`. It has **not** been applied to any database. The current tool environment has no Supabase CLI and outbound network access is unavailable, so `supabase migration new` / local CLI validation could not be run; treat CLI validation and SQL review as outstanding before any migration application.
- No Supabase development branch exists. No production schema/data/config change has been made. No merge or production deployment is authorized by this workstream.
- Vercel SSO protection is enabled with `all_except_custom_domains`; the project currently lists only Vercel-managed domains. Public social crawlers may therefore be blocked on the production URL. Do not weaken protection without explicit owner approval; a public custom domain or an owner-approved protection change is required before social-preview acceptance.
- The first Vercel branch preview observed during implementation was for an earlier branch SHA, not the final head. Recheck the exact final preview before visual or crawler acceptance.


## 2026-12-11 — Clean public store URL implementation and isolated SQL validation

- Draft PR #33 is open: `Add clean public store URLs and social previews`. It remains unmerged and is not approved for production release.
- Validated application/test head: `5031bfcfe3e4825265130557eced77c04c4ee411`. Later commits only update handover/regression documentation and PR description.
- GitHub Regression guards run #1530 on validated head `5031bfcfe3e4825265130557eced77c04c4ee411` passed: 249/249 tests, zero failures; undefined-identifier lint passed.
- Isolated PostgreSQL 16 migration-validation workflow run #32 on the same validated head passed. It applied the migration to a disposable test database and verified phone-like digit stripping, UUID/reserved-name fallback, numeric duplicate suffixes, idempotence, name-change stability, immutable public identity, anon-only public_slug column access, phone-column privacy, clean-vs-legacy resolver isolation when the same slug text is used, and concurrent first-share allocation.
- Boot/navigation reliability run #155 passed on the preceding browser-code head `2d94dc721de96047451bef60bcc7af454b07f48b`; no browser runtime code changed after that head, only the SQL migration and SQL test/workflow files.
- Vercel preview `dpl_8pf2ywgKvb5c2rK8LyQ1FMdh62yz` was READY for documentation-only branch snapshot `82137d` after the validated application/test head. The clean route returned HTTP 200 with the early storefront class and versioned bootstrap script. Prior route smoke checks also confirmed `/market`, `/search`, `/admin`, and `/r/:code` retain their route owners.
- The metadata handler's crawler path is covered by mocked WhatsApp/Facebook crawler tests; the Vercel preview fetcher does not allow setting a crawler User-Agent, and preview responses carry Vercel's `noindex` header. Do not claim live crawler acceptance from the browser preview check.
- The production deployment remains PR #32 SHA `bbf50d445f9c0b9cbe094be2c209a04b3c93abb5`, deployment `dpl_GgpeDy3Ap1ACvVc5KME6rLRAUCfY`. No feature-branch production deployment occurred.
- Read-only production Supabase check confirms `profiles.public_slug`, `qs_get_or_create_public_slug()` and `qs_get_public_store(text)` are all absent. The migration has not been applied; no production schema or data changed.
- SQL was validated on isolated PostgreSQL 16, but the Supabase CLI was unavailable in the authoring environment, so the migration file was manually named using the repository timestamp convention rather than created by `supabase migration new`. CLI/local-Supabase validation remains an outstanding process check; do not misrepresent it as completed.
- Production Vercel SSO protection remains `all_except_custom_domains`. The project has only `quickshopper.vercel.app` and its `quickshoppify.vercel.app` redirect; no custom domain exists. Public social crawlers will need a public custom domain or an owner-approved protection change. Do not alter protection without approval.
- No physical Android or iPhone Safari acceptance has been performed. No merge, production migration, production deployment or protection change is authorized.


## 2026-12-11 — Clean public store URL production migration and rollback safety

- Supersedes earlier in-progress / not-applied statements above. PR #33 is being finalized from head `083df3e5817eecccc0b76bc71dc4fab9f2e74623`.
- Production migration `20261211161000_clean_public_store_identity.sql` was applied successfully to Supabase project `wicpvvypqpaljuexmczi`; migration history records `20261211163153 clean_public_store_identity`.
- Read-only live verification passed: `profiles.public_slug` and the public profile view column exist; the view remains `security_invoker=true`; anon can SELECT `public_slug` but cannot SELECT `phone_number`; anon cannot execute the authenticated allocator; authenticated can execute it; anon can execute the clean resolver; both protection triggers are enabled. No public slugs have been allocated yet (zero backfill; allocation occurs only when a vendor shares).
- Rollback compatibility correction: the legacy alias trigger now restores `NEW.slug := OLD.slug` instead of raising an exception. An older installed client that submits `slug = NULL` while editing a profile will retain the old alias without aborting the business-name/profile update.
- Migration is additive and safe for an application rollback: do not drop `public_slug`, its index, resolver, or grants when rolling back app code. Existing UUID, legacy slug and token URLs remain supported. The schema additions are intentionally retained; no destructive down-migration is part of release rollback.
- Isolated PostgreSQL 16 workflow run #47 passed after the stale-client compatibility test was added. Final-head checks at `083df3e`: regression guards passed, boot/navigation regression passed, and PostgreSQL migration validation passed. The earlier intermediate regression run failed only because the new static test regex was over-escaped; corrected test passed on the final head.
- Production Supabase migration and read-only verification are complete. No paid Supabase branch was created and no production data was backfilled or rewritten.
- Vercel project production SSO protection was changed with owner approval to `ssoProtection.deploymentType = preview`: production protection off, preview protection on, password protection off. This is reversible by restoring `all_except_custom_domains`, but doing so would block public access on Vercel-managed production domains again.
- No physical Android/iPhone Safari acceptance or real crawler-UA HTTP test has been performed. Do not claim those checks.
- For a full application rollback after clean links have been shared, retain the clean-route compatibility layer (`vercel.json` rewrite, `api/store.js`, route bootstrap and clean catalog resolver) until an equivalent redirect/compatibility release is in place. Reverting all route code to a pre-feature build would make newly shared clean paths unavailable, even though the database migration itself remains safe and old links continue working.


## 2026-12-11 — PR #33 merged and production deployment verified

- PR #33 merged by squash: `9350e1b8378cde7ff7bbfd88ac55d35f5c44afc1`.
- Production Vercel deployment `dpl_2vPZk87FUkMV26ZoPJnc2LnNmc2k` reached READY and aliases include `quickshopper.vercel.app` and `quickshoppify.vercel.app`. Production source SHA matches the merge commit.
- Production environment contains `SUPABASE_URL` and `SUPABASE_ANON_KEY` for the crawler metadata handler; values were not retrieved or exposed.
- No Vercel runtime error/fatal logs were present for the new production deployment in the first 10-minute lookback after it became READY.
- HTTP-level production route/crawler smoke was not completed because the available web fetch could not access the Vercel host. Do not describe the live store route or actual social crawler response as manually verified. The production deployment is READY; automated preview/unit and SQL checks passed.


## 2026-12-11 — Existing-vendor store-upgrade login discovery (PR #34 follow-up)

- Added a non-blocking QuickShop Store Link invitation after verified login for the same existing-vendor cohort already defined by immutable Auth created_at, active status and entitlement. The invitation uses one scoped getUserProfile(user.id) read per user per page lifetime; it is non-blocking and does not initiate or wait for another catalogue/storefront fetch.
- The invitation's Review action opens the existing Settings panel; the existing Settings invitation/Edit Account flow remains the only profile editor and explicit slug-allocation path.
- Added an attention marker to the Settings navigation label while the eligible vendor has not dismissed the invitation. Opening Settings clears the marker for the current app session; selecting Not now persists the existing qs_store_upgrade_dismissed_at Auth metadata preference, removes the login invitation and clears the marker. The persistent Settings store-link row remains available to eligible vendors.
- Vendors with an existing public_slug, new vendors, inactive vendors and expired non-founder vendors do not receive the login invitation or attention marker.
- No automatic slug allocation, profile write, phone write, database migration, production data change, catalogue fetch, service-worker/cache change or production configuration change is introduced by this follow-up.
- Added behavioral coverage for Settings attention marker creation/clear using a DOM test double, plus login-notice lifecycle and eligibility guards. Exact-head CI is required before visual/release acceptance; no preview or physical-device acceptance is implied by the code commit.
- Vercel's daily deployment limit previously blocked a fresh preview for PR #34. The existing READY Vercel deployment is for an older code head; Netlify preview is not connected to Supabase and cannot validate authenticated backend behavior. Recheck the exact latest PR head on Vercel when the deployment allowance resets. Do not merge or deploy without explicit owner approval.


## 2026-12-11 — Login discovery follow-up verification (PR #34)

- Final application/test head for the login discovery addition: eb50df93531dd2c66b15dd72c9b919b3e7bfdf99.
- Regression guards run #1643 passed 260/260 tests and undefined-identifier lint; Boot/navigation reliability run #211 passed; isolated PostgreSQL public-store migration validation run #145 passed. The PostgreSQL workflow is validation-only and did not touch production. Subsequent commits only refreshed handover/regression documentation and PR description; application/test code is unchanged.
- The login-time profile lookup is now gated by immutable Auth created_at before the existing-vendor cutoff and absence of the persisted dismissal preference. New vendors and vendors who already dismissed the invitation do not incur this additional profile read. Eligible candidates are checked once per user per page lifetime; the lookup is non-blocking and independent of catalogue/storefront sync.
- Authenticated visual/interaction QA remains outstanding. The Netlify deploy preview is frontend/build-only and disconnected from Supabase. The available READY Vercel preview is for an older code head; a fresh Vercel preview remains blocked by the team's daily deployment limit. No merge, production deployment, migration application or production data/config change was made for this follow-up.


## 2026-12-11 — PR #34 end-of-session checkpoint

- Latest PR head: `80840aafa5131421704acfca3e3b5ac643b24a0e` (open, draft, not merged). The two commits after application/test head `eb50df93531dd2c66b15dd72c9b919b3e7bfdf99` changed only `handover.md` and `regression.md`; no application or test code changed after that tested code head.
- CI was rerun against the exact latest PR head `80840aafa5131421704acfca3e3b5ac643b24a0e`: Regression guards PR run #1646 passed; Boot/navigation reliability PR run #212 passed; Public store migration validation PR run #148 passed. The isolated PostgreSQL validation did not touch production.
- The application/test head `eb50df93531dd2c66b15dd72c9b919b3e7bfdf99` had already passed 260/260 regression tests and undefined-identifier lint, Boot/navigation run #211, and isolated PostgreSQL validation #145.
- Outstanding release gate: authenticated vendor visual/interaction QA on a fresh Vercel preview built from the latest PR head. The currently READY Vercel preview is stale; Netlify preview is frontend/build-only and has no Supabase connection. A fresh Vercel preview was previously blocked by the team's daily deployment limit. Recheck availability tomorrow; do not infer that the quota has reset.
- Next session: verify current branch/PR head and Vercel deployment allowance; request/build exactly one fresh preview for the latest PR head when available; conduct cautious authenticated vendor QA for login invitation, Review-to-Settings, attention marker clear, Not now persistence, existing store-link row, and no unintended slug/profile writes. Do not merge/deploy or change production until visual QA passes and the owner explicitly approves.
- No production data, database migration, production config, or deployment was changed today.


## 2026-12-12 — Separator-free public store URL correction (active PR)

- Public URL rule: lowercase alphanumeric only; concatenate words without separators (for example, `Moyinks Vybez` → `moyinksvybez`; duplicates append digits directly, e.g. `moyinksvybez2`).
- Root cause: the applied PR #33 migration converted separators to hyphens; DB constraint, browser route, Vercel rewrite, metadata API and vendor UI validation all accepted hyphenated slugs.
- Production read-only snapshot: exactly one allocated `public_slug`, `moyinks-vybez`, on the owner's disposable test account; no other vendor currently has a clean slug. Owner explicitly authorized clearing this test allocation only.
- Work branch: `fix/separator-free-public-store-slugs-2026-12-12`, based on main `8c89d0de9ee443e9a1156bb08207fc1bc8c7758a`. No production mutation, migration application, merge or deployment has been performed.
- Preserve legacy `profiles.slug`, UUID/token links, WhatsApp ordering and unrelated vendor data. No slug backfill. The new migration conditionally clears only profile id `ab1d8119-bdc3-4948-9339-bcf706331fa1` when its current value still equals `moyinks-vybez`, before enforcing the new constraint. Apply it only after explicit release approval; no other row can match that predicate.


## 2026-12-14 — Landing refresh and login account-switch flash follow-up (PR #39)

- PR #39 is the active combined release candidate for landing-page positioning/pricing, Share Catalog customer-facing quarterly price copy, and the account-switch stale-home flash correction. It remains unmerged; no production deployment is authorized.
- Hero hierarchy is now “Your shop.” / “Your products.” / “One link.” using the existing .ql-h1 and em styles; no new typeface, color system, or component style was introduced.
- Marketplace section retains its original visual structure/cards and has been promoted from the overly downplayed copy. It describes product search, participating vendors/offers and direct vendor contact, while clearly identifying Marketplace as in trial.
- Account-switch root cause: the password-login submit handler set qs_session_active and body.mode-app immediately after signInWithPassword, before the auth-state handler had hydrated the new user and loaded their user-scoped local state. Since the old vendor DOM remained rendered, this could briefly expose the previous account's home. The login handler no longer activates the vendor shell or marks the session active; handleAuthUser owns that transition after verified auth/profile hydration. A stale auth callback now exits after profile hydration or cloud sync if currentUser.id no longer matches its user.
- Behavioral regression guard added in tests/boot-reliability.test.js to ensure password login cannot expose mode-app or set qs_session_active early, and to ensure stale auth callbacks are revalidated around asynchronous work.
- Latest code/test head at checkpoint: 14475eae9651da6750096af5dc442844e1e7fd2a. Vercel preview deployment dpl_27FB22W22NgqLFQcrrsq9pfrVCJn is READY for this exact head at https://quickshopper-b78js5b09-moyinks-projects-5a3815db.vercel.app.
- Regression guards and PostgreSQL migration validation were still running at checkpoint; the generic regression workflow passed. Boot/navigation reliability exact-head result must be checked before merge. Physical Android account-switch QA and landing visual QA on narrow Android and desktop remain required. No production logic, payment RPC, subscription/activation/renewal rules, Supabase schema, or production data was changed.


- Copy correction: the approved landing promise is **“Your shop. Your products. One link.”** Keep “products” plural: QuickShop presents a seller's catalogue, not a single item. The same complete wording is used in the closing brand line. This is copy-only; preserve existing typography and styling.


### PR #39 follow-up verification note — 2026-12-15

- Final auth callback guards also revalidate the transition generation immediately after referral RPCs and each asynchronous pending-queue operation. This prevents a superseded account callback from continuing into referral attribution or account-scoped queue work after another account becomes active.
- The first regression run exposed a test-harness assertion that looked for sign-out invalidation inside the sign-in handler. The test was corrected to assert the actual `handleAuthLogout` path; no product-code failure was indicated by that assertion. Re-run the full regression workflow on the final branch head before owner QA.


### 2026-12-15 — Landing metadata and hero emphasis

- Root landing document title now follows the approved promise: `QuickShop — Your Shop. Your Products. One Link.`
- Meta description describes the online store and shareable product link; Open Graph and Twitter metadata use the same title/description and the canonical public root URL. No canonical-link tag was added because clean public store routes must retain their own route identity.
- Hero `One link.` is now an inline display span at 1.23× the base headline size in restrained QuickShop periwinkle (`#a5b4fc`). The 1.23 ratio matches the measured Inter ExtraBold advance widths of “Your shop.” and “One link.” after the headline's -0.04em tracking (computed ratio 1.2304). It arrives with a short fade/vertical reveal on initial load, not a bounce; the effect is disabled for reduced-motion preferences.
- Landing changes are present in the same PR #39; owner explicitly authorized merge only if all final checks pass. Recheck exact head, preview source, all required workflows and mergeability before merging.


### PR #42 — Group 2 Android image-read reliability — 2026-12-23

- Owner reported an intermittent Android image-picker failure: the first image prepared; a particular screenshot failed twice with the “selected image could not be read” toast; another photo worked; after removing that photo, reselecting the original screenshot succeeded. This is evidence of intermittent read/decoder reliability, not proof that the screenshot format is unsupported.
- Group 2 client-side changes are on `fix/reliable-image-decoding-offline-pipeline`:
  - Read the selected File into an in-memory Blob before decoding; retry only `NotReadableError`, with bounded 250 ms and 750 ms delays. Stop before another attempt if the slot selection/account/form generation is no longer current.
  - Do not retry decoding, compression, IndexedDB staging, or remote upload.
  - Log only stage, error name, MIME type and byte size; never filename or image contents.
  - Release ImageBitmap resources on all preparation exits and reset canvas dimensions after encoding/failure.
  - Preserve the existing staged-image, IndexedDB handoff and 20 MB source / 5 MB optimized limits.
- Added `tests/android-image-read-retry.test.js` for transient/persistent read errors, selection changes during retry delay, and non-retryable errors. Updated regression guards for the new read path and resource cleanup.
- This does not establish that Android picker failures are fully resolved. Owner must retest on the Vercel preview using the same screenshot and a normal local photo; record whether the source is local or cloud-backed and any displayed error code.
- Claude independent review of the final Group 2 diff remains required. Check exact-head GitHub Actions before accepting; physical Android QA remains outstanding.
- Latest code/test commit at this checkpoint: `95acfd7f643d1d9587d837247caecd02bdeb5509`. Exact-head Regression guards passed (310 tests, 0 failures, including undefined-identifier checks); Boot/navigation reliability passed. Isolated PostgreSQL migration validation also passed in a disposable test database only; no production database was accessed or changed. Vercel preview is READY at `https://quickshopper-ievhlqrbq-moyinks-projects-5a3815db.vercel.app/`.
- No service-worker cache change, Supabase migration/policy/config change, merge, or production deployment is included or authorised.
