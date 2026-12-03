
import { supabase } from './supabase.js';

const TERMS_VERSION = '1.0';
const PRIVACY_VERSION = '1.0';

// Display messages above the form
function showMessage(form, message, success = false) {
    if (!form) return;

    const oldAlert = form.parentNode.querySelector('.alert');

    if (oldAlert) {
        oldAlert.remove();
    }

    const alertBox = document.createElement('div');
    alertBox.className = 'alert';
    alertBox.textContent = message;

    if (success) {
        alertBox.style.background = '#e6f4ea';
        alertBox.style.color = '#1e6b34';
    }

    form.parentNode.insertBefore(alertBox, form);
}

// Convert Supabase authentication errors into user-friendly messages
function getFriendlyAuthError(error, isSignup) {
    const message = error?.message?.toLowerCase() || '';

    // Preserve custom validation messages from this script
    if (error?.name !== 'AuthApiError') {
        return error?.message || (
            isSignup
                ? 'Unable to create your account. Please try again.'
                : 'Unable to sign in. Please try again.'
        );
    }

    if (isSignup) {
        if (
            message.includes('already registered') ||
            message.includes('already been registered') ||
            message.includes('user already exists')
        ) {
            return 'This email is already registered. Please sign in instead.';
        }

        if (message.includes('password')) {
            return 'Your password does not meet the requirements. Please try another password.';
        }

        if (message.includes('email')) {
            return 'Please enter a valid email address.';
        }

        return 'We could not create your account. Please try again.';
    }

    if (
        message.includes('invalid login credentials') ||
        message.includes('invalid credentials')
    ) {
        return 'Incorrect email or password. Please try again.';
    }

    if (message.includes('email not confirmed')) {
        return 'Please verify your email address before signing in.';
    }

    return 'Unable to sign in. Please try again.';
}

// Display messages from URL parameters
const params = new URLSearchParams(window.location.search);

const errors = {
    1: 'Incorrect email or password. Please try again.',
    invalid: 'Please enter your name and a valid email address.',
    password: 'Please check your password requirements and confirmation.',
    exists: 'This email is already registered. Please sign in instead.'
};

// Password visibility
document.querySelectorAll('.eye[data-target]').forEach(button => {
    button.addEventListener('click', () => {
        const input = document.getElementById(button.dataset.target);

        if (!input) return;

        const showPassword = input.type === 'password';

        input.type = showPassword ? 'text' : 'password';

        button.setAttribute(
            'aria-label',
            showPassword ? 'Hide password' : 'Show password'
        );
    });
});

// Switch between login and signup panels
const authPanels = document.querySelectorAll('.auth-panel');

function showView(name) {
    authPanels.forEach(panel => {
        const isActive = panel.id === `${name}-panel`;

        panel.classList.toggle('is-active', isActive);
        panel.inert = !isActive;
        panel.hidden = false;
    });

    document.querySelectorAll('[data-switch]').forEach(button => {
        button.setAttribute(
            'aria-pressed',
            String(button.dataset.switch === name)
        );

        if (button.classList.contains('tab')) {
            button.classList.toggle(
                'active',
                button.dataset.switch === name
            );
        }
    });

    const activePanel = document.getElementById(`${name}-panel`);

    activePanel?.querySelector('h1, h2')?.focus({
        preventScroll: true
    });
}

document.querySelectorAll('[data-switch]').forEach(button => {
    button.addEventListener('click', () => {
        const panelName = button.dataset.switch;

        showView(panelName);

        if (window.location.hash !== `#${panelName}`) {
            history.replaceState(null, '', `#${panelName}`);
        }
    });
});

if (authPanels.length) {
    const preferredView =
        document.body.dataset.defaultView ||
        (window.location.hash === '#signup' ? 'signup' : 'login');

    showView(preferredView);
}

// Handle login and signup forms
const authForms = document.querySelectorAll('.panel form');

