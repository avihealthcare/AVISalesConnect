# Permissions — partial foundation

> Some entries below describe earlier increments and may be superseded by later entries. For the current gate and session handoff, see [PROGRESS.md](PROGRESS.md) and [ROADMAP.md](ROADMAP.md).

Deny by default. Every online read and command must check active membership, organization, action and record scope, including old and new rows. Role management does not imply commercial, financial or self-approval authority. Sales Operations intake scope does not grant receipt access; Accounts reimbursement authority does not grant manager approval or editing visit GPS. Tender access is assignment and tab scoped. Customer access derives from assignment or scoped linkage. No claimant may approve their own claim, including an administrator or MD. Unconfigured authority means no approval.

Implement explicit grants plus RLS, protected columns/command-only sensitive writes, private file parent checks, fixed search paths for privileged routines, and audit. Direct API, storage, views, functions, inactive membership and cross-organization denial must be tested before business features are exposed. The first migration enforces active-member self reads and owned-resource reads; subsequent migrations restrict profile edits and require an explicit resource read permission in addition to ownership. Tests in tests/db/foundation.test.js exercise same-organization and cross-organization isolation, deactivation and denied direct writes in PGlite. This describes the initial RLS policy. Later migrations extend it with action permissions, file policies, administrative commands and audit.


The foundation tests exercise limited profile updates, effective role grants, expired grants, grant tampering and append-only audit records using simulated claims. The current application accepts an authenticated email/password session for all staff and administrators. Authorization still requires the relevant active membership, effective grants, record scope and command checks. Sensitive file and policy settings operations also verify a live provider session.

On 2026-11-25 the resource read policy was tightened to require an effective `<resource_type>.read` permission as well as active ownership; the database test rejects ownership without permission. Hosted policy presence and security advisor were checked, but direct API, signed-in user and storage tests are still outstanding.

2026-11-25: Preliminary file byte validation grants no permissions and exposes no file path or upload endpoint. All future file operations remain denied until parent-scoped authorization, staged upload, validation, scanning, finalize and recovery are implemented and tested against actual Storage. A signature match is not a safe-file determination.

2026-11-25: `private.file_upload_stages` has RLS enabled and no PUBLIC, anonymous or authenticated table privileges or policies. Its immutable records are not an authorization mechanism. The migration does not create a bucket or grant any file access; all upload/download/listing and scan/finalization paths remain unimplemented and unavailable.

2026-11-25: The `avi-file-quarantine` bucket is private. Anonymous and authenticated roles are denied every object operation there, even if a broad permissive policy applies. There is no exception for the uploader, parent owner or an authenticated application session. Trusted local Storage access is used in testing to prove that an object actually exists behind the access boundary. Upload authorization, scanning, file version release and parent-scoped retrieval remain pending.

## File reservation permission

| Operation | Required authority |
| --- | --- |
| Reserve business document metadata | Active organization membership, ownership of an unarchived account, lead or opportunity, its read permission, and `file.stage` |
| Reserve receipt metadata | Active organization membership, ownership of an unarchived expense resource, its read permission, and `file.stage` |
| Read stage metadata or access quarantine objects as an application user | Denied |

`file.stage` is unassigned by default. The stage UUID provides no file access. The reservation command checks the same permissions on retries.

## Explicit customer and lead shares

An active owner with the module's read permission and its separate `account.share` or `lead.share` action can grant or revoke temporary read access to that exact CRM record for another member of the same organization. The permissions are unassigned by default. The recipient must have active membership and current module read access. Sharing a lead grants visibility to its existing contact-attempt records through the lead policy. It grants no access to the linked account, opportunities, files or editing commands. Account sharing similarly does not grant access to linked leads. Team, territory and distributor permissions remain separate work.

## Pilot Super Administrator

This role can view the organization's staff directory and deactivate eligible staff. Direct browser writes to memberships are denied. The operator bootstraps at most one initial administrator per organization. Deactivation is audited and is rejected for the acting administrator, another active super administrator, a different organization and members who own open records requiring reassignment.

## Team, territory and staff lifecycle controls

Customer and lead scope expansion requires a base read grant and a separate scope permission. A reporting-chain read follows active memberships. A territory read needs both a member assignment and a record assignment for the same organization. Organization-wide read is explicitly separate for each module. These scopes confer no write or financial authority and do not let shared or scoped readers retrieve files.

Delegation and scope administration require separate privileges. Scope administrators cannot grant themselves a territory or make themselves the recipient of a reporting change. Changing another owner's record territory requires organization-wide read for its module. Only operator-marked roles with no staff administration permission can be granted or revoked through the application command. Handing over CRM records requires both reassignment and deactivation authority, an active successor with the required module grants, and audit for every transferred record.

## Private attachment access

