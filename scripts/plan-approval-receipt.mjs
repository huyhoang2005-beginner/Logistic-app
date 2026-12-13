import { createHash } from 'node:crypto';

const PLAN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/**
 * Return a deterministic Git ref for a one-time approval reservation.
 *
 * The opaque SHA-256 suffix prevents untrusted plan IDs from becoming Git ref
 * path components. GitHub's create-ref endpoint is the atomic uniqueness
 * boundary: exactly one concurrent request can create this ref successfully.
 *
 * Call only after validatePlanApproval() succeeds. The caller must treat every
 * create-ref error as fail-closed; an existing ref means the plan was consumed.
 */
export function buildApprovalReceiptRef(planId) {
  if (typeof planId !== 'string' || !PLAN_ID_RE.test(planId)) {
    throw new TypeError('plan_id has an invalid format');
  }
  const key = createHash('sha256').update(planId, 'utf8').digest('hex');
  return `refs/tags/logistic-app/plan-approval/${key}`;
}

/** A GitHub create-ref 422 is the expected response when a receipt already exists. */
export function isReceiptAlreadyReservedStatus(status) {
  return status === 422;
}
