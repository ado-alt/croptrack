
<?php
require 'config.php';

need_role('officer');

// Create a separate security token for logout.
if (empty($_SESSION['csrf_logout'])) {
    $_SESSION['csrf_logout'] = bin2hex(random_bytes(32));
}

// Only officers can access this page.
if (($_SESSION['role'] ?? '') !== 'officer') {
    http_response_code(403);
    exit('Access denied. Officer accounts only.');
}

// Create a CSRF token for assignment requests.
if (empty($_SESSION['csrf_admin_assign'])) {
    $_SESSION['csrf_admin_assign'] = bin2hex(random_bytes(32));
}

// Handle AJAX field assignment.
if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['assign_field'])) {
    header('Content-Type: application/json; charset=utf-8');

    // Return a JSON response and stop processing.
    $respond = function ($success, $message, $farmerName = '') {
        echo json_encode([
            'success' => $success,
            'message' => $message,
            'farmer_name' => $farmerName
        ]);
        exit;
    };

    $token = $_POST['csrf_token'] ?? '';
    $fieldId = filter_var($_POST['field_id'] ?? null, FILTER_VALIDATE_INT);
    $farmerId = filter_var($_POST['farmer_id'] ?? null, FILTER_VALIDATE_INT);

    // Validate the CSRF token.
    if (
        !is_string($token) ||
        !hash_equals($_SESSION['csrf_admin_assign'] ?? '', $token)
    ) {
        http_response_code(403);
        $respond(false, 'Your form expired. Please try again.');
    }

    // Validate submitted IDs.
    if (!$fieldId || !$farmerId) {
        http_response_code(400);
        $respond(false, 'Please select a valid field and farmer.');
    }

    try {
        // Confirm the farmer account exists.
        $farmerCheck = $db->prepare(
            "SELECT name FROM users WHERE id = ? AND role = 'farmer' LIMIT 1"
        );
        $farmerCheck->execute([$farmerId]);
        $farmer = $farmerCheck->fetch();

        if (!$farmer) {
            http_response_code(404);
            $respond(false, 'The selected farmer account was not found.');
        }

        // Confirm the field exists.
        $fieldCheck = $db->prepare(
            'SELECT id FROM fields WHERE id = ? LIMIT 1'
        );
        $fieldCheck->execute([$fieldId]);

        if (!$fieldCheck->fetch()) {
            http_response_code(404);
            $respond(false, 'The selected field was not found.');
        }

        // Save the assignment.
        $assign = $db->prepare(
            'UPDATE fields SET user_id = ? WHERE id = ?'
        );
        $assign->execute([$farmerId, $fieldId]);

        $respond(
            true,
            'The farmer has been successfully assigned to this field.',
            $farmer['name']
        );

    } catch (Throwable $error) {
        error_log('Field assignment failed: ' . $error->getMessage());

        http_response_code(500);
        $respond(false, 'Unable to save the assignment. Please try again.');
    }
}

// Retrieve registered accounts.
$users = $db->query(
    'SELECT id, name, email, role, created_at
     FROM users
     ORDER BY created_at DESC, id DESC'
)->fetchAll();

// Retrieve farmer accounts.
$farmers = $db->query(
    "SELECT id, name
     FROM users
     WHERE role = 'farmer'
     ORDER BY name ASC"
)->fetchAll();

// Retrieve fields and assigned farmers.
$fields = $db->query(
    'SELECT
        f.id,
        f.name,
        f.user_id,
        f.moisture_min,
        f.temp_max,
        u.name AS farmer_name
     FROM fields f
     LEFT JOIN users u ON u.id = f.user_id
     ORDER BY f.id ASC'
)->fetchAll();

$userCount = count($users);
$fieldCount = count($fields);
?>

<!DOCTYPE html>
<html lang="en">

