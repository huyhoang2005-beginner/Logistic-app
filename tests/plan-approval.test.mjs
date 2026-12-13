import test from 'node:test';
import assert from 'node:assert/strict';
import { computePlanDigest, parseApprovalCommand, validatePlanApproval } from '../scripts/plan-approval.mjs';

const plan = {
  plan_id: 'plan-issue-17-001',
  repository: 'huyhoang2005-beginner/Logistic-app',
  issue_number: 17,
  is_pull_request: false,
  objective: 'Secure plan approval',
  plan_markdown: '1. Validate approver\n2. Verify immutable plan',
};
const digest = computePlanDigest(plan);
const base = {
  command: { commentId: '9001', sha256: digest },
  plan: { ...plan, sha256: digest, approval_created_at: '2026-12-13T10:00:00Z' },
  planComment: { id: 9001, user: { id: 700 }, created_at: '2026-12-13T09:00:00Z' },
  repository: plan.repository,
  issueNumber: 17,
  isPullRequest: false,
  approverId: 356997354,
  allowedApproverIds: [356997354],
  trustedPlanAuthorId: 700,
  latestPlanCommentId: 9001,
  consumedPlanIds: [],
  now: Date.parse('2026-12-13T11:00:00Z'),
};

test('parses exact approval syntax', () => {
  assert.deepEqual(parseApprovalCommand(`@gemini-cli /approve 9001 ${digest}`), { commentId: '9001', sha256: digest });
});
test('rejects loose or trailing command text', () => {
  assert.equal(parseApprovalCommand('@gemini-cli /approve'), null);
  assert.equal(parseApprovalCommand(`@gemini-cli /approve 9001 ${digest} please`), null);
  assert.equal(parseApprovalCommand(`prefix @gemini-cli /approve 9001 ${digest}`), null);
});
test('accepts a valid plan-bound approval', () => {
  assert.equal(validatePlanApproval(base).ok, true);
});
for (const [name, patch, reason] of [
  ['wrong comment', { command: { ...base.command, commentId: '9002' } }, 'comment-id-mismatch'],
  ['wrong digest', { command: { ...base.command, sha256: '0'.repeat(64) } }, 'digest-mismatch'],
  ['untrusted author', { planComment: { ...base.planComment, user: { id: 999 } } }, 'untrusted-plan-author'],
  ['wrong context', { issueNumber: 18 }, 'context-mismatch'],
  ['unauthorized user', { approverId: 999 }, 'unauthorized-approver'],
  ['superseded plan', { latestPlanCommentId: 9002 }, 'plan-superseded'],
  ['replayed approval', { consumedPlanIds: [plan.plan_id] }, 'approval-replayed'],
  ['approval predates plan', { plan: { ...base.plan, approval_created_at: '2026-12-13T08:00:00Z' } }, 'approval-time-invalid'],
]) {
  test(`rejects ${name}`, () => {
    const result = validatePlanApproval({ ...base, ...patch });
    assert.equal(result.ok, false);
    assert.equal(result.reason, reason);
  });
}
test('digest changes when plan content changes', () => {
  assert.notEqual(computePlanDigest({ ...plan, plan_markdown: 'changed' }), digest);
});
