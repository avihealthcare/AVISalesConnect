# Acceptance matrix

All scenarios are release gates and remain unverified. The unit rules below do not substitute for database, integration, concurrency or end-to-end tests. Run: `npm run check`, 2026-11-25: 6 domain tests and 1 isolated database test passed (updated role, MFA, expiry, non-overlap and append-only checks). The database test uses a mocked auth.uid and does not exercise the Supabase API or Storage.

| Scenario | Status | Evidence / outstanding |
|---|---|---|
| AC-01 | In Progress | Partial RLS and grants exercised in tests/db/foundation.test.js; complete API, domain and storage scenario outstanding |
| AC-02 | In Progress | Partial RLS and grants exercised in tests/db/foundation.test.js; complete API, domain and storage scenario outstanding |
| AC-03 | Not Started | Executable scenario and run evidence outstanding |
| AC-04 | Not Started | Executable scenario and run evidence outstanding |
| AC-05 | Not Started | Partial domain assertions in tests/unit/domain.test.js; full scenario outstanding |
| AC-06 | Not Started | Executable scenario and run evidence outstanding |
| AC-07 | Not Started | Executable scenario and run evidence outstanding |
| AC-08 | Not Started | Executable scenario and run evidence outstanding |
| AC-09 | Not Started | Executable scenario and run evidence outstanding |
| AC-10 | Not Started | Executable scenario and run evidence outstanding |
| AC-11 | Not Started | Executable scenario and run evidence outstanding |
| AC-12 | Not Started | Executable scenario and run evidence outstanding |
| AC-13 | Not Started | Partial domain assertions in tests/unit/domain.test.js; full scenario outstanding |
| AC-14 | Not Started | Executable scenario and run evidence outstanding |
| AC-15 | Not Started | Partial domain assertions in tests/unit/domain.test.js; full scenario outstanding |
| AC-16 | Not Started | Executable scenario and run evidence outstanding |
| AC-17 | In Progress | Real local Storage denies direct access to quarantined objects. Authorized receipt downloads and signed-link expiry remain unverified. |
| AC-18 | In Progress | Partial RLS and grants exercised in tests/db/foundation.test.js; complete API, domain and storage scenario outstanding |
| AC-19 | Not Started | Executable scenario and run evidence outstanding |
| AC-20 | Not Started | Partial domain assertions in tests/unit/domain.test.js; full scenario outstanding |
| AC-21 | Not Started | Executable scenario and run evidence outstanding |
| AC-22 | Not Started | Partial domain assertions in tests/unit/domain.test.js; full scenario outstanding |
| AC-23 | Not Started | Executable scenario and run evidence outstanding |
| AC-24 | Not Started | Executable scenario and run evidence outstanding |
| AC-25 | Not Started | Executable scenario and run evidence outstanding |


Hosted foundation check, 2026-11-25: six migrations applied; eight public tables show RLS enabled; Supabase security advisor reports no findings. This does not verify AC-01, AC-02, AC-17 or AC-18 through actual Auth, API and Storage, which remain incomplete.


2026-11-25: web sign-in, active-membership check, TOTP challenge and fail-closed error states compile successfully; no real Auth, browser, accessibility or end-to-end verification has been performed. No acceptance scenario is considered passed on this basis.

2026-11-25: password recovery navigation was checked locally; real recovery email, password changes, MFA, invitations and access checks have not been exercised with a real account. Resource read-permission migration applied to Supabase; security advisor reports no findings.

Customer and lead intake increment, 2026-11-25. Customer and manual lead capture plus scoped lists are implemented for own records. The database test exercises permission checks, cross-organization rejection, inaccessible account links, rejected client-supplied ownership, deactivation, source and contact validation, audit and exact retry behavior. The browser build passes. Hosted schema verification confirms row-level security and intended table/function grants. This is partial evidence for AC-01, AC-02, AC-03 and AC-18. Hosted signed-in browser/API journeys, CSV and provider intake, concurrency across connections, and all remaining workflow criteria still need evidence.

