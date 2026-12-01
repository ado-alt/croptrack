import { supabase } from './supabase.js';

// Display messages above the form
function showMessage(form, message, success = false) {
    if (!form) return;

    const oldAlert = form.parentNode.querySelector('.alert');
    if (oldAlert) oldAlert.remove();

    const alertBox = document.createElement('div');
    alertBox.className = 'alert';
    alertBox.textContent = message;

    if (success) {
        alertBox.style.background = '#e6f4ea';
        alertBox.style.color = '#1e6b34';
    }

    form.parentNode.insertBefore(alertBox, form);
}

// Display messages from URL parameters
const params = new URLSearchParams(window.location.search);

const errors = {
    1: 'Incorrect email or password.',
    invalid: 'Please enter your name and a valid email address.',
    password: 'Password must be at least 8 characters and include an uppercase letter, lowercase letter, number, and special character. Both passwords must match.',
    exists: 'That email is already registered.'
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

// Switch between the login and signup panels when both are present.
const authPanels = document.querySelectorAll('.auth-panel');

function showView(name) {
    authPanels.forEach(panel => {
        const isActive = panel.id === `${name}-panel`;
        panel.classList.toggle('is-active', isActive);
        panel.inert = !isActive;
        panel.hidden = false;
    });

    document.querySelectorAll('[data-switch]').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.switch === name));
        if (button.classList.contains('tab')) {
            button.classList.toggle('active', button.dataset.switch === name);
        }
    });

    const activePanel = document.getElementById(`${name}-panel`);
    activePanel?.querySelector('h1, h2')?.focus({ preventScroll: true });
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
    const preferredView = document.body.dataset.defaultView ||
        (window.location.hash === '#signup' ? 'signup' : 'login');
    showView(preferredView);
}

const authForms = document.querySelectorAll('.panel form');
authForms.forEach(authForm => {
    const fullNameInput = authForm.querySelector('[name="full_name"]');
    const isSignup = Boolean(fullNameInput);

    authForm.addEventListener('submit', async event => {
        event.preventDefault();

        const email = authForm.querySelector('[name="email"]')?.value.trim();
        const password = authForm.querySelector('[name="password"]')?.value;
        const submitButton = authForm.querySelector('button[type="submit"]');

        if (!email || !password || !submitButton) {
            showMessage(authForm, 'Please complete all required fields.');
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
                const confirmPassword =
                    authForm.querySelector('[name="confirm_password"]')?.value;

                if (!fullName || fullName.length > 100) {
                    throw new Error('Please enter a valid name (maximum 100 characters).');
                }

                if (password.length < 8 ||
                    !/[A-Z]/.test(password) ||
                    !/[a-z]/.test(password) ||
                    !/[0-9]/.test(password) ||
                    !/[^A-Za-z0-9]/.test(password)) {
                    throw new Error(
                        'Password must contain at least 8 characters, including uppercase, lowercase, number, and special character.'
                    );
                }

                if (password !== confirmPassword) {
                    throw new Error('Your passwords do not match.');
                }

                const { error } = await supabase.auth.signUp({
                    email,
                    password,
                    options: {
                        data: {
                            name: fullName
                        }
                    }
                });

                if (error) throw error;

                authForm.reset();

                showMessage(authForm,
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

                if (error) throw error;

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
            showMessage(authForm, error.message || 'Something went wrong. Please try again.');
        } finally {
            submitButton.disabled = false;
            submitButton.textContent = originalText;
        }
    });
});

const activeForm = document.querySelector('.auth-panel:not([hidden]) form') ||
    document.querySelector('.panel form');
if (activeForm && params.get('error') && errors[params.get('error')]) {
    showMessage(activeForm, errors[params.get('error')]);
} else if (activeForm && params.get('registered')) {
    showMessage(activeForm, 'Account created. You can sign in now.', true);
}
