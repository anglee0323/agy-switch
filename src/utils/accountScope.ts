import type { Account } from '../types/account';

export const AICODE_SCOPE = 'https://www.googleapis.com/auth/aicode';
/** Antigravity 2.40+ Unified Google Session scope; such sessions are not signed out. */
export const UNIFIED_SESSION_SCOPE = 'https://www.googleapis.com/auth/flexible-api';

/**
 * True only when Google reported the token's scopes and aicode is missing.
 * Antigravity 2.39+ signs such accounts out, and the refresh token cannot gain
 * the scope later, so the account has to be authorized again. Mirrors
 * `needs_aicode_reauth` in src-tauri/src/models/token.rs.
 */
export function needsReauth(account: Pick<Account, 'token'>): boolean {
    const scope = account.token?.granted_scope?.trim();
    if (!scope || account.token?.is_gcp_tos) return false;
    const scopes = scope.split(/\s+/);
    return !scopes.includes(AICODE_SCOPE) && !scopes.includes(UNIFIED_SESSION_SCOPE);
}
