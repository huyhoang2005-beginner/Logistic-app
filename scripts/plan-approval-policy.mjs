// The repository is currently operated by one person. Keep approval authority
// bound to the owner's immutable GitHub numeric user ID, not a mutable login.
export const ALLOWED_APPROVER_IDS = Object.freeze(['356997354']);

// Plan comments are published by a dedicated github-script step using the
// workflow's GITHUB_TOKEN. This identity was observed on existing repository
// workflow comments and is checked again on every actual plan publication.
export const TRUSTED_PLAN_AUTHOR = Object.freeze({
  id: '41898282',
  type: 'Bot',
});

export function isAllowedApprover(userId) {
  return typeof userId === 'number' || typeof userId === 'string'
    ? ALLOWED_APPROVER_IDS.includes(String(userId))
    : false;
}
