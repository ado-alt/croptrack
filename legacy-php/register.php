
<?php
require 'config.php';

// Only accept POST requests
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Location: signup.html');
    exit;
}

// Read signup fields first
$name     = trim($_POST['full_name'] ?? '');
$email    = trim($_POST['email'] ?? '');
$password = $_POST['password'] ?? '';
$confirm  = $_POST['confirm_password'] ?? '';

// Validate name and email
if ($name === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
    header('Location: signup.html?error=invalid');
    exit;
}

// Validate password
if (
    strlen($password) < 8 ||
    !preg_match('/[A-Z]/', $password) ||
    !preg_match('/[a-z]/', $password) ||
    !preg_match('/[0-9]/', $password) ||
    !preg_match('/[^A-Za-z0-9]/', $password) ||
    $password !== $confirm
) {
    header('Location: signup.html?error=password');
    exit;
}

try {
    // Check whether email already exists
    $s = $db->prepare('SELECT id FROM users WHERE email = ?');
    $s->execute([$email]);

    if ($s->fetch()) {
        header('Location: signup.html?error=exists');
        exit;
    }

    // Hash password
    $hash = password_hash($password, PASSWORD_DEFAULT);

    // Public registrations are always farmers
    $role = 'farmer';

    // Create account
    $s = $db->prepare(
        'INSERT INTO users (name, email, password_hash, role)
         VALUES (?, ?, ?, ?)'
    );

    $s->execute([$name, $email, $hash, $role]);

    header('Location: login.html?registered=1');
    exit;

} catch (PDOException $e) {
    error_log('Registration database error: ' . $e->getMessage());

    http_response_code(500);
    echo 'Something went wrong while creating your account. Please try again.';
}