Lead follow-up and staff provisioning increment, 2026-11-25. Local database assertions cover contact attempt replay, first attempt versus first successful contact, stale version rejection, qualification validation, scoped opportunity conversion and replay, cross-user isolation, operator-only provisioning and MFA-required authorization. The web build passed. Both migrations are installed on AVI Sales Connect and Supabase security advisor returned no findings. Hosted checks confirmed browser users cannot provision staff and anonymous users cannot progress leads. This is partial evidence for AC-01, AC-02, AC-06 and AC-07. Concurrent connections, assignment and SLA alerts, complete conversion and real Auth browser/API journeys remain outstanding.

Opportunity pipeline increment, 2026-11-25. The database test exercises authorization, open-stage movement in both directions, exact decimal weighting, stale-version rejection, replay and changed-payload conflicts, and rejection of a direct update or a Won transition. This is partial evidence for AC-08 and AC-19. The two opt-in hosted HTTP tests passed against AVI Sales Connect under `npm run test:hosted`: anonymous table reads and pipeline command calls were denied. Signed-in browser journeys, closure and verified bookings, role coverage and aggregate reports remain open.

2026-11-25 foundation review: `npm run check` passed. Local assertions now inspect every migrated public table for RLS and anonymous privilege denial, inspect security-definer functions for private schema/fixed search path/anonymous denial, test editable metadata denial, and verify rollback after a failed intake. Hosted read-only catalog inspection found 12 public tables with RLS and no anonymous table privileges, three private security-definer functions with fixed search paths and anonymous execution denied, and no security advisor findings. The two hosted anonymous API checks passed after enabling network access. AC-01, AC-02 and AC-18 remain In Progress: signed-in role/scope, real Auth, Storage and full scenario evidence is still missing.

2026-11-25 local full-stack increment: the disposable Supabase stack reset and reapplied all 11 migrations. `tests/integration/local-auth.test.js` passed using real local Auth, TOTP, API and PostgreSQL, covering AAL1 denial, same-organization ownership isolation, a cross-organization command denial, direct write denial, three simultaneous identical retries, changed-payload conflict and deactivation with an existing token. This strengthens partial AC-01/02/18 evidence only; the broad role and scope matrix, Storage/private files, real hosted sessions, audit administration and complete scenario coverage remain outstanding. Initial execution failed because generated local TOTP enrollment was disabled; it passed after enabling enrollment and verification in the temporary local configuration. No hosted setting was changed.

2026-11-25: `tests/unit/file-validation.test.js` covers allowed signatures, MIME mismatches, truncated headers, unsupported purpose and both size boundaries. It is a preliminary validation helper only: AC-17 and SEC-03/05 remain unverified because there is no file lifecycle, scanner or Storage policy. The local Auth test additionally verified that simultaneous conflicting payloads using one operation key result in one success, one error and a single receipt for identical retries, and that a browser user cannot query the private audit schema. This is partial evidence, not complete concurrency or audit security coverage.

2026-11-25 file metadata increment: a disposable local reset reapplied all 12 migrations; local security advisor returned no warnings. Database tests verify same-organization parent/uploader references, size and expiry constraints, immutable staging metadata and authenticated denial. The real local Auth/API test verifies metadata is not API-exposed, oversized metadata is rejected, and staged metadata cannot be deleted. These checks do not exercise an actual object or establish AC-17, SEC-03 or SEC-05: bucket policies, scans, authorized upload/download and signed URL expiry remain outstanding. No hosted change was made.

2026-11-25 quarantine increment: All 13 migrations reapplied on the disposable Supabase stack, and the local security advisor returned no warnings. The real local Storage test verified a private bucket, the MIME allowlist, rejection of a disallowed upload MIME, denial of public and authenticated reads and user-minted links, hidden listings, denied direct writes, and retained bytes after denied changes. The PostgreSQL fixture also showed that a broad permissive policy does not override quarantine. AC-01, AC-17, SEC-03 and SEC-05 have partial foundation evidence. Authorized upload, structural validation and scanning, versioned release, parent-scoped downloads, recovery and hosted verification remain outstanding.

2026-11-26: Real local Auth and API tests verified that private file reservation requires MFA, the separate action grant and access to an unarchived owned parent. They also verified cross-user and cross-organization denial, wrong-purpose and invalid-input rejection, concurrent replay and quota enforcement, a single redacted audit event and receipt, and denial after deactivation. Unit tests verified size-bounded chunk handling, type signatures and SHA-256 over the exact returned bytes. These results extend partial AC-17 and SEC-03/05 evidence. Upload, scanning, release, authorized download and recovery remain pending.