authForms.forEach(authForm => {
    const fullNameInput = authForm.querySelector('[name="full_name"]');
    const isSignup = Boolean(fullNameInput);

    authForm.addEventListener('submit', async event => {
        event.preventDefault();

        const email = authForm
            .querySelector('[name="email"]')
            ?.value.trim();

        const password = authForm
            .querySelector('[name="password"]')
            ?.value;

        const submitButton = authForm.querySelector(
            'button[type="submit"]'
        );

        if (!email || !password || !submitButton) {
            showMessage(
                authForm,
                'Please complete all required fields.'
            );
            return;
        }

        const originalText = submitButton.textContent.trim();

        submitButton.disabled = true;

        submitButton.textContent = isSignup
            ? 'Creating account...'
            : 'Signing in...';

        try {
            if (isSignup) {
                // Registration
                const fullName = fullNameInput.value.trim();

                const confirmPassword = authForm
                    .querySelector('[name="confirm_password"]')
                    ?.value;

                const termsCheckbox = authForm.querySelector(
                    '[name="terms"]'
                );

                // Validate consent
                if (!termsCheckbox?.checked) {
                    throw new Error(
                        'Please accept the Terms & Conditions and Privacy Policy before creating an account.'
                    );
                }

                // Validate name
                if (!fullName || fullName.length > 100) {
                    throw new Error(
                        'Please enter a valid name (maximum 100 characters).'
                    );
                }

                // Validate password
                if (
                    password.length < 8 ||
                    !/[A-Z]/.test(password) ||
                    !/[a-z]/.test(password) ||
                    !/[0-9]/.test(password) ||
                    !/[^A-Za-z0-9]/.test(password)
                ) {
                    throw new Error(
                        'Password must contain at least 8 characters, including uppercase, lowercase, number, and special character.'
                    );
                }

                // Confirm password
                if (password !== confirmPassword) {
                    throw new Error(
                        'Your passwords do not match. Please try again.'
                    );
                }

                // Record policy acceptance in signup metadata
                const acceptedAt = new Date().toISOString();

                const { error } = await supabase.auth.signUp({
                    email,
                    password,
                    options: {
                        data: {
                            name: fullName,
                            terms_accepted: true,
                            terms_version: TERMS_VERSION,
                            privacy_version: PRIVACY_VERSION,
                            policies_accepted_at: acceptedAt
                        }
                    }
                });

                if (error) {
                    throw error;
                }

                authForm.reset();

                showMessage(
                    authForm,
                    'Account created successfully. Please check your email if verification is required.',
                    true
                );

            } else {
                // Login
                const { data, error } =
                    await supabase.auth.signInWithPassword({
                        email,
                        password
                    });

                if (error) {
                    throw error;
                }

                // Retrieve user role
                const { data: profile, error: profileError } =
                    await supabase
                        .from('profiles')
                        .select('role')
                        .eq('id', data.user.id)
                        .single();

                if (profileError || !profile) {
                    await supabase.auth.signOut();

                    throw new Error(
                        'Your account profile could not be loaded. Please contact the Admin.'
                    );
                }

                // Redirect according to role
                if (profile.role === 'admin') {
                    window.location.href = 'admin-dashboard.html';

                } else if (profile.role === 'farmer') {
                    window.location.href = 'dashboard.html';

                } else {
                    await supabase.auth.signOut();

                    throw new Error(
                        'Your account does not have a valid role.'
                    );
                }
            }

        } catch (error) {
            showMessage(
                authForm,
                getFriendlyAuthError(error, isSignup)
            );

        } finally {
            submitButton.disabled = false;
            submitButton.textContent = originalText;
        }
    });
});

// Display messages from URL parameters
const activeForm =
    document.querySelector('.auth-panel.is-active form') ||
    document.querySelector('.panel form');

if (
    activeForm &&
    params.get('error') &&
    errors[params.get('error')]
) {
    showMessage(
        activeForm,
        errors[params.get('error')]
    );

} else if (activeForm && params.get('registered')) {
    showMessage(
        activeForm,
        'Account created. You can sign in now.',
        true
    );
}
