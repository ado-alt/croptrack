<?php
/*
 * login.php: receives the sign-in form from login.html.
 * Flow: read email and password, find the account, check the password,
 * save the login cookie, then send the user to the page for their role.
 */
require 'config.php';

// try / catch: if the database fails, the catch block at the bottom runs instead of crashing.
try {
    // Read what the form sent (POST). trim() removes spaces. ?? '' means empty text when a field is missing.
    $email = trim($_POST['email'] ?? '');
    $password = $_POST['password'] ?? '';

    // Find the account by email. The ? is a placeholder: user text is kept separate from the SQL,
    // which blocks SQL injection.
    $s = $db->prepare('SELECT * FROM users WHERE email = ?');
    $s->execute([$email]);
    $u = $s->fetch();

    // The account exists AND the password matches the saved hash.
    // Passwords are never stored as plain text, so password_verify compares against the scrambled version.
    if ($u && password_verify($password, $u['password_hash'])) {
        login_cookie($u); // saves the login in the cookie that config.php checks

        header('Location: ' . ($u['role'] === 'officer' ? 'admin.php' : 'dashboard.php'));
        exit;
    }

    // Wrong email or password: back to the login page with error=1 (auth.js shows the message).
    // The same message is used for both cases so attackers cannot learn which emails exist.
    header('Location: login.html?error=1');
    exit;

// Runs only when the database has a problem. It prints the technical message, which helps while
// developing. Hide it before going live.
} catch (PDOException $e) {
    http_response_code(500);
    echo 'Database error: ' . htmlspecialchars($e->getMessage());
}