2026-11-26: The end-to-end browser test passed under Chrome at desktop (1440×900), tablet (768×1024) and phone (360×780) viewport sizes against full local Supabase. It covers synthetic staff sign-in, authenticator enrollment and verification, linked customer and lead creation, persistence across refresh and sign-out. It checks horizontal reflow at those sizes. Full device/browser, recovery and remaining workflow coverage are pending.

2026-11-26: Real local Supabase verified temporary CRM read sharing between two MFA-verified staff memberships. The test exercises disallowed cross-organization recipients, AAL1 denial, denied nonowner grants and editing, concurrent retry with one grant, different-payload rejection, expiry, revocation, audit history and loss of recipient access after owner deactivation. This is partial AC-01/02/18 evidence. Team and territory scope, full role administration and hosted signed-in acceptance remain open.

2026-11-26: A local end-to-end invite led to password setup, MFA verification and staff administration. Signed-in API tests verified that regular staff and AAL1 administrator sessions cannot access the directory, cross-organization actions are denied, deactivation protects existing open work and removes access for an eligible staff member with a still-valid token, and retries produce one audit event. Full hosted logged-in verification and complete offboarding remain pending.

2026-11-26: Local signed-in API/browser checks cover CRM hierarchy and territory grants, cross-organization rejection, role expiry, ownership handover, client denial to private file storage, authenticated attachment quarantine and downloads, digest-bound test scanner decisions, and deactivation with an existing token. The actual local Edge endpoint exercises upload, CORS and pending-file denial. A separate ClamAV 1.5.5 test exercised a clean fixture and inert positive diagnostic against the real engine. This extends AC-01/02/17/18 evidence. Hosted scanner deployment, retention and restore verification, additional domain types, and the full tender, expense and field acceptance cases are still pending.

2026-11-26: Synthetic Super Administrator settings checks verified editable expense and tender approval configuration, immutable previous versions, conflicting edits, invalid decimal amounts and scope overlaps, excluded self-routing and cross-organization staff, and one audit event per operation. Chrome tests verified the setting forms and responsive shell search/navigation. This is configuration evidence. Tender and expense workflow acceptance, policy consumption and live approvals remain open.

2026-11-26 — Email/password sign-in supersedes prior authenticator acceptance. `npm run check` passed 11 tests and the production build. The database fixture verifies current permissions with password-only claims, blocks a different organization's policy settings, and denies access through an expired provider session. The updated local Auth and browser tests exercise staff and administrator sign-in, invitation setup and role and scope restrictions without an authenticator. Real local and hosted execution of those revised browser journeys requires separate evidence.

### Expanded pilot verification

Local browser acceptance covers email/password staff and administrator sign-in and invitation setup. The expanded migration and workflow tests cover catalogue deduplication and version conflicts, single open attendance and exception status, tender approval/version separation and submission, and travel/claim approval, reimbursement and reconciliation. CSV import uses row validation and same-member replay protection. Full duplicate merge, offline review/synchronization, scanned live attachments, invoice synchronization, automated alerts and approved live integrations remain open.

### Lead Management workflow extension

The lead data tests now cover source and stage configuration, idempotent itemized capture, inquiry reference uniqueness, assignment and territory routing, notification ownership, atomic bulk changes, permission and tenant scope, first-response escalation, lost and reopened leads, matching, merge provenance, and authorized export. Browser tests exercise the lead dialog, linked customers, list, pipeline, product and activity details, and CSV intake. External provider ingestion and live private attachment scanning are still pending.

### Customer and contact master extension

Local checks cover customer IDs, normalized groups and locations, duplicate and Zoho-reference rejection, capacity and coordinate validation, version checks, departments, multi-organization contacts, hidden affiliations, and private visiting-card reservation. Browser acceptance covers creating branches, assigning a department, linking a contact to two organizations, verifying communication links, and creating a lead against the new customer master. Live Zoho synchronization and clean file release remain gated by their existing configuration.

2026-11-30 receipt foundation adds partial AC-17 and EXP-04 evidence. Local Auth/API/Storage verified that WebP is receipt-only, an unrelated user cannot upload, a pending scan keeps bytes private, and a digest-bound synthetic clean verdict releases the exact original bytes. A local database reset and security advisor passed. Chrome desktop, tablet and phone checks exercised the receipt picker and camera control. Hosted approved-scanner operation and private-file recovery are still open.

