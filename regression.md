## 2026-12-23 — PR #42 verification and documentation boundary

At the live refresh immediately before this documentation-only update, PR #42 was open, draft and unmerged on `fix/reliable-image-decoding-offline-pipeline`, based on `main` at `aacaa059492a661a5c6f47c831e6118fe2a3b3e0`. The last checked PR head was `6328a74dc3fbc1f8fe3bb6643532bae50eb2ca5f`; it contains documentation-only changes. The latest code-bearing commit remains `09529d4cc0bee03aaed990c263bdf6d2fc3bf031`. Do not label the code-bearing commit as the latest PR head.

On the last checked head, Boot/navigation run `51234082335` completed successfully. Regression guards run `51234082364` had completed the regression test step successfully and was still running the undefined-identifier step. Isolated PostgreSQL validation run `51234082577` was still running in its disposable test environment. The earlier complete passing workflow set on `06465cfc314342c7dfc081222374ddee4d57f1a8` is retained in the historical verification entry below. These documentation edits do not change application code; consult the live PR for the final branch head and its latest workflow results.

Vercel and Netlify preview notifications had reported Ready for the preceding documentation-only revision. No production migration, data/configuration change, merge or production deployment was performed. Android/PWA owner acceptance and independent review remain outstanding. Keep PR #42 draft and unmerged.

---

## 2026-12-22 — PR #42 Group 1 remediation (active; not merged)

- PR #42 remains draft/open on `fix/reliable-image-decoding-offline-pipeline`; base main SHA: `aacaa059492a661a5c6f47c831e6118fe2a3b3e0`.
- Code head verified: `09529d4cc0bee03aaed990c263bdf6d2fc3bf031`.
- Regression guards run `51030381581`: **304 tests passed, 0 failed**; undefined-identifier check passed.
- Boot/navigation reliability run `51030382081`: passed, including browser JavaScript syntax checks.
- Public-store migration validation run `51030381580`: pending at the time of this note; it uses a disposable PostgreSQL environment and does not touch production.
- Product acknowledgement tests exercise the production result collector: only `applied` rows and their coalesced siblings are acknowledged; rejected/missing results remain queued.
- Image handoff tests execute the production IndexedDB handoff helper with a fake IndexedDB transaction and verify queued-reference rewriting, cross-owner/product Blob retention, and safe deletion. A separate test verifies that a newer image selection is not overwritten.
- Delete-rebase tests execute the production queue-rebase helper for deletes queued during add/edit RPCs. Local state now publishes the returned `serverUpdatedAt` before awaiting those queue rebases.
- Account-switch tests exercise production error propagation and assert pre/post account checks around each server mutation boundary. Sync-startup tests execute the actual owner-guarded cleanup block to verify that an old run cannot release a newer run's lock or overlay.
- Full browser-level account-switch acceptance across every mutation category and owner Android/PWA acceptance remain outstanding.
- Remaining release gates: server-side product-upsert idempotency (S3), server-enforced actor binding (S12), complete conflict recovery UX, independent final review, and owner device acceptance.
- Migration-history reconciliation is separate and deliberately deferred: all 49 production migration-history rows retain SQL statements, including the 29 without repository files; the two public-store migration version mismatches have matching normalized SQL. No production ledger/schema/data change was made.
- No merge, production deployment, production migration or production data/configuration change. Keep the PR draft/unmerged.

## 2026-12-21 — Product image pipeline and expired-vendor social metadata (active branch; not merged)

Branch: `fix/reliable-image-decoding-offline-pipeline`  
Base: `aacaa059492a661a5c6f47c831e6118fe2a3b3e0`  
Latest tested code before documentation-only reconciliation: `74366a8dbf51b88f5d084d8cc20351ec3b192d9e`.

### Behavioural changes under test
- Mobile image decode: if `createImageBitmap` and the Blob-URL Image path fail, QuickShop now tries FileReader data-URL decoding before reporting an unreadable file.
- Product image preparation: online and offline selection both persist the optimized JPEG Blob in IndexedDB. No direct Supabase Storage upload occurs at image-selection time.
- Product mutation sync: existing queue uploads staged images before the atomic product/listing RPC and retains local Blobs until the RPC confirms success.
- Account isolation: product save verifies staged Blob ownership; queue helper checks the signed-in account around the queue transaction; sync verifies `pendingImage.userId` matches the active vendor before Storage upload.
- WhatsApp/social crawler: active expired vendors retain business name, tagline and avatar/default branding; expired profiles do not trigger product-row queries or expose product images. Inactive profiles remain non-previewable.

### Automated verification
- Regression guard workflow passed on `74366a8dbf51b88f5d084d8cc20351ec3b192d9e`: **285 tests passed, 0 failed**.
- A subsequent documentation-only commit updates this handover and regression record; recheck final branch-head CI before opening/merging the PR.
- PostgreSQL migration validation was still running at the time of this note; no migration or SQL file was changed by this work.

### Required owner/device acceptance
- Android: select the same photo after login/account switch; verify first-attempt acceptance and preview.
- Online and offline add/edit product; reopen PWA; reconnect; verify image URL is replaced by durable Storage URL after confirmation.
- Switch accounts with an unsaved staged image; verify ownership guard blocks cross-account use.
- Inject/observe Storage failure and product RPC failure; verify retry retains both queue action and Blob.
- Verify two-image selection, replacement, clear, editing existing remote images, and no loss of prior image on failed replacement.
- WhatsApp preview for expired vendor: identity/tagline/avatar only, no product query or product image.

### Explicitly not complete
- Marketplace snapshot image availability remains separate from snapshot product data. Current lazy-loaded image caching is opportunistic; no all-60-image prefetch is allowed. A bounded visible-card offline cache strategy remains to be designed/tested.
- Avatar image upload is still a separate online path; post-compression size validation remains to be aligned.
- Bucket remains public; server-side 5 MiB limit and JPEG-only MIME restriction remain unapplied pending migration-history reconciliation.
- No production deployment, merge, migration, Storage configuration or Supabase data change is authorized by this branch work.

# QuickShop Regression Check — current status (2026-12-18)

## Current release and working state

- **Latest production baseline:** PR #40 merge SHA `e9c7b044bbc060724f82fd61c8cffa1025d56814`; verified production release per owner confirmation.
- **Active interaction/motion work:** `polish/interaction-motion-quality-2026-12-18`, based on PR #40. Not merged or deployed. CI and owner device acceptance are pending.
- **PR #40:** OTP/reset verification visibility correction, merged and production-released. Treat as complete; do not reopen.
- Preserve PR #23 onboarding, PR #25 slug-cache invalidation, PR #26 CSV import, PR #29 vendor-listing RLS, PR #30 privacy, PR #31 scanner, PR #32 ordering, PR #33 clean URL, and catalogue egress/freshness decisions. Reopen only on new reproducible evidence.

## 2026-12-18 — Interaction and motion quality pass (not merged)

- Auth: reset-password verification action now shares the brand primary button styling; keyboard focus, disabled/loading and active states are consistent across primary auth actions.
- Feedback: toast status semantics and narrow-screen message wrapping are improved; toast remains a single unobtrusive notification surface rather than stacking over the user's content.
- Sync: local-first state and all server reconciliation protections remain intact. After sync, only the active Home, Inventory or Notes view is repainted; unrelated panels and modal state are no longer rebuilt. Behavioural unit coverage checks the active-view dispatch.
- Storefront/marketplace: fixed-body scroll lock is retained; exact captured page position is restored on the next animation frame after unlocking to avoid racing native restoration.
- Cart/order: existing cart row updates are in-place and preserve drawer scroll/focus. No cart semantics, stock limits, vendor-scoped cart, WhatsApp handoff or checkout rules were changed.
- Changed files: `appss.js`, `catalog.js`, `styless.css`, `tests/sync-startup.test.js`, `tests/catalog-scroll-restoration.test.js`. No schema, migrations, Supabase configuration, production data, payment, service-worker, URL allocation or egress policy changes.
- Required acceptance: CI; Android narrow viewport auth/reset; rapid storefront and marketplace scrolling; repeated product-detail open/back with exact scroll position; cart quantity changes while drawer is scrolled; WhatsApp checkout; desktop auth and responsive smoke. Do not merge/deploy before owner approval.

## PR #38 — merged and production-released (2026-12-14)

- Storefront tagline remains wrapped and visually secondary; it must not compete with the product catalogue.
- Storefront CSS is emitted by `catalog.js`; `tests/storefront-presentation.test.js` covers emitted CSS, tagline hierarchy/wrapping and responsive product-grid/card treatment.
- Phone grid remains two columns; tablet (620px+) uses three; wide screens (980px+) use four. Product cards emphasize imagery, product name, price and add-to-cart without changing product data or cart behaviour.
- Production Vercel deployment `dpl_7oj5LW8p82N3CXZsuN3EuQFHpMDe` is READY for exact merge SHA `72a37d30811504b802230b7cd5748b0b8d26e168`. Android preview acceptance is owner-confirmed. Desktop/laptop visual acceptance is not yet recorded.
- PR #38 changed presentation only. No catalogue/Supabase query, egress, cache, Realtime, cart, WhatsApp, URL, service-worker or schema/data change.
- Next planned workstream is landing-page positioning and onboarding copy, not another storefront redesign. Preserve QuickShop's existing identity; use “All your products. One link.” as the lead promise. See the current handover planning section. No landing-page implementation is authorized by this note.

## 2026-12-17 — Authentication OTP/password-reset visibility correction (implementation active; not merged)

- Base: production main at PR #39 merge SHA `63ce2c570e5bdd36a59d11d7c82233d1e28361dd`; deployment `dpl_68TymL4g3DqDvYc4KokdyqoeU6Ev` READY for exact SHA.
- Branch: `fix/auth-otp-screen-visibility-2026-12-17`. No merge, production deployment, Supabase configuration change, migration or data mutation.
- Root cause: `qs-auth-pending` was set by signup verification and password-reset form restoration, but CSS hid `#loginScreen` for that same class. This hid the parent surface containing the OTP/reset UI.
- Fix separates interrupted auth-flow state (`qs-auth-pending`) from account-switch masking (`qs-auth-transition-pending`). OTP/reset pending state now hides only vendor app/navigation; the account-transition class suppresses the old shell and landing until the new account's local state is initialized.
- Transition class is removed on successful account initialization, unverified-account routing, sign-out, and canonical Home navigation. PR #39 generation-scoped auth callback protections remain in place.
- Real-JSDOM tests in `tests/entry-mode-overlay.test.js` assert computed visibility for interrupted signup/reset, account-transition masking, stale `mode-app` precedence and shell reveal after transition completion. Existing auth restoration and account-switch tests remain required.
- Files changed: `appss.js`, `index.html`, `qs-init.js`, `tests/entry-mode-overlay.test.js`, `tests/regression-guards.test.js`, `tests/boot-reliability.test.js`.
- CI and owner Android/PWA verification are pending. No production preview/deployment or schema action has been performed. Do not merge/deploy until CI passes and the owner approves device testing/release.
## Historical checkpoints

## Historical checkpoint — PR #36 clean-storefront startup isolation (merged and production-released; see current release status above)

## Historical checkpoint — PR #37 vendor-first storefront presentation (merged and production-released; see current release status above)

- PR #37 merge SHA `408772d87418fd878e3b654736acb647d573d581`; production deployment `dpl_7Wir2FwobLUCcB6Gq4m8nw6Vk7h1` READY for exact SHA.
- Storefront hero keeps the existing logo in its original position, displays the tagline before the vendor's name, and upgrades the name to responsive two-line typography so long names are not clipped on narrow phones.
- Browser title and crawler Open Graph/Twitter titles use the vendor's name without the trailing QuickShop brand suffix. The social description leads with the vendor tagline.
- Store-link card copy is vendor-focused; URL host and full `/businessname` path are separate lines with wrapping so the path is visible on small screens.
- Regression guards run #1732 and undefined-identifier lint passed. Isolated PostgreSQL public-store migration validation run #234 passed. No production DB touched.
- Exact code-head Vercel preview deployment `dpl_9wNFvVjJBiThzQxc9Wy92d3c4ULr` READY: `https://quickshopper-eood7r6uz-moyinks-projects-5a3815db.vercel.app/moyinksvybezz`.
- No changes to public URL generation/legacy aliases, catalogue fetch/freshness/Realtime/egress, WhatsApp ordering, service-worker caches, Supabase schema/data or production settings. No merge or production deployment.
- Historical pre-merge acceptance checkpoint; superseded by the merged/production-released PR #37 entry above.


- PR #36 is open as a draft from `fix/public-store-startup-isolation-2026-12-12`; latest application-code/test head is `0418e51fa34d42d62f945fda14946ba5a931aabc`; current branch head after docs-only reconciliation is `45f48b92ef37f2893fc55b31bc482fe3483ad15c`, based on current main `1bb8305c8659a3b2e8ff76b2f00c18089e0d2a38`.
- Confirmed root cause: clean `/<public_slug>` pages were already server-marked `qs-cat-early`, but the early inline classifier ignored the marker and clean pathname. A saved `qs_session_active=true` then enabled `mode-app` and `qs-startup-pending`; vendor-mode CSS exposed the vendor skeleton. The vendor watchdog and generic script recovery could also show “QuickShop needs to reconnect” on a customer storefront.
- Fix: classify clean store paths before first paint, enforce storefront CSS precedence, use route-specific watchdog/recovery messages, give catalog bundle loads 30 seconds, and clear the recovery panel if a timed-out bundle later succeeds. A 12-second storefront watchdog remains only to report a genuinely stalled static loader; the 20-second vendor watchdog never covers storefront routes.
- Follow-up signed-in preview trace found that `catalog.js` awaited the optional `get_vendor_phone` RPC before hiding product skeletons and rendering the store. This was an unbounded render dependency (the exact authenticated-device network/token-refresh trigger is not yet proven). The RPC now resolves in the background using `Promise.resolve` to support Supabase's PromiseLike thenables; it can update the WhatsApp number later and cannot hold up catalog rendering. Added deferred-promise behavioral tests for delayed success and rejection.
- App-shell cache now advances to `qs-v2.1.17`; clean-route `qs-init.js` and `catalog.js` query versions advance to `2.1.17` so preview/PWA clients refresh the updated bundle. Marketplace and image cache names/strategies remain unchanged.
- PWA delivery: bumped app-shell cache to `qs-v2.1.17`. The existing service-worker install preflight atomically refreshes the root and marketplace documents and discovered static assets before activation; old worker remains active if preflight fails. Image and marketplace caches are not purged or renamed.
- Behavioural coverage: clean direct path with signed-in vendor storage, signed-out storage, stale auth intent, late vendor-mode CSS toggle, storefront/vendor watchdog separation, late script success, route-specific recovery heading and existing navigation/cache fallback tests.
- Follow-up Regression guards run #1722 passed **269/269** plus undefined-identifier checks; isolated PostgreSQL migration validation run #221 passed. Earlier boot/navigation checks for the startup-isolation change passed before the optional phone-lookup follow-up.
- Exact application-code/test-head Vercel preview `dpl_HgewJQ8nJrL5L8YxXSC6Dywy36Ur` READY for `0418e51fa34d42d62f945fda14946ba5a931aabc` at `https://quickshopper-mukgs4usi-moyinks-projects-5a3815db.vercel.app/`; test store route `/moyinksvybezz`. Subsequent commits are documentation-only.
- Egress work is preserved: `catalog.js` changes only the optional phone RPC sequencing; no product query, cache/freshness, or Realtime behaviour changed. `indexeddb_sync.js`, marketplace `search.html`, Supabase schema/data, and the existing egress strategy remain untouched. `sw.js` changes only the app-shell version to `qs-v2.1.17`; marketplace and image cache policies remain unchanged. No new billed-egress measurement was made.
- Physical Android/PWA acceptance is still required. PR #36 remains draft/unmerged; no production deployment or database action has occurred.

## 2026-12-12 — PR #34 merged and owner-accepted; production verification pending

- PR #34 `Add existing-vendor QuickShop Store Upgrade` was squash-merged to `main` as `bc38735949e330f0458e39c735b1fdb51e78bf99`; PR is closed/merged.
- Owner confirmed authenticated preview behaviour worked as expected, including the existing-vendor invitation and Settings flow.
- Exact PR head before merge: `8708a9b8b2dc3ffba45a48698412fb886b0f1760`. Regression guards run #1649 passed 260/260 tests and undefined-identifier lint; Boot/navigation run #213 passed; isolated PostgreSQL public-store migration validation run #151 passed. Post-merge push workflows Regression guards #1650 and public-store migration validation #152 also passed on the merge SHA.
- Production deployment `dpl_CbTXSJVagm9yyUqt4zPdTT2ot7kv` subsequently reached READY and its recorded GitHub source SHA matches the exact merge SHA. Production aliases include `quickshopper.vercel.app` and `quickshoppify.vercel.app`. Post-deployment HTTP/functional smoke has not yet been performed; mark the deployment READY but do not claim runtime behaviour has been smoke-tested.
- No production migration, schema change, data write/backfill, direct `public_slug` write, or production configuration change was performed for PR #34.
- No change to catalogue freshness/egress, storefront eligibility, marketplace ordering, scanner, service worker or existing legacy-link resolution was included.
- The detailed historical PR #34 in-progress, preview-blocked and draft checkpoints below are chronological records and are superseded by this current release status.

## 2026-12-10 — Barcode scanner decoding handoff and duplicate prevention (merged and owner-tested)

### Required invariants
- Native BarcodeDetector reads enter the same guarded QuickShop result handler as ZXing; a diagnostic log alone is not a successful scan.
- A single scan session acts on a barcode at most once. Late callbacks from cancelled/replaced sessions cannot fill a form or trigger Sell/Restock.
- Ordinary Add Product scanning checks the vendor's current catalogue before populating the barcode. Duplicate validation remains at save time; editing a product may retain its own barcode.
- Smart scan of a known barcode offers Sell and Restock. Unknown barcode shows the scanned value and an explicit Add product action.
- Native detection is used where supported; ZXing on the same acquired stream remains the compatibility path.
- Camera stream is released on completion, cancel, pagehide and app/tab background. The decorative scan line remains removed.
- Flashlight is capability-gated and uses the active track without restarting the stream. Unsupported devices do not expose a non-functional control.
- PR #31 merged to main as `fd78737fbec9333ebfc6572d2b8c5f0bc5f9ee8e`; owner confirmed physical Android testing passed. Merge did not itself initiate production deployment.
- Earlier PR-head test/preview details below are historical; do not treat scanner as an active PR or reopen absent a new reproducible failure.

## 2026-12-10 — Premium marketplace-to-WhatsApp ordering experience (PR #32 merged and production-deployed)

- PR #32 squash merge: `bbf50d445f9c0b9cbe094be2c209a04b3c93abb5`. Production deployment `dpl_GgpeDy3Ap1ACvVc5KME6rLRAUCfY` reached READY for the exact merge SHA.
- The release includes marketplace product detail and seller offers, selected product in vendor catalog, and cart/WhatsApp checkout visual continuity.
- Preserve marketplace-to-catalog handoff, seeded store-scoped cart, product detail/quantity/stock semantics, cart totals/removal, same-store Keep shopping, WhatsApp phone/message construction, route/history behavior and loading ownership.
- The previous draft/visual-QA note is historical and superseded by the merge. Do not treat PR #32 as pending.

## 2026-12-10 — Vendor listing public-read RLS hardening (merged and production-released)

### Required invariants
- Anonymous marketplace views still return offers from active eligible vendors.
- Anonymous callers cannot directly read listing rows for inactive, expired, or orphan vendors.
- Authenticated non-owners see the same eligible public listing boundary.
- An authenticated vendor can still read and update their own listing rows through `qs_listings_write_own`, even if their vendor profile is inactive.
- The security-invoker marketplace views keep their underlying SELECT grants. Do not revoke grants as part of this change.
- No change to `qs_market_offers_v2`, category membership, storefront stock/image eligibility, product sync RPCs, product/delete/sale logic, or client code.

