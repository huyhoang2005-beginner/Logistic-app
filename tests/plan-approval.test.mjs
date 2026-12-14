import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePlanDigest,
  parseApprovalCommand,
  parsePlanComment,
  resolveApprovalComments,
  validatePlanApproval,
} from '../scripts/plan-approval.mjs';
import { isAllowedApprover, TRUSTED_PLAN_AUTHOR } from '../scripts/plan-approval-policy.mjs';
import {
  buildApprovalReceiptRef,
  isReceiptAlreadyReservedError,
} from '../scripts/plan-approval-receipt.mjs';

const plan = {
  schema: 'logistic-app-plan/v1',
  plan_id: 'plan-issue-17-001',
  repository: 'huyhoang2005-beginner/Logistic-app',
  issue_number: 17,
  is_pull_request: false,
  objective: 'Secure plan approval',
  plan_markdown: '1. Validate approver\n2. Verify immutable plan',
};
const digest = computePlanDigest(plan);
const serializedPlan = { ...plan, sha256: digest };
const base = {
  command: { commentId: '9001', sha256: digest },
  plan: serializedPlan,
  planComment: {
    id: 9001,
    user: { id: Number(TRUSTED_PLAN_AUTHOR.id), type: TRUSTED_PLAN_AUTHOR.type },
    created_at: '2026-12-13T09:00:00Z',
  },
  approvalCreatedAt: '2026-12-13T10:00:00Z',
  repository: plan.repository,
  issueNumber: 17,
  isPullRequest: false,
  approverId: 356997354,
  approverType: 'User',
  allowedApproverIds: [356997354],
  trustedPlanAuthorId: TRUSTED_PLAN_AUTHOR.id,
  trustedPlanAuthorType: TRUSTED_PLAN_AUTHOR.type,
  latestPlanCommentId: 9001,
  consumedPlanIds: [],
  now: Date.parse('2026-12-13T11:00:00Z'),
};

test('parses exact approval syntax', () => {
  assert.deepEqual(parseApprovalCommand(`@gemini-cli /approve 9001 ${digest}`), {
    commentId: '9001',
    sha256: digest,
  });
});
test('rejects loose or trailing command text', () => {
  assert.equal(parseApprovalCommand('@gemini-cli /approve'), null);
  assert.equal(parseApprovalCommand(`@gemini-cli /approve 9001 ${digest} please`), null);
  assert.equal(parseApprovalCommand(`prefix @gemini-cli /approve 9001 ${digest}`), null);
});

test('resolves the approval comment separately from its referenced plan comment', () => {
  const approvalComment = {
    id: 9100,
    body: `@gemini-cli /approve 9001 ${digest}`,
  };
  const planComment = { id: 9001, body: 'plan body' };
  const resolved = resolveApprovalComments({
    comments: [planComment, approvalComment],
    approvalCommentId: 9100,
    planCommentId: 9001,
    sha256: digest,
  });
  assert.equal(resolved.approvalComment.id, 9100);
  assert.equal(resolved.planComment.id, 9001);
  assert.equal(resolved.command.commentId, '9001');
});
test('rejects a missing or mismatched approval event comment ID', () => {
  const approvalComment = { id: 9100, body: `@gemini-cli /approve 9001 ${digest}` };
  const planComment = { id: 9001, body: 'plan body' };
  assert.equal(resolveApprovalComments({
    comments: [planComment, approvalComment],
    approvalCommentId: 9001,
    planCommentId: 9001,
    sha256: digest,
  }), null);
  assert.equal(resolveApprovalComments({
    comments: [planComment, approvalComment],
    approvalCommentId: 9999,
    planCommentId: 9001,
    sha256: digest,
  }), null);
});
test('rejects a mismatched target plan ID or digest', () => {
  const comments = [
    { id: 9100, body: `@gemini-cli /approve 9001 ${digest}` },
    { id: 9001, body: 'plan body' },
  ];
  assert.equal(resolveApprovalComments({
    comments, approvalCommentId: 9100, planCommentId: 9002, sha256: digest,
  }), null);
  assert.equal(resolveApprovalComments({
    comments, approvalCommentId: 9100, planCommentId: 9001, sha256: '0'.repeat(64),
  }), null);
});

