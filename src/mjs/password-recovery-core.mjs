
export const RECOVERY_SESSION_KEY =
    'croptrack.password-recovery-started-at';

export const RECOVERY_SESSION_MAX_AGE_MS =
    30 * 60 * 1000;

/**
 * Validates a new CropTrack password.
 *
 * Requirements:
 * 1. At least 8 characters.
 * 2. At least one special character.
 * 3. Password confirmation must match.
 */
export function validateNewPassword(password, confirmation) {

    if (
        typeof password !== 'string' ||
        password.length < 8
    ) {
        return 'Password must contain at least 8 characters.';
    }

    // Requires at least one special character.
    // Examples: @, #, !, $, %, &, *, _
    const hasSpecialCharacter =
        /[^\p{L}\p{N}\s]/u.test(password);

    if (!hasSpecialCharacter) {
        return 'Password must contain at least one special character, such as @, #, !, or $.';
    }

    if (password !== confirmation) {
        return 'Passwords do not match.';
    }

    return null;
}

/**
 * Checks whether the recovery session is still valid.
 */
export function isRecentRecoveryTimestamp(
    value,
    now = Date.now(),
    maxAgeMs = RECOVERY_SESSION_MAX_AGE_MS
) {
    const timestamp = Number(value);

    return (
        Number.isFinite(timestamp) &&
        timestamp > 0 &&
        now >= timestamp &&
        now - timestamp <= maxAgeMs
    );
}

/**
 * Builds the URL where Supabase redirects the user
 * after clicking the recovery email.
 */
export function buildRecoveryRedirectUrl(currentPageUrl) {
    return new URL(
        'reset-password.html',
        currentPageUrl
    ).href;
}
