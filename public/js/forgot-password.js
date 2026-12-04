
import { supabase } from './supabase.js';

const form = document.getElementById('forgotPasswordForm');
const emailInput = document.getElementById('email');
const submitButton = document.getElementById('sendResetLink');
const statusMessage = document.getElementById('formStatus');

function buildRecoveryRedirectUrl(currentPageUrl) {
    return new URL(
        'reset-password.html',
        currentPageUrl
    ).href;
}

function showStatus(message, isError = false) {
    if (!statusMessage) return;

    statusMessage.textContent = message;
    statusMessage.dataset.state = isError ? 'error' : 'success';
}

if (!form || !emailInput || !submitButton || !statusMessage) {
    console.error(
        'CropTrack forgot-password page is missing required elements.'
    );
} else {
    form.addEventListener('submit', async (event) => {
        event.preventDefault();

        const email = emailInput.value.trim();

        if (!email || !emailInput.validity.valid) {
            showStatus('Enter a valid email address.', true);
            emailInput.focus();
            return;
        }

        const originalLabel = submitButton.textContent;

        submitButton.disabled = true;
        submitButton.textContent = 'Sending…';

        showStatus('Requesting a password-reset link…');

        try {
            const redirectTo = buildRecoveryRedirectUrl(
                window.location.href
            );

            const { error } =
                await supabase.auth.resetPasswordForEmail(email, {
                    redirectTo
                });

            if (error) {
                console.error('Password recovery error:', error);

                const message = String(
                    error.message || ''
                ).toLowerCase();

                if (
                    message.includes('rate limit') ||
                    message.includes('too many requests') ||
                    error.status === 429
                ) {
                    showStatus(
                        'Too many reset requests. Please wait before trying again.',
                        true
                    );
                } else {
                    showStatus(
                        'We could not send your reset email. Please try again.',
                        true
                    );
                }

                return;
            }

            showStatus(
                'If an account exists for that email, a password-reset link will be sent. Check your inbox and spam folder.'
            );

            form.reset();

        } catch (error) {
            console.error(
                'Unexpected password recovery error:',
                error
            );

            showStatus(
                'Something went wrong. Please check your connection and try again.',
                true
            );

        } finally {
            submitButton.disabled = false;
            submitButton.textContent = originalLabel;
        }
    });
}
