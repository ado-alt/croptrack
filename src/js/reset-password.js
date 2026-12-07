
import { supabase } from './supabase.js';

const RECOVERY_SESSION_KEY =
    'croptrack.password-recovery-started-at';

const RECOVERY_SESSION_MAX_AGE_MS =
    30 * 60 * 1000;

let recoverySessionReady = false;
let submitInProgress = false;
let authSubscription = null;

/* Password validation */

function validateNewPassword(password, confirmation) {
    if (typeof password !== 'string' || password.length < 8) {
        return 'Password must contain at least 8 characters.';
    }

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

/* Recovery session validation */

function isRecentRecoveryTimestamp(value) {
    const timestamp = Number(value);

    return (
        Number.isFinite(timestamp) &&
        timestamp > 0 &&
        Date.now() >= timestamp &&
        Date.now() - timestamp <= RECOVERY_SESSION_MAX_AGE_MS
    );
}

/* Check whether the recovery URL contains a recovery type */

function hasRecoveryTypeInUrl() {
    const hash = window.location.hash.startsWith('#')
        ? window.location.hash.slice(1)
        : window.location.hash;

    const hashParams = new URLSearchParams(hash);
    const queryParams = new URLSearchParams(
        window.location.search
    );

    return (
        hashParams.get('type') === 'recovery' ||
        queryParams.get('type') === 'recovery'
    );
}

/* Page initialization */

async function initializeRecoveryPage() {
    const form = document.getElementById('resetPasswordForm');
    const passwordInput = document.getElementById('newPassword');
    const confirmationInput =
        document.getElementById('confirmPassword');

    const submitButton =
        document.getElementById('updatePassword');

    const statusMessage =
        document.getElementById('pageStatus');

    const recoveryFormPanel =
        document.getElementById('recoveryFormPanel');

    const successPanel =
        document.getElementById('recoverySuccess');

    /* Check required HTML elements */

    const elements = {
        resetPasswordForm: form,
        newPassword: passwordInput,
        confirmPassword: confirmationInput,
        updatePassword: submitButton,
        pageStatus: statusMessage,
        recoveryFormPanel,
        recoverySuccess: successPanel
    };

    const missingElements = Object.entries(elements)
        .filter(([, element]) => !element)
        .map(([id]) => id);

    if (missingElements.length > 0) {
        console.error(
            'CropTrack reset-password missing elements:',
            missingElements
        );

        if (statusMessage) {
            statusMessage.textContent =
                'The password recovery page could not initialize. Please refresh the page.';
            statusMessage.dataset.state = 'error';
        }

        return;
    }

    console.log(
        'CropTrack reset-password: all HTML elements found.'
    );

    /* Display status messages */

    function showStatus(message, isError = false) {
        statusMessage.textContent = message;

        statusMessage.dataset.state =
            isError ? 'error' : 'success';
    }

    /* Save and activate a recovery session */

    function revealRecoveryForm() {
        if (recoverySessionReady) return;

        recoverySessionReady = true;

        try {
            sessionStorage.setItem(
                RECOVERY_SESSION_KEY,
                String(Date.now())
            );
        } catch (error) {
            console.warn(
                'Could not save recovery session marker:',
                error
            );
        }

        recoveryFormPanel.hidden = false;
        showStatus(
            'Choose a new password for your CropTrack account.'
        );
    }

    /* Handle invalid or expired recovery links */

    function showInvalidRecoveryLink() {
        if (recoverySessionReady) return;

        recoveryFormPanel.hidden = true;

        showStatus(
            'This password-reset link is invalid or has expired. Please request a new reset link.',
            true
        );
    }

    /* Listen for Supabase recovery events */

    const { data: authListener } =
        supabase.auth.onAuthStateChange((event, session) => {
            if (event === 'PASSWORD_RECOVERY' && session) {
                console.log(
                    'CropTrack password recovery session detected.'
                );

                revealRecoveryForm();
            }
        });

    authSubscription = authListener.subscription;

    window.addEventListener(
        'pagehide',
        () => {
            authSubscription?.unsubscribe();
        },
        { once: true }
    );

    /* Check the current Supabase session */

    try {
        const { data, error } =
            await supabase.auth.getSession();

        if (error) {
            console.error(
                'CropTrack recovery session error:',
                error
            );

            showInvalidRecoveryLink();
            return;
        }

        let savedTimestamp = null;

        try {
            savedTimestamp = sessionStorage.getItem(
                RECOVERY_SESSION_KEY
            );
        } catch (error) {
            console.warn(
                'Could not read recovery session marker:',
                error
            );
        }

        const hasRecentRecovery =
            isRecentRecoveryTimestamp(savedTimestamp);

        const hasRecoveryType =
            hasRecoveryTypeInUrl();

        if (
            data?.session &&
            (hasRecentRecovery || hasRecoveryType)
        ) {
            revealRecoveryForm();
            return;
        }

        /* Wait for the recovery event if it has not arrived yet */

        window.setTimeout(() => {
            if (!recoverySessionReady) {
                showInvalidRecoveryLink();
            }
        }, 5000);

    } catch (error) {
        console.error(
            'CropTrack recovery initialization failed:',
            error
        );

        showInvalidRecoveryLink();
    }

    /* Handle password form submission */

    form.addEventListener('submit', async (event) => {
        event.preventDefault();

        if (submitInProgress) return;

        if (!recoverySessionReady) {
            showInvalidRecoveryLink();
            return;
        }

        const password = passwordInput.value;
        const confirmation = confirmationInput.value;

        /* Validate password requirements */

        const validationMessage = validateNewPassword(
            password,
            confirmation
        );

        if (validationMessage) {
            showStatus(validationMessage, true);

            if (
                password.length < 8 ||
                !/[^\p{L}\p{N}\s]/u.test(password)
            ) {
                passwordInput.focus();
            } else {
                confirmationInput.focus();
            }

            return;
        }

        submitInProgress = true;

        const originalLabel = submitButton.textContent;

        submitButton.disabled = true;
        submitButton.textContent = 'Updating…';

        showStatus('Updating your password…');

        try {
            /* Update password through Supabase Auth */

            const { error } = await supabase.auth.updateUser({
                password
            });

            if (error) {
                console.error(
                    'CropTrack password update failed:',
                    error
                );

                showStatus(
                    error.message ||
                    'We could not update your password. Please try again.',
                    true
                );

                return;
            }

            /* Clear recovery session marker */

            try {
                sessionStorage.removeItem(
                    RECOVERY_SESSION_KEY
                );
            } catch (error) {
                console.warn(
                    'Could not clear recovery session marker:',
                    error
                );
            }

            /* Sign out the recovery session locally */

            const { error: signOutError } =
                await supabase.auth.signOut({
                    scope: 'local'
                });

            if (signOutError) {
                console.warn(
                    'Password changed, but local sign-out did not complete:',
                    signOutError
                );
            }

            /* Show successful password update */

            form.reset();

            recoverySessionReady = false;

            recoveryFormPanel.hidden = true;
            successPanel.hidden = false;

            showStatus(
                'Your password has been successfully updated. You can now sign in with your new password.'
            );

            console.log(
                'CropTrack password successfully updated.'
            );

        } catch (error) {
            console.error(
                'Unexpected CropTrack password update error:',
                error
            );

            showStatus(
                'Something went wrong while updating your password. Please try again.',
                true
            );

        } finally {
            submitInProgress = false;
            submitButton.disabled = false;
            submitButton.textContent = originalLabel;
        }
    });
}

/* Wait until the HTML document is ready */

if (document.readyState === 'loading') {
    document.addEventListener(
        'DOMContentLoaded',
        initializeRecoveryPage,
        { once: true }
    );
} else {
    void initializeRecoveryPage();
}