test('parses exactly one valid machine-readable plan envelope', () => {
  const body = `## Proposed implementation plan\n\n${plan.plan_markdown}\n\n<!-- logistic-app-plan:start -->\n${JSON.stringify(serializedPlan)}\n<!-- logistic-app-plan:end -->`;
  assert.deepEqual(parsePlanComment(body), serializedPlan);
});
test('rejects unknown fields outside the versioned plan schema', () => {
  const body = `## Proposed implementation plan\n\n${plan.plan_markdown}\n\n<!-- logistic-app-plan:start -->\n${JSON.stringify({ ...serializedPlan, unbound_metadata: 'not hashed' })}\n<!-- logistic-app-plan:end -->`;
  assert.equal(parsePlanComment(body), null);
});
test('rejects visible plan text that differs from the hashed envelope', () => {
  const body = `## Proposed implementation plan\n\nChanged visible proposal\n\n<!-- logistic-app-plan:start -->\n${JSON.stringify(serializedPlan)}\n<!-- logistic-app-plan:end -->`;
  assert.equal(parsePlanComment(body), null);
});
test('rejects duplicate, malformed, or unsupported plan envelopes', () => {
  const valid = JSON.stringify(serializedPlan);
  assert.equal(parsePlanComment(`<!-- logistic-app-plan:start -->${valid}<!-- logistic-app-plan:end --><!-- logistic-app-plan:start -->x<!-- logistic-app-plan:end -->`), null);
  assert.equal(parsePlanComment('<!-- logistic-app-plan:start -->{bad json}<!-- logistic-app-plan:end -->'), null);
  assert.equal(parsePlanComment(`<!-- logistic-app-plan:start -->${JSON.stringify({ ...serializedPlan, schema: 'other' })}<!-- logistic-app-plan:end -->`), null);
});

test('accepts a valid plan-bound approval', () => {
  assert.equal(validatePlanApproval(base).ok, true);
});
for (const [name, patch, reason] of [
  ['wrong comment', { command: { ...base.command, commentId: '9002' } }, 'comment-id-mismatch'],
  ['wrong digest', { command: { ...base.command, sha256: '0'.repeat(64) } }, 'digest-mismatch'],
  ['untrusted author ID', { planComment: { ...base.planComment, user: { id: 999, type: 'Bot' } } }, 'untrusted-plan-author'],
  ['untrusted author type', { planComment: { ...base.planComment, user: { id: TRUSTED_PLAN_AUTHOR.id, type: 'User' } } }, 'untrusted-plan-author'],
  ['wrong context', { issueNumber: 18 }, 'context-mismatch'],
  ['unauthorized user', { approverId: 999 }, 'unauthorized-approver'],
  ['bot approver account', { approverType: 'Bot' }, 'unauthorized-approver'],
  ['superseded plan', { latestPlanCommentId: 9002 }, 'plan-superseded'],
  ['replayed approval', { consumedPlanIds: [plan.plan_id] }, 'approval-replayed'],
  ['approval predates plan', { approvalCreatedAt: '2026-12-13T08:00:00Z' }, 'approval-time-invalid'],
  ['missing approval timestamp', { approvalCreatedAt: undefined }, 'approval-time-invalid'],
  ['non-boolean pull request context', { isPullRequest: 'false' }, 'context-mismatch'],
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
test('rejects non-boolean plan context when hashing', () => {
  assert.throws(() => computePlanDigest({ ...plan, is_pull_request: 'false' }));
});

test('receipt ref is deterministic and does not expose the plan ID', () => {
  const first = buildApprovalReceiptRef('plan-issue-17-001');
  assert.equal(first, buildApprovalReceiptRef('plan-issue-17-001'));
  assert.match(first, /^refs\/tags\/logistic-app\/plan-approval\/[a-f0-9]{64}$/);
  assert.equal(first.includes('plan-issue-17-001'), false);
});

test('different plan IDs receive different one-time receipt refs', () => {
  assert.notEqual(
    buildApprovalReceiptRef('plan-issue-17-001'),
    buildApprovalReceiptRef('plan-issue-17-002'),
  );
});

test('rejects malformed plan IDs before constructing a Git ref', () => {
  for (const value of ['', '../escape', 'contains spaces', 'a'.repeat(129), null]) {
    assert.throws(() => buildApprovalReceiptRef(value));
  }
});

test('recognizes only GitHub explicit duplicate-ref errors as replay', () => {
  assert.equal(isReceiptAlreadyReservedError({
    status: 422,
    message: 'Reference already exists',
  }), true);
  assert.equal(isReceiptAlreadyReservedError({
    status: 422,
    message: 'Validation Failed',
  }), false);
  assert.equal(isReceiptAlreadyReservedError({
    status: 403,
    message: 'Resource not accessible',
  }), false);
  assert.equal(isReceiptAlreadyReservedError({
    status: 500,
    message: 'Internal Server Error',
  }), false);
});

test('only the repository owner numeric GitHub ID may approve plans', () => {
  assert.equal(isAllowedApprover(356997354), true);
  assert.equal(isAllowedApprover('356997354'), true);
  assert.equal(isAllowedApprover(41898282), false);
  assert.equal(isAllowedApprover('another-login'), false);
  assert.equal(isAllowedApprover(null), false);
});

test('trusted plan publisher is pinned to the verified GitHub Actions bot account', () => {
  assert.deepEqual(TRUSTED_PLAN_AUTHOR, { id: '41898282', type: 'Bot' });
});
