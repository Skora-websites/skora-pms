# Generic-CRUD Write Inventory — sensitive entities

Change: `implement-core-architecture-and-api-improvements` (task 8.2, design D6).
Question: which clients perform create/update/delete against the generic
`/api/v1/:entity` surface, per entity? The registry may only narrow an
entity's `ops` when this inventory proves the callers (or their absence).

Method: grep across BOTH repos for `/api/v1/<entity>` call sites (mobile
`src/crud.ts` + screen call sites; web `lib/crud/web-client.ts` + its
consumers), cross-checked with `doc/audit/API_INVENTORY.md` and the archived
audit (`audit-complete-sk`).

## Result

| Entity | Generic writes available (before) | Callers (both repos) | Verdict |
| --- | --- | --- | --- |
| consultationSymptoms | create/update/delete (STAFF) | **none** | narrow to list/get |
| consultationExaminations | create/update/delete (STAFF) | **none** | narrow to list/get |
| consultationDiagnoses | create/update/delete (STAFF) | **none** | narrow to list/get |
| consultationLabTests | create/update/delete (STAFF) | **none** | narrow to list/get |
| consultationMedications | create/update/delete (STAFF) | **none** | narrow to list/get |
| consultationPrescriptionUploads | create/update/delete (STAFF) | **none** | narrow to list/get |
| patientVitals | create/update/delete (STAFF) | **none** (dedicated mobile/web flows) | narrow to list/get |
| patientMessages | create/update/delete (STAFF) | **none** (dedicated flows) | narrow to list/get |
| medicalCertificates | create/update/delete (STAFF) | **none** (certificates domain service) | narrow to list/get |
| billingLineItems | create/update/delete (STAFF) | **none** (billing service owns totals/GST/ledger) | narrow to list/get |
| ledgerTransactions | create/update (OWNERS) | **none** (ledger posts only inside billing service) | narrow to list/get |
| transactions | create/update (OWNERS) | **none** (income rows written by billing/fulfillment) | narrow to list/get |
| billings | update (STAFF) | **none** on the generic surface (createBill/updateBill actions) | already narrowed; unchanged |
| medicines | create/update/delete (STAFF) | **web admin shop manager** (`app/admin/shop/manage/manager.tsx` — create/update/remove); **mobile reads only** (`src/crud.ts` list + changes pull) | WRITES RETAINED — real callers exist |

## Notes

- The mobile outbox (`src/crud.ts` `enqueueWrite`) has **zero enqueuers** —
  no mobile flow queues generic writes; the offline EMR flow is separate.
- No compatibility adapters were needed: no client depended on a narrowed
  operation. The contract-audit + api-inventory checks gate any future
  caller: a new generic write on a narrowed entity 403s at the registry.
- Medicines keep full CRUD: the admin shop catalogue is the shared surface's
  intended purpose and is not sensitive clinical or financial data.
