// The repository is currently operated by one person. Keep approval authority
// bound to the owner's immutable GitHub numeric user ID, not a mutable login.
export const ALLOWED_APPROVER_IDS = Object.freeze(['356997354']);

export function isAllowedApprover(userId) {
  return typeof userId === 'number' || typeof userId === 'string'
    ? ALLOWED_APPROVER_IDS.includes(String(userId))
    : false;
}