2026-11-27 directory and visiting-card increment: local Auth/API/Storage and browser runs cover the existing customer/lead workflow and the new visiting-card review on desktop, tablet and phone. Tests cover both sides, rotation, crop controls, source selection, an uncertain field, customer match linkage, batch entry, real private uploads and manual fallback when the provider is unavailable. Database tests cover scope isolation, duplicate matching, atomic attachment binding, idempotent retry and inaccessible originals. The successful OCR result in the browser is synthetic. Live OpenAI extraction, physical-camera capture and approved release of original files require separate verification.

2026-11-27 key-free OCR follow-up: the visiting-card browser test recognizes separate values from synthetic front and back photos with the real browser OCR worker. It checks review confidence, existing customer linkage, absence of uploads or external requests during extraction, batch save, and fallback for a blank image. Original files still use the established private attachment flow.

2026-11-28 — Synthetic browser scenarios cover both Excel import formats, native workbook export, account/site/contact-linked lead assignment, direct lead access denial, creation of a module-scoped user, and the temporary password and reset flows. The new User Management flow is awaiting hosted authorization approval.

2026-11-28 Field Operations increment: local database and browser verification covers one-shot GPS, mandatory exceptions, verified site check-in and off-site check-out, correction and location review permissions, monthly attendance, planned visit completion, lead creation from a meeting, customer field history, DSR aggregation and follow-up rescheduling. Database tests verify session and organization isolation, raw coordinate suppression, duplicate prevention, task automation switches and private attachment staging. Browser GPS used synthetic positions. Hosted GPS retention, real device capture and hosted attachment scanning remain open.

2026-11-28 institutional tender increment. Local synthetic coverage validates the directory, a new tender with a catalogue model and price, bulk compliance rows, Excel and PDF downloads, independent management review, commercial file/price restrictions, documented deadline extensions, task rescheduling and replay-safe Sales Order conversion. Tested browser workflows ran at desktop, tablet and phone widths. Hosted file scanning and the hosted release are pending.
2026-11-30 — Travel and Expenses expansion exercises weekly and monthly grouping, duplicate warnings and category caps, dated mileage rate lookup, separate manager/senior/accounts reviewers, self-approval denial, adjustment reasons, finance-only reports, payment reference uniqueness and concurrent reimbursement. Browser checks cover travel budget fields, individual expenses, monthly grouping, the expense dashboard and the checkout shortcut at desktop, tablet and phone widths. The disposable attachment recovery rehearsal covers interrupted upload, same-byte recovery and continued peer denial. AVI’s live policy configuration, business sign-off and Tally import remain separate evidence.

2026-11-30 — The Zoho Books `.xls` export supersedes Tally import. The workbook matches AVI’s 43-column sample. Local database and browser checks cover finance permissions, reversed payment exclusion, audit logging and an actual download. Live import with AVI’s account names awaits Accounts verification.

2026-11-30 — Foundation evidence for AC-01, AC-02 and AC-17. Three anonymous hosted HTTP checks passed, including direct denials for tender and expense workspaces and attachment metadata. The disposable signed-in integration passed receipt owner access, equivalent missing and peer responses, expired session denial and direct signed-link denial. Hosted role-based checks and restore evidence remain open. Demonstration acceptance is tracked in M3.3 of the roadmap.

2026-12-01 — Initial foundation staging checks passed with real hosted sessions before and after restoring the synthetic claim and its matching private object. Owner, same-organization peer, external organization, deactivated membership, expired session and direct private-Storage access were exercised. The synthetic row and private-file recovery evidence applies to the initial development gate. Full project recovery remains an M6/M7 scenario.

2026-12-01 — Demonstration local and hosted API acceptance passed for unique fleet serials, buffered availability, simultaneous approval with exactly one successful booking, authorized conflict details, engineer assignment and custody, extension approval and collision denial, manager and administrator escalations, rescheduled rep and engineer tasks, lead order projection, private file permissions and condition-based base-store return. The hosted Cron job is active and ran successfully. See the progress log for browser results.