### Test and release gate
- [x] Production migration applied with explicit owner approval; migration history version `20261210065029` matches the repository filename.
- [x] Read-only SQL verification passed: anon sees 467 eligible listing rows, zero inactive/expired-vendor rows, zero orphan rows, and 348 marketplace offers; authenticated non-owner sees 467 eligible rows and zero ineligible rows; simulated inactive authenticated owner still sees their own listing row.
- [x] Vercel and Netlify preview builds passed for exact PR head `6dcdf2b1450253a6336ae0c34110565a92655caf` (Vercel deployment `dpl_2yezBmkvdvk9AfBGWr5eTxCaugdn`, READY).
- [x] GitHub Regression guards run #1324 and Boot/navigation reliability run #112 passed for the exact PR head.
- [x] PR #29 squash-merged as `8c84c0933d881ee41edfb0fbe880f6aa62fe09e2`.
- [x] Production Vercel deployment `dpl_7ScsXWtAyzQaYH3mL5gB15sPDMzq` is READY for the exact merge SHA.
- [x] Post-merge GitHub Regression guards run #1325 passed.
- [x] Supabase migration version `20261210065029` is present exactly once in live history and the matching repository migration exists exactly once. The active RLS policy and preserved owner policy were confirmed read-only.

---

## Historical release decision — 2026-12-08