File staging, scanned download and the parent read permission are separate grants. Attachment lists require the current parent owner and a live Auth session. The trusted server checks those permissions again before serving any bytes and rechecks the session after reading Storage. The server and scanner authenticate to each other. Direct Storage access and access to unscanned or rejected bytes remain denied.

## Policy settings

The organization's Super Administrator can read and save expense policy and tender approval revisions with a live Auth session. This grants no ability to approve an expense or tender. The server rejects out-of-organization staff, inactive approvers, repeated approval routes, explicitly scoped self-approval and competing expense rules. A later approval command must independently validate the actor and record the exact policy revision used.

### Pilot sales and field modules

The Super Administrator receives the pilot workspace permissions. The separate delegable Field Sales role grants own attendance, visits, planning and tasks, scoped CRM reads, visible parent site/contact access, and read access to the product catalogue. Each workspace command requires an active member with its module permission and validates parent access. GPS events and personal sales targets are scoped to their owner. Tenders and expenses additionally use independently assigned approval routes, which enforce actor separation in their command handlers.

### Lead Management

Intake staff retain own-record creation and write access through their existing lead grants. Team, territory and explicit share grants provide read access. Lead managers can assign and review duplicates across their organization. Reopening and detailed export use separate permissions. Super Administrators receive the workflow, export, and settings permissions. Lead notifications go to the affected memberships and the response queue only displays records the viewer can read. Private documents retain the existing independently scoped file permissions.

Share Lead prepares one message from a lead whose scoped detail is already open, including when the detail is read-only. The dialog has no public route or server command. WhatsApp receives the reviewed text only when the user chooses Open WhatsApp. The user selects the recipient and sends in WhatsApp.

### Customer and contact data

Customer Master uses the same account IDs and account read scopes as lead intake. Super Administrators receive the separate customer-management permission for organization-wide updates and salesperson assignment. Contact reads require both contact permission and a visible linked customer. The directory shows only visible affiliations. Editing requires contact write access, the relevant owner or manager authority and access to the primary account. A user can edit the visible affiliations without removing links outside their account scope. Visiting cards use contact-scoped private file permissions and the existing scan-and-release workflow.

The Leads workspace offers browser OCR to staff who can create leads. Card staging and save require active lead creation and lead read permissions. Directory matches apply the existing customer and contact visibility rules. Hospital linkage retains the existing command's ownership check. Contact linkage additionally checks that the visible contact belongs to the selected customer when one is specified. Attachment metadata follows the visibility of its lead. Original files in `lead-cards` are inaccessible to anonymous and authenticated Storage clients, even if a wider permissive policy is added.

Lead list, detail and direct REST reads are restricted to the active owner, creator or organization lead administrator. Team and share permissions no longer broaden lead visibility. Standard users create and assign leads to themselves. Organization administrators retain reassignment and audited archival. Customer/site/contact access continues to respect account and branch scope. The Users interface replaces legacy navigation aliases with Customers and assigns baseline action grants per selected module. Existing roles are inferred until an administrator saves a user’s access matrix.

Field Operations requires a current session, an active organization membership and the specific module permission. Employees can punch attendance, check in and check out for themselves. A manager's review and team views are limited to active reporting lines. Super Administrators can review across the organization. Attendance corrections and report acknowledgements exclude self-review. Field settings are Super Administrator only. Approved summaries expose accuracy, distance and exception reasons. Raw coordinates are private to the database, including on legacy API reads. Visit attachments use the existing file permissions and quarantine.

The Tenders module is listed under Catalog & Sales. Tender membership and assignment, an independent approval route or an applicable organization-wide grant determine record access. The separate `tender.financial` permission or audited explicit User Management grant permits commercial views and edits subject to existing record scope. Technical users receive redacted payloads from the server. Commercial and unclassified attachments require financial access. Clean technical documents stay available to authorized technical users. Tender exports are enabled by `tender.export` or the Super Administrator role.
Travel & Expenses is a Field Operations module. An active member can create own drafts and see own reports. Reporting lines and explicit effective policy routes determine reviewer assignments. The claimant, reporting reviewer, senior reviewer and Accounts reviewer must remain independent at every decision. An audited Expense Finance Access grant or administrator role permits expense settings, organization expense analytics and payment exports. A finance grant alone does not assign a claim. Source receipts of grouped claims remain accessible only through the selected receipt and existing claim scope.

## Demonstration Management

`demonstrations` remains the User Management module slug. An active member with the module can see operational fleet availability, but can see booking customer, rep and dates together only when the underlying booking is readable. An out-of-scope booking appears as an occupied period with alternative serial numbers. Sales may request and update feedback or request extensions only for demonstrations in their scope. Service inspection and installation commands require an assigned engineer with the service action, or an authorized manager. Fleet writes require a management action. Approval and escalation access is scoped to the responsible salesperson's reporting manager or an administrator. Approvers cannot decide on their own requests. Appointment and reassignment must only select active memberships in the same organization. Private demo attachments, customer and lead history and timeline reads reapply parent access on every request.