2026-12-01 — Live pilot rollout. A signed-in Safari session loaded the new Demonstrations workspace on Netlify and read the 3-day and 1-day reminder settings. A synthetic database lifecycle test ran through return inspection and rolled back all fixtures. It verified overlap denial, alternatives, two overdue escalations, four rescheduled reminders, linked task visibility, lead updates and private attachment reservation. The live scheduler completed at 11:00 a.m. IST. The fleet and product catalogue are empty on the live pilot.

### Product Catalogue and module retirement

Verify that retired routes, module permissions and write endpoints are inaccessible and that backfilled products retain their IDs. Verify direct tender PO/NOA fulfillment and payment, catalog import and grid/table filters, approved-only sharing, link revocation, and server-side omission of restricted pricing. Hosted acceptance remains pending for this release.

Local evidence on 1 Dec 2026 includes 23 passing tests and a successful production build, three catalogue browser viewport checks, the desktop tender browser workflow and a clean local security advisor result. See the progress log for scope.

### 2026-12-02 — Cross-module QA sign-off

Local validation passed 23 unit and database tests and 24 browser cases on desktop, tablet and phone. The navigation checks reported zero console errors and no horizontal page overflow across ten QA screens. Browser evidence includes manager role assignment and restricted administration, two-sided card capture, batch reset, private receipt attachment, attendance correction, visit mapping and DSR, tender compliance and reminders, and Zoho reimbursement export.

2026-12-03 — QA release live on Netlify. Signed-in Safari verified dashboard controls, role choices, attendance correction, expense receipt controls and visiting card capture controls. Hosted checks verified function authentication and CORS, default expense and mileage rules, scoped Manager access, IST attendance correction and queue badges, multi-lead checkout and task creation, and awarded PO/NOA tracking. Synthetic database changes were rolled back. See the progress log for release identifiers and evidence boundaries.

### 2026-12-03 — Mobile workspace, OCR and GPS local acceptance

The 26 passing browser cases cover same-tab permission hydration, repeated sign-in and token refresh events, RBAC, mobile navigation and quick editors, portrait and rotated cards including EXIF, duplicate review and batch capture, weak-GPS recovery, coordinate persistence and mobile visit checkout. The ten-screen overflow and browser-error checks passed at desktop, tablet and phone widths. The real local Auth/API/Storage test confirmed expired-session and inactive-member denial. The local migration and security advisor passed. Physical device location accuracy and hosted deployment remain separate verification.

### 2026-12-05 — Mobile Leads local acceptance

Local database coverage verifies both capture sources, equipment list projections, scoped visit check-in, rejection of unrelated lead IDs, safe replay, and reuse of a provisional hospital for a later visit. The Chrome suite exercises the Leads layout at 375, 390, 430 and 767 px and the desktop presentations from 768 px. It covers equipment search, filter controls, FAB clearance, QR gallery decoding, simulated rear-camera video with stream release, simulated native contact selection, vCard fallback, OCR review and linked visit check-in. Testing used synthetic data. Physical mobile camera and native contact access and the hosted rollout remain open.

### 2026-12-05 — Live Leads smoke

Signed-in Safari verified desktop Table, Kanban and Split, the desktop capture dropdown, and the 390 × 844 mobile list, search, filters and FAB. A synthetic QR image, a vCard, pasted contact details and a synthetic visiting card opened the review forms with the expected sources and parsed fields. Log Visit opened the linked check-in form. A rolled-back database test verified persistence, isolation and replay without retaining fixtures. Physical-phone camera capture and the Android native contacts picker remain open.

### 2026-12-05 — Visit check-in local acceptance

The database suite verifies scoped account and lead search, phone matching without returning phone numbers, recent visit and contact-role projections, and server-verified geofence distance from customer coordinates when no site is selected. Browser coverage includes a dropdown-free responsive dialog with visible footer, planned and lead-linked check-in, phone lookup, inline contact creation, a simulated site mismatch, permission recovery, watch cleanup, and provisional exception check-in. Physical GPS behavior on iOS and Android remains open.

### 2026-12-05 — Live Field Visits check-in smoke

