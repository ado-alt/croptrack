
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Set Your Password | CropTrack</title>
</head>
<body>

    <h2>Welcome to CropTrack</h2>
    <p>Set your password to activate or recover your account.</p>

    <form id="passwordForm" hidden>
        <label for="password">New password</label>
        <input type="password" id="password" minlength="8" required>

        <label for="confirmPassword">Confirm password</label>
        <input type="password" id="confirmPassword" minlength="8" required>

        <button type="submit" id="submitButton">Set Password</button>
    </form>

    <p id="message">Verifying your request...</p>

    <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>

    <script>
        const SUPABASE_URL = 'https://qmvnnqpwmtzjgffnpffn.supabase.co';

        // Put your actual Supabase publishable key here.
        const SUPABASE_KEY = 'sb_publishable_tqSGTp6EuCACDZygwarg5w_j8jA-yfT';

        const client = supabase.createClient(
            SUPABASE_URL,
            SUPABASE_KEY,
            {
                auth: {
                    detectSessionInUrl: true,
                    persistSession: true,
                    autoRefreshToken: true
                }
            }
        );

        const form = document.getElementById('passwordForm');
        const message = document.getElementById('message');
        const button = document.getElementById('submitButton');

        async function initialize() {
            try {
                const params = new URLSearchParams(window.location.search);
                const tokenHash = params.get('token_hash');
                const type = params.get('type');

                // Verify a custom recovery or invitation link.
                if (tokenHash && (type === 'recovery' || type === 'invite')) {
                    const { error } = await client.auth.verifyOtp({
                        token_hash: tokenHash,
                        type: type
                    });

                    if (error) throw error;

                    // Remove the one-time token from the address bar.
                    window.history.replaceState(
                        {},
                        document.title,
                        window.location.pathname
                    );
                }

                // Check for the authenticated session.
                const { data, error } = await client.auth.getSession();

                if (error) throw error;

                if (!data.session) {
                    throw new Error(
                        'Your link is invalid or expired. Please request a new one.'
                    );
                }

                message.textContent =
                    'Verification successful. You can now set your password.';

                form.hidden = false;

            } catch (error) {
                message.textContent = error.message;
            }
        }

        form.addEventListener('submit', async function (event) {
            event.preventDefault();

            const password =
                document.getElementById('password').value;

            const confirmPassword =
                document.getElementById('confirmPassword').value;

            if (password.length < 8) {
                message.textContent =
                    'Password must be at least 8 characters.';
                return;
            }

            if (password !== confirmPassword) {
                message.textContent = 'Passwords do not match.';
                return;
            }

            button.disabled = true;
            message.textContent = 'Updating your password...';

            try {
                const { error } = await client.auth.updateUser({
                    password: password
                });

                if (error) throw error;

                await client.auth.signOut();

                window.location.href = 'login.html?registered=1';

            } catch (error) {
                message.textContent = error.message;
                button.disabled = false;
            }
        });

        initialize();
    </script>

</body>
</html>
