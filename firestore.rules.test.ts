/**
 * Phase 0 Security TDD Specification & Rule Verification Harness
 * Verifies the "Dirty Dozen" adversarial payloads and structural invariants
 * declared in security_spec.md and firebase-blueprint.json against firestore.rules.
 */
import fs from 'node:fs';
import path from 'node:path';

interface DirtyDozenCase {
  id: number;
  name: string;
  targetPath: string;
  payload: Record<string, unknown>;
  expectedOutcome: 'PERMISSION_DENIED';
  requiredRuleGate: RegExp;
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read/write on user workspace',
    targetPath: '/users/uid_alice',
    payload: { auth: null },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /function isSignedIn\(\)\s*\{\s*return request\.auth != null;\s*\}/,
  },
  {
    id: 2,
    name: 'Unverified email spoofing admin account',
    targetPath: '/users/uid_victim',
    payload: { auth: { uid: 'spoof', token: { email: 'makzare1463@gmail.com', email_verified: false } } },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /request\.auth\.token\.email_verified == true/,
  },
  {
    id: 3,
    name: 'Cross-user profile get',
    targetPath: '/users/uid_victim',
    payload: { auth: { uid: 'uid_attacker', token: { email_verified: true } } },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /function isOwner\(userId\)\s*\{\s*return isVerifiedUser\(\) && request\.auth\.uid == userId;\s*\}/,
  },
  {
    id: 4,
    name: 'Collection scraping list on /users',
    targetPath: '/users',
    payload: { operation: 'list' },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /match \/users\/\{userId\}[\s\S]*?allow list:\s*if false;/,
  },
  {
    id: 5,
    name: 'Cross-user note create with spoofed ownerUid',
    targetPath: '/users/uid_victim/workspaceNotes/note_1',
    payload: { ownerUid: 'uid_attacker', module: 'inventory', title: 'Hijack', content: 'x', priority: 'high', status: 'open' },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /data\.ownerUid == userId/,
  },
  {
    id: 6,
    name: 'Shadow field injection on create',
    targetPath: '/users/uid_alice/workspaceNotes/note_2',
    payload: { ownerUid: 'uid_alice', module: 'billing', title: 'Legit', content: 'Note', priority: 'normal', status: 'open', isAdmin: true },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /data\.keys\(\)\.hasOnly\(/,
  },
  {
    id: 7,
    name: 'Shadow field injection on update',
    targetPath: '/users/uid_alice/workspaceNotes/note_2',
    payload: { title: 'Updated', ghostFlag: true },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(/,
  },
  {
    id: 8,
    name: 'Immutable field tampering (ownerUid / createdAt)',
    targetPath: '/users/uid_alice/workspaceNotes/note_2',
    payload: { ownerUid: 'uid_other', createdAt: '2020-01-01T00:00:00Z' },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /incoming\(\)\.createdAt == existing\(\)\.createdAt/,
  },
  {
    id: 9,
    name: 'Spoofed client timestamp on write',
    targetPath: '/users/uid_alice/departmentBudgets/commerce_pos',
    payload: { updatedAt: '1999-01-01T00:00:00Z' },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /data\.updatedAt == request\.time/,
  },
  {
    id: 10,
    name: 'Oversized ID / string resource poisoning',
    targetPath: `/users/uid_alice/workspaceNotes/${'a'.repeat(2048)}`,
    payload: { content: 'x'.repeat(5000) },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /id\.size\(\) <= 128 && id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/,
  },
  {
    id: 11,
    name: 'Array element type poisoning in groundingUrls',
    targetPath: '/users/uid_alice/aiWorkspace/ai_1',
    payload: { groundingUrls: [12345] },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /urls\[0\] is string && urls\[0\]\.size\(\) >= 1 && urls\[0\]\.size\(\) <= 500/,
  },
  {
    id: 12,
    name: 'Terminal state mutation on completed note & orphaned subcollection write',
    targetPath: '/users/uid_alice/workspaceNotes/note_done',
    payload: { existingStatus: 'completed', nextTitle: 'Tampered after completion' },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /existing\(\)\.status != 'completed'/,
  },
  {
    id: 13,
    name: 'Self-assigned ERP role escalation on profile create',
    targetPath: '/users/uid_alice/erpProfiles/primary',
    payload: { ownerUid: 'uid_alice', role: 'Super Admin', tierLevel: 1 },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /incoming\(\)\.role == 'Business Associates'[\s\S]*?incoming\(\)\.tierLevel == 6/,
  },
  {
    id: 14,
    name: 'Audit log tampering update',
    targetPath: '/users/uid_alice/auditLogs/log_1',
    payload: { summary: 'Altered log' },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /match \/auditLogs\/\{logId\}[\s\S]*?allow update:\s*if false;/,
  },
  {
    id: 15,
    name: 'Permissions map value poisoning',
    targetPath: '/users/uid_alice/erpConfigs/plan_1',
    payload: { configType: 'plan', targetId: 1, permissions: { rbac_manage: 'yes' } },
    expectedOutcome: 'PERMISSION_DENIED',
    requiredRuleGate: /perms\.rbac_manage is bool/,
  },
];

export function verifySecurityRulesInvariants(rulesFilePath = 'firestore.rules'): {
  passed: number;
  failed: string[];
} {
  const fullPath = path.resolve(process.cwd(), rulesFilePath);
  const rulesContent = fs.readFileSync(fullPath, 'utf8');
  const failed: string[] = [];

  for (const testCase of DIRTY_DOZEN_PAYLOADS) {
    if (!testCase.requiredRuleGate.test(rulesContent)) {
      failed.push(`Case #${testCase.id} (${testCase.name}) failed gate verification`);
    }
  }

  // Verify global safety net is present
  if (!/match \/\{document=\*\*\}\s*\{\s*allow read, write:\s*if false;\s*\}/.test(rulesContent)) {
    failed.push('Missing global default-deny safety net');
  }

  // Verify no get() or exists() inside allow list blocks (Pillar 8 Cost-Optimization Clause)
  const listBlocks = rulesContent.match(/allow list:[^;]+;/g) || [];
  for (const block of listBlocks) {
    if (/\b(get|exists|isAdmin)\s*\(/.test(block)) {
      failed.push(`Cost-optimization violation in allow list block: ${block.trim()}`);
    }
  }

  return {
    passed: DIRTY_DOZEN_PAYLOADS.length - failed.length,
    failed,
  };
}