- Current main: 6c693fa3cbdb5396ffb5f3312b4b8e4a191d7ed2 (PR #25 squash merge).
- PR #25 corrected persistent storefront slug-cache invalidation after a confirmed owner mismatch/missing result. Owner confirmed Android preview acceptance; Vercel production deployment dpl_8cPfgkMskMgaGpeSd2dGcEuHi1WC is READY for the exact merge SHA.
- Current active work is CSV bulk-import reliability on fix/csv-import-durable-queue-2026-12-08, based on that main SHA. Latest application-code head 19e23f7d5201e51d9de12aa20e016db7e8ad920b: 205/205 tests passed, 0 failed; undefined-identifier lint passed (Actions run #1222); Vercel preview dpl_6pCH18yc22cwvrXTjtQ28hCKynYB is READY. Physical Android acceptance for this CSV change remains pending.
- No. 2 is not merged or deployed. Do not treat preview readiness or CI as owner device acceptance.

## Historical release decision — 2026-10-28

**Hold merge to main until the release-blocking checks below are completed.** The feature branch was 115 commits ahead of main at the start of the 2026-10-29 follow-up (before the navigation fix and its regression guard) and changes authentication/session routing, signup, referral attribution, admin UI/API, payout flows, database grants, and Vercel routing. A passing source-pattern suite and a READY preview are not enough evidence to safely merge this entire accumulated diff into production.

## Historical baseline and rollback safety — 2026-10-28

- Production baseline branch: `main`
- Baseline SHA observed during this review: `fd20d2f5352b96b4282680a032decb116ecc0e23`
- Feature branch: `feat/integrated-referrals-otp`
- Feature branch comparison at the start of the 2026-10-29 follow-up: 115 commits ahead, 0 behind. The follow-up adds a targeted landing/auth history fix and regression guard; re-fetch exact branch heads before any release decision.
- No merge, push to `main`, or production deployment was performed during this check.
- Before any eventual merge, create a durable backup branch pointing to the then-current `main` SHA (for example `backup/main-before-quickshop-release-2026-10-28`) and record the merge commit SHA. A rollback should revert the merge commit or redeploy the backup SHA; do not reset or force-push `main`.

## Follow-up: landing/auth Back navigation — 2026-10-29

### User-observed regression

The user reported that pressing Back from the authentication screen toward the landing page could leave a blank screen. This is a release-blocking navigation failure. The requirement applies to Android system Back, iPhone Safari Back/edge-swipe, desktop browser Back/Forward, and the in-auth Home control.

### Source-level root cause

The original Sign In wiring registered `showAuth` directly as a click listener. Because browser event listeners pass the click Event as the first argument, the new `showAuth(fromHistory)` implementation interpreted that Event as a truthy history-restoration flag and skipped `history.pushState`. This left the auth screen visible without an auth history entry, so Back could leave the document instead of restoring landing. Separately, `appss.js` has its own `popstate` listener for vendor-app tab navigation, which must not override landing/auth screen transitions.

### Fix committed on feature branch

- `qs-init.js`: add a `qsScreen` history-state marker while preserving unrelated state properties.
- Sign In passes an explicit `false` to `showAuth` rather than its click Event, so opening auth reliably pushes one same-document `auth` entry; restoring auth through Forward does not push a duplicate.
- Back from auth restores landing through the canonical transition. The auth-only Home button uses Back when the expected auth history entry exists.
- Auth/landing `popstate` events stop propagation to the vendor-app tab-history listener so the two history systems do not fight each other.
- Landing state updates preserve the current URL and query string.
- `tests/regression-guards.test.js`: add source-level guards for Back/Forward screen restoration, explicit click-flag handling, duplicate-entry prevention, and separation from vendor tab navigation.

### Verification status and limits

- Navigation implementation commit: `150b746836afe58f1bf2cdcfb795a34cf51f3c08`; the regression test and documentation updates follow it on the same feature branch. Re-fetch the exact branch HEAD before release.
- `node --test tests/regression-guards.test.js` ran in a Vercel sandbox using Node.js 22: **15 passed, 0 failed**.
- A Playwright Chromium smoke test against the checked-out feature source and a local static server passed desktop, Android-sized (393×873), and iPhone-sized (390×844) viewports for landing → Sign In → browser Back → browser Forward → in-auth Home. It verified the landing/auth display states and history state transitions; no uncaught page errors were observed.
- This was Chromium viewport emulation, not a physical Android device, Android system gesture, or iPhone Safari/WebKit test.
- The current Vercel preview is protected by Vercel SSO. Automated browser access reached the Vercel login page (403), so the deployed preview could not be smoke-tested in this run. The local harness also lacks the untracked `supabase-config.js`, so live Supabase auth/session startup and verification/recovery flows were not validated by this browser run.
- Local browser console reported the Sentry CDN script blocked by an integrity-hash mismatch. The `index.html` integrity attribute is identical on `main` and the feature branch, so this appears to be a pre-existing issue rather than a regression from this fix; it remains a separate cleanup item.
- Re-run the suite and verify the deployment/CI status for the exact latest feature commit before release. Do not merge to `main` or deploy production on static guards and local browser smoke alone.

## Checks confirmed from repository/CI metadata

- The regression-guard workflow is configured to run `node --test tests/regression-guards.test.js` on pushes and pull requests using Node.js 20.
- GitHub Actions run #122 for commit `15cd711ad9fe68da566f099b803ca8c162d49a7f` reported **success**.
- The most recent Vercel deployment returned by the branch deployment list was **READY** for feature commit `bf03a9832549e987afc975998a51074c1d38ac18` (preview URL: https://quickshopper-rn90oxarc-moyinks-projects-5a3815db.vercel.app/).
- The user manually confirmed the landing/auth fix worked, and confirmed the Browse Market button beside the hero CTA is visible and working.
- Static regression guards cover landing/auth visibility, delegated Home and sign-out behavior, cold-start routing, signup duplicate-submission and already-verified-email response guards, top Marketplace visibility, admin vendor filtering, admin API response behavior under payment-claim success/failure, and referral payout request protections.

## Last-pass risk review

### Landing, auth, and signup

- Keep the CSS invariant that landing and auth screens cannot be displayed simultaneously.
- Keep one canonical Home-to-landing transition and delegated handling for nested Home button targets.
- Treat an unauthenticated `INITIAL_SESSION` separately from explicit sign-out; preserve pending verification/reset restoration.
- Signup UI is a `div`, not a native form. Click and Enter must call the same guarded handler; validation must happen before the in-flight lock.
- Empty Supabase `user.identities`, `email_confirmed_at`, and `confirmed_at` responses are guarded to avoid showing a new-account/OTP-success state for an existing verified email. This is a client-side response guard; it does not prove that Supabase never attempts email delivery under every project configuration.

### Marketplace navigation

- Preserve the top `Market →` link targeting `search.html`; do not hide it at narrow widths or add a duplicate.
- The user confirms the Browse Market CTA next to the hero CTA is visible and works.
- Automated source assertions check for visibility/layout rules, but an actual 360–390 CSS-pixel visual check and desktop check still need to be recorded against the newest preview.

### Admin/API, payouts, and RLS

- The branch contains meaningful changes to `admin.html`, `api/admin.js`, payout workflows, and the referral payout read-grant migration.
- Automated tests exercise mocked vendor/claim responses and assert some payout transition guards. They do not establish that production Supabase RLS, live grants, admin credentials, concurrent payout requests, and actual paid-state transitions all work together.
- Before release, verify admin access with a valid token and rejection without/with an invalid token; verify the service-role key never reaches the browser; exercise payout detail requests and mark-paid against safe test data; confirm audit logging and idempotency under retry; verify referral payout RLS/grants against the actual target database.
- Never test a real payout or create production test accounts without explicit safe test instructions.

### Referral attribution and OTP persistence

- The feature includes persistent referral capture, short referral URLs, attribution after verified authentication, and pending OTP/reset state restoration.
- CI/source checks do not replace a controlled end-to-end test for new email signup → verification → reload/resume → attribution, existing verified email signup, invalid/self referral, and password reset/reload.
- The preview is configured around the production Supabase project according to prior project notes; avoid creating test accounts or modifying live referral data without a deliberate test plan.

### Routing and deployment

- Review the changed `vercel.json` redirects/rewrites and confirm preview routes do not unexpectedly canonicalize users to the production domain.
- Confirm latest preview routes and assets return expected responses; verify console/network behavior in a real browser.
- No production deploy or main-branch mutation is authorized until the checks above are completed.

## Required release gate

- [ ] Re-run CI on the exact final feature commit and verify it is green.
- [ ] Open latest preview on narrow mobile and desktop; test landing refresh, Sign In, Sign Up, Home, verified-email duplicate signup, sign-in, sign-out, verification/reset restoration, Marketplace top link, and Browse Market CTA.
- [ ] Check browser console/network for new errors.
- [ ] Complete safe admin authorization and payout/RLS smoke tests.
- [ ] Complete controlled referral attribution test without accidentally writing unwanted production data.
- [ ] Recompare exact final feature HEAD to current `main` and review all changed files.
- [ ] Create backup branch from current `main` and record its SHA before merging.
- [ ] Merge only if all applicable checks pass; record merge SHA and deployment URL. If any check is unavailable or fails, keep the branch unmerged and report the blocker.

**Status:** Automated source-level checks have passed on a prior commit and the latest preview deployment is READY. Browser-level, live admin/payout/RLS, and controlled end-to-end signup/referral checks are not fully evidenced here. Therefore this is not yet a clean release sign-off.


## Follow-up: marketplace Back restoration and vendor-scoped checkout — 2026-10-29

### Root causes

- The landing-to-marketplace transition adds qs-navigating and animates the landing page to opacity zero. Browsers can restore that DOM from the back-forward cache with the class still present, producing a blank-looking landing page on Android Back or iPhone Safari Back/edge-swipe.
- Marketplace product links pass from=market, market_product, and the selected vendor's local pid to the vendor catalog. The catalog opened the selected product after a 120 ms timeout, allowing the underlying vendor grid to paint before the detail overlay appeared. The native Back handler also closed the overlay before navigating back to the marketplace, exposing the grid during the redirect.
- A deeper history-owner collision was found: qs-init.js registered the landing/auth popstate handler whenever #qs-landing existed in the DOM. That markup is still present on catalog URLs, even though hidden in catalog mode. The handler initialized catalog history as qsScreen=landing and used stopImmediatePropagation(), preventing catalog.js from handling the detail Back event. This is why the previous landing/auth fix could interfere with marketplace navigation.
- The marketplace handoff opened product details but did not add the selected product to the vendor cart. The existing cart and WhatsApp checkout were store-scoped, but the handoff did not connect the selected marketplace intent to that cart.
- In search.html, the product-detail Back button pushed a new listing URL instead of popping the existing detail history entry. That left the product detail one step behind in browser history, so a later phone/browser Back could reopen it. The button also did not invalidate in-flight product/vendor fetches before changing visible state.

### Fix on isolated branch

- index.html: clear qs-navigating on pageshow so back-forward-cache restoration returns the landing page to full visibility. Updated the exact CSP SHA-256 allowlist hash for the modified inline transition script.
- qs-init.js: resolve store/token catalog mode before registering landing/auth history handlers, so hidden landing markup cannot claim the catalog page's history state or swallow its popstate event.
- catalog.js: seed the selected marketplace product into the existing store-scoped cart idempotently; open the deep-linked detail overlay in the same task to prevent the 120 ms grid flash; and redirect directly to the marketplace on native Back without first exposing the vendor grid.
- Added a visible, store-scoped cart summary/review action at the top of marketplace-origin vendor catalogs, plus Checkout and Keep shopping actions on the marketplace-selected product detail. Checkout remains available while viewing other products from the same store. The cart drawer includes Continue shopping alongside WhatsApp checkout. Existing quantity controls, item removal, stock limits, totals, and store-scoped cart storage remain the source of truth.
- search.html: mark product-detail history entries created from marketplace listings and use history.back() for the detail Back button instead of pushing a duplicate listing URL. Direct product URLs use a replace-and-route fallback. Increment the navigation sequence when Back occurs so stale async detail/vendor results cannot repaint after leaving the screen. Updated the exact CSP hash for the modified inline marketplace router.
- tests/regression-guards.test.js: added guards for back-forward-cache restoration and both inline CSP hashes, marketplace cart seeding, store scoping, same-task detail opening, landing/catalog history ownership, no-grid-flash Back routing, and marketplace product-detail Back behavior.

### Verification performed

- Syntax checks passed for catalog.js, qs-init.js, and tests/regression-guards.test.js.
- Regression suite: 20 tests passed, 0 failed.
- Playwright Chromium smoke tests passed at 393×873 (Android-sized), 390×844 (iPhone-sized), and 1280×900 for landing → marketplace → Back, confirming the landing fade class is cleared and opacity returns to 1.
- Playwright catalog-flow smoke tests passed with a mocked Supabase client: marketplace-selected item auto-added to cart; Keep shopping reveals the store grid without leaving the vendor; a second same-store product can be added; Checkout remains available on additional product details; cart quantity increment/decrement and removal update totals; Continue shopping works; WhatsApp checkout contains both product lines and the correct total; a second vendor does not inherit the first vendor's cart; native Back from the marketplace-selected detail returns to search.html without leaving the vendor grid visible.
- The landing-to-marketplace browser smoke also loaded search.html with no new CSP-blocked-script errors. The new search.html history behavior has source-level regression coverage; a fully data-backed interactive test of that marketplace product-detail button was not available because the local environment lacks the live Supabase configuration.
- Limits: these were Chromium viewport simulations, not physical Android/iPhone Safari tests. The catalog test used mocked Supabase data; live Supabase reads, actual vendor records, and real WhatsApp launch were not exercised. The local static server also shows pre-existing missing supabase-config.js and Sentry SRI warnings; no new CSP/runtime errors were observed in the targeted smoke tests. Do not merge to main or promote to production until a protected preview can be checked against live data and physical mobile Back behavior.


## 2026-10-29 auth/cart follow-up regression investigation

- **Vendor sign-out warning disappeared:** the delegated handler introduced for the dynamically-rendered Settings button explicitly signed out immediately. Keep delegation (a startup-only button binding misses the dynamically rendered control), but require the existing in-app `showConfirm` modal before calling Supabase. Cancel and missing-modal cases fail closed; double taps are guarded while the modal/request is active.
- **Sign In remained in Sign Up mode:** the landing bootstrap changed screen visibility only. It did not ask the app auth state to switch the active form. The explicit landing Sign In CTA now calls the app-owned `showLoginForm` transition; Sign Up continues to use its existing `btnShowSignup` handler. Browser history restoration does not force login mode, and pending OTP/reset screens retain their `qs-auth-pending` ownership.
- **OTP / reset persistence:** verification and password-reset email markers and restoration handlers remain in place. The Sign In mode change is gated off while an interrupted verification/reset flow is active; regression guards assert the storage and restoration paths.
- **Marketplace product-detail quantity:** the detail selector previously updated only the local `_detailQty` display and waited for a separate Add/Update Qty click before committing to the already-seeded cart. Both plus and minus now write the selected quantity immediately when the product already exists in the store-scoped cart, and the cart UI/total refreshes through the existing `cartSetQty` path.
- **Marketplace-to-catalog flash:** the deep-link handler already seeds the cart and opens detail in the same task, but the normal 320ms slide animation exposed the vendor grid underneath. Marketplace-origin detail now opens without that initial slide and restores the normal transition for later in-store product detail opens.


## 2026-10-29 checkout, activation-claim, referral, and admin-filter follow-up

- **Product detail primary action:** the lower purchase-area button now says `Checkout` (with a live cart-total label), commits the selected quantity, and opens the store-scoped cart. It replaces the inert-looking `In Cart — Update Qty` action. The header checkout button was removed so the header can breathe.
- **Marketplace detail navigation:** Back to Marketplace stays on the left, Keep shopping stays on the right, and a small muted `More from this store` hint sits between them. Keep shopping returns to that same vendor catalogue. Standard storefront detail keeps its single Back to Store action; the lower Checkout action works there too.
- **Activation payment claim root cause:** the vendor application had no call to `qs_submit_payment_claim_v2`, even though the database RPC and admin read path existed. The new Settings activation section uses owner-authenticated RPCs to show activation/claim state and submit an idempotent `activation` claim. The click only records a claim for review; it does not activate a store. The server rejects new activation claims for already-active or founder accounts.
- **Activation queue/filter semantics:** Pending activation now includes inactive, non-founder accounts with no subscription expiry whether or not they have submitted a claim. Each row distinguishes `Payment claimed · Awaiting verification`, `Awaiting payment claim`, and rejected/cancelled claim states. The dashboard filter is an anchored fixed-position popover; selecting a filter closes it, active chips remain available to clear filters, outside click/Escape closes it, and it no longer pushes vendor cards down.
- **Referral attribution:** `/r/<16-hex-code>` redirects to `/?ref=<code>`; the landing app captures the valid code, resolves it with `resolve_referral_code`, and calls `set_my_referrer`. The new database migration writes `referral_source` and `referral_attributed_at` with the immutable `referred_by` assignment and exposes a narrow owner-only activation-status RPC. Admin activation fallback now records its source and timestamp too.
- **Referral reward timing:** `public.referrals` remains activation-triggered by design. A correctly attributed but inactive account should not yet have a reward row. Admin activation is the step that awards the referral after payment has been verified.


## 2026-11-07 — Add Product save feedback hidden behind full-screen workspace

### User-observed regression

The user reported that pressing Save cleared the entered product details but gave no visible confirmation that the product had been saved. The same workspace also contains validation, image-upload, and edit actions that rely on the shared toast system.

### Confirmed source root cause

- The Add Product workspace uses CSS `z-index: 1000000`.
- The global `appToast` is appended to `document.body` with inline `z-index: 99999`.
- The save handler did call its success toast, but the workspace was stacked above it. The same ordering hid other toast messages while Add/Edit Product was open.
- The add flow updates local app state and `addActivityLog()` calls `saveState()`, whose synchronous first step flushes local state to localStorage. The product is then handed to the IndexedDB pending-sync queue; cloud sync is asynchronous. The success toast is therefore a local-save acknowledgement, not proof that Supabase has already completed a remote sync.

### Scoped correction

- Raise the shared toast layer above the highest CSS overlay, not just above the Add Product workspace, so success and error feedback remain visible consistently.
- Use explicit success styling and clear copy for both product creation and product editing.
- Add regression guards for toast stacking and both save-success messages.
- Do not change product creation, validation, image upload, edit, or offline-sync semantics as part of this visibility correction.

### Verification status

Source inspection confirms the stacking mismatch and the save/queue ordering described above. Automated regression and preview deployment checks must be recorded against the resulting commit. The user must still confirm the visible success feedback on the preview. No main-branch or production change is authorized.


### CI follow-up — stale draft guard corrected

The first CI run after adding the toast-layering guard also exposed an older assertion in the draft-recovery test. It expected a pre-refactor inline call to `saveAddProductDraft()`; the current implementation correctly performs that save in `hideAddForm()` through the `draftWasSaved` result before clearing the form. The test now asserts the current lifecycle contract instead of requiring the obsolete source pattern. No draft runtime code was changed for this test correction.


## 2026-11-07 — Add Product draft lifecycle and Inventory bootstrap hotfix

### User-observed production regression

After PR #7 reached production, the user reported repeated saved-progress messages and phantom resume prompts after ordinary panel navigation. Resume could show an effectively empty form with remembered defaults, and discarding a draft did not reliably keep it discarded.

### Confirmed draft lifecycle causes

- Shared panel cleanup called `hideAddForm()` while the Add Product workspace was already closed.
- The old function saved form state before checking whether the workspace was open.
- The meaningful-content test counted remembered cost/quantity defaults as a real draft.
- A pending autosave timer could fire after discard/removal and recreate the just-removed localStorage record.

### Hotfix and additional preview regression

- `inventory.js`: closed-workspace cleanup now returns before any save/clear work; only product name, barcode, price, description, or image qualifies as meaningful draft content; pending autosave timers are cancelled during clear, discard/removal, restore, and save scheduling; scheduled saves are restricted to an open Add Product workspace.
- The first hotfix preview exposed a separate syntax regression in `hideAddForm()`: orphaned lines/braces remained after the new closed-workspace early return. This caused `inventory.js` to fail parsing, preventing the entire inventory module from bootstrapping. The user observed a blank inventory with inert controls.
- Commit `a668ad2b605e39eafbebac308f6fddf762fd8277` removed only the orphaned block and restored the function structure.
- Commit `bb1136c2867f7a9c5dfc97979ccacbc50ff48d27` added an explicit `vm.Script` syntax check for `inventory.js` to the regression suite. This closes the previous test gap where `appss.js` and other scripts were parsed but `inventory.js` was not.

### Verification and limits — historical pre-merge checkpoint

- At this checkpoint PR #8 was still Draft at HEAD `bb1136c2867f7a9c5dfc97979ccacbc50ff48d27`. The later merge and owner acceptance are recorded in the next section; that later status supersedes the pre-merge state.
- GitHub Actions run #297 / run ID `42359908331`: **39 passed, 0 failed**, including test 14 (Inventory module parses) and test 35 (draft lifecycle prevents phantom drafts and cancels stale autosaves).
- Vercel deployment `dpl_3pXwzeYSyQwamLjPJqNPy66tVDsH`: **READY**, exact source commit `bb1136c2867f7a9c5dfc97979ccacbc50ff48d27`; preview: https://quickshopper-dk7bfi6lg-moyinks-projects-5a3815db.vercel.app.
- At this checkpoint, preview runtime acceptance was still pending. The later PR #8 merge section records that the owner confirmed all preview tests passed.
- No schema, Supabase, product, stock, sales, auth, referral, or vendor-account data changes. Draft state remains device-local; no production data cleanup is authorized or needed.
- Pre-merge release gate at this checkpoint: keep PR #8 unmerged until preview acceptance. This gate was subsequently satisfied; see the next section. If a regression appears after merge, revert the merge commit; no database rollback is required.


## Current WP10 regression status — 2026-12-10

The core Add Product workspace/draft lifecycle and Back behaviour are delivered in current `main`; the historical pre-merge checkpoint above must not be interpreted as current state.

- Draft save/resume and explicit discard confirmation shipped in PR #8. Drafts are device-local and vendor-scoped; reopening Add Product presents Resume/Clear when a meaningful draft exists.
- Ordinary panel cleanup must not create or overwrite a draft when the workspace is closed. Remembered cost/quantity/category defaults alone are not meaningful draft content. Discard/removal/restore must cancel pending autosave timers.
- The workspace's own Back control closes the workspace. Browser/device Back is a separate history path and must also close the workspace without losing a meaningful draft.
- Refresh restores the vendor's last app panel; it does not automatically reopen the Add Product workspace. The saved draft remains available through the Resume/Clear prompt when Add Product is reopened.
- Keep the later scroll-lock, safe-area, mobile keyboard and rapid-reopen guards in `tests/add-product-ux.test.js`. Do not broaden this into an app-wide transition redesign without a separately approved scope.
- Add/Edit Product queue-before-live-mutation behaviour is covered separately. Bulk CSV import remains a distinct queue-order follow-up and must not be represented as covered by these WP10 tests.

## 2026-11-07 — PR #8 production merge and release verification

- Owner explicitly confirmed all PR #8 preview tests passed and instructed merge.
- PR #8: https://github.com/moyinksv-ai/QuickShop/pull/8 — merged successfully.
- Merge commit / main SHA: `e1b25695af50c6ee390eb15f9c4a0a9a1f45f6a9`.
- Pre-merge backup branch: `backup/main-before-pr8-2026-11-07` at `3d68545d507da9b8d1466edda9d8b8d5a565daaa`.
- Pre-merge Vercel production rollback deployment: `dpl_6WmW9mzGsyJcYgMLFGH49nayG87q`, READY for that exact pre-merge SHA.
- Latest PR-head CI run #300 / ID `42361862489`: success. The earlier exact test log for the functional syntax-guard commit `bb1136c2867f7a9c5dfc97979ccacbc50ff48d27` showed 39/39 passing, including Inventory syntax parsing and draft lifecycle checks. The final docs-only PR head also passed the workflow.
- Vercel preview for PR head `47b1e7f9841783ab6689e5d7c107a281f6c9f9d5`: READY at https://quickshopper-knh4yusbg-moyinks-projects-5a3815db.vercel.app. Owner confirmed all preview tests passed.
- Production deployment `dpl_E3Q1dbczVXkQ9eWic7oonKPXoGas`: READY for exact merge SHA; aliases include `quickshopper.vercel.app`.
- Scope remained four files: `inventory.js`, `tests/regression-guards.test.js`, `handover.md`, `regression.md`. No schema, Supabase, product, stock, sales, auth, referral or vendor-account data mutation. No database rollback required.
- Production deployment readiness is confirmed; authenticated production smoke QA remains outstanding. Use read-only checks or an authorized test vendor/account, never a paying vendor's live inventory.
- Recovery: Vercel rollback to `dpl_6WmW9mzGsyJcYgMLFGH49nayG87q`; source control revert merge commit `e1b25695af50c6ee390eb15f9c4a0a9a1f45f6a9`.

### Next workstream per handover

Continue the urgent Supabase egress / marketplace / catalogue caching investigation (§3 of `handover.md)), beginning with read-only evidence gathering: official historical daily Usage breakdown for the >2 GB day (verify exact date/timezone and cached vs uncached service categories), plus request/response baselines for marketplace, product detail, storefront and logged-in vendor journeys. Then trace service-worker cache strategy, route refresh invalidation, realtime subscription scope, deterministic ordering/pagination and image delivery. Do not implement caching/schema changes or claim savings until the cause is measured and verified.


## 2026-11-08 — Supabase egress / marketplace investigation checkpoint

### Verified production usage evidence
- User supplied the Supabase Organization Usage screenshots for the current billing cycle (22 Oct 2026 → 22 Nov 2026).
- Cached Egress is **6.803 GB / 5 GB (136%)**, with **1.80 GB overage**.
- Normal Egress is **0.356 GB / 5 GB (7%)**.
- Cached Egress per-day chart shows a **2.984 GB spike on 1 Nov 2026**.
- The available UI does not provide a further per-service breakdown for that 1 Nov cached-egress bar.
- Therefore: cached egress is a confirmed cost/usage problem, but the exact QuickShop request/resource responsible is **not yet proven**.

### Current hypothesis and guardrail
- Marketplace/catalogue traffic is a leading hypothesis because the source audit already found repeated public catalogue/image fetch opportunities, broad product-change invalidation, online network-first behavior, and original Storage image URLs.
- Do not convert these observations into a root-cause claim until request counts/response sizes and execution paths are measured.
- Preview deployments can generate real Supabase traffic when they use the production project. Count the requests generated by preview testing rather than treating Vercel deployment creation itself as the egress cause.
- Do not delete vendor/product/image data or make production cache/schema changes as a speculative response.

### Current branch
- Investigation branch: `investigate/supabase-egress-catalogue-2026-11-07`.
- Investigation remains read-only at this checkpoint; no code, SQL, schema, storage, Supabase config, or vendor data has been changed.
- Production baseline remains untouched.
- Next step: measure marketplace/storefront request counts and response bytes, especially Storage image delivery and repeated catalogue loads; then trace the exact reload/invalidation path before proposing a fix.

### Supabase restriction-risk note
- The dashboard warns that the organization exceeded quota in the previous billing period and may be restricted from **14 Nov 2026** if it remains over quota.
- This is a usage/restriction warning, not evidence that QuickShop will permanently terminate on 14 Nov. Keep the app protected by reducing future usage and monitor the organization's actual status. Do not promise that waiting until 22 Nov is the only recovery path; if Supabase applies a restriction, the team should follow the current Supabase account guidance or upgrade if necessary.


## 2026-11-08 — Supabase egress tracing evidence

### Repository and scope
- Investigation branch `investigate/supabase-egress-catalogue-2026-11-07` was re-fetched and compared with `main` before this tracing pass.
- Pre-update comparison: 5 commits ahead / 0 behind; only `handover.md` and `regression.md` differed from `main`. Re-fetch the current comparison after this documentation update. No runtime code or Supabase state was changed.

### Proven source invariants to guard during any future optimization
- Marketplace first-page product cards render original `image_url` values directly because `_IMG_TRANSFORM = false`; product-card images do not set `loading="lazy"`.
- Marketplace product-card `touchstart` prefetches matching vendor offers from `qs_market_offers_v2`; the promise is reused for detail opening only while the in-memory prefetch cache survives. A marketplace freshness invalidation clears that cache. Direct slug navigation performs a separate `qs_market_products_v2` lookup.
- Marketplace card images set `src` immediately without native lazy loading; storefront product-card images do set lazy loading (first dual-image eager, second lazy). Browser transfer counts/bytes remain unmeasured.
- The sampled PostgREST logs (233 rows) expose only `path=/` in the available attributes, and realtime logs do not expose a reliable application-level products-change event count. They cannot supply per-RPC byte attribution or identify the client journey.
- Marketplace freshness is not a cheap freshness check: products realtime events call `scheduleMarketRefresh()`, which clears the in-memory catalogue/offer caches and routes back through the current URL, causing a fresh catalogue request when online and visible.
- `pageshow` and `visibilitychange` can invoke the same refresh path, subject to the current 5-second lifecycle throttle. Any optimization must preserve correct Back/Forward restoration while avoiding duplicate authoritative downloads.
- Marketplace category pages use explicit `range()` pagination and Load More; do not silently replace that user-controlled boundary with an all-products fetch.
- Public storefront initialization can receive the entire product list through `qs_get_store`; the fallback path also fetches the entire list. Storefront product realtime events re-fetch that full list.
- Supabase public Storage images must remain public-cache-safe and must never be replaced with URLs that leak private/authenticated vendor data.

### Read-only measurement recorded
- Supabase Storage logs for 2026-11-07 00:00Z → 2026-11-08 00:00Z: 525 successful GETs, 29,941,524 logged response-content bytes.
- Production root referer `https://quickshopper.vercel.app/`: 133 GETs, 28,309,399 bytes.
- No Storage GET with a `search.html` referer appeared in that sampled window.
- These are log observations only; they are **not** the Supabase billed Cached Egress number and must not be reported as measured savings/cost reduction.
- The largest sampled original images are hundreds of KB each, with multiple same-file 200 responses appearing twice. This supports the image-transfer hypothesis for public storefront traffic but does not establish the historical Nov 1 billing spike's sole cause.

### Release guard
No cache/schema/realtime/Storage optimization has been approved or implemented from this evidence alone. The next test must capture browser request initiators and transfer bytes for each named journey before any production-facing optimization is proposed.


## 2026-11-08 — Cached egress and storefront image-load guardrails

- The 2026-11-07 07:00Z → 2026-11-08 07:00Z Supabase gateway sample shows production public Storage image CDN HIT traffic of 2,188 requests / 275 unique URLs / 399,071,202 response-content bytes; 70 MISS requests / 15,545,377 bytes. This is log-observed response content, not a billing-meter reconciliation.
- One anonymized Storage owner-folder group contains 68 distinct image URLs and accounts for 1,980 HIT requests / 351,585,456 response-content bytes. Do not expose the folder/user ID in docs intended for broad sharing.
- Supabase documentation defines Cached Egress as CDN cache-hit egress and says Cached Egress applies only to Storage. This confirms public Storage image CDN hits are directly relevant to the billing category; gateway byte totals remain approximate observations.
- Main `catalog.js` currently renders every filtered product card from `allProducts`. For dual-image cards, the first image is assigned a URL and marked `loading='eager'`; only the second is lazy. Single-image cards are lazy. This eager-first-image behavior is a high-priority candidate to test, not an approved change.
- `qs_get_store` returns the complete storefront product list. Do not change its return shape or the store's product data contract as part of a first image-delivery optimization without a separate compatibility audit.
- `sw.js` cache-first image behavior is per-client and only helps after that browser has cached an image. Do not assume it prevents first-view egress for new visitors.
- API log sample: production `qs_get_store` POST 46 calls; `public_catalog_products` GET 12 calls; production `qs_market_products_v2` GET 2 calls. These are request counts only; response byte headers were not available for many API rows.
- Preserve: image correctness/fallbacks, product ordering, category/search filters, dual-image swipe interaction, lightbox, stock states, cart behavior, vendor product visibility, and storefront realtime stock updates.
- Any proposed fix must be narrowly scoped, tested on a preview using production-like catalogue sizes, checked for Android mobile behavior and low-bandwidth conditions, and compared with main. No main merge or production deployment without explicit user approval.


### 2026-11-08 — Existing image pipeline guard

- Product uploads already pass through `compressImage(file)`: default max width 1024 px, JPEG quality 0.7, then upload to public `user_images`.
- Storefront `safeImgSrc()` returns the original HTTPS Storage URL unchanged; no storefront thumbnail transformation is currently applied.
- The measured 68-image group is about 12.9 MB for one copy of its files but about 351.6 MB across 1,980 CDN HIT responses in the sample. Prioritize testing when/how catalogue card images are requested before changing upload compression. Protect image clarity and vendor originals.


### 2026-11-08 — Clarification: high-repeat images vs eager loading

- Read-only aggregate matching of the high-repeat image owner's Storage folder to product rows found 230 stored objects, 108 primary product-image references and 1 secondary-image reference.
- The 68 unique URLs in edge logs are only the images actually requested in the sampled window; they are not necessarily the complete catalogue. Single-image product cards are lazy-loaded, so browsing/scrolling by many separate visitors is a plausible explanation for which subset was fetched.
- Do not claim the 68-image group was caused by dual-image eager loading. That code behavior exists and should be tested independently, but the current data does not establish it as the cause of these specific 68 URLs.
- Preserve the distinction between per-visitor first-view image delivery and repeated requests across different visitors. Edge logs do not provide session IDs that let us distinguish those journeys.


## 2026-11-12 — Egress trigger audit regression coverage

### Fetch-trigger invariants
Before implementing freshness/caching changes, verify that the following remain true:
- Marketplace first load performs the expected initial product fetch and does not duplicate it through a second initialization path.
- Marketplace lifecycle resume/visibility/online events are coalesced according to the implemented freshness policy and do not create refresh storms.
- A marketplace realtime event does not cause multiple full catalogue fetches for one logical change unless explicitly justified.
- Marketplace search, category pagination, Load More, Stores lazy loading, and product-detail offer loading remain functionally separate.
- Storefront initial load uses the fast `qs_get_store` path when available and does not accidentally add duplicate fallback product fetches.
- A current-vendor product realtime event updates the storefront correctly; unrelated vendor events must not rebuild the current catalogue.
- API response-byte measurements and Storage image response-byte measurements are recorded separately; neither is treated as a billing reconciliation without supporting evidence.

### Marketplace → storefront handoff regression
- Marketplace product detail → vendor card → storefront opens the intended vendor.
- `pid` correctly opens the originating product on the initial handoff.
- Back/Keep Shopping behavior remains correct.
- WhatsApp/order handoff remains correct.
- Refreshing the vendor storefront after the handoff must stay at the vendor catalogue/current screen rather than reopening the originating product detail.
- Direct vendor links with a legitimate `pid` must retain their intended product-opening behavior.

### Baseline test protocol
Run the eight named journeys on the unchanged baseline and record request count + response bytes before any freshness change. Repeat each journey sufficiently to separate cold/first-view from warm/repeat behavior. Do not mutate paying vendors' inventory to create realtime events; use existing read-only traffic, an authorized test vendor, or controlled non-production test data where available.

## 2026-11-13 — Storefront incremental freshness regression coverage

### New guardrails
- Storefront cache is versioned and scoped by store/token input.
- Freshness metadata requests only id, updated_at, and qty.
- Changed products are fetched by bounded ID batches rather than re-fetching the complete catalogue.
- Initial bootstrap metadata seeds fingerprints without causing a second full product download.
- Realtime product changes must not call the old full fetchProducts() path.
- Realtime payloads are applied directly when available; incomplete payloads may fetch only the affected product.
- Incremental changes/deletions update the rendered catalogue and persist the new cache state.
- Existing Marketplace/Storefront handoff, cart, detail, stock, ordering, and image-loading invariants remain in the existing guard suite.

### Verification
- PR #9 remains draft; do not merge to main until preview QA passes.
- Latest CI regression run #331 / ID 43361409456 succeeded.
- Latest preview deployment is READY for commit fb404835867f24fcd5baa8d88bb4e6883ec47bf3.

## Next-batch regression coverage — product storefront eligibility

Add explicit regression coverage for the risk that vendor-facing stock/cost fields being visually hidden or easy to forget can make a valid product disappear from the public storefront.

The future guard should verify:
- A product with all required storefront fields is visible.
- A product missing/invalid storefront-driving fields is classified predictably.
- The vendor can see the reason/status when a product is not storefront-ready.
- Zero stock is distinguished from missing stock and from an unpublished/invalid product.
- Price/cost visibility requirements are verified against the actual current storefront eligibility predicate before changing UI.
- Fixes must not reintroduce full catalogue refetches or bypass server-authoritative stock validation.


## Vendor sync traffic investigation — 2026-11-13

Findings: Supabase edge logs showed repeated get_my_products pulls and qs_upsert_products_and_listings_v2 calls within the same short activity windows. Code tracing identified two independent causes: IndexedDB queue writes scheduled an immediate sync on every transaction completion, while indexeddb_sync.js also scheduled syncs from online, auth, pageshow, and visibilitychange. The isSyncing flag only prevents overlap; it does not coalesce a trigger that arrives immediately after a prior sync finishes. syncCloudData() also has multiple callers, and its existing 5-minute freshness guard existed only in the visibility handler, so other automatic callers could still start a full vendor pull.

Safe fix implemented on branch investigate/supabase-egress-catalogue-2026-11-07: queue/lifecycle triggers now share a 750 ms debounce scheduler, coalescing rapid IndexedDB writes and lifecycle events without changing the queued payload or RPC batching. Automatic syncCloudData() pulls now have a 15-second cooldown; explicit user-driven refresh, manual sync, and initial authenticated reconciliation remain forced. No product fields, save semantics, RPC/database functions, IndexedDB data model, or vendor behavior were changed.

Regression guard added to verify the scheduler/cooldown and preserve forced manual sync. Next QA: exercise rapid product save/restock/delete, app switch/resume, reconnect, and manual refresh; compare edge-log request counts before/after. Pay particular attention to whether one logical product action produces one qs_upsert_products_and_listings_v2 call and whether automatic lifecycle events stop producing duplicate get_my_products calls within 15 seconds.


## 2026-11-17 — Marketplace image-loading optimization guard

The marketplace product grid now uses native lazy loading and asynchronous image decoding for product-card images.

### Protected behavior
- Product-card image URLs remain unchanged.
- Existing shimmer/loading state remains intact.
- Existing `onload` cleanup remains intact.
- Existing error fallback to the original public Storage URL remains intact.
- Existing final placeholder behavior remains intact.
- Card dimensions, `object-fit: cover`, and visual styling remain unchanged.
- No vendor-uploaded originals, image compression settings, Supabase Storage configuration, or database schema were changed.

### Why this is intentionally narrow
Lazy loading can reduce unnecessary first-view image requests when users do not scroll far enough to expose every card. It is therefore a safer first image-egress experiment than changing JPEG quality or resizing uploaded originals.

### Next image experiment
Do not assume quality `0.5` is better than `0.7`. Compare representative images at controlled display dimensions and several quality levels, recording actual browser transfer bytes and visual acceptability. Prefer purpose-sized display variants while retaining originals if a measurable reduction is justified.



## 2026-11-22 — Marketplace live-trigger regression evidence

- Controlled live Supabase correlation confirmed the marketplace request volume during the test window without establishing Realtime as the trigger.
- Protect the distinction between **request correlation** and **trigger attribution**: 9 marketplace-product GETs and 66 marketplace-offer GETs in the 08:53–08:59 window are real gateway requests, but current Supabase Realtime logs do not identify a matching products-change delivery to the browser.
- Storage response volume for the same window was 92 public-object GETs / 19,140,654 logged response bytes. Keep API and Storage byte measurements separate.
- `qs_upsert_products_and_listings_v2` 400/P0001 errors occurred during the preceding vendor edit attempts and are a separate regression/investigation item.
- Do not weaken or remove marketplace freshness solely to reduce these request counts. First obtain browser initiator/resource timing for a controlled repeat so any optimization targets the actual trigger.



## 2026-11-25 — Next-release marketplace/auth/navigation guards

### Marketplace freshness
- Persisted first-page marketplace snapshot must exist and be scoped/versioned.
- Valid snapshot must be considered before the full `qs_market_products_v2` first-page query.
- Freshness probe must use only lightweight offer metadata (`offer_updated_at` + exact count).
- Changed canonical IDs must be fetched from `qs_market_products_v2` in bounded batches.
- Offer-count decrease must not silently leave stale/deleted cards; conservative authoritative fallback is required.
- Marketplace cache failure must not erase a usable offline snapshot.
- Existing product-detail freshness guard remains: a products-table event must not re-route an already-open product detail.

### Vendor navigation / auth
- Vendor history writes must merge with the existing history state rather than replacing `qsScreen` with a bare `qsView`.
- Settings/activation/payment-related Back must remain inside the vendor app until the vendor-app history boundary is intentionally reached.
- Sign-out destination marker must be written before local Supabase `signOut()` because `SIGNED_OUT` fires immediately for local scope.
- Sign-out must end on a visible authenticated-out surface and must not resurrect the vendor app after refresh.
- Do not mark either regression as verified solely from source inspection; preview behavioral testing is required.

### Release gate
- PR #12 is draft/unmerged.
- Production remains untouched.
- Required manual smoke paths for the next release: sign out → visible auth/landing → refresh; vendor Settings/activation Back → vendor Home; marketplace refresh unchanged → no full first-page payload; change one product/offer → only affected reconciliation; storefront refresh unchanged → cached catalogue + metadata check; offline revisit → cached state remains usable.


## 2026-11-26 — CI guard correction + SW/image-cache review

### CI
- Run #400 / ID 45514141536 failed before executing any regression test because `tests/regression-guards.test.js` contained three malformed regular-expression literals in the vendor-history guard.
- The malformed pattern `/history.replaceState({ qsView: restoredView }/` caused Node 20 to throw `SyntaxError: Invalid regular expression: Unterminated group` at line 750. This was a guard syntax failure, not evidence that the vendor-history code regressed.
- Corrected the three negative assertions to literal `String.includes()` checks, preserving the intended invariant that bare history-state writes must not reappear.
- Corrected head: `2d8d9467aa247b1b60cfa7f7ed45f11f16fb1bd7`.

### Service worker / offline images
- Current `sw.js` is identical on `main` and the next-release branch at the reviewed head; no SW regression was introduced by PR #12.
- Supabase Storage URLs are deliberately exempted from the generic Supabase network-only rule and enter the image cache-first handler. The image handler uses `qs-images-v4.0`.
- Production image uploads currently end in `.jpg`, so the handler's extension matcher covers QuickShop's current upload path.
- Marketplace cards use native lazy loading. Consequently, only images actually requested by the browser have been opportunistically cached. A persisted product snapshot can therefore be available offline while some offscreen product images are not cached.
- Do not change the SW to pre-download all marketplace images merely to make offline browsing visually complete; that would create avoidable Storage transfer and undermine the egress work. If a stronger offline-image guarantee is required, it should be designed as an explicit bounded asset-prefetch policy and measured separately.
- A dedicated SW regression guard should be considered before the release only if the repository test harness is extended to inspect `sw.js`; no runtime SW change is justified by the current evidence.

### Release evidence
- Exact-head Vercel deployment: READY, deployment ID `dpl_9KCaTWzPqxVfvKS7AjLXvyFnXQYQ`.
- Exact-head GitHub Actions result is still outstanding because no new workflow run is currently exposed for the connector-created commit.
- PR #12 remains draft/unmerged. Production remains untouched.


## 2026-11-26 — Regression suite follow-up: CSP + brittle guard corrections

- Run #405 / ID 45792464601 executed successfully through the test runner and reported **42 passing / 5 failing**.
- Four failures were test-implementation defects: literal source snippets containing regex metacharacters were asserted with regexes that did not escape them. These were corrected to literal `String.includes()` checks.
- The fifth failure was a real CSP invariant failure: the SHA-256 digest of the marketplace router inline script was absent from the page CSP. The page had stale hashes after the marketplace router changed. The CSP was corrected with the hashes computed from the current checked-in inline scripts; the test remains an exact digest check.
- No weakening of the CSP test was made.
- No `sw.js` change was made; its behavior remains identical to `main` and still uses the existing cache-first image path for eligible public Storage images.
- Latest branch head: `0c2ab8a8306423bb7f5bc0092d064ce3e6ed46cd`. PR #12 remains draft/unmerged and production is untouched.
- CI has not yet produced a new run for this latest head; do not treat the branch as CI-green until the workflow reports success.


## 2026-11-28 — PR #12 exact-head release and image-delivery regression gates

### Verified release candidate
- Canonical repository: `moyinksv-ai/QuickShop`.
- PR #12: https://github.com/moyinksv-ai/QuickShop/pull/12 — OPEN, DRAFT, UNMERGED.
- Branch: `next-release-freshness-regressions-2026-11-25`.
- Exact runtime/test head under review before this docs-only update: `52379bf6fc16696b2ff9110f70d649f9290216e9`; base main: `10de99a4fba6644f4fa3d0256b33aacf0170d091`.
- Compare: 31 ahead / 0 behind main; five changed files before the docs update.
- Exact-head Regression guards runs #416 (push, ID `46026801215`) and #417 (pull_request, ID `46026811859`) both completed successfully.
- Exact-head Vercel deployment `dpl_Da3smtgFMLVSHZaLDZoDSKphi4bt` is READY. Preview alias: https://quickshopper-git-next-release-69fe11-moyinks-projects-5a3815db.vercel.app
- Automated green + READY is not manual acceptance. Do not mark any browser-level regression fixed/verified until the smoke test is actually performed.

### Marketplace freshness assertions
- Warm revisit with unchanged data renders the persisted first-page snapshot and uses the lightweight exact-count/latest-`offer_updated_at` probe; it must not download the full first-page product payload.
- Changed offers map to canonical IDs and fetch only affected cards in bounded batches.
- Offer-count decrease triggers conservative authoritative fallback; no stale/deleted item may silently remain.
- If the probe fails/offline, a valid persisted snapshot remains usable.
- Product detail must not be torn down by a marketplace products event; returning to listing must reconcile freshness.
- Search, category pagination, Stores lazy loading, Load More, product-detail offers and sort/order behavior remain distinct and correct.
- Test same-count updates, multiple changed IDs, deletion/out-of-stock, repeated refresh, lifecycle resume, realtime event and cooldown boundaries. Assert requests/bytes and UI state, not only source snippets.

### Storefront freshness assertions
- Warm unchanged revisit uses the scoped cache plus lightweight `products(id, updated_at, qty)` metadata query, not a full catalogue download.
- Changed/new products are fetched by bounded IDs; removed/out-of-stock products are reconciled; incomplete realtime payloads may fetch only the affected product.
- Existing IndexedDB/offline vendor sync queue, pending writes, forced manual sync and server-authoritative stock validation remain intact.
- Realtime updates remain vendor-scoped and do not rebuild the full catalogue.
- Marketplace handoff, direct vendor links, product detail, cart, WhatsApp checkout, Back/Keep Shopping, ordering and image gestures remain correct.

### Navigation/auth release gates
- History state writes merge vendor view state with existing landing/auth state; no bare `{ qsView: ... }` replacement may return.
- Vendor payment/activation/settings Back stays inside the vendor app until the intended history boundary.
- Sign-out destination marker is written before local Supabase signOut emits `SIGNED_OUT`.
- Sign-out shows a visible signed-out/auth surface, not a blank page.
- Refresh after sign-out remains signed out and does not resurrect the vendor app.
- Browser Back/Forward, refresh, cold load and PWA resume are tested separately.

### Offline/image-cache invariants
- Do not change `sw.js` without a separately evidenced defect and explicit scoped review.
- Existing `qs-images-v4.0` behavior is opportunistic: only images the browser has actually requested can be present in its cache. Product snapshot persistence does not imply every lazy/offscreen image is cached.
- No eager full-marketplace image download. That would undermine egress reduction.
- Offline product metadata/catalogue availability and offline image availability are separate assertions; report them separately.
- Preserve original public Storage URL fallback and current image error/placeholder behavior.

### Image resizing/display consistency — next measured workstream
- Current marketplace transform flag is false and current card/detail paths serve original Storage objects; storefront also uses original public URLs. Lazy loading is not image resizing.
- Keep canonical uploaded originals immutable. Any display variant must be a derivative with safe fallback to the original.
- Derive target pixel dimensions from measured CSS slot dimensions × devicePixelRatio; test representative devices and image aspect ratios. A 50% reduction in both width and height means 25% of the source pixel count, but encoded bytes are content/format dependent and must be measured.
- Test card/detail/lightbox variants independently; ensure a large/lightbox view does not accidentally receive a tiny card thumbnail.
- Preserve aspect ratio/crop consistency, object-fit behavior, visual hierarchy, card grid alignment, image clarity, shimmer, decoding, error fallback, secondary-image swipe, lightbox, accessibility, cache versioning and lazy loading.
- Compare actual transfer bytes (cold and warm CDN/browser cache) and perceptual quality at multiple controlled dimensions/formats/quality levels. Do not select quality 0.5 or alter global upload compression based on intuition.
- Do not enable Supabase transform endpoints until plan support, transformation cost, URL semantics, cache behavior and net egress impact are verified.
- Add source/runtime regression tests for variant selection, responsive sizing, original fallback, no accidental eager loading, no destructive original replacement, and consistent marketplace/storefront presentation.

### Manual preview acceptance matrix (must be recorded before merge)
1. Marketplace cold load and warm unchanged revisit; inspect full page query vs metadata probe.
2. Marketplace one-product change, multiple changed IDs, same-count edit, deletion/stock zero, and detail-open realtime.
3. Search/category/Stores/Load More/pagination/order.
4. Storefront cold/warm revisit, one product change, add/remove/out-of-stock and vendor-scoped realtime.
5. Marketplace → product detail → vendor storefront → Back/Keep Shopping → WhatsApp; refresh must not reopen stale originating product.
6. Vendor Settings/payment wall → system Back; remains in vendor app.
7. Explicit sign-out → visible auth/landing → refresh; stays signed out, no blank screen or app resurrection.
8. Offline revisit for both marketplace and storefront; distinguish cached product data from unrequested images.
9. Android browser/PWA, low bandwidth, reconnect and lifecycle resume.
10. Record request initiators, request count, HTTP status, transferred/decoded bytes, image bytes, cache state and UI correctness. Compare preview and main under equivalent test conditions.
- Use only a dedicated authorized test vendor/test products for mutations. Do not edit paying vendors' live inventory.

### Merge gate
PR #12 remains draft and unmerged until manual preview QA is completed and reviewed. CI success and deployment READY do not establish functional correctness or measured egress savings. No production/main changes without the user's explicit approval.


---

## 2026-11-28 — regression cases added for PR #12

### Authenticated navigation and sign-out

- While `body.mode-app` is active, `qs-init.js` must not interpret vendor history entries as landing/auth transitions or stop the vendor popstate listener.
- Vendor history restoration must accept Home and every valid tab, and must not push a new history entry while restoring a popped state.
- At the authenticated app history boundary, Back must ask whether to sign out. Cancel must restore the exact current vendor view without duplicate history entries.
- The Settings Sign Out button and Back-boundary sign-out must use the same guarded flow.
- `qs_show_auth_after_signout` must survive the immediate Supabase `SIGNED_OUT` callback and be consumed only by the subsequent initial-load auth check. After reload, auth/login must be visible; a public landing transition must not override it.

### Marketplace → storefront handoff

- A marketplace-origin `pid` opens the selected product on the first storefront visit.
- The handoff `pid` is removed from the URL after capture, while `store`, `from=market`, and `market_product` remain.
- Refreshing the storefront must show the vendor product grid, not replay the selected product detail.
- Direct vendor `?pid=` deep links remain persistent and continue to open the requested product.
- Returning to marketplace must still route to the originating canonical product slug.

### Offline queue ownership and sync truthfulness

- New IndexedDB actions carry the creating vendor's `userId`.
- A sync for vendor A processes only vendor A's queue actions; vendor B's actions remain queued for B.
- Legacy unowned non-destructive actions are claimed only when their entity is present in the active vendor's local snapshot. Legacy deletes are claimed only after a user-scoped RLS query confirms ownership. Ambiguous legacy actions remain queued and are surfaced as incomplete, never silently dropped or sent to another vendor.
- The database error `Product id belongs to another vendor` remains enforced; no client change weakens the SQL ownership guard.
- Concurrent sync callers await the same in-flight result. An in-flight/duplicate call cannot return a false success.
- Manual Sync Now performs one push+pull pass over the pending queue only; it must not re-enqueue the full catalog or push twice. The UI distinguishes push failure, pull failure, and unassigned legacy actions; it must not say Sync complete when any required work failed.

### Product image upload/edit

- A failed replacement upload must not clear an existing product image from the edit form.
- Image picker inputs can select the same image again, including the second image slot.
- File read, browser decode, canvas compression, and Storage upload failures produce distinguishable messages.
- A Storage upload success followed by product RPC failure must be reported as a product-sync failure, not mislabeled as an image binary upload failure.
- Verify on Android preview with JPG/PNG/WebP and inspect Storage request logs. Absence of a Storage POST indicates failure before the Storage request and must be diagnosed client-side.

### Release gate

- All above source guards and existing marketplace/storefront freshness, offline sync, product-detail freshness, and image fallback guards must pass CI.
- Android preview retest is mandatory. No merge or production deployment until the user explicitly approves after retest.


### Additional sync/image regression guards (2026-11-28)

- An edit queued while a push is running must trigger a follow-up pass after the active batch settles; it must not remain stranded behind a coalesced promise.
- Concurrent cloud-sync callers for the same vendor await the same result. A different vendor cannot receive another account's result.
- Offline/not-ready sync must return an incomplete result, never a success-shaped skip.
- Manual Sync Now sends pending actions only; it must not enqueue every local product or force a full-catalog write when no product changed.
- Android file-picker MIME metadata may be generic even for valid image bytes; do not reject solely by MIME. Decode the bytes and return a clear unsupported-format/read/compression/storage error.
- Legacy delete actions are claimed only after an explicit `user_id = currentUser.id` query confirms the row belongs to the current vendor.


### Verification snapshot — 2026-11-28

The regression suite passed **51/51** on runtime commit `07d8c6f6eab6ea4f6391b9f414685b68bc3b15b6`. The exact commit's Vercel preview reached `READY` and returned HTTP 200. Authenticated Android tests remain an explicit release gate; source tests and public page reachability do not replace them.


### Final sync consistency regression cases (2026-11-28)

- After the cloud pull/reconciliation, re-read the active vendor's pending queue. If any actions arrived during the pull, flush them before reporting completion.
- Login recovery may bulk-queue local products only after a successful pull confirms zero cloud products and the initial pending push did not fail. A normal login with a non-empty cloud catalog must not requeue the whole local catalog.


### Storefront atomic stock freshness and Android UI follow-up (2026-11-28)

- A cached storefront must perform a compact metadata probe on every full page entry; a 15-second recent-probe TTL must not suppress a stock freshness check on explicit refresh.
- The metadata probe reads only id, updated_at, and qty. If no fingerprints changed, keep the cached product payload. If one product changed, fetch only that product by ID. Do not re-fetch the full catalogue for a single edit.
- After qs_upsert_products_and_listings_v2 returns success, patch same-origin storefront cache entries whose storeId matches the authenticated vendor. Replace only the matching product and metadata; remove the product from the sellable cache when qty reaches zero. Do not patch any cache on RPC error.
- Product/listing RPC remains server-authoritative. Never optimistically update a public storefront cache before server confirmation. Preserve checkout stock validation.
- Android image preparation should prefer Blob URLs and revoke them after decode; FileReader is only a compatibility fallback. Keep image size/format validation and existing-image preservation.
- Auth Home must navigate through the canonical landing transition directly, without depending on history.back() after sign-out.
- Closed product-detail overlay must be visibility-hidden and non-interactive so its heading cannot bleed into the storefront grid during scroll. Detail title and auth Home button should remain high-contrast and accessible.
- Release gate: verify vendor edit, successful RPC, same-device cache patch, storefront refresh shows new stock without a full catalogue fetch; test zero-stock removal and another vendor cache isolation. Run CI and retest on Android preview before merge.


### Verification — atomic stock freshness and UI follow-up (2026-11-28)

- Regression guards: **56/56 passed**, run #508, runtime commit bbfbcbbc2adf57fee8902db03b0c8f8c8ff0bfe3.
- Exact-commit Vercel preview: deployment dpl_8ViN9d74v65LxAum4UAktKjEvKpa, state READY.
- Android acceptance tests remain required: immediate stock update on storefront revisit, zero-stock removal, no full catalogue refetch for one changed product, image selection, auth Home, and no closed-detail overlay bleed.
- This is not a production release approval. PR #12 remains draft/open/unmerged.


### Marketplace deletion, request-volume and storefront permission guards (2026-11-28)

- When active-offer count falls, the delta view cannot expose the removed row because `qs_market_offers_v2` filters `qty > 0`. The client must fetch the authoritative visible first page from `qs_market_products_v2` and replace the persisted snapshot; returning null and retaining stale cards is forbidden.
- Persist `probedAt` in `qs_market_snapshot_v1:home`; a 15-second freshness TTL that is not serialized does not throttle re-reads from localStorage.
- Coalesce overlapping `reconcileMarketSnapshot` calls. Initial non-persisted `pageshow` must not trigger a second first-page request immediately after `routeFromURL()`.
- Do not prefetch vendor offers on card `touchstart`: touchstart fires for scroll gestures. Fetch vendor-offer rows only after an actual card click. Keep the detail query projection to fields used by vendor cards: product_id, vendor_id, storefront_name, storefront_tagline, storefront_avatar_url, price.
- Storefront freshness must not query the base `products` table as anon. Existing `public_catalog_products` is anon-readable but omits `updated_at`; add that safe timestamp to the view in a reviewed Supabase migration, then query the view for both metadata and changed product rows. Never solve this by granting anon SELECT on `products`.
- Release blocker: four preview `GET /products` metadata requests returned 401 during 15:23–15:34 UTC on 2026-11-28. Do not merge until the view migration and client query are verified.
- Request sample in that preview window: 5 `qs_market_products_v2` GETs (including two duplicate first-page and two duplicate changed-ID reads), 17 watermark GETs, 10 delta GETs, and 104 canonical offer GETs for 53 distinct canonical IDs. This is a short test window, not a general production traffic baseline.
- Sync signal: 3 product/listing upsert RPC calls returned 204 in the same window. Earlier 400/P0001 cross-vendor ownership errors remain in the broader day log and should continue to be monitored.


### Verification after marketplace deletion/request fixes (2026-11-28)

- Latest app-code commit tested: `4ed6ac21df2151ff803681ff8c14aac8b38b3ca7` (subsequent commits only update release notes).
- Regression guard run #530: **59/59 passed**.
- Exact-app-commit preview deployment: `dpl_EobHUowprYQihQKSJc7XCjiHdeZR`, READY.
- PR #12 is still draft/open. Storefront metadata query 401 is a merge blocker pending a safe public-view migration; do not grant anon SELECT on base products.



### Public storefront view access and incremental freshness (2026-11-28)

- Anonymous storefront freshness metadata must come from `public_catalog_products`, selecting only `id, updated_at, qty`.
- Changed storefront product rows must also come from `public_catalog_products`, filtered by the matching `user_id` and fetched in complete sequential ID batches of at most 100. Never truncate reconciliation after the first 100 IDs. Do not query the protected `products` table from the public storefront.
- Preserve `updated_at` in mapped changed-row cache entries so Realtime updates do not create a false stale fingerprint and trigger a redundant fetch on the next revisit.
- The changed-row projection must contain only columns exposed by the public view; `created_at` is not part of that view.
- If the public view request fails, surface/retain the failure state; do not silently fall back to a base-table request that anonymous users are intentionally not permitted to make.
- The database permission invariant is: anon can SELECT `products.updated_at` at column scope; anon does not have table-wide SELECT on `products`; `public_catalog_products` exposes `updated_at` and retains `security_invoker=true`.
- No full catalogue refetch for one changed product. Keep the bootstrap metadata seed, local removal of products absent from the active public view, bounded changed-row fetch, and persisted cache behavior.
- Release verification must include a no-change revisit (metadata probe only), one-product update (one changed-row fetch), zero-stock removal, another vendor's storefront isolation, and no anonymous `/rest/v1/products` requests. Confirm IndexedDB/offline vendor sync and atomic cache patch behavior remain unchanged.
- The live SQL was applied by the user in Supabase Dashboard. A version-controlled migration file and migration-history reconciliation remain outstanding until CLI workflow is available; do not manually fabricate migration history.


---

## 2026-11-28: first-rollout-safe PWA update rollout

- The installing worker must validate the root app document and `search.html`, discover same-origin script/stylesheet URLs, and include all dynamic scripts loaded by `qs-init.js`.
- Every required same-origin document and asset must fetch successfully with revalidation before the worker writes to the existing app-shell cache or calls `skipWaiting()`.
- If any required fetch fails (including offline installation), the existing app-shell cache must remain untouched and the old worker must remain active. Image and marketplace caches remain intact.
- The first update must work when the currently open page is running the old production `qs-init.js`, which has no new update-message listener. The new worker cannot depend on that page sending a message.
- A worker takeover must never force-reload a page. Existing first-rollout pages may not display an Update banner; they use the refreshed shell on their next normal navigation/reload. Subsequent updates may show Update/Later from the new bootstrap.
- Automated regression coverage must simulate both complete install preflight and an asset failure, proving no cache writes and no activation on failure.
- Android preview QA remains mandatory: update an already-installed PWA from the previous worker; test first install; simulate offline/failed asset refresh; confirm old cache and offline images/marketplace remain available; verify no forced reload while Add Product/product edit/modal/focused form is active; confirm subsequent update banner and user-controlled reload; verify online/offline sync and vendor A/B isolation.
- Cache writes are delayed until all network requests succeed. If a write fails, the worker attempts to restore prior responses or delete newly introduced keys before rejecting installation. Cache API writes are not a transactional multi-entry commit, and rollback can itself fail under severe storage/quota errors; browser quota/write-failure behaviour remains a residual risk to test.
- No production release until exact-head CI, preview deployment, and Android lifecycle QA pass.



## PR #15 — 2026-11-30 concurrency/offline-image release gate

- Exact tested head before this documentation-only commit: `610dd34febdcabbc522565c0447b77d9b938310a`.
- CI run #676: **72/72 regression guards passed**.
- Preview for exact code head: READY.
- No production merge/deploy.

### Required concurrency cases

- Same account, two phones edit the same existing product from the same server version: first successful write applies; stale second write becomes a conflict and is not silently retried.
- Same account, phone A online and phone B offline edit the same product: offline edit remains local until reconnect; it must conflict if A changed the server version first.
- Two simultaneous restocks must add both deltas exactly once.
- Two simultaneous sales must serialize against current stock; insufficient stock must fail server-side rather than producing negative inventory.
- Sale retry after a lost response must not create a second sale or second stock decrement.
- Sale undo retry after a lost response must not restore stock twice.
- Legacy sale/reversal queue actions must be upgraded to one persisted UUID request ID before the v3 RPC.
- Legacy unassigned queue rows must never be assigned solely from the currently logged-in account.

### Required image cases

- New product + image while fully offline: image Blob and product mutation both survive reload/app switch and sync later.
- New product + image while `navigator.onLine === true` but Storage upload fails: Blob is retained and product mutation remains pending.
- Existing product image replacement fails: old image remains visible; replacement is retained locally for retry.
- Upload succeeds but product RPC fails: local Blob remains; retry must use the same Storage path safely.
- Upload succeeds and product RPC succeeds: only then may the local pending Blob be cleared.
- Two image slots must retain their correct product/slot mapping.
- Same image can be selected again after a failed attempt.

### Known residual concurrency gaps

- `qs_delete_products_v2` is still an unconditional product-ID delete. A stale offline delete can therefore remove a newer cross-device edit. Treat this as a separate release decision, not as fixed by PR #15.
- Notes use ID-based upsert without a version guard; simultaneous note edits remain last-write-wins.


## 2026-11-30 PR #15 follow-on acceptance matrix

Run this against the exact current PR #15 Vercel preview, with two devices signed into the same vendor account. Do not use production.

### Two-device product concurrency

1. Open the same product on Android A and Android B; verify both start from the same server version.
2. Edit and save on A; wait for sync to complete.
3. Save B's stale edit. Expected: B receives a conflict; A's server version is not overwritten; B's local edit is preserved and not retried indefinitely.
4. Repeat with B offline during A's edit, then reconnect B.
5. Edit a product on A while B deletes its stale copy. Expected: B's delete conflicts and the newer server product remains.
6. Delete an unchanged product. Expected: product, vendor listing and associated sales history disappear together; no orphaned `removeSale` action remains.

### Atomic stock and sale operations

1. Start with known stock. On A and B, apply distinct restock deltas concurrently. Expected final quantity equals initial + both deltas exactly once.
2. Record concurrent sales near the available-stock limit. Expected: server rejects any sale that would make stock negative; sale insert and stock decrement either both commit or neither commits.
3. Reverse the same sale on both devices. Expected: one stock restoration only; the second caller is treated as already reversed.
4. Retry after interrupting the response. Expected: the same persisted request ID is reused; no duplicate stock delta.
5. Verify an unrelated stock request ID cannot be reused as a sale-reversal ID.

### Notes concurrency

1. Edit the same note independently on both devices from the same server version.
2. Sync one, then sync the stale edit. Expected: server note is not overwritten; local stale version is quarantined with a conflict indicator.
3. Delete a note on one device while editing it on the other. Expected: stale delete conflicts and the latest server note is restored.
4. Verify a cloud pull does not replace a note with a pending local mutation.

### Android offline image and draft tests

1. Turn on airplane mode. Add a product and choose an image from Gallery/Files.
2. Confirm the preview appears, enter product details, then reload the PWA.
3. Resume the saved draft. Expected: image preview is rebuilt from IndexedDB and remains attached.
4. Save the product while still offline. Expected: product and image references remain queued; image Blob remains in IndexedDB.
5. Reconnect. Expected: image uploads first, product RPC applies, then and only then the Blob is cleared.
6. Repeat with two images, with the second slot only, and with a replacement image during an edit.
7. Repeat by briefly disabling network access while the browser still reports online. Expected: no image loss; durable local fallback.
8. Edit the same product several times offline with different images. Expected: only the newest image set is uploaded; superseded local Blobs are cleared only after the product write succeeds.
9. Background and resume the PWA during upload. Expected: queued Blob survives and sync retries on foreground/reconnect.

### iPhone Safari / PWA tests

Run the same offline-image and draft cases on a real iPhone, not only desktop responsive mode:

1. Choose a large photo from Photos (including a camera-original JPEG/HEIC if available). Expected: source up to 20 MB is accepted, optimized JPEG is at most 5 MB, preview is correct.
2. Choose from Files and from Camera where available. Confirm selection works without relying on drag/drop.
3. Go offline before selecting the image. Confirm the Blob persists in IndexedDB and preview restores after a reload.
4. Save as a draft, close/reopen the standalone PWA, resume, and confirm the image remains attached.
5. Background the PWA while offline, resume online, and confirm the queued image syncs.
6. Verify the image is not cleared from IndexedDB until the product RPC confirms success.
7. Repeat on a normal Safari tab as well as installed PWA if both are supported in the user's iOS version.

### What automated CI does and does not prove

The regression suite now includes source guards for compare-and-delete, notes CAS, sale reversal idempotency, local image Blob restoration, draft compatibility, iOS large-source image sizing, and JavaScript syntax parsing. It does not emulate Safari's real IndexedDB quota/eviction behavior, camera/photo provider behavior, iOS PWA suspension, or two physical devices. Those are manual release gates and must be recorded separately.


## 2026-12-01 sync rollback follow-up

### Confirmed client-side defect
- `doAddStock()` was generating its stock mutation `requestId` with the legacy `uid()` helper, which is a shortened non-UUID product ID format.
- `qsdb.syncPendingToSupabase()` requires stock mutation request IDs to be RFC-4122 UUIDs, so a restock could update the UI optimistically, then fail at the sync boundary and remain unsynced.
- Sale/undo stock mutations had the same unsafe request-ID construction pattern and are now switched to the durable UUID helper.
- Cloud product reconciliation could also replace a just-confirmed local server mutation with an older cloud row if the pull read lagged behind the successful RPC. Product pulls now compare the persisted `serverUpdatedAt` returned by the write RPC against the cloud row's `updated_at` and refuse an older cloud version.

### Required acceptance
1. Restock online: optimistic quantity must survive sync and remain after manual Sync Now.
2. Restock offline: queue must retain the UUID mutation; reconnect must apply exactly once.
3. Sale online: sale and stock decrement must survive the immediate post-sync pull.
4. Undo sale/restock: reversal delta must apply once and survive the immediate post-sync pull.
5. Product edit: edited fields and quantity must survive the immediate post-sync pull.
6. Product edit/restock/sale followed by manual pull-to-refresh must not roll the confirmed server version backward.
7. If a stale cloud response is observed, local confirmed state must remain until a cloud row with an equal/newer `updated_at` arrives.


---

## 2026-12-01 — Additional sync reconciliation regression guards

### Sales reconciliation
- A recent local sale with a durable pending `addSale` queue action must remain in local state during a cloud pull, even when it is not yet present in the cloud response.
- If a previous cloud pull already removed the local sale row, the pending queue item must restore it into the merged local sales list.
- A sale with a pending `removeSale` action must not be reintroduced from cloud results while its reversal is awaiting server confirmation.
- Historical local sales outside the 90-day cloud fetch window must remain preserved.
- A pending add and remove for the same sale resolve in favor of the pending removal.

### Stock request IDs
- The stock sync loop must execute `ensureActionRequestId(act)` and persist the generated UUID before calling `qs_apply_stock_delta_v3`.
- The regression test must verify the declaration is a standalone executable line, not merely that its text occurs somewhere in the source/comment.

### Manual release checks
- Use one controlled test product and avoid repeating a sale when its outcome is ambiguous.
- Verify sale, undo-sale, edit, restock, and stock-adjustment flows through server acknowledgement and reload.
- Confirm no pending action is cleared on RPC failure.
- Confirm local state does not get overwritten by a cloud pull while a mutation is still queued.
- Do not merge or change production until all checks pass and the user explicitly approves.


### Queue-write / cloud-reconciliation ordering
- `addPendingChange` must register an in-flight queue write synchronously before awaiting IndexedDB open.
- Before a push or cloud merge snapshots pending actions, it must wait for all queue writes already in flight, read the queue, and retry if a new write began during that read.
- This protects mutations whose UI state changed immediately before the IndexedDB transaction was created.
- Regression test simulates a queue write completing during the first snapshot read and verifies that reconciliation retries and sees the committed action.


### PWA release delivery
- Every app-shell code release must change the service-worker script/cache namespace. For this follow-up, the expected next namespace is `qs-v2.1.12`.
- Regression tests must assert the exact cache namespace and the update registration path so a source-only change cannot ship without triggering installed-client update detection.


### Product add/edit handler scope
- Any value produced in the add/edit conditional branches and read by the shared queue-building block must be declared in the enclosing async handler scope.
- Guard specifically that `expectedUpdatedAt` and `_queuedLocalImageRefs` are outer-scope `let` bindings, not branch-local `const` declarations.
- This prevents `ReferenceError` before the durable `addPendingChange` call.


## 2026-12-02 — offline mutation UX / authoritative sync release gates

### Automated invariants

- A transient sync failure (offline, network/fetch failure, timeout, HTTP 408/425/429/5xx) must leave the durable mutation queued and report a retryable outcome.
- A deterministic server rejection must not be described as a network failure merely because the mutation remains pending.
- A product that was successfully accepted by the server must retain the server-returned version/timestamp locally; a later older cloud pull must not roll it back.
- A pending sale/reversal must continue to protect its affected product from stale cloud stock reconciliation until the mutation is acknowledged.
- A new offline product must remain visible locally; queue persistence is the durability boundary. If the queue write itself fails, the UI must report that the change is not safely queued.
- Successful server acknowledgement, not local optimism, is the point at which the server version becomes authoritative.
- A lost response remains ambiguous: retry must use the same durable request ID/idempotent server path rather than creating a new mutation.

### Manual acceptance matrix

1. Put the device offline.
2. Add a new product and save it.
   - Expected: product remains visible immediately.
   - Expected: user receives a non-alarming saved-on-device/offline message if sync is attempted.
   - Expected: closing/reloading does not lose the durable queued mutation.
3. Restore connectivity.
   - Expected: queued product syncs once.
   - Expected: successful server acknowledgement becomes authoritative.
   - Expected: a subsequent pull cannot replace it with an older cloud row.
4. With network available but a simulated transient failure (timeout/5xx), save a product edit/restock.
   - Expected: local mutation remains visible and queued.
   - Expected: friendly retry-later message; no false “synced” success.
5. Trigger a deterministic rejection such as a stale product version or insufficient stock.
   - Expected: do not present it as a network outage.
   - Expected: existing conflict/business-rejection handling remains responsible for recovery.
6. Verify a pending sale and its affected product survive a cloud pull until acknowledgement.
7. Verify sale reversal/restock retries reuse the persisted UUID and do not double-apply.

### Release boundary

This hardening is preview-only until the exact branch head has passed CI and the vendor manually verifies the mutation flows on the Android preview. Do not merge/deploy production without explicit approval.


## 2026-12-02 — additional regression requirements from live log evidence

### Product/listing RPC ambiguity
- The RPC returns an output column named `id`; its product insert must not use an ambiguous bare `ON CONFLICT (id)`.
- Required implementation uses the actual products primary-key constraint: `ON CONFLICT ON CONSTRAINT products_pkey DO NOTHING`.
- Run the RPC against an isolated test database with both a new product and an existing product update. Assert SQLSTATE 42702 is not raised, the product row is present/updated, and the vendor listing is created/updated atomically.
- A single rejected row must not silently acknowledge other rows. If per-row isolation is later introduced, preserve transactional product/listing semantics and explicit row-level outcomes.

### Stock ordering
- Scenario: server quantity 10; queue a sale of 1 (local quantity 9); queue a metadata-only edit before sync; then sync.
- Expected server quantity is 9, not 8. Metadata-only product upserts must not overwrite quantity with a post-sale absolute snapshot before the sale delta is applied.
- Separately test new product creation with initial quantity, explicit stock edit, restock, sale, reversal, duplicate retry, and two concurrent stock writers.
- Do not replace initial quantity or explicit quantity edits with an assumed delta unless the action payload records the intended semantic change and server contract validates it.

### Final sync messaging
- The retry/success toast must be derived from the final result after the post-pull queue recheck.
- Manual Sync Now must not display both an internal toast and its own final toast.
- A transient first push followed by a successful second push must not leave a retry-later message.
- A remaining failed batch must never be described as a completed sync.

### Evidence boundary
- Current production logs confirmed repeated SQLSTATE 42702 in `qs_upsert_products_and_listings_v3`.
- No PostgreSQL stock/sale RPC error was found in the inspected 24-hour log window; Android restock still requires the actual browser console error to diagnose.
- Never clear IndexedDB as a first-line diagnostic step; inspect queue rows non-destructively first.


## 2026-12-02 — Product sync and stock ordering guards
- Verify the product upsert migration uses `ON CONFLICT ON CONSTRAINT products_pkey DO NOTHING`.
- Verify existing-product updates accept `stock_delta`, apply it to the locked server quantity, and reject negative resulting stock.
- Product edit queue must calculate stock delta from the pre-edit local quantity and persist it with the update action.
- Acceptance scenario: server qty 10; local queued sale makes local qty 9; metadata edit leaving qty 9 must sync as delta 0, then sale delta -1 must produce server qty 9, not 8. Explicit edit from 9 to 12 must sync delta +3 and, with the same queued sale, produce server qty 12.


## 2026-12-03 sale/restock queue boundary regression requirements

- `doAddStock`, `doSell`, undo-restock, and undo-sale must queue exactly one action with a valid UUID request ID before changing local business state.
- Queue rejection, missing queue API, or a null queue result must show an error and must not claim success or mutate local stock/sales.
- Queue ownership must continue to be assigned by `indexeddb_sync.js` from the authenticated `window.__QS_APP.getUser()` identity; never infer owner from cached user hints.
- New sale/restock actions must survive an immediate reload and post-sync pull. A local optimistic mutation without a durable IndexedDB queue row is a failure.
- Undo-restock must enqueue `adjustStock` with the inverse quantity; undo-sale must enqueue `removeSale` using the original sale ID. Both reversals need their own UUID request IDs.
- CI must run executable `tests/*.test.js` and ESLint `no-undef` over tracked JavaScript files.
- Do not auto-replay historical local sales/restocks. Recovery requires per-vendor evidence, duplicate checks against cloud sale IDs and stock-mutation request IDs, and owner approval.


## 2026-12-03 — Sale/restock release acceptance confirmation

- The owner completed and confirmed all four controlled preview checks on the designated test vendor: restock, sale, undo-restock, and undo-sale. All four passed, including persistence after sync/refresh.
- Keep the action-queue VM tests and CI `no-undef` lint as permanent release guards. Do not weaken the assertion that each handler durably queues exactly one UUID-tagged action before local state mutation.
- Any future edits to `doAddStock`, `doSell`, `undoLastFor`, queue ownership, or the sync boundary must retain queue-failure/no-mutation behavior and rerun the full test suite plus the manual four-action acceptance matrix.
- PR #19 merge was explicitly approved by the owner after successful preview acceptance. This approval does not authorize replaying historical local actions, clearing IndexedDB, or performing data recovery.


## 2026-12-04 — Marketplace unchanged-snapshot ordering guard

- The marketplace first-page snapshot is an intentional persisted cache. When a valid snapshot is reused and the freshness probe reports no changes, the UI must preserve the exact saved item order; it must not call the randomized weighted shuffle again.
- The cached snapshot must seed the in-session `home` memo so marketplace return within the same tab also preserves order.
- A successful no-change freshness result must not rebuild the grid. A changed result may update the grid using the existing incremental reconciliation path.
- PR #20 adds a regression guard for these invariants and updates the inline-script CSP hash. Android preview acceptance must repeat refresh and product-detail Back/re-entry with no catalogue changes and confirm the first-page order remains unchanged.
- Do not change the marketplace freshness watermark, 15-second cooldown, deletion fallback, Realtime deferral, or product-detail navigation guard as part of this ordering correction.

## 2026-12-04 — Egress baseline and investigation guardrails

- Read-only 24-hour Supabase edge-log sample (2026-12-03 06:44Z to 2026-12-04 06:44Z) observed 212 production image GET 200 HIT responses / 48,411,595 bytes, 4 MISS / 843,960 bytes, and 211 conditional 304 HIT responses / zero bytes. These are log-observed response bytes, not a billing-meter reconciliation.
- The same window had 3 production `qs_get_store` POSTs, 5 `public_catalog_products` GETs, 1 `qs_market_products_v2` GET, 1 `qs_market_offers_v2` freshness GET, and 8 `get_my_products` POSTs. REST response bytes are unavailable in the sampled gateway logs.
- Four production `get_my_products` calls were clustered within about 62 seconds without an upsert in that minute. This is not sufficient to call a sync loop because forced initial auth, pull-to-refresh, and manual Sync Now bypass the automatic cooldown. Correlate actual initiators before changing sync triggers.
- Current referenced product image corpus: 640 unique objects / 112,039,174 stored bytes; median 162,880 bytes, p90 321,410, p95 364,880, max 455,037. This is stored-object inventory, not daily egress.
- The storefront's 30-minute cache expiry currently converts a stale cache into a full `qs_get_store` product fetch. Any optimization must revalidate profile entitlement and product metadata, preserve offline behavior, and fetch only changed IDs. Do not simply remove the expiry.
- No percentage savings can be claimed from this window versus historical high-traffic samples; activity is not matched and REST payload bytes are unavailable.


## 2026-12-04 — Storefront offscreen image loading guard

- Source audit found that `catalog.js` marked the first image of every dual-image product card as `loading='eager'`, regardless of the card's position. The storefront had 87 in-stock dual-image products across 16 vendors; one vendor has 47 such products. This can fetch many offscreen originals before a buyer scrolls.
- PR #20 now passes the filtered card index into `buildCard`: only the first four products may eagerly load their primary image; all later primary images and all secondary images remain lazy. Single-image cards use the same first-four policy. This changes loading timing only; it does not resize, recompress, rewrite, or replace any image URL.
- Marketplace images were already lazy-loaded. Upload compression remains 1024 px maximum width / JPEG quality 0.7. Supabase Storage image transformation remains disabled; do not lower quality without visual comparison.
- The service worker's existing cross-origin Supabase Storage cache-first image handler remains unchanged. Images are cached only after the browser fetches them online; lazy/offscreen images that were never requested cannot be expected offline. Do not pre-cache the entire catalogue, which would create large egress and storage pressure.
- CI must guard the first-four eager policy and the existing `qs-images-v4.0` cache-first behavior. Android preview acceptance should scroll through a storefront while online, then check offline rendering for images already visited/cached; unvisited offscreen images are not expected to be present.


## 2026-12-04 — Storefront stale-cache and empty-catalogue regression guards

- A storefront cache older than 30 minutes must not automatically trigger a full `qs_get_store` catalogue payload. The cached snapshot may be retained for up to 30 days, but after 30 minutes the current public profile/entitlement projection must be revalidated before the cached catalogue passes the soft gate.
- Online failure to revalidate the stale profile must use the existing authoritative `qs_get_store` bootstrap fallback. Offline must retain the ability to render the saved snapshot; do not discard it solely because a network check cannot complete.
- A cache hit must not refresh `savedAt` before the metadata probe succeeds. Successful metadata reconciliation advances the timestamp; a failed probe must leave the old timestamp intact so the next visit retries validation.
- A truly empty cached catalogue with one or more current metadata IDs must fetch those new IDs immediately. The no-second-fetch bootstrap shortcut is valid only when the in-memory catalogue already contains the full RPC payload.
- Preserve the compact `public_catalog_products(id, updated_at, qty)` freshness probe, 100-ID fetch batches, deletion/out-of-stock removal, realtime single-row updates, and the server-side entitlement check. Do not expose or query base `products` from the anonymous storefront.
- Manual preview acceptance: empty store receives first product; expired/inactive vendor is gated after stale profile revalidation; stale unchanged cache does not call full `qs_get_store`; one edited/new product is fetched by ID; removed/out-of-stock product disappears; offline cache fallback still renders previously fetched products/images.


## 2026-12-04 — Executable storefront cache reconciliation tests

- `tests/storefront-cache-harness.test.js` executes the production `refreshCatalogIncrementally()` function in a VM with controlled metadata/fetch/cache dependencies.
- Required cases: empty-store first insertion; full-bootstrap no-duplicate-fetch; out-of-stock/deleted removal; failed metadata does not write cache; failed changed-row fetch does not persist partial reconciliation.
- This executable harness supplements source-level assertions. The CI run including the harness must pass before preview acceptance or merge.


## 2026-12-04 — VM harness realm-boundary correction

- First CI execution of the executable storefront harness failed two deepStrictEqual checks because arrays returned from the VM context have a different realm prototype. The function results and the other 115 regression tests passed.
- The two assertions now compare JSON-serialized values. CI run #925 must remain green on the corrected harness; do not weaken the production behavior assertions.


## 2026-12-04 — PR #20 storefront cache correctness follow-up

- A non-empty cached catalogue with empty fingerprints is not a full bootstrap. Only a fresh authoritative bootstrap may seed metadata directly. A cache hit derives fingerprints from cached rows; missing cached updated_at values are treated as changed and fetched.
- Product freshness and entitlement freshness are independent: successful metadata reconciliation advances savedAt, while only a successful profile/entitlement validation advances profileCheckedAt. Old cache records fall back to savedAt for their initial profile-check timestamp.
- A Realtime revision barrier aborts an in-flight metadata/changed-row reconciliation if any newer Realtime event arrives before it commits. This prevents stale fetch results from overwriting newer update/delete state.
- Marketplace memo is populated only after the current route's persisted-snapshot reconciliation resolves. A navigation-interrupted probe must not leave an unverified first-page memo that skips freshness on return.
- Permanent executable coverage: cached non-empty catalogue with empty metadata; changed price at unchanged quantity; Realtime deletion racing a changed-row fetch; independent profile-check age; marketplace memo deferred until reconciliation. Preserve the full existing test suite and no-undef lint.


## 2026-12-04 — PR #20 release acceptance and production verification

### Merged code and release identity
- PR #20: https://github.com/moyinksv-ai/QuickShop/pull/20.
- Source branch: fix/marketplace-snapshot-order-2026-12-04.
- Exact tested PR head: ac327ced883f797b0e47b14edb2b29a37e733a07.
- Squash merge commit on main: 40df1a3e25d2788cf19ec5d3cabf0565da711102.
- Owner explicitly approved merge after Android preview acceptance.
- PR-head regression workflow #957 (47298354472) completed successfully. Merge-commit push workflow #958 (47304458772) completed successfully.
- Vercel production deployment dpl_CGukrDqp9tNA53Ga8UFkUza4sVY5 is READY and reports Git branch main with exact SHA 40df1a3e25d2788cf19ec5d3cabf0565da711102; production alias includes quickshopper.vercel.app.
- Owner's Android report: “I have completed Android testing. Worked as expected as far as I know.” Treat this as owner-reported preview acceptance. The user did not provide per-case results, so do not claim each individual checklist item was explicitly verified. A separate post-deployment production-device smoke test is not recorded.

### Required permanent automated invariants
- Marketplace: when a valid persisted first-page snapshot has no changes, preserve exact item order; do not run randomized weighted shuffle again. Seed the in-session memo only after current-route reconciliation resolves; interrupted navigation/probe must not leave an unverified memo.
- Storefront cache age: cache may be retained for up to 30 days, but product savedAt and profile/entitlement profileCheckedAt are independent. Metadata probes must not postpone profile revalidation. A cache hit/render alone must not advance freshness timestamps.
- Storefront stale cache: after the 30-minute profile-check threshold, revalidate public profile/entitlement. If online profile validation fails, use the existing authoritative full-RPC fallback. If offline, retain usable local snapshot. Never silently discard offline catalogue data because metadata/profile request cannot complete.
- Empty store: if a truly empty cached catalogue gains products, fetch the new IDs immediately. Only a true full bootstrap with complete in-memory product payload may seed fingerprints from server metadata without changed-row fetch.
- Missing fingerprints: a non-empty cached catalogue with empty fingerprints must derive baseline from cached rows. Missing cached updated_at is treated as changed and must trigger a changed-ID fetch; do not bless stale rows using current server fingerprints.
- Atomic incremental reconciliation: same-quantity price edits must still be detected; deleted/out-of-stock rows must be removed; changed rows are fetched by ID; failed metadata/changed-row requests must not advance cache timestamp or persist partial state.
- Realtime race: if a newer Realtime event arrives while metadata or changed-row fetch is in flight, older reconciliation must abort rather than resurrect a deleted or stale product.
- Images: only first four filtered storefront cards may eagerly load their primary image; all later primary images and every secondary image remain lazy. Set loading policy before assigning src. This changes loading timing only; do not resize/recompress/rewrite image assets.
- Offline image contract: retain existing Supabase Storage cache-first service-worker path and namespace. Only images already fetched online are expected offline; unvisited lazy images are not expected to be cached. Do not pre-cache the full catalogue.
- CSP: keep exact inline-script hash synchronized with router script in search.html.

### Owner acceptance and evidence boundary
- Owner approved merge after completing Android preview testing and reporting it worked as expected. This is the release acceptance record, not a claim that every detailed scenario was separately reported.
- Automated regression coverage and CI passed on exact PR head; merge commit push workflow also passed.
- Vercel production deployment is READY for exact merge SHA. READY plus commit identity proves deployment built/assigned, not that every live production interaction was smoke-tested.
- Do not claim measured egress savings from this release. The change is designed to avoid unchanged full-catalogue refetches and offscreen image downloads, but no matched before/after billing or request-byte study is recorded here.

### Independent Claude review — completed 2026-12-05; findings require correction
- Required target: deployed main commit 40df1a3e25d2788cf19ec5d3cabf0565da711102, not merely PR branch history.
- Claude must independently inspect actual mainline source and tests for every invariant above, verify no PR-only changes were omitted by squash merge, and identify concrete defects, missing regression cases, or operational risks.
- Record Claude's model/session date, exact SHA reviewed, files/tests inspected, findings with severity and evidence, and disposition. Do not write “approved/clean” until an actual review result is received.


## 2026-12-05 — Claude independent review report (owner-provided)

### Identity and evidence reported by Claude
- Reviewed production code commit: `40df1a3` (PR #20 squash; full SHA `40df1a3e25d2788cf19ec5d3cabf0565da711102`). Claude reports current main at `7a619f2`; only the three documentation files `CLAUDE_REVIEW_PR20.md`, `handover.md`, and `regression.md` differ from the production code commit. It reviewed six PR files: `catalog.js`, `search.html`, `tests/regression-guards.test.js`, `tests/storefront-cache-harness.test.js`, `handover.md`, `regression.md`.
- Claude could not fetch deployed bytes and marks Vercel deployment identity unverified from its environment. Separately, our Vercel connector previously reported deployment `dpl_CGukrDqp9tNA53Ga8UFkUza4sVY5` READY with Git branch `main` and source SHA `40df1a3e25d2788cf19ec5d3cabf0565da711102`. Keep this distinction; Claude did not independently verify it.
- Commands Claude reports actually run: `node --test tests/*.test.js` on Node 22: 123/123 passed (8 queue, 105 guards, 10 storefront); ESLint `no-undef` using CI globals: clean; recomputed CSP hashes: both inline scripts allowed; 19 executable cache-function probes: all passed. Claude notes CI uses Node 20. 15 mutation tests caught all injected mutations, but 8 (M2, M5, M6, M11–M15) were caught only by string-match guards. `initCatalog`, Realtime handler, marketplace reconcile and image loading were inspected but not executed. These are Claude-reported results, not independently rerun in this session.
- Claude made no repository changes. Owner-provided review verdict: findings require correction; no critical findings; no rollback warranted.

### Findings
- **F1 — Medium, actionable:** Realtime event during page-entry probe increments `_catalogRealtimeRevision`; `refreshCatalogIncrementally` returns `interrupted`; caller near `catalog.js:3406` ignores the result and does not retry. A product added during the probe can remain hidden until a later visit. Claude's reproduction observed this behavior. Suggested fix: one or two bounded retries with short delay. Required before implementation: independently reproduce against exact source, inspect caller lifecycle and avoid retry storms; add executable test proving interrupted probe eventually reconciles while newer Realtime state is not overwritten.
- **F2 — Low–Medium, potentially cross-vendor correctness risk:** storefront cache keyed by slug, but profile revalidation fetches by cached `storeId`. Claude reports `appss.js:7006` nulls slug when business name changes; returning buyer may keep old catalogue under old link. If slug is reassigned, buyer could see a different vendor's catalogue. Claude did not verify slug reassignment. Before changing query: inspect slug generation, uniqueness constraints, rename semantics, routing, profile schema/RPC and whether old slugs can be reused. If possible, revalidate requested slug to canonical store ID and invalidate mismatched cache. Add slug-remap/reassignment executable tests. Do not assume `.eq('slug', ...)` is valid without confirming source/schema.
- **F3 — Low/design limitation:** when cache is older than 30 minutes and browser reports online but request fails, current flow shows an error rather than using stale cache; no request timeout exists. This is consistent with the no-silent-downgrade policy but offline fallback depends on `navigator.onLine`. Any change must preserve entitlement/security behavior; investigate bounded timeout and explicit stale/offline fallback semantics, not silent downgrade.
- **F4 — Low/hygiene:** two apparently dead CSP hashes remain (`ZMH39…`, `kn/kVYY…`); verify they are unused before removing. Single-image card path uses `images[0]` without `safeImgSrc`; Claude says this predates PR #20, so treat as separate pre-existing issue, not a PR #20 regression.
- **Fingerprint caveat:** Claude considers `updated_at` reliable only if all writers use relevant RPCs; DB triggers and complete writer coverage were not verified. Audit all write paths before treating timestamp fingerprints as globally authoritative.

### Coverage gaps and follow-up tests
- Executable `initCatalog` stale-cache tests: successful profile revalidation, no profile row, online error, offline; verify entitlement behavior and fallback.
- Executable metadata-phase Realtime interruption and bounded retry test; changed-row-phase interruption too.
- Missing `updated_at` forces changed-ID fetch; profile-clock non-renewal; batching boundary test (Claude mentions 100-ID coverage gap and recommends a 250-ID batching test; inspect actual batch size and assert its real boundary rather than assuming either number).
- Executable image loading policy and marketplace reconcile/memo-seeding tests. Eight of fifteen mutation cases were caught only by string-match guards; convert high-value invariants to behavior-level tests.
- Slug rename/reassignment test once actual slug lifecycle rules are established.

### Positive evidence and disposition
- Claude says earlier C1–C3 issues are fixed. It found corrupt/zero/future `savedAt`, legacy cache and clock-skew handling sound; failed requests do not advance cache; same-quantity price edits, deletions and first-product bootstrap work; product probes/Realtime do not renew profile clock; first-four primary eager/later and secondary lazy image policy is correct; `loading` precedes `src`; CSP hashes allow both inline scripts; marketplace ordering stable and memo deferred until reconciliation resolves for active navigation.
- No critical issue; no rollback recommended. F1 and F2 should be investigated first in a focused follow-up. F3 is a policy/UX tradeoff. F4 cleanup and pre-existing image sanitizer issue are lower priority/separate. No application fix has yet been made or authorized by this report. No measured Supabase egress savings were proven.
- Preserve the original review brief at `CLAUDE_REVIEW_PR20.md` for reproducibility; this section records the actual result supplied by the owner.


## 2026-12-05 — startup and navigation reliability

- [ ] A delayed or never-settling `getSession()` cannot keep the document blank indefinitely.
- [ ] Auth listener registration occurs before the initial session read and survives rejected/timed-out reads.
- [ ] A timeout is not interpreted as sign-out; online unresolved auth never exposes the vendor app.
- [ ] Offline vendor access requires `qs_session_active`, a non-empty `qs_last_user_id`, and an exact matching `qs_user_cache.id`, while `navigator.onLine === false`.
- [ ] Dynamic script network errors and timeouts display a recovery surface on app and storefront routes.
- [ ] Service-worker navigation requests are bounded to 8 seconds, use cached HTML on network failure/5xx, and return an explicit 503 when no shell exists.
- [ ] Successful navigation HTML remains cached in the existing cache namespace; image/API cache policies are unchanged.
- [ ] Reduced-motion users navigate without waiting for the landing fade delay.
- [ ] Verify Android Back → landing → cold refresh, PWA cold start, auth delayed/rejected/late success, offline vendor launch, storefront script failure, and stalled navigation on the preview deployment.


## 2026-12-05 — Storefront release-blocker follow-up (F1, F2, startup)

### Scope and branch
- Branch: `fix/storefront-reconciliation-slug-and-loading-2026-12-05`.
- Reconciled base: `main` after PR #21 merge `d4a17987599aaa6b7c982ad04384a1f60188affe`.
- PR #21 is merged. This follow-up is being revalidated against the updated `main`.
- No Supabase schema/RPC/RLS/data changes, IndexedDB changes, service-worker cache namespace changes, marketplace freshness changes, image resizing/compression, or vendor-data mutations.

### F1 — bounded recovery after Realtime interruption
- The page-entry caller now observes the incremental refresh result and calls a wrapper that retries only when the result is explicitly `interrupted`.
- Exactly one retry is allowed after 180 ms. The retry baseline is rebuilt from the current in-memory catalogue after the Realtime handler has had a chance to apply the newer event.
- The original Realtime revision checks before metadata and after changed-row fetch remain in place. A second interruption is returned, not looped.
- Required executable tests: metadata-phase interruption then successful reconciliation; changed-row interruption racing a Realtime deletion does not resurrect the deleted row; repeated interruptions stop after the single retry. Existing failed-fetch atomicity, changed-price, empty-store, delete/out-of-stock and cache timestamp tests must remain green.

### F2 — slug cache owner verification
- Live database evidence: `profiles.slug` is nullable and has a unique index. The account editor clears it on business-name change; share flow later generates a new slug. Uniqueness prevents simultaneous duplicates but does not prevent a released slug being reused.
- The old slug-cache path trusted cached `storeId` without checking who currently owns the requested slug. This is a cross-vendor display risk.
- Cache-hit validation queries only `public_catalog_profiles` for `id` filtered by requested slug. Same owner preserves cache; missing slug rejects the old link; different owner discards old cache and resolves the current slug through existing authoritative flow. Online lookup errors do not permit showing the unverified cache. Offline keeps the local snapshot.
- Required tests: query must use the public profile projection and requested slug only; owner match, mismatch, missing and unavailable classifications; guard that identity validation precedes use of cached store identity/products.

### Storefront startup / WhatsApp route
- The marketplace `Order on WhatsApp` CTA navigates to the storefront route; the visible skeleton is storefront loading, not WhatsApp checkout loading. The cart's actual WhatsApp checkout remains a direct `window.open()` call.
- The storefront waits for `window.__QS_SUPABASE.client`. The previous timeout used `navigator.onLine` to claim there was no internet, although that browser flag cannot establish whether a specific CDN or service is reachable.
- A same-origin loader now tries the pinned Supabase JS `2.105.4` bundle on jsDelivr, then the same version on unpkg, with a 7-second bound per source. If both fail, the storefront shows a neutral data-service connection error. No spinner is added to WhatsApp checkout.
- Required tests: loader fallback on primary CDN error and timeout, successful fallback, both-source failure, startup copy does not claim total network loss, and checkout remains a direct user-gesture navigation.

### Android preview acceptance
- Owner confirmed the Android preview acceptance checks passed. The refreshed branch still requires green CI and a READY preview for its exact reconciled head.
- Realtime add/update/delete race-window coverage remains part of the executable regression tests.
- No merge or production deployment is authorized by this work.


## 2026-12-06 — Onboarding/boot/entitlement regression guards

- `tests/entry-mode-overlay.test.js`: renders the real `index.html` with jsdom for `?store=`, `?token=`, plain landing and returning-vendor hint; asserts computed startup overlay visibility. Includes an OTP-state assertion and a mutation check that reintroduces the overlay for first-time visitors.
- `tests/sync-startup.test.js`: verifies blocking sync only when no local data or successful initial-sync marker exists; mutation-checks the storefront exclusion; stubs a never-resolving sync and verifies the 15-second bounded wrapper releases its lock/blocker; checks referral attribution follows the bounded initial sync.
- `tests/boot-reliability.test.js`: verifies startup watchdogs are returning-vendor-only, a slow healthy navigation is not timed out without a cached fallback, and marketplace navigation never uses the vendor landing document as fallback.
- `tests/storefront-slug-cache.test.js`: verifies slug ownership and entitlement use one selected public profile query with AbortSignal/timeout; tests timeout abort and cached slug classification.
- `tests/market-activation-freshness.test.js`: simulates eligible offer count increasing while the newly visible offer timestamp is older than the prior freshness cursor; expects authoritative page rebuild. Also verifies unchanged counts preserve cached order.
- `tests/catalog-entitlement-migration.test.js`: guards the un-applied public catalogue activation-gate migration and its security-invoker/expiry/founder conditions.
- Existing sale/restock queue, idempotency, stock validation, offline image and storefront cache tests remain in the suite.
- CI run `47617699997`: 160 tests passed, 0 failed; lint passed. Vercel preview for the branch was READY. SQL migration was not applied and no Android test was run.


### Add Product durable queue ordering
- `tests/product-add-queue-order.test.js` stubs the IndexedDB queue and verifies add/edit local mutation runs only after queue success; null/rejected queue writes never invoke the mutation callback; post-commit local apply errors are marked distinctly.
- Existing Add Product offline-image guards now assert image refs are captured and queued before form/image state is cleared.
- Scope: the Add Product form's add/edit path is covered. Bulk CSV import remains a separate follow-up because partial batch retries need explicit idempotency handling.


### Final validation update — 2026-12-06
- Application-code SHA `ee5aea0344e3f83544a3deb8f59b1b4923ae9315`: GitHub Actions run `47618172504` passed **165/165 tests** and JavaScript undefined-identifier lint; boot/navigation reliability run `47618176130` passed.
- Vercel preview for the same application-code SHA reached READY. No Android/real-device smoke test was run.
- The Add Product/Edit Product form now commits the durable queue action before local mutation; tests cover queue success/failure/rejection and post-commit apply failure. Bulk CSV import remains a separate follow-up.
- Public catalogue activation migration remains unapplied; no production data writes or merge occurred.


## Complete public-to-first-vendor journey — required release regression (2026-12-06)

Owner confirmed email confirmation is enabled. Do not treat it as an unknown.

- `tests/signup-confirmation-profile.test.js` verifies that signup metadata survives the no-session phase, profile hydration uses durable auth metadata after verified auth, customized profile fields are preserved, optional blank business name does not erase the database default, hydration is bounded, and the SQL RPC migration preserves omitted fields.
- `tests/add-product-ux.test.js` verifies Cost & stock is visible initially and for edit, workspace background scroll lock restores the exact scroll position, the form has a single momentum-enabled inner scroll surface and safe-area padding, mobile auto-focus does not summon the keyboard, and rapid reopen cancels a pending close timer.
- Required real-device flow: clean landing → marketplace → storefront → marketplace/back → landing → signup → email verification (same and different device) → first authenticated boot → first Add Product (online/offline with images) → sync/storefront → sign out → landing/auth → sign in. Include wrong/expired/resend OTP and duplicate-email cases.
- Verify each entry mode independently: clean landing, referral landing, marketplace, `?store=`, `?token=`, unverified auth/OTP, verified first login, returning vendor, offline returning vendor, sign-out return. A failure in one shared `index.html` entry mode blocks release.
- Signup profile write must not run before email verification. Auth metadata is a recovery source for display/profile fields only, never authorization. The new profile migration is not yet applied; integration/production verification remains pending owner approval.
- The Add Product scroll changes are targeted; a unified app-wide modal/form/panel transition system is deferred and must not be smuggled into this patch.


### Latest onboarding follow-up validation — 2026-12-06
- Head `98fc198175f74ebe8c9084dc9994b34bb802971b`: **177/177 tests passed**, JavaScript undefined-identifier lint passed; boot/navigation reliability passed.
- Vercel preview for the exact head is READY.
- Supabase reads were read-only. Both migrations remain unapplied; no production data writes or merge occurred.
- Android end-to-end onboarding smoke test remains pending.


### 2026-12-06 — Marketplace-to-storefront first-paint guard
- Expanded `tests/entry-mode-overlay.test.js` to exercise public storefront routes with both clean storage and an existing `qs_session_active=true` marker. It covers marketplace handoff (`from=market`), direct vendor `?store=` and legacy `?token=` routes.
- The test verifies `qs-cat-early` is set before first paint, `qs-startup-pending` is not set on public catalog routes, and the generic startup overlay remains hidden. A mutation test confirms removal of the early catalog route guard is detected.
- Added guards for the marketplace CTA URL handoff, immediate creation of the storefront's own skeleton shell before the 20-second Supabase wait, and the bounded jsDelivr/unpkg CDN fallback with neutral service-error wording.
- Latest exact head `d86ae56c3d00171e8515794c5050f1d16bde3076`: 179 tests passed, 0 failed; undefined-identifier lint passed; boot/navigation workflow passed; Vercel preview READY.
- This does not claim real-device animation/performance verification. The marketplace-to-storefront route remains a document navigation with a storefront skeleton; a dedicated transition treatment is still a separate design/implementation decision.


### 2026-12-06 — CSP-blocked public storefront route guard
- Reproduced the structural failure condition in the route-classifier test: `index.html`'s early inline script had changed, but its CSP SHA-256 allowlist had not. The browser rejects the inline script; without `qs-cat-early`, landing DOM becomes eligible to paint before catalogue startup CSS is injected.
- Updated the CSP hash to `sha256-IRjU6lBPCk7EgCADGvFxJ9He9WLVX/EI/yS9aW7SBgY=`.
- Added an automated CSP integrity test over every inline script in `index.html`, plus computed-style checks that the landing, login, vendor app, and bottom-nav surfaces are hidden on public catalogue entry, including when `qs_session_active=true`.
- Regression suite passed and undefined-identifier lint passed at `521c27e8246065a99932aba1cab2a19f95ee9ee1`. The exact-head preview and Android customer journey still require verification.


## 2026-12-06 — signed-out auth refresh and access review

- Sign-out and explicit Sign In/Sign Up now persist a same-tab auth route intent. The early index route script restores `qs-show-auth` before first paint; Home/landing and successful verified login clear it. Refreshing the signed-out auth page must remain on auth.
- The current auth journey is not release-verified on a physical Android device. Test sign-out → auth with no landing flash, refresh auth (stay auth), Home → landing, Sign In → auth, successful sign-in → app, then sign-out again.
- The public activation migration was expanded to gate direct anon/authenticated SELECT on `products`, not only the `public_catalog_products` view. Both direct table policies now require an active vendor who is founder or unexpired. Owner policy remains independent.
- The profile migration now rejects unauthenticated calls to the SECURITY DEFINER upsert and revokes anon/PUBLIC execute from user-scoped profile/product/listing RPCs while retaining authenticated/service-role access.
- Read-only Supabase snapshot: no critical security findings; 81 Auth users (78 confirmed); admin_users has zero rows. The admin UI is protected by a Vercel environment password hash, not the admin_users table.
- Vercel QuickShop project team: one confirmed OWNER member. Admin password hash and Supabase service key are configured as masked secret environment variables; values were not decrypted or exposed.
- Public marketplace data is expected to be queryable. Public profile columns exclude email/phone; public product columns exclude cost. Sales/referral/payout policies remain owner-scoped. Public storefront vendor phone lookup remains available for WhatsApp contact.
- Warnings about GraphQL schema visibility remain and should be reviewed after migration. Supabase organization member list and Vercel Security Review could not be enumerated in this run. No migrations, production deploys, or PR merge performed.

- The pending profile/security migration revokes anon/PUBLIC execution for user-scoped profile/product/listing SECURITY DEFINER RPCs and trigger-only helpers. The intentional public vendor-phone lookup is retained but gated by active/founder/unexpired entitlement.
- Supabase Auth leaked-password protection is disabled; enable it in Auth password-security settings as a separate dashboard configuration change.


## 2026-12-06 — Marketplace image eligibility

- Marketplace eligibility is now stock AND at least one non-empty `image_url` / `image_url2`. The rule is enforced in `qs_market_offers_v2` and `qs_market_product_category_membership_v2`, which also cover canonical aggregation, marketplace search, and category product browsing.
- Storefront remains stock-only. Do not add image requirements to `public_catalog_products` or vendor storefront queries.
- Migration `20261206183000_marketplace_require_product_images.sql` is applied to production. Verified 356 marketplace offers, zero image-less offers, 352 canonical marketplace products, 225 category memberships with zero invalid image-less rows; storefront view still returns 364 in-stock products including one without images.
- Existing offer-count freshness reconciliation observes the one-offer decrease and rebuilds the authoritative first page. Preserve this egress behavior.
- Exact-head regression and boot/navigation CI passed; no app JavaScript was changed in this follow-up.


## 2026-12-08 — Storefront slug cache invalidation accepted and released

- Confirmed root issue: the online slug-owner guard discarded the cached catalogue only in memory. A positively confirmed mismatch or missing slug left the old slug-keyed localStorage snapshot available to a later offline visit. The confirmed-missing path also returned without clearing the in-memory bootstrap state.
- PR #25 added selective persistent invalidation: only mismatch and missing remove the requested slug key; unavailable preserves the snapshot for offline fallback. The missing path also discards in-memory cache state before showing the invalid-link message.
- Tests cover mismatch/missing removal, preservation for match/unavailable, unrelated cache-key preservation, and failed-bootstrap → later-offline non-revival.
- Exact-head CI run #1190: 189/189 tests passed; no-undef lint passed. Vercel and Netlify previews were READY. Owner confirmed Android preview testing worked.
- PR #25 merged by squash as 6c693fa3cbdb5396ffb5f3312b4b8e4a191d7ed2; Vercel production deployment dpl_8cPfgkMskMgaGpeSd2dGcEuHi1WC is READY for the exact SHA. No database/schema change and no additional Supabase request were introduced.

## 2026-12-08 — CSV bulk-import durability and validation (active branch)

### Confirmed root causes

- CSV import called app().importProduct() before awaiting qsdb.addPendingChange(). A failure partway through could leave earlier products mutated locally and already queued, while later rows were not committed. The catch path then left the full parsed row list available for retry; retry generated new product IDs and could duplicate already-imported rows.
- Duplicate barcode validation checked only the pre-existing catalogue. It did not add accepted CSV barcodes to the set, so duplicate barcode rows within one file could both be marked ready.
- parseFloat('not-a-number') returns NaN, and the old price <= 0 test did not reject NaN. Invalid cost/stock values could also reach local state and later be silently coerced by queue/local-state sanitizers.

### Scoped implementation

- Added qsdb.addPendingChanges(actions): validates every action before opening IndexedDB, stamps the entire batch with one authenticated owner, persists all actions in one pending_sync readwrite transaction, holds one pending-queue-write barrier for the full transaction, schedules one sync only after commit, and rejects on abort. It uses the existing object store and DB version; no migration or schema change.
- Added queueProductBatchMutationBeforeApply(): local products/categories are mutated only after the complete durable batch commit. Product IDs are prepared once with the preview and reused for a safe retry after a failed transaction. A resolved-but-malformed queue result or a post-commit local apply/account-switch error is treated as committed and blocks retry to avoid duplicate queue actions.
- The file-selection account is captured and compared before import; the active account is checked again after the queue transaction. A batch queued for vendor A is never applied to vendor B's in-memory inventory if the account changes during the await.
- Barcode validation now tracks accepted barcodes across the current file as well as existing products. Numeric validation uses strict finite numbers; price must be positive, cost and stock nonnegative, and stock integral. Blank cost/stock retain the existing zero defaults.
- sw.js app-shell cache moved from qs-v2.1.13 to qs-v2.1.14 because the worker's install preflight must refresh indexeddb_sync.js and inventory.js together. Image and marketplace caches remain qs-images-v4.0 and qs-market-v2.1; activation cleanup preserves both.
- Normal Add Product/Edit Product, sale/restock queue operations, product sync RPC batching, marketplace image eligibility, storefront stock-only eligibility, and egress/freshness logic are unchanged.

### Verification and limits

- Branch: fix/csv-import-durable-queue-2026-12-08; base main SHA 6c693fa3cbdb5396ffb5f3312b4b8e4a191d7ed2; latest application-code head 19e23f7d5201e51d9de12aa20e016db7e8ad920b.
- Added tests for queue-before-apply, queue rejection, malformed queue result, post-commit apply failure, account changes before/after commit, existing/same-file barcode duplicates, malformed/non-finite/negative/fractional numeric values, atomic IndexedDB transaction success/abort/synchronous request failure, one-sync scheduling, stable-snapshot barrier, and service-worker app-shell/cache boundaries.
- GitHub Actions run #1222: 205/205 tests passed, 0 failed; no-undef lint passed on PR head b4c1820f1afc2a9c6ba1eaa666ddf9c19ae3467a. Vercel preview deployment dpl_FKvwDXb9p2GCVsYGcW8Pm2fvNc6D is READY for that exact head.
- No SQL, migration, schema, production data, vendor data, or Supabase configuration changed. The queue uses the existing IndexedDB object store (DB_VERSION 2).
- Manual physical Android testing is still required. No merge or production deployment for this workstream is authorized yet.
- Known parser limitation left separate: parseCsv() splits physical lines before parsing quoted fields, so embedded newlines inside quoted cells are not supported reliably. Do not claim complete RFC-style multiline CSV support.


## 2026-12-10 — Free-tier privacy hardening (PR #30)

- Added regression coverage for 8-character signup/reset minimums while preserving 6-character legacy sign-in; added migration contract checks for phone-column privacy, token resolver compatibility, public image URL preservation, and removal of unused anon grants.
- Exact PR head `23ab22e1ea87c90371552ee1e14523826b53b9c7`: Regression guards passed (219 tests, 0 failures) and Boot/navigation reliability passed. Vercel preview was READY for that exact head.
- PR #30 squash-merged as `d0aaf18ae100bb53fb56eed7854b699a046949dd`. Supabase migration `20261210081905_free_tier_privacy_hardening` applied once to production.
- Read-only live verification script `tests/free-tier-privacy-live-verification.sql` ran after migration without exception; zero result rows, transaction rolled back. It covers anon/authenticated phone-column grants, vendor phone/profile RPCs, legacy share token table and resolver, private-table anon grants, service-role share rate-limit access, storage policy/public bucket preservation, and referral resolver/backing-table constraints.
- Owner confirmed Supabase Auth minimum password length is set to 8. Leaked-password protection remains a Free-tier limitation and is not enabled.
- No vendor/customer data rows were changed. No physical Android smoke test was performed after this migration; retain that as a manual acceptance check if the owner wants one.
- Preserve the `qs_canonical_products` authenticated INSERT policy pending a separate review; it was intentionally not changed.

## 2026-12-10 — Post-PR #30 smoke test and PR #31 scanner acceptance

- **PR #30 production smoke test: owner-confirmed complete.** The owner confirmed all four Android checks passed after the production release: (1) edit/save vendor WhatsApp phone number and confirm storefront contact, (2) public storefront product images load, (3) product/catalog share links resolve including an older token-based link, and (4) vendor can access their own uploaded images while editing products.
- This owner confirmation supersedes the earlier release-time note that no physical Android smoke test had yet been performed. That earlier statement remains as historical chronology only; it is not a current outstanding acceptance item.
- **PR #31 barcode scanner: merged and owner-tested.** Merge SHA: `fd78737fbec9333ebfc6572d2b8c5f0bc5f9ee8e`. The owner reported physical Android testing passed. The merge itself did not initiate a production deployment; do not infer production deployment status from the merge.
- **Current workstream: premium marketplace-to-WhatsApp ordering experience.** Stages 1–3 are being implemented on the isolated feature branch documented above; the draft PR remains validation-only, not approved for merge/deployment.

## Premium ordering experience — regression checklist

Before release, verify these invariants on the exact PR head:

1. Marketplace product detail opens optimistically from the selected card; vendor offers still load through the existing scoped offer lookup and stale responses cannot repaint after Back.
2. Marketplace Back returns to the correct search/category/browse context and restores the prior scroll position.
3. Seller CTA retains the exact vendor store ID and local product ID in the existing URL contract; the selected product opens directly in that vendor catalog without a grid flash.
4. Marketplace handoff seeds the selected item into the correct store-scoped cart exactly once. A different vendor never inherits the prior store's cart.
5. Product detail image swipe/lightbox, quantity selection, stock cap, out-of-stock disabled state, Checkout, Keep shopping and native/browser Back remain functional.
6. Cart quantity increment/decrement, item removal, stock cap, item subtotals and grand total remain consistent after every action.
7. Continue shopping returns to the same vendor catalog; WhatsApp checkout still uses the existing seller phone resolution and exact cart lines/total, with no direct marketplace-to-WhatsApp shortcut.
8. Product image sizing must not crop important product content; no image gallery is fabricated when only one image exists.
9. At 360–390px widths there is no horizontal overflow, clipped store identity, or inaccessible control. At desktop widths detail/cart surfaces remain bounded and aligned.
10. Reduced-motion preference disables the newly introduced visual transitions without changing navigation or purchase behavior.
11. Public storefront first-paint isolation, skeleton ownership, direct/legacy share tokens, marketplace image eligibility, storefront stock eligibility and cache/egress safeguards remain unchanged.



## 2026-12-11 — Marketplace sticky tabs and compact product detail

- Guard that marketplace Products / Active Stores tabs remain sticky at 60px below the sticky header with opaque background and elevated stacking order; category/search controls remain outside the sticky tab bar.
- Guard that product detail image height and vertical gaps are reduced while vendor list remains naturally scrollable with no fixed-height/overflow clipping, including products with multiple sellers.
- Exact test run #1422 on application/test head `72e13874765e29478d20abb6250f932dcc0a7e03`: 231 passed, 0 failed; undefined-identifier lint passed. Vercel preview for the exact head is READY. Manual visual confirmation remains with the owner.


## 2026-12-11 — PR #32 merged and production deployment confirmed

- PR #32 is CLOSED / MERGED with squash commit `bbf50d445f9c0b9cbe094be2c209a04b3c93abb5`.
- Vercel production deployment `dpl_GgpeDy3Ap1ACvVc5KME6rLRAUCfY` is READY and records the exact merge SHA as its source.
- Earlier draft-only PR #32 notes are historical validation context and must not be interpreted as the current state.
- New workstream: clean public vendor URLs, public slug allocation, legacy-route compatibility, phone privacy and crawler-readable social metadata. No production migration or deployment is authorized by this workstream approval alone.


## 2026-12-11 — Clean public store URL regression scope (in progress)

- Verify the public slug allocator is authenticated, idempotent, serialized under concurrent first-share calls, and assigns numeric suffixes without collisions. Phone-like digit runs, reserved application paths and UUID-shaped names must not become public route identities.
- Direct profile updates cannot change an allocated public slug. Authenticated stale-client attempts to clear an established legacy `slug` alias are rejected, while initial NULL-to-value assignment remains allowed. Editing the business name must not clear the public slug or the legacy slug.
- New share output is exactly one clean path segment and contains no phone number or query string. The saved phone remains server-authoritative through `get_vendor_phone`; tampering with legacy `phone=` must not redirect WhatsApp checkout.
- Clean path routing must win over appended `store=` / `token=` query parameters. Reserved paths, static assets, referral routes, UUID links, legacy slug links and opaque token links must retain their existing route owners.
- Clean paths resolve only through `public_slug`; legacy query links resolve only through the existing legacy resolver. Cache namespaces must remain separate even when the same slug text exists in both systems.
- Social crawler HTML must contain escaped store-specific title, description, canonical URL, OG/Twitter tags and a safe absolute preview image. Ineligible/expired vendors return no store metadata. Phone numbers, emails and other private profile fields must never appear.
- Normal browser navigation must not perform the crawler metadata profile/product lookup. The existing storefront bootstrap remains responsible for profile, products, eligibility, phone and catalogue freshness.
- Service-worker tests must prove clean-route offline fallback uses only the exact cached URL and never the root landing shell. Query-versioned bootstrap/catalogue scripts must bypass an older installed worker's stale pre-feature cache on first clean-link open.
- Verify Vercel route precedence for `/market`, `/search`, `/admin`, `/r/:code`, `/api/*` and static files. Confirm `api/store.js` has the HTML template bundled.
- SQL migration review and CLI validation remain outstanding. Do not apply the migration to production until it has been reviewed and tested in a suitable development database.
- Release acceptance additionally requires anonymous access to the production clean URL for social crawlers. Current Vercel SSO protection (`all_except_custom_domains`) may block crawlers; do not change this setting without explicit approval.
- Required checks on the exact final PR head: full `node --test tests/*.test.js`, undefined-identifier lint, Vercel preview build, raw HTML metadata inspection with a crawler user agent, browser routing/refresh, old-link compatibility, and manual Android + iPhone Safari checks.


## 2026-12-11 — Clean public store URL validation results

- GitHub Regression guards run #1530 on head `5031bfcfe3e4825265130557eced77c04c4ee411`: **249 passed, 0 failed**; undefined-identifier lint passed.
- Public store migration validation run #32 on the same head: **passed** against disposable PostgreSQL 16. The workflow applies the actual migration, then behaviourally checks allocation, idempotence, numeric suffixes, phone-number stripping, UUID/reserved-name fallback, rename stability, trigger-enforced immutability, least-privilege anon access, phone privacy, public-vs-legacy resolver isolation, and two concurrent first-share allocations.
- Boot/navigation reliability run #155 passed on browser-code head `2d94dc721de96047451bef60bcc7af454b07f48b`; browser runtime files were unchanged after this check.
- Vercel preview deployment `dpl_8pf2ywgKvb5c2rK8LyQ1FMdh62yz` was READY for the later documentation-only branch snapshot `82137d`. Clean route HTTP 200, server-injected early storefront class and query-versioned bootstrap were verified. Earlier preview route smoke also confirmed `/market`, `/search`, `/admin` and referral redirect precedence.
- Crawler-specific metadata is covered by unit tests using mocked WhatsApp/Facebook User-Agents. Actual crawler User-Agent testing on Vercel preview remains unverified because the available preview fetch action cannot set request headers and Vercel preview emits `noindex`.
- Production database read-only check: `public_slug` column and both new RPCs are absent. No production migration has been applied.
- Remaining release gates: Supabase CLI/local-Supabase process validation; suitable Supabase integration verification after migration in a non-production environment; owner decision on public crawler access/custom domain; Android and iPhone Safari physical checks; independent review; explicit approval before production migration, merge or deployment.


## 2026-12-11 — Production migration and rollback-compatibility verification

- Production migration `20261211161000_clean_public_store_identity.sql` applied successfully; Supabase migration history version: `20261211163153`.
- Read-only live checks passed: security-invoker view retained; anon public_slug SELECT allowed; anon phone_number SELECT denied; allocator EXECUTE denied to anon and granted to authenticated; clean resolver EXECUTE allowed to anon; both profile triggers enabled; no malformed or preallocated public slugs.
- PostgreSQL 16 migration workflow run #47 passed with a behavioural stale-client test: old-client profile update with `slug = NULL` succeeds while the trigger restores the previous legacy alias. This is the rollback-safe behavior; do not change it back to raising an exception.
- App rollback policy: retain the additive database schema and functions. Do not drop public_slug or resolver objects as part of app rollback. Preserve clean-route handler/rewrites while any clean URLs may have been shared; a full pre-feature route rollback would break those new URLs.
- Final head `083df3e5817eecccc0b76bc71dc4fab9f2e74623`: regression guards, boot/navigation reliability and PostgreSQL migration validation passed. No physical mobile-device or actual crawler-UA acceptance is claimed.


## 2026-12-11 — PR #33 production release

- PR #33 merged: `9350e1b8378cde7ff7bbfd88ac55d35f5c44afc1`.
- Production Vercel deployment `dpl_2vPZk87FUkMV26ZoPJnc2LnNmc2k` reached READY with the merge SHA and production aliases attached.
- Supabase migration was applied and its live privilege/view/trigger checks passed. No backfill occurred.
- Automated regression, boot/navigation and isolated PostgreSQL migration tests passed on application head `083df3e`; later changes before merge were documentation-only.
- HTTP-level production URL/crawler smoke and physical Android/iPhone Safari acceptance remain unverified; do not claim them.


## 2026-12-11 — Existing active-vendor QuickShop Store Upgrade (PR pending)

### Eligibility and invitation
- Only vendors whose immutable Supabase Auth `created_at` is before `2026-12-11T16:33:33Z` and whose profile is currently active and entitled receive the upgrade. Entitlement is founder OR no expiry OR expiry at/after now.
- Do not use `profiles.created_at` for cohort membership; the existing `upsert_my_profile` path can rewrite it on profile edits.
- New accounts, inactive vendors and expired non-founder vendors must not see the invitation or persistent Settings upgrade row.
- The one-time invitation is dismissible. Dismissal is stored in Auth user metadata as a UI preference only. The permanent Settings entry remains available to eligible existing vendors.
- Vendors who already have `public_slug` see their existing permanent URL; never allocate another slug or change the existing URL after a business-name edit.

### Profile and URL invariants
- Reuse the existing Edit Account business-name and WhatsApp fields; do not create a second profile editor.
- Allocate only after explicit vendor confirmation using authenticated `qs_get_or_create_public_slug()`. Do not write `public_slug` directly.
- Preserve legacy `slug`, UUID links and opaque token links. Do not alter public-store route, crawler metadata, cache/egress, service-worker or product/storefront logic.
- A blank phone field must not erase an existing number. If the DB number is absent but a valid device-only number exists, prefill and backfill it on save. Avoid redundant DB writes when the saved DB number is unchanged. Check the database update result before reporting success or updating local storage.
- The public URL must never contain a phone number. Customer WhatsApp destination continues to use `get_vendor_phone`.

### WhatsApp number guidance
- QuickShop strips non-digit characters and validates digit length; it does not infer or add a country code.
- Require an international number, e.g. `2348012345678` or `+234 801 234 5678`. Reject local-prefix input such as `08012345678` and country-code-plus-trunk-zero input such as `23408012345678`.
- Explain that a missing, incorrect or non-WhatsApp number can prevent customers reaching the vendor. A syntactically valid number is not proof that a WhatsApp account is active.
- The optional test action opens the supplied number in WhatsApp; it must not claim to verify account ownership or active status.

### Automated regression requirements
- Behaviourally test Auth creation cutoff, immutable Auth date vs mutable profile date, active/inactive status, expiry, founder exception, existing slug, dismissal and new-vendor exclusion.
- Behaviourally test phone normalization for international formatted numbers, leading-zero local numbers, too-short and overlong numbers.
- Guard that slug allocation uses the existing authenticated RPC, phone save errors are surfaced, and blank input does not clear a saved number.
- No database migration or production data mutation is intended. No merge or production deployment without explicit owner approval.
- Latest application/test head `71bacd8bb42281d01604de36c1ba4448e42940fd` (later commits only refresh these handover/regression docs): PR regression workflow #1614 passed 256/256 tests and no-undefined-identifier lint; boot/navigation workflow #197 passed 125/125; isolated public-store PostgreSQL validation workflow #116 passed.
- Vercel preview `dpl_7qEiDKjfZqsFBe7QpjXZ1HxJZAhH` is READY for earlier code head `3d5e246f0d82955a9c5dd4611d665e48bd7c38df`; read-only HTTP smoke returned 200 for `/`, `/market`, `/appss.js` and `/share-catalog.js`. The final Vercel build was blocked by the team's build-rate limit, not a source error; no paid upgrade was made. Netlify deploy preview #34 succeeded for the latest application/test head.
- Production read-only cohort snapshot: 19 existing active eligible vendors, 8 with saved phone numbers, 0 with a clean public slug. No production rows changed.
- Authenticated vendor Settings visual/interaction acceptance is still pending. Latest preview: `https://deploy-preview-34--quickshopperapp.netlify.app`. The preview uses production Supabase; do not dismiss the invitation or save profile details during inspection unless intended production writes are approved.

### Manual preview acceptance
1. Existing active vendor created before the cutoff sees one QuickShop-branded invitation in Settings.
2. New vendor, inactive vendor and expired non-founder vendor do not see the invitation or upgrade Settings row.
3. Opening and closing the review drawer without saving, or selecting Not now, does not allocate a slug. Dismissing persists across reload and a second device/session; the Settings entry remains available.
4. Review page pre-fills the current business name and owner-only saved WhatsApp number. Existing legacy links continue working.
5. Confirming a new business name creates exactly one permanent clean URL through the allocator; changing the business name later does not change that URL.
6. Existing valid phone remains unchanged if the field is left blank. A supplied number saves only when the database confirms it.
7. `+234 801 234 5678` normalizes to `2348012345678`; `08012345678` and `23408012345678` are rejected with a country-code explanation.
8. A device-only saved number is prefilled when the DB field is empty and backfilled on save; an unchanged DB number is not redundantly rewritten.
9. WhatsApp test opens the entered destination only after a direct tap and does not send a message automatically.
10. Missing phone shows a clear warning on the generated-link card; product browsing still works, but no working WhatsApp contact is claimed.
11. Marketplace, vendor storefront, catalog sharing, phone privacy, old UUID/slug/token links, service-worker navigation, and egress/freshness behavior remain unchanged.



## 2026-12-11 — Existing-vendor store-upgrade login discovery (PR #34 follow-up)

- On verified login, an eligible existing active vendor without a public_slug receives a non-blocking QuickShop Store Link invitation. Eligibility remains anchored to immutable Auth created_at and the existing active/entitlement predicate; a vendor with a public_slug receives neither invitation nor badge.
- The invitation profile lookup is one scoped getUserProfile(user.id) request per user per page lifetime, runs without blocking app startup, and does not call catalogue/storefront sync. A stale response after account switch must not display a notice for the previous user.
- Review opens the existing Settings panel. Settings navigation attention marker is cleared when Settings is opened; Not now persists the existing Auth metadata dismissal preference, removes the notice and clears the marker. The Settings store-link row remains available after dismissal.
- The notice must not block navigation or selling, must not allocate a slug, and must not write profile/phone data. Only the existing explicit save action may call authenticated qs_get_or_create_public_slug().
- Behavioral tests now cover attention marker creation and clearing with a DOM test double; notice lifecycle assertions cover non-blocking presentation, Settings navigation and persisted dismissal. Existing eligibility tests continue to cover new accounts, inactive/expired vendors, existing slug and dismissal.
- Exact-head regression and boot/navigation workflows must pass after these changes. Authenticated visual acceptance still requires a fresh Vercel preview for the exact head; the previous READY deployment is stale and Netlify is not connected to Supabase. Do not treat either as authenticated acceptance. No merge/deployment is authorized without explicit approval.


## 2026-12-11 — Login discovery follow-up verification (PR #34)

- Application/test head eb50df93531dd2c66b15dd72c9b919b3e7bfdf99 passed Regression guards run #1643: 260/260 tests, zero failures, and undefined-identifier lint passed. Boot/navigation reliability run #211 passed. Public-store PostgreSQL migration validation run #145 passed in an isolated disposable database; it made no production changes. Later commits only refreshed handover/regression documentation and PR description; application/test code is unchanged.
- The additional login profile lookup must run only when immutable Auth created_at is before the existing-vendor cutoff and the vendor has not dismissed the invitation. New vendors and dismissed vendors must not incur the extra read. It is non-blocking, once per user per page lifetime, and must not start catalogue/storefront sync.
- Authenticated visual QA remains outstanding. Netlify is a frontend/build-only preview without Supabase connectivity; the READY Vercel deployment is an older code head and a fresh preview is blocked by the team's daily deployment limit. Do not claim authenticated vendor acceptance from either preview.


## 2026-12-11 — PR #34 end-of-session checkpoint

- Latest PR head `80840aafa5131421704acfca3e3b5ac643b24a0e` is open and draft. The two commits after application/test head `eb50df93531dd2c66b15dd72c9b919b3e7bfdf99` are documentation-only changes to handover/regression files.
- Exact latest PR-head CI passed: Regression guards run #1646, Boot/navigation reliability run #212, and isolated public-store PostgreSQL migration validation run #148. No production database was accessed or changed by the isolated validation.
- Application/test head `eb50df93531dd2c66b15dd72c9b919b3e7bfdf99` passed 260/260 regression tests and undefined-identifier lint (run #1643), boot/navigation run #211, and isolated PostgreSQL validation run #145.
- Remaining acceptance is authenticated visual/interaction QA on a fresh Vercel preview built from exact latest PR head. Do not use the older READY Vercel deployment or disconnected Netlify frontend preview as evidence of authenticated Supabase behavior. Verify current Vercel deployment quota tomorrow before attempting one fresh preview.
- After preview is available, test eligible existing-vendor login invitation, Review opening Settings, attention marker clearing on Settings open, Not now persistence and badge reset, persistent Settings store-link entry, new-vendor exclusion, and absence of automatic slug/profile/phone writes. Preserve existing vendor/customer links and catalogue freshness/egress behavior.
- PR #34 remains draft; no merge, production deployment, migration application, or production data/config change is authorized by this checkpoint.


## 2026-12-12 — Separator-free clean public store URL invariant

- Generated `public_slug` contains lowercase ASCII letters and digits only. Word boundaries, spaces, punctuation and hyphens are removed, not converted to hyphens.
- Duplicate names use directly appended numeric suffixes (`name`, `name2`, `name3`); allocation remains atomic and collision-safe.
- Reserved routes are checked after normalization (including `forgotpassword`); reserved names append `shop` without a separator.
- DB constraint, allocator, Vercel rewrite, browser route parser, social metadata validator and vendor UI validator must agree.
- Existing legacy `profiles.slug` UUID/slug/token links remain unchanged. No public-slug backfill. Clear only the owner's explicitly disposable test allocation after code/migration release approval.
- SQL validation covers concatenation, phone-digit removal, reserved names, immutability and numeric collision suffixes; route/API tests reject hyphenated clean paths.


## 2026-12-14 — Login account-switch stale-home flash

- Password login must not set qs_session_active or add body.mode-app directly after signInWithPassword. Only the verified Supabase auth-state path may expose the vendor shell, after profile hydration and user-scoped local state initialization.
- If an asynchronous auth callback resumes after another account has signed in or the user has signed out, it must compare currentUser.id with the callback's user.id after awaited profile hydration and cloud sync, then stop if superseded. A previous account's rendered home must never be visible to a newly authenticated account.
- tests/boot-reliability.test.js covers the early-shell exposure invariant and stale-callback identity checks. Keep this as a behavioural release gate; do not replace it with a timeout/delay-based visual mask.


## 2026-12-15 — Landing promise wording

- Landing hero and closing brand line use the complete promise **“Your shop. Your products. One link.”** Keep “products” plural because the store link represents the seller's catalogue. Do not shorten it to “Your shop. One link.” or change it to singular.


## 2026-12-15 — Auth transition generation and shell ordering

- Every `handleAuthUser` invocation starts a new auth-transition generation. A delayed callback may continue only while both its generation token and user ID remain current; user-ID equality alone is insufficient because the same user can sign out and sign back in.
- `handleAuthLogout` invalidates all outstanding auth-transition generations.
- When the auth identity changes, remove `mode-app`, enter the auth-pending state and clear the prior in-memory vendor state immediately. Never leave vendor A's home visible while vendor B's profile/local state is loading.
- For a verified current user, complete profile hydration and identity/generation revalidation, then call `loadLocalData(user.id)` before adding `mode-app`. Do not expose the shell or navigation before the user-scoped local snapshot and UI have initialized.
- Password login and OTP verification handlers must not set `qs_session_active` or add `mode-app` directly. The verified Supabase auth-state handler owns session activation and shell exposure.
- `tests/boot-reliability.test.js` must keep a deferred-promise behavioural test proving that A cannot apply after B starts, that a newer generation for the same user invalidates the earlier callback, and that sign-out invalidates pending work. Integration assertions also cover OTP and local-state-before-shell ordering.
- No delay-based masking substitute. Preserve offline recovery only for the exact cached user identity; do not weaken the existing startup/offline identity checks.

- Extend the generation guard after every awaited account-sensitive operation in `handleAuthUser`, including referral resolution/attribution and pending queue recovery; a guard only after profile hydration and initial sync is insufficient.


## 2026-12-15 — Landing metadata and hero hierarchy

- Root page `title`, description, Open Graph and Twitter title/description must accurately describe QuickShop as an online store and shareable product link, not the legacy inventory/sales/notes positioning.
- The hero must retain the full three-part promise. The “One link.” span uses 1.23× base headline size, restrained `#a5b4fc` brand accent and a brief initial fade/translate reveal (no bounce); the 1.23 ratio is based on Inter ExtraBold text advances with the existing headline letter spacing. Preserve line-width parity with “Your shop.”.
- The emphasis animation must only run when `prefers-reduced-motion: no-preference`; users requesting reduced motion receive the static emphasized text.
- Tests assert metadata, hero span, sizing, color, reveal and absence of legacy title/description copy.


## 2026-12-23 — Android image-read retry and resource cleanup (PR #42 Group 2)

- Image-picker file access retries only `NotReadableError`, at most twice after the initial read (250 ms, then 750 ms). No retry is permitted for decode, canvas/JPEG compression, IndexedDB staging, or network/Storage work.
- Revalidate the image-slot selection generation, form session and active user before each read and after the retry wait. A stale selection must not proceed to decode or staging.
- Convert the successfully read bytes into an in-memory Blob before calling the existing `compressImage` path. Preserve the existing source and optimized size limits and durable IndexedDB staging semantics.
- Diagnostics may include only stage, error name, MIME type and byte size. Never log filenames, paths, user identifiers, or image contents.
- `ImageBitmap.close()` must run even when dimensions are invalid, canvas/context setup fails, or drawing throws. Canvas width/height must be reset after encoding or failure.
- `tests/android-image-read-retry.test.js` covers transient retry success, bounded persistent failure, cancellation after selection changes during the delay, and non-retryable errors. `tests/regression-guards.test.js` protects pipeline ordering, privacy-safe diagnostics, and cleanup.
- Required manual Android acceptance: test the exact previously rejected screenshot, a normal locally stored photo, and (if relevant) a cloud-backed file. Confirm a failed replacement leaves the previous valid image and its queued Blob intact; then verify product save and offline queue behaviour.
- Re-run all exact-head CI workflows and obtain independent Claude review before merge. Do not treat a READY Vercel preview as proof of runtime Android picker reliability.