<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">

    <title>Manage | AgriSensor</title>

    <link rel="stylesheet" href="style/dashboard.css">
    <link rel="stylesheet" href="style/admin.css">
    <script src="js/dashboard.js" defer></script>
</head>

<body>
    <div class="app">

        <!-- Sidebar -->
        <nav class="side">
            <div class="logo">
                <span class="mk">🌱</span>
                <div>
                    AgriSensor
                    <small>GROW SMARTER, TOGETHER</small>
                </div>
            </div>

            <div class="wk">WORKSPACE</div>

            <a href="dashboard.php">▦ Overview</a>
            <a class="on" href="admin.php">⚙ Manage</a>

            <button type="button" class="logout-trigger" id="openLogoutDialog">
                ⇥ Log out
            </button>
        </nav>

        <main>

            <!-- Page heading -->
            <div class="admin-top">
                <div>
                    <p class="sub" style="margin:0 0 8px;">
                        ADMINISTRATION / MANAGEMENT
                    </p>

                    <h1>Management overview</h1>

                    <p class="sub">
                        View registered accounts, farm fields, and farmer assignments.
                    </p>
                </div>

                <a class="admin-back" href="dashboard.php">
                    ← Back to dashboard
                </a>
            </div>

            <!-- Statistics -->
            <div class="admin-grid">
                <section class="admin-stat">
                    <small>Registered accounts</small>
                    <strong><?= $userCount ?></strong>
                </section>

                <section class="admin-stat">
                    <small>Configured farm fields</small>
                    <strong><?= $fieldCount ?></strong>
                </section>
            </div>

            <!-- Registered accounts -->
            <section class="admin-card">

                <div class="hd" style="margin-bottom:12px;flex-wrap:wrap;">
                    <div>
                        <h2>Registered accounts</h2>
                        <p class="sub">
                            Account name, email, role, and registration date.
                        </p>
                    </div>

                    <input
                        class="admin-search"
                        type="search"
                        id="userSearch"
                        placeholder="Search accounts..."
                        aria-label="Search accounts">
                </div>

                <div class="cd" style="margin:0;">
                    <table id="usersTable">
                        <thead>
                            <tr>
                                <th>NAME</th>
                                <th>EMAIL</th>
                                <th>ROLE</th>
                                <th>REGISTERED</th>
                            </tr>
                        </thead>

                        <tbody>
                            <?php if (!$users): ?>
                                <tr>
                                    <td colspan="4">No accounts found.</td>
                                </tr>
                            <?php else: ?>
                                <?php foreach ($users as $user): ?>
                                    <tr>
                                        <td><?= e($user['name']) ?></td>
                                        <td><?= e($user['email']) ?></td>
                                        <td>
                                            <span class="role-pill">
                                                <?= e(str_replace('_', ' ', ucfirst($user['role'] ?? 'farmer'))) ?>
                                            </span>
                                        </td>
                                        <td>
                                            <?= e(date('M j, Y', strtotime($user['created_at']))) ?>
                                        </td>
                                    </tr>
                                <?php endforeach; ?>
                            <?php endif; ?>
                        </tbody>
                    </table>
                </div>

                <p class="admin-note">
                    Account information is displayed here. This page does not
                    change account roles or passwords.
                </p>
            </section>

            <!-- Farm fields -->
            <section class="admin-card">

                <div class="hd" style="margin-bottom:12px;flex-wrap:wrap;">
                    <div>
                        <h2>Farm fields</h2>
                        <p class="sub">
                            View field thresholds and assign each field to a farmer.
                        </p>
                    </div>

                    <input
                        class="admin-search"
                        type="search"
                        id="fieldSearch"
                        placeholder="Search fields..."
                        aria-label="Search farm fields">
                </div>

                <div class="cd" style="margin:0;">
                    <table id="fieldsTable">
                        <thead>
                            <tr>
                                <th>FIELD</th>
                                <th>ASSIGNED FARMER</th>
                                <th>MOISTURE ALERT BELOW</th>
                                <th>TEMPERATURE ALERT ABOVE</th>
                                <th>ASSIGNMENT</th>
                            </tr>
                        </thead>

                        <tbody>
                            <?php if (!$fields): ?>
                                <tr>
                                    <td colspan="5">No fields configured.</td>
                                </tr>
                            <?php else: ?>
                                <?php foreach ($fields as $field): ?>
                                    <tr>
                                        <td><?= e($field['name']) ?></td>

                                        <td data-assigned-farmer>
                                            <?php if ($field['user_id'] !== null): ?>
                                                <?= e($field['farmer_name'] ?? 'Assigned farmer') ?>
                                            <?php else: ?>
                                                <span class="role-pill">Unassigned</span>
                                            <?php endif; ?>
                                        </td>

                                        <td>
                                            <?= e($field['moisture_min']) ?>%
                                        </td>

                                        <td>
                                            <?= e($field['temp_max']) ?>°C
                                        </td>

                                        <td>
                                            <?php if ($farmers): ?>

                                                <form
                                                    method="POST"
                                                    action="admin.php"
                                                    data-assignment-form>

                                                    <input
                                                        type="hidden"
                                                        name="assign_field"
                                                        value="1">

                                                    <input
                                                        type="hidden"
                                                        name="csrf_token"
                                                        value="<?= e($_SESSION['csrf_admin_assign']) ?>">

                                                    <input
                                                        type="hidden"
                                                        name="field_id"
                                                        value="<?= e($field['id']) ?>">

                                                    <select
                                                        class="assignment-select"
                                                        name="farmer_id"
                                                        required
                                                        aria-label="Choose farmer for <?= e($field['name']) ?>">

                                                        <option value="">
                                                            Choose farmer
                                                        </option>

                                                        <?php foreach ($farmers as $farmer): ?>
                                                            <option
                                                                value="<?= e($farmer['id']) ?>"
                                                                <?= (int)$field['user_id'] === (int)$farmer['id'] ? 'selected' : '' ?>>

                                                                <?= e($farmer['name']) ?>
                                                            </option>
                                                        <?php endforeach; ?>

                                                    </select>

                                                    <br>

                                                    <button
                                                        class="assignment-button"
                                                        type="submit">
                                                        Save
                                                    </button>
                                                </form>

                                            <?php else: ?>
                                                <span class="admin-note">
                                                    No farmer accounts registered.
                                                </span>
                                            <?php endif; ?>
                                        </td>
                                    </tr>
                                <?php endforeach; ?>
                            <?php endif; ?>
                        </tbody>
                    </table>
                </div>

                <p class="admin-note">
                    Officers can assign or reassign fields to registered farmer accounts.
                    Fields remain unassigned until an officer selects a farmer and saves.
                </p>
            </section>

        </main>
    </div>

    <!-- Assignment popup -->
    <div
        class="modal-overlay"
        id="assignmentModal"
        aria-hidden="true">

        <div
            class="modal-box"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="modalTitle"
            aria-describedby="modalMessage">

            <div class="modal-icon" id="modalIcon">✓</div>

            <h2 id="modalTitle">Assignment Successful!</h2>

            <p id="modalMessage"></p>

            <button
                class="modal-button"
                id="modalOkay"
                type="button">
                Okay
            </button>
        </div>
    </div>

    <script>
        // Search table rows.
        function filterTable(inputId, tableId) {
            const query = document
                .getElementById(inputId)
                .value
                .toLowerCase();

            document.querySelectorAll('#' + tableId + ' tbody tr')
                .forEach(row => {
                    row.style.display = row.textContent
                        .toLowerCase()
                        .includes(query) ? '' : 'none';
                });
        }

        document.getElementById('userSearch').addEventListener('input', () => {
            filterTable('userSearch', 'usersTable');
        });

        document.getElementById('fieldSearch').addEventListener('input', () => {
            filterTable('fieldSearch', 'fieldsTable');
        });

        // Popup elements.
        const assignmentModal = document.getElementById('assignmentModal');
        const modalIcon = document.getElementById('modalIcon');
        const modalTitle = document.getElementById('modalTitle');
        const modalMessage = document.getElementById('modalMessage');
        const modalOkay = document.getElementById('modalOkay');

        let previousFocus = null;

        // Show success or error popup.
        function showAssignmentModal(success, message) {
            previousFocus = document.activeElement;

            modalIcon.textContent = success ? '✓' : '!';
            modalTitle.textContent = success
                ? 'Assignment Successful!'
                : 'Assignment Failed';

            modalMessage.textContent = message;

            assignmentModal.classList.add('show');
            assignmentModal.setAttribute('aria-hidden', 'false');

            modalOkay.focus();
        }

        // Close popup.
        function closeAssignmentModal() {
            assignmentModal.classList.remove('show');
            assignmentModal.setAttribute('aria-hidden', 'true');

            if (previousFocus) {
                previousFocus.focus();
            }
        }

        modalOkay.addEventListener('click', closeAssignmentModal);

        // Submit assignments without refreshing the page.
        document.querySelectorAll('[data-assignment-form]').forEach(form => {
            form.addEventListener('submit', async event => {
                event.preventDefault();

                const saveButton = form.querySelector('button[type="submit"]');
                const originalText = saveButton.textContent.trim();

                const row = form.closest('tr');
                const assignedCell = row.querySelector('[data-assigned-farmer]');

                saveButton.disabled = true;
                saveButton.textContent = 'Saving...';

                try {
                    const response = await fetch(form.action, {
                        method: 'POST',
                        body: new FormData(form),
                        headers: {
                            'Accept': 'application/json',
                            'X-Requested-With': 'XMLHttpRequest'
                        },
                        credentials: 'same-origin'
                    });

                    const result = await response.json();

                    if (!response.ok || !result.success) {
                        throw new Error(
                            result.message || 'Unable to save the assignment.'
                        );
                    }

                    // Update the assigned farmer name immediately.
                    assignedCell.textContent = result.farmer_name;

                    // Show success popup.
                    showAssignmentModal(true, result.message);

                } catch (error) {
                    showAssignmentModal(
                        false,
                        error.message || 'A connection error occurred. Please try again.'
                    );

                } finally {
                    saveButton.disabled = false;
                    saveButton.textContent = originalText;
                }
            });
        });
    </script>

    <!-- Logout confirmation modal -->
    <dialog
        class="logout-dialog"
        id="logoutDialog"
        aria-labelledby="logoutDialogTitle"
        aria-describedby="logoutDialogDescription"
    >
        <h2 id="logoutDialogTitle">Log out of CropTrack?</h2>

        <p id="logoutDialogDescription">
            Are you sure you want to end your current session?
        </p>

        <form action="logout.php" method="POST" class="logout-dialog-actions">
            <input
                type="hidden"
                name="csrf_token"
                value="<?= e($_SESSION['csrf_logout']) ?>"
            >

            <button
                type="button"
                class="logout-cancel"
                id="cancelLogout"
                autofocus
            >
                Cancel
            </button>

            <button type="submit" class="logout-confirm">
                Yes, log out
            </button>
        </form>
    </dialog>

    <!-- Logout modal JavaScript -->
    <script>
        const logoutDialog = document.getElementById('logoutDialog');
        const openLogoutDialog = document.getElementById('openLogoutDialog');
        const cancelLogout = document.getElementById('cancelLogout');

        if (logoutDialog && openLogoutDialog && cancelLogout) {
            openLogoutDialog.addEventListener('click', () => {
                logoutDialog.showModal();
            });

            cancelLogout.addEventListener('click', () => {
                logoutDialog.close();
            });
        }
    </script>

</body>
</html>
