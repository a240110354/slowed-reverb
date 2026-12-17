# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
_(none yet)_

## Never do
_(none yet)_

## Product decisions
- 2026-12-17 · Primary button ink: --on-accent is #000000, not white — accent stays #c2761f; white ink on it is 3.56:1 and fails the platform 4.5:1 token-cascade check. — why: Owner asked for the warm #c2761f primary button; QA's token-cascade blocked white-on-#c2761f, so the ink (not the owner-pinned accent) moved: 5.91:1 base, 4.68:1 hover. Reverting to white text will re-fail the check. (from run_4d82eb9a-c49)

## Open issues
- 2026-12-11 · Home first screen rendered and verified (1440x900 + 390 screenshots, Apply button above the fold); open issue closed 2026-12-11. — why: render_draft could not run in the earlier run (owner browser allowance spent); this run rendered and measured the deck, capping the drop area (.sr-drop-loaded / first-screen clamp in app/globals.css). (from run_1e8acbd6-21c)
- 2026-12-11 · Slowed Reverb design: home first screen draft exists and passes self_check, but render_draft could not run (owner browser allowance spent); the engineer should render/verify it first thing in the build stage. — why: render_draft returned owner_browser_unavailable:daily_allowance_spent on 2026-12 run; no screenshot proves the drawing, only the static check does. (from run_53f15de9-9c4)

## Lessons
- 2026-12-14 · wrangler dev --local: if an earlier session's workerd still holds the port, curls hit the stale server and look like real behavior (e.g. a false 500 on missing assets) — kill the saved PID first and grep the dev log for  — why: Turn-3 verification on slowed-reverb showed a phantom "500 text/plain" for a preview CSS 404 that was actually the turn-2 server still bound to 8798; after killing it the same request answered an honest 404 at the edge. (from run_30d2db71-86c)
- 2026-12-14 · Domain availability on this site: check registry RDAP directly and verify endpoint authority — rdap.org 404 means "no RDAP route", not "unregistered" (it 404s on .io and .co, and slowedreverb.io turned out to be register — why: 2026-12 domain search for orq_r5i0n2d1qr: rdap.org said slowedreverb.io was free, the .io/.ai registry RDAP (rdap.identitydigital.services) showed it registered; recommendation recorded: slowedreverb.ai (free, exact keyword), backup slowedreverbaudio.com; .com (from run_0772746e-2e3)
- 2026-12-11 · A .ss-container nested inside another feature-line wrapper (e.g. the doc pages' .ss-doc-opening) is sized a second time by app/frame.css's .ss-container rule and lands 36px in from the shared edge; the bypass in app/glob — why: Post-launch finding: privacy opening block at x=156 vs the page's x=120 edge; measured fixed at x=120 on /privacy/ and /terms/ in run_bc555fd4-006 follow-up. (from run_5f5ea08c-12a)
- 2026-12-11 · record_fix only accepts QA checklist ids (A1–A30); post-launch platform findings on this site are not A items — verify them with direct measurement (Chromium, curl, D1 SELECT) in the work log instead, and the passing bui — why: Five record_fix calls for findings B1–B8 were refused in run_bc555fd4; the verified measurements in the log (t5.7–t5.14) are the evidence that stands. (from run_bc555fd4-006)
- 2026-12-11 · The strategist's decided make-now copy for `/` held one Chinese sentence ("本页内嵌浏览器工具…"); the site renders its English equivalent ("The browser tool on this page comes preset: 0.85× speed…") — keep the English, never rest — why: The growth prompt's decided values mixed one Chinese line into otherwise-English copy; the page is English-only and QA check 5 flags mixed language, so the translation is the faithful rendering. (from run_752047e4-8dd)
- 2026-12-11 · Contact form posts to /api/_site/contact (not /api/contact); shipsite_contact_messages stores the contract shape (id "msg_"+16hex, path, payload JSON {name,email,message}, created_at) — migration 0002 reshaped the table  — why: First verification POST to /api/contact answered 405 and wasted a round; QA's contact-row check reads the contract shape directly from D1. (from run_c4716291-590)
