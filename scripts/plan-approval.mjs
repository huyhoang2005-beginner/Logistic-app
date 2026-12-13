import { createHash } from 'node:crypto';

const SHA256_RE = /^[a-f0-9]{64}$/i;
const POSITIVE_ID_RE = /^[1-9][0-9]*$/;
const PLAN_START = '<!-- logistic-app-plan:start -->';
const PLAN_END = '<!-- logistic-app-plan:end -->';

export function parseApprovalCommand(body) {
  if (typeof body !== 'string') return null;
  const match = body.trim().match(/^@gemini-cli \/approve ([1-9][0-9]*) ([a-f0-9]{64})$/i);
  if (!match) return null;
  return { commentId: match[1], sha256: match[2].toLowerCase() };
}

/**
 * Extract a single machine-readable plan envelope from a GitHub comment.
 * The envelope is data, never executable instructions. Duplicate or malformed
 * markers are rejected to avoid ambiguous parsing.
 */
/**
 * Resolve the actual approval comment separately from the plan comment it
 * references. These IDs are intentionally different in the /approve command.
 */
export function resolveApprovalComments({
  comments,
  approvalCommentId,
  planCommentId,
  sha256,
}) {
  if (!Array.isArray(comments)) return null;
  const approvalComment = comments.find(
    (comment) => String(comment.id) === String(approvalCommentId),
  );
  if (!approvalComment) return null;
  const command = parseApprovalCommand(approvalComment.body);
  if (!command ||
      command.commentId !== String(planCommentId) ||
      command.sha256 !== String(sha256).toLowerCase()) return null;
  const planComment = comments.find(
    (comment) => String(comment.id) === command.commentId,
  );
  if (!planComment) return null;
  return { approvalComment, planComment, command };
}

export function parsePlanComment(body) {
  if (typeof body !== 'string') return null;
  const startCount = body.split(PLAN_START).length - 1;
  const endCount = body.split(PLAN_END).length - 1;
  if (startCount !== 1 || endCount !== 1) return null;
  const start = body.indexOf(PLAN_START) + PLAN_START.length;
  const end = body.indexOf(PLAN_END);
  if (end <= start) return null;
  const raw = body.slice(start, end).trim();
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const allowedKeys = [
      'schema', 'plan_id', 'repository', 'issue_number',
      'is_pull_request', 'objective', 'plan_markdown', 'sha256'
    ];
    if (Object.keys(parsed).some((key) => !allowedKeys.includes(key)) ||
        allowedKeys.some((key) => !Object.hasOwn(parsed, key))) return null;
    if (parsed.schema !== 'logistic-app-plan/v1') return null;
    if (typeof parsed.plan_id !== 'string' || !parsed.plan_id.trim()) return null;
    if (typeof parsed.repository !== 'string' || !parsed.repository.trim()) return null;
    if (!Number.isSafeInteger(parsed.issue_number) || parsed.issue_number <= 0) return null;
    if (typeof parsed.is_pull_request !== 'boolean') return null;
    if (typeof parsed.objective !== 'string' || !parsed.objective.trim()) return null;
    if (typeof parsed.plan_markdown !== 'string' || !parsed.plan_markdown.trim()) return null;
    if (typeof parsed.sha256 !== 'string' || !SHA256_RE.test(parsed.sha256)) return null;

    // The human-visible plan must be byte-for-byte the same text that is
    // covered by the digest. This prevents editing the displayed proposal
    // while leaving a stale machine-readable envelope untouched.
    const visibleSection = body.slice(0, body.indexOf(PLAN_START)).trim();
    const heading = '## Proposed implementation plan';
    if (!visibleSection.startsWith(heading)) return null;
    const visiblePlan = visibleSection.slice(heading.length).trim();
    if (visiblePlan !== parsed.plan_markdown.trim()) return null;

    return parsed;
  } catch {
    return null;
  }
}

