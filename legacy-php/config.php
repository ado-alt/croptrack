
<?php
/*
 * config.php: shared settings and helper functions.
 * Every other PHP page starts with: require 'config.php';
 */

if (
    PHP_SAPI !== 'cli' &&
    session_status() !== PHP_SESSION_ACTIVE
) {
    session_start();
}

// Keep these values private. Use your own long random keys.
const SENSOR_KEY = '0d27390c3b34eb50d9774a6b2ec26105d4d3ee59539ebe4254a546f08fad9fb7';
const AUTH_SECRET = '462b8d14a903e7c5d1a84f0b76c239e5a8d31f604b9c27e16d5a03f8c7412b96';

// Database connection (PDO).
$db = new PDO(
    'mysql:host=localhost;dbname=croptrack_new;charset=utf8mb4',
    'root',
    '',
    [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]
);

// Escape output to help prevent HTML injection.
function e($s)
{
    return htmlspecialchars((string) $s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

// Create a signed login cookie.

function login_cookie($u)
{
    // Set the login expiration to eight hours from now.
    $expiresAt = time() + (8 * 60 * 60);

    // Include the user ID and expiration timestamp.
    $payload = json_encode([
        'uid' => (int) $u['id'],
        'exp' => $expiresAt,
    ]);

    if ($payload === false) {
        throw new RuntimeException('Could not create login cookie.');
    }

    // Encode the payload and create its signature.
    $p = base64_encode($payload);
    $signature = hash_hmac('sha256', $p, AUTH_SECRET);

    // Save the signed cookie in the browser.
    setcookie('croptrack_auth', $p . '.' . $signature, [
        'expires' => $expiresAt,
        'path' => '/',
        'httponly' => true,
        'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
        'samesite' => 'Lax',
    ]);
}


// Verify the login cookie and load the current user from the database.

function need_login()
{
    global $db;

    $cookie = $_COOKIE['croptrack_auth'] ?? '';
    $parts = explode('.', $cookie);

    if (count($parts) === 2) {
        [$payload, $signature] = $parts;

        if (
            $payload !== '' &&
            preg_match('/^[a-f0-9]{64}$/', $signature) &&
            hash_equals(
                hash_hmac('sha256', $payload, AUTH_SECRET),
                $signature
            )
        ) {
            $decoded = base64_decode($payload, true);
            $data = $decoded === false
                ? null
                : json_decode($decoded, true);

            // Check the user ID and expiration timestamp.
            if (
                is_array($data) &&
                isset($data['uid'], $data['exp']) &&
                filter_var($data['uid'], FILTER_VALIDATE_INT) !== false &&
                (int) $data['uid'] > 0 &&
                filter_var($data['exp'], FILTER_VALIDATE_INT) !== false &&
                (int) $data['exp'] > time()
            ) {
                $s = $db->prepare(
                    'SELECT id, name, role FROM users WHERE id = ?'
                );
                $s->execute([(int) $data['uid']]);
                $u = $s->fetch();

                if ($u) {
                    $_SESSION['uid'] = $u['id'];
                    $_SESSION['name'] = $u['name'];
                    $_SESSION['role'] = $u['role'];

                    return;
                }
            }
        }
    }

    header('Location: /login.html');
    exit;
}


// Permissions.
const EDIT_ROLES = ['farmer', 'officer'];
const REPORT_ROLES = ['officer'];

function can_edit()
{
    return in_array($_SESSION['role'] ?? '', EDIT_ROLES, true);
}

function can_report()
{
    return in_array($_SESSION['role'] ?? '', REPORT_ROLES, true);
}

// Enforce permissions on protected pages.
function need_role(...$roles)
{
    need_login();

    if (!in_array($_SESSION['role'] ?? '', $roles, true)) {
        exit(
            '<h2>Your role does not have access to this page.</h2>' .
            '<a href="dashboard.php">Back to dashboard</a>'
        );
    }
}