Grant engineers **Demo Service Access** in User Management after enabling Demonstrations. The service grant is recorded in the audit log. It permits assignment as the service engineer and inspection work only on that engineer’s assigned records. Removing the grant removes assigned engineer access immediately. Managers are resolved through the salesperson's current reporting line. Only Administrators may change the organization-wide buffer and reminder offsets.

## Product Catalogue

An active organization session and Products access are required. Admins manage products, prices, literature approvals, imports and exports. Admins have both sensitive pricing permissions automatically. The Product Access controls in User Management grant floor and distributor price visibility independently. Catalogue queries omit unauthorized fields, lists and tiers. Users with lead creation permissions or an explicit literature-sharing grant can prepare shares for approved documents on active products. The anonymous literature endpoint returns the approved document for a valid token only. Private catalogue tables deny direct application access.

### QA manager and map access

User Management offers Standard User, Manager and Admin. The Manager role extends lead visibility through explicit reporting lines and keeps each module grant separate. Reporting Manager changes reuse the audited staff-scope command with active membership and cycle checks. Task and approval badges use scoped aggregate counts. Visit map coordinates are available to Managers for accessible reporting-team records and to Administrators for accessible organization records, with the server excluding expired GPS evidence.

### Mobile workspace and location evidence

The session-scoped access response supplies role, enabled modules, active membership and tender financial visibility to the root workspace. Tab-local caching only affects what navigation renders. Database commands continue to check current grants and live sessions. Mobile tabs, the More sheet and shortcuts use these grants, and each existing editor still checks its own server capabilities. The coordinate lookup requires an active signed-in employee with the relevant attendance or visit read permission. A point is visible to its owner or an authorized manager or admin within the record's existing scope. The lookup excludes archived records and expired points. Ordinary field lists still omit raw coordinates.

### Mobile Leads capture and field shortcuts

The Leads capture menu follows the scoped `lead.create` result. QR and phone imports pass reviewed fields through existing lead creation, source validation, auditing and idempotency. Raw QR and contact input stay on the device. The existing private visiting card upload path applies to saved card images. The Log Visit shortcut requires Field Visits module access, `visit.read` and `visit.create`. The existing command revalidates the lead and customer scope and requires GPS evidence or a documented location exception. For unlinked prospects, the provisional hospital name comes from the visible lead. An active actor's existing provisional account for that lead may be reused for a repeat visit.

### Check-in target picker

Visit target discovery requires an active member with `visit.read` and `visit.create`. Account and lead choices also pass the existing record visibility rules. Coordinates used to suggest nearby hospitals belong to permitted sites. Phone numbers are matched without exposing them in the search result. Inline contact creation still requires the existing contact and customer permissions, and check-in still validates its related records and GPS evidence on the server.

### Task and visit workspace redesign

Plan Visit target discovery requires a live session with `visit_plan.read` and `visit_plan.create`. Account, lead, contact and task reference results retain their existing visibility checks. Provisional plans reuse the audited visit command, including link validation. A provisional contact name stays in the visit context. The separate Add Contact action keeps its existing permissions. Task assignment and state changes continue through the existing versioned field commands. The sidebar refresh uses the existing scoped queue aggregate.

The redesigned expense workspace gives active administrators same-organization claim and travel visibility. Reviewer and finance buttons remain assignment-bound. Private receipt access still requires the existing file and claim scope. Admin-only mileage changes are enforced when publishing a policy revision, including through the existing settings endpoint. Other members continue to read applicable mileage rates through the scoped calculator.

For organizations with Admin-only expense approval enabled, only an active Admin with a live session may approve, reject or request clarification on another user's submitted expense or travel request. Existing reviewer assignments do not confer approval rights in this workflow. A Manager can submit and see personal expenses and travel requests. Their team CRM scope is read-only and limited to leads and customers owned by active salesperson direct reports.

The desktop team Attendance roster, its territory and designation fields, and the organization-wide pending correction count require the existing attendance read permission and an active Admin membership. Map links and CSV coordinates still use the per-record GPS accessor and respect expiry. Non-admin attendance and correction visibility follows the existing server scope.

Customers use owner membership on direct table reads and scoped CRM lookups. Legacy account shares and territory grants no longer independently authorize a salesperson. Active Admins see the tenant directory and alone can use the batch assignment. Existing read-only Manager access remains limited to direct-report-owned accounts. GPS evidence retention and access rules are unchanged.

The Opportunities and Reports workspace grants are retired. Customer directory and detail omit opportunity statistics and rows. Catalogue sorting and starting prices use the same list visibility grants as catalogue detail. Demo requests use the existing customer ownership scope and approval requires server-issued `can_approve`; a requestor or responsible salesperson cannot approve their own request.

### 2026-12-30 — Tender directory and stage changes

Direct stage selection uses the existing tender editor check for the assigned executive or an Admin with tender access.
