import { createHash } from 'node:crypto';

const SHA256_RE = /^[a-f0-9]{64}$/i;
const POSITIVE_ID_RE = /^[1-9][0-9]*$/;

/**
 * Approval syntax is deliberately exact: no trailing prose, options, or mentions.
 * Example: @gemini-cli /approve 1234567890 <64-char-sha256>
 */
export function parseApprovalCommand(body) {
  if (typeof body !== 'string') return null;
  const match = body.trim().match(/^@gemini-cli \/approve ([1-9][0-9]*) ([a-f0-9]{64})$/i);
  if (!match) return null;
  return { commentId: match[1], sha256: match[2].toLowerCase() };
}

/**
 * Hash only the immutable plan payload, not the comment envelope or hash field.
 * JSON serialization uses a fixed field order to make the digest deterministic.
 */
export function computePlanDigest(plan) {
  if (!plan || typeof plan !== 'object') throw new TypeError('plan must be an object');
  const payload = {
    schema: 'logistic-app-plan/v1',
    plan_id: String(plan.plan_id ?? ''),
    repository: String(plan.repository ?? ''),
    issue_number: Number(plan.issue_number),
    is_pull_request: Boolean(plan.is_pull_request),
    objective: String(plan.objective ?? ''),
    plan_markdown: String(plan.plan_markdown ?? ''),
  };
  if (!payload.plan_id || !payload.repository || !POSITIVE_ID_RE.test(String(payload.issue_number)) ||
      !payload.objective || !payload.plan_markdown) {
    throw new TypeError('plan is missing required fields');
  }
  return createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex');
}

/**
 * Pure fail-closed validator. The caller must fetch all records directly from GitHub
 * immediately before calling this function; never trust event payload copies alone.
 */
export function validatePlanApproval({
  command,
  plan,
  planComment,
  repository,
  issueNumber,
  isPullRequest,
  approverId,
  allowedApproverIds,
  trustedPlanAuthorId,
  latestPlanCommentId,
  consumedPlanIds = [],
  now = Date.now(),
}) {
  const fail = (reason) => ({ ok: false, reason });
  if (!command || !POSITIVE_ID_RE.test(command.commentId) || !SHA256_RE.test(command.sha256)) {
    return fail('malformed-command');
  }
  if (!plan || !planComment) return fail('plan-not-found');
  if (String(planComment.id) !== command.commentId) return fail('comment-id-mismatch');
  if (String(latestPlanCommentId) !== command.commentId) return fail('plan-superseded');
  if (String(planComment.user?.id) !== String(trustedPlanAuthorId)) return fail('untrusted-plan-author');
  if (String(plan.repository) !== String(repository) ||
      String(plan.issue_number) !== String(issueNumber) ||
      Boolean(plan.is_pull_request) !== Boolean(isPullRequest)) return fail('context-mismatch');
  if (!Array.isArray(allowedApproverIds) ||
      !allowedApproverIds.map(String).includes(String(approverId))) return fail('unauthorized-approver');
  const createdAt = Date.parse(planComment.created_at);
  const approvedAt = Date.parse(plan.approval_created_at);
  if (!Number.isFinite(createdAt) || createdAt > now) return fail('invalid-plan-time');
  if (!Number.isFinite(approvedAt) || approvedAt < createdAt || approvedAt > now) return fail('approval-time-invalid');
  if (consumedPlanIds.map(String).includes(String(plan.plan_id))) return fail('approval-replayed');
  let actualDigest;
  try { actualDigest = computePlanDigest(plan); } catch { return fail('invalid-plan-payload'); }
  if (actualDigest !== command.sha256.toLowerCase() || actualDigest !== String(plan.sha256).toLowerCase()) {
    return fail('digest-mismatch');
  }
  return { ok: true, planId: String(plan.plan_id), digest: actualDigest };
}
