import type { Account } from '../types/account';

export const AICODE_SCOPE = 'https://www.googleapis.com/auth/aicode';

/**
 * True only when Google reported the token's scopes and aicode is missing.
 * Antigravity 2.39+ signs such accounts out, and the refresh token cannot gain
 * the scope later, so the account has to be authorized again.
 */
export function needsReauth(account: Pick<Account, 'token'>): boolean {
    const scope = account.token?.granted_scope?.trim();
    if (!scope) return false;
    return !scope.split(/\s+/).includes(AICODE_SCOPE);
}
