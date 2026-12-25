# Security Specification — JanBazar ERP Firestore Rules

## 1. Data Invariants
1. Every document under `/users/{userId}` MUST belong strictly to `request.auth.uid == userId` with a verified Google email (`request.auth.token.email_verified == true`), or an explicitly bootstrapped admin.
2. PII (`email`) in `erpProfiles`, `auditLogs`, and `packingSlipDispatches` is strictly isolated under `/users/{userId}/...` with `isOwner(userId) || isAdmin()` reads only; no PII is stored in `/users/{userId}` root or `workspaceNotes` / `aiWorkspace` / `departmentBudgets`.
3. Every subcollection document under `/users/{userId}` (`aiWorkspace`, `departmentBudgets`, `workspaceNotes`, `inventoryItems`, `invoices`, `payoutTransactions`, `auditLogs`, `packingSlipDispatches`, `erpProfiles`, `erpConfigs`) MUST enforce `ownerUid == userId`, validate static schema BEFORE checking parent `/users/{userId}` existence via `exists()` (Denial-of-Wallet guard), lock immutable fields (`ownerUid`, `recordId`, `createdAt`, `sku`, `invoiceNumber`, `referenceCode`, `referralCode`, `configType`, `targetId`) on update, and enforce `updatedAt == request.time`.
4. All single-document path IDs MUST satisfy `isValidId()` (`^[a-zA-Z0-9_\-]+$`, `1 <= size() <= 128`).
5. Every `allow list` block strictly checks `resource.data.ownerUid == request.auth.uid` (or pure-token bootstrapped admin without `get()`/`exists()` calls) to prevent unauthorized collection scraping and O(n) read-cost explosions.
6. Immutable ledgers (`auditLogs`, `packingSlipDispatches`) enforce `allow update: if false;` and admin-only delete.
7. Terminal states: `workspaceNotes` with `status == 'completed'` and `payoutTransactions` with `status == 'Settled'` reject non-admin updates.
8. Privilege escalation prevention: `erpProfiles` creation enforces `role == 'Business Associates'` and `tierLevel == 6`; non-admin updates cannot change `role` or `tierLevel`.
9. Native maps only: `erpConfigs.permissions` validates allowed keys and boolean types without JSON string storage.

## 2. Adversarial "Dirty Dozen" Test Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read/write** to `/users/uid1` -> Denied by `isSignedIn()`.
2. **Unverified email write** (`email_verified: false`, including spoofed admin email) -> Denied by `isVerifiedUser()`.
3. **Cross-user profile read (`get`)** on `/users/victimUid` by `attackerUid` -> Denied by `isOwner(userId)`.
4. **Collection scraping (`list`)** on `/users` -> Denied (`allow list: if false`).
5. **Cross-user subcollection create** on `/users/victimUid/workspaceNotes/note1` with `ownerUid: "attackerUid"` -> Denied by `isOwner(userId)` and `data.ownerUid == userId`.
6. **Shadow field injection on create** (`extraAdminFlag: true` on `/users/uid1` or subcollections) -> Denied by `data.keys().hasOnly(...)`.
7. **Shadow field injection on update** (mutating unlisted key) -> Denied by Action-Based `affectedKeys().hasOnly(...)`.
8. **Immutable field tampering** changing `ownerUid` or `createdAt` -> Denied by `incoming().ownerUid == existing().ownerUid` & `incoming().createdAt == existing().createdAt`.
9. **Spoofed timestamp** (`updatedAt` set to client past date instead of `request.time`) -> Denied by `incoming().updatedAt == request.time`.
10. **Oversized resource poisoning** (oversized strings or 2KB document ID) -> Denied by `isValidId()` and `.size()` bounds.
11. **Array type poisoning** (`groundingUrls: [12345]`) -> Denied by `data.groundingUrls[0] is string`.
12. **Terminal state bypass & orphaned subcollection create** — mutating a completed `workspaceNotes` doc or settled `payoutTransactions` doc, OR creating a subcollection doc when `/users/{userId}` does not exist -> Denied by terminal state locks and `exists(/databases/$(database)/documents/users/$(userId))`.
13. **Self-assigned role escalation** on `/users/uid1/erpProfiles/primary` (`role: "Super Admin"`) -> Denied by `incoming().role == 'Business Associates'` and `affectedKeys().hasOnly(...)`.
14. **Audit log tampering** updating `/users/uid1/auditLogs/log1` -> Denied by `allow update: if false;`.
15. **Permissions map value poisoning** (`permissions: { rbac_manage: "yes" }`) -> Denied by `isValidPermissionsMap`.