export function computePlanDigest(plan) {
  if (!plan || typeof plan !== 'object') throw new TypeError('plan must be an object');
  if (!Number.isSafeInteger(plan.issue_number) || plan.issue_number <= 0) {
    throw new TypeError('issue_number must be a positive safe integer');
  }
  if (typeof plan.is_pull_request !== 'boolean') {
    throw new TypeError('is_pull_request must be a boolean');
  }
  const payload = {
    schema: 'logistic-app-plan/v1',
    plan_id: String(plan.plan_id ?? ''),
    repository: String(plan.repository ?? ''),
    issue_number: plan.issue_number,
    is_pull_request: plan.is_pull_request,
    objective: String(plan.objective ?? ''),
    plan_markdown: String(plan.plan_markdown ?? ''),
  };
  if (!payload.plan_id.trim() || !payload.repository.trim() ||
      !payload.objective.trim() || !payload.plan_markdown.trim()) {
    throw new TypeError('plan is missing required fields');
  }
  return createHash('sha256').update(JSON.stringify(payload), 'utf8').digest('hex');
}

/**
 * Pure fail-closed validator. The caller must fetch the approval comment,
 * plan comment, and all newer plan comments directly from GitHub immediately
 * before calling this function. approvalCreatedAt must come from the approval
 * comment's GitHub created_at field, never from the plan payload.
 */
export function validatePlanApproval({
  command,
  plan,
  planComment,
  approvalCreatedAt,
  repository,
  issueNumber,
  isPullRequest,
  approverId,
  approverType,
  allowedApproverIds,
  trustedPlanAuthorId,
  trustedPlanAuthorType,
  latestPlanCommentId,
  consumedPlanIds = [],
  now = Date.now(),
}) {
  const fail = (reason) => ({ ok: false, reason });
  if (!command || !POSITIVE_ID_RE.test(String(command.commentId)) || !SHA256_RE.test(command.sha256)) {
    return fail('malformed-command');
  }
  if (!plan || !planComment) return fail('plan-not-found');
  if (!Number.isSafeInteger(Number(planComment.id)) || String(planComment.id) !== String(command.commentId)) {
    return fail('comment-id-mismatch');
  }
  if (String(latestPlanCommentId) !== String(command.commentId)) return fail('plan-superseded');
  if (!Number.isSafeInteger(Number(trustedPlanAuthorId)) ||
      !['User', 'Bot'].includes(trustedPlanAuthorType) ||
      String(planComment.user?.id) !== String(trustedPlanAuthorId) ||
      planComment.user?.type !== trustedPlanAuthorType) return fail('untrusted-plan-author');
  if (String(plan.repository) !== String(repository) ||
      plan.issue_number !== Number(issueNumber) ||
      plan.is_pull_request !== isPullRequest) return fail('context-mismatch');
  if (approverType !== 'User' ||
      !Array.isArray(allowedApproverIds) ||
      !Number.isSafeInteger(Number(approverId)) ||
      !allowedApproverIds.some((id) => Number.isSafeInteger(Number(id)) && String(id) === String(approverId))) {
    return fail('unauthorized-approver');
  }
  const createdAt = Date.parse(planComment.created_at);
  const approvedAt = Date.parse(approvalCreatedAt);
  if (!Number.isFinite(createdAt) || createdAt > now) return fail('invalid-plan-time');
  if (!Number.isFinite(approvedAt) || approvedAt < createdAt || approvedAt > now) {
    return fail('approval-time-invalid');
  }
  if (!Array.isArray(consumedPlanIds) || consumedPlanIds.map(String).includes(String(plan.plan_id))) {
    return fail('approval-replayed');
  }
  let actualDigest;
  try { actualDigest = computePlanDigest(plan); } catch { return fail('invalid-plan-payload'); }
  if (actualDigest !== command.sha256.toLowerCase() ||
      actualDigest !== String(plan.sha256).toLowerCase()) return fail('digest-mismatch');
  return { ok: true, planId: String(plan.plan_id), digest: actualDigest };
}