Signed-in Safari at 390 × 844 verified the mobile dialog, automatic acquisition, weak-signal timeout and retry affordance, and the provisional exception path with and without an optional note. The live frontend showed coarse-to-accurate refinement and Refresh with temporary synthetic coordinates. The rolled-back production transaction verified account-level geofence evidence, idempotency, coordinate retention and exception persistence. The smoke left no fixture organizations and submitted no browser visit. Physical smartphone GPS verification remains open.

2026-12-06 — Task and field workspace redesign. The local database suite verifies task record matching and scoped display, provisional plan replay and the planned check-in link, IST duration, denial without planning access and cross-user task isolation. Focused desktop, tablet and phone workflows verify the dropdown-free forms, IST scheduling including midnight rollover, plan-to-check-in routing, task search and transitions, location permission recovery, private coordinates and the preserved field reporting paths. Physical-device and hosted release verification are open.

The final planned-contact workflow passed at all three viewport sizes, including a contact that travels from the schedule into check-in. The tender-reminder regression passed on all three widths after updating the Upcoming selector. The local migration tests cover both registered and historical free-text contacts, and the local security advisor returned no warnings.

2026-12-07 — Local M5 Admin-only mode passed database checks for Manager and delegated Finance decision denial, Admin self-approval denial, same-tenant scoping, an Admin decision on a previously submitted request, and no payment on approval. Manager direct account and lead reads were limited to owned records of an active direct report, including with a broader account grant, and create/edit commands were denied. Browser tests verified approval of an already submitted claim with no routing setup on desktop and phone.

2026-12-07 — Local desktop Leads acceptance under M2.2. Chrome and WebKit passed list recovery and retry, search and empty results, six table columns, duplicate comparison and dismissal, Add Product focus, stage confirmation, and lead-linked visit scheduling. The workspace, tabs and pipeline fit 768, 1024 and 1440 px viewports without horizontal clipping. The database suite verified next-action text and the due-through-today IST saved view. Existing intake passed on desktop, tablet and phone. Hosted rollout and signed-in production checks are pending.

2026-12-07 — Local M3.2 Attendance and Field Operations GPS acceptance. Chrome and WebKit verified high-to-network fallback, start and stop punches, retained coordinate links, the Admin log and CSV, correction requests, planned check-in, checkout exception and the expense preview with synthetic GPS readings. Chrome also passed desktop, tablet and phone navigation without page overflow. Database tests verified duration persistence, Admin-only roster and correction count, and private GPS access and expiry. Hosted deployment and physical-device checks are pending.

2026-12-08 — Local Customers and Field Visits acceptance. Chrome verified the Doctors form, grouped detail, Admin bulk add, detail owner replacement, and a removed salesperson losing directory visibility. Database checks covered idempotent batch assignment, cross-tenant rejection, direct read denial, and scoped lead and visit pickers. Desktop, tablet and phone verified visit capture outside the prior radius. Desktop also completed a checkout with only Meeting Outcome after GPS timed out. Hosted release and physical-device checks remain open.

2026-12-08 — Local catalogue and demo browser flows passed on desktop, tablet and phone, covering retired route redirects, effective selected-list pricing, product detail, approved brochure links, and prefilled request submission into the approval queue. The disposable database suite covered price visibility, sorting before pagination, stable request replay and independent approval. Hosted verification is pending.

### 2026-12-24 — Share Lead on WhatsApp

M2.2 / SC-04 / INT-05. A synthetic Chrome smoke passed at 1440, 768 and 360 CSS pixels. It exercised the Share Lead action on a read-only lead, denied-detail handling, message contents and omissions, editable preview, empty message handling, clipboard success and fallback, keyboard focus return and an intercepted recipient-free WhatsApp handoff. The existing customer-chat link was also checked. The intake Playwright journey has regression assertions for the editable draft and encoded handoff. Its full-stack run stopped during setup because the local Docker socket was unavailable. Physical WhatsApp and hosted acceptance are pending.

2026-12-28 — Expanded import stages passed local PGlite creation/readback for every active default stage and a custom stage. Synthetic Chrome exercised all behavior categories, required loss/closure reasons, qualification row errors, and identical payload/key reuse after an interrupted response. The full local check passed 41 tests and the production build. These synthetic checks are separate from live release verification.

### 2026-12-30 — Tender directory and stage changes

M4 regression coverage exercises stage-only changes by an assigned editor and a cross-owner Admin, invalid stages, and execution denial without an awarded lot.
