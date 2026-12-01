<?php
/*
 * dashboard.php: the main page after login. How it works, top to bottom:
 * 1. Load config.php and make sure the visitor is logged in.
 * 2. Two small helper functions (status and ic).
 * 3. Read data from the database (fields, crops, inputs, next harvest).
 * 4. Calculate what is shown (averages, alerts, greeting, chart points).
 * 5. The HTML at the bottom prints those values. Printed text goes through e() to stay safe.
 */
require 'config.php';

// Farmers and officers can view the dashboard; individual actions are role-gated below.
need_role('farmer', 'officer');// Create a separate security token for logout.

if (empty($_SESSION['csrf_logout'])) {
    $_SESSION['csrf_logout'] = bin2hex(random_bytes(32));
}

$isOfficer = ($_SESSION['role'] ?? '') === 'officer';
$userId = (int) ($_SESSION['uid'] ?? 0);

$fieldScope = $isOfficer ? '' : ' AND f.user_id = :user_id';
$params = $isOfficer ? [] : ['user_id' => $userId];

// Use Philippine time, so the greeting and the date are correct.
date_default_timezone_set('Asia/Manila');

// status(): gives the label and color class for one field.
// No reading: grey. Hotter than its limit: Too hot. Below its moisture limit: Needs water.
// Within 15 points of the moisture limit, or within 2 degrees of the heat limit: Watch. Otherwise: Optimal.
// The order matters: heat is checked before water.
function status($f)
{

    if ($f['moisture'] === null)
        return ['No data', 'n'];
    if ($f['temperature'] > $f['temp_max'])
        return ['Too hot', 'r'];
    if ($f['moisture'] < $f['moisture_min'])
        return ['Needs water', 'r'];
    if ($f['moisture'] < $f['moisture_min'] + 15 || $f['temperature'] > $f['temp_max'] - 2)
        return ['Watch', 'w'];
    return ['Optimal', 'g'];
}
function ic($n)
{
    return '<svg class="i"><use href="#' . $n . '"/></svg>';
}
// ic('name'): returns the HTML that draws one icon from the icon list further down the page.
// Format dates for display, e.g
function displayDate($date)
{
    if (empty($date) || $date === '0000-00-00') {
        return '–';
    }

    $timestamp = strtotime($date);

    return $timestamp !== false
        ? date('F j, Y', $timestamp)
        : '–';
}

// Latest reading for every field. The inner SELECT MAX(id) finds each field's newest reading.
// LEFT JOIN keeps fields with no reading yet (their moisture and temperature come back as null).
// It also fetches the newest crop name of each field.
$sql = "SELECT f.id, f.name, f.moisture_min, f.temp_max,
        r.moisture, r.temperature, r.read_at,
        (SELECT crop_type FROM crops
         WHERE field_id = f.id
         AND status = 'active'
         ORDER BY planting_date DESC LIMIT 1) AS crop
        FROM fields f
        LEFT JOIN sensor_readings r
        ON r.id = (
            SELECT MAX(id) FROM sensor_readings
            WHERE field_id = f.id
        )
        WHERE 1=1" . $fieldScope;

$stmt = $db->prepare($sql);
$stmt->execute($params);
$fields = $stmt->fetchAll();

// The 20 newest crop records, for the Crop production table.
$sql = "SELECT c.*, f.name fname
        FROM crops c
        JOIN fields f ON f.id = c.field_id
        WHERE c.status = 'active'" . $fieldScope . "
        ORDER BY c.planting_date DESC LIMIT 20";

$stmt = $db->prepare($sql);
$stmt->execute($params);
$crops = $stmt->fetchAll();

$sql = "SELECT c.*, f.name fname
        FROM crops c
        JOIN fields f ON f.id = c.field_id
        WHERE c.status = 'completed'" . $fieldScope . "
        ORDER BY c.harvest_date DESC,
                 c.planting_date DESC LIMIT 20";

$stmt = $db->prepare($sql);
$stmt->execute($params);
$cropHistory = $stmt->fetchAll();

$sql = 'SELECT i.*, f.name fname
        FROM farm_inputs i
        JOIN fields f ON f.id = i.field_id
        WHERE 1=1' . $fieldScope . '
        ORDER BY input_date DESC LIMIT 20';

$stmt = $db->prepare($sql);
$stmt->execute($params);
$inputs = $stmt->fetchAll();

// How many fields sent a reading in the last 15 minutes (shown as sensors online).
$sql = 'SELECT COUNT(DISTINCT r.field_id)
        FROM sensor_readings r
        JOIN fields f ON f.id = r.field_id
        WHERE r.read_at > NOW() - INTERVAL 15 MINUTE' . $fieldScope;

$stmt = $db->prepare($sql);
$stmt->execute($params);
$online = (int) $stmt->fetchColumn();

// Crops not yet harvested. v = number of different crops, f = number of fields. fetch() returns one row.
$sql = "SELECT COUNT(DISTINCT c.crop_type) v,
               COUNT(DISTINCT c.field_id) f
        FROM crops c
        JOIN fields f ON f.id = c.field_id
        WHERE c.status = 'active'" . $fieldScope;

$stmt = $db->prepare($sql);
$stmt->execute($params);
$active = $stmt->fetch();

// The next harvest: the nearest harvest date from today on. DATEDIFF gives the days left.
$sql = "SELECT c.crop_type, c.harvest_date, f.name,
               DATEDIFF(c.harvest_date, CURDATE()) d
        FROM crops c
        JOIN fields f ON f.id = c.field_id
        WHERE c.status = 'active'
        AND c.harvest_date >= CURDATE()" . $fieldScope . "
        ORDER BY c.harvest_date LIMIT 1";

$stmt = $db->prepare($sql);
$stmt->execute($params);
$nh = $stmt->fetch();

// Keep only fields that have a reading. fn($f) => ... is a short inline function.
$live = array_filter($fields, fn($f) => $f['moisture'] !== null);

// Helper that averages one column (moisture or temperature) over the live fields.
// It returns null with no data, so the page can show a dash instead of zero.
$avg = fn($k) => $live ? round(array_sum(array_column($live, $k)) / count($live), 1) : null;
$am = $avg('moisture');
$at = $avg('temperature');

// Sort the live fields into two lists: dry (moisture below the field's limit) and hot (temperature above its limit).
// The same loop also finds the driest and the hottest field for the Field conditions card.
$dry = $hot = [];
$driest = $hottest = null;
foreach ($live as $f) {
    if ($f['moisture'] < $f['moisture_min'])
        $dry[] = $f;
    if ($f['temperature'] > $f['temp_max'])
        $hot[] = $f;
    if (!$driest || $f['moisture'] < $driest['moisture'])
        $driest = $f;
    if (!$hottest || $f['temperature'] > $hottest['temperature'])
        $hottest = $f;
}
// Total alerts = dry fields + hot fields. $names is the list of fields in trouble, shown in the warning banner.
$alerts = count($dry) + count($hot);
$names = implode(', ', array_unique(array_map(fn($f) => $f['name'], array_merge($dry, $hot))));

// The hour of the day (0 to 23) picks the greeting: before 12 morning, before 18 afternoon, otherwise evening.
$h = (int) date('G');
$greet = $h < 12 ? 'Good morning' : ($h < 18 ? 'Good afternoon' : 'Good evening');

// The first word of the user's name, for Good morning, Juan.
$first = explode(' ', $_SESSION['name'])[0];

// Builds the dropdown choices (one per field) for the Field menu in the add forms.
$opts = '';
foreach ($fields as $f)
    $opts .= '<option value="' . $f['id'] . '">' . e($f['name']) . '</option>';

// The chart period chosen with the tabs (?range=7, 30 or 90). Only these three values are accepted,
// because the number goes into the SQL below. This whitelist blocks SQL injection.
$range = in_array($_GET['range'] ?? '', ['7', '30', '90']) ? (int) $_GET['range'] : 7;

// One average moisture value per day in the chosen period. These are the chart points.
$sql = "SELECT ROUND(AVG(r.moisture),1)
        FROM sensor_readings r
        JOIN fields f ON f.id = r.field_id
        WHERE r.read_at > NOW() - INTERVAL $range DAY" . $fieldScope . "
        GROUP BY DATE(r.read_at)
        ORDER BY DATE(r.read_at)";

$stmt = $db->prepare($sql);
$stmt->execute($params);
$pts = $stmt->fetchAll(PDO::FETCH_COLUMN);

// Chart drawing area. W and H are the width and height. L, T and B are the left, top and bottom margins
// (room for the labels). n is the number of points.
$W = 640;
$H = 230;
$L = 36;
$T = 10;
$B = 26;
$n = count($pts);

// Turns a moisture percentage into a height on the chart (0 percent at the bottom, 100 at the top).
$Y = fn($v) => $T + (1 - min(100, max(0, $v)) / 100) * ($H - $T - $B);   // moisture % -> height on the chart

// Spread the points evenly from left to right and give each one an x and y position.
$xy = [];
foreach ($pts as $i => $v)
    $xy[] = [$L + $i * ($W - $L - 8) / max(1, $n - 1), $Y($v)];

// Build the curve as an SVG path: M moves to the first point, C draws a smooth curve to the next point.
//Don't touch this line, i don't know how it work either.
$d = '';
foreach ($xy as $i => $p) {                    // joins the points with a smooth curve
    if ($i === 0) {
        $d = "M$p[0],$p[1]";
        continue;
    }
    $c = ($xy[$i - 1][0] + $p[0]) / 2;
    $d .= " C$c," . $xy[$i - 1][1] . " $c,$p[1] $p[0],$p[1]";
}
// The same path closed down to the bottom edge, so it can be filled with the soft green gradient (needs 2 or more points).
$area = $n > 1 ? $d . ' L' . end($xy)[0] . ',' . ($H - $B) . " L$L," . ($H - $B) . ' Z' : '';
?>
<!DOCTYPE html>
<html lang="en">

<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <?php /* Reloads the page every 60 seconds so new sensor readings appear. */ ?>
    <?php /* Side effect: it also clears anything you are typing in a form. */ ?>
    <title>Dashboard | AgriSensor</title>
    <link rel= "stylesheet" href="style/side_bar.css">
    <link rel="stylesheet" href="style/dashboard.css">
    <script src="js/dashboard.js" defer></script>
</head>

<body>
    <?php /* Icon list. Each icon is drawn once here and reused by ic('name'). */ ?>
    <svg width="0" height="0" style="position:absolute" fill="none" stroke="currentColor" stroke-width="1.8"
        stroke-linecap="round" stroke-linejoin="round">
        <symbol id="grid" viewBox="0 0 24 24">
            <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />
        </symbol>
        <symbol id="leaf" viewBox="0 0 24 24">
            <path d="M5 19c0-9 5-14 14-14 0 9-5 14-14 14zM5 19l8-8" />
        </symbol>
        <symbol id="drop" viewBox="0 0 24 24">
            <path d="M12 3c4 5 6 8 6 11a6 6 0 0 1-12 0c0-3 2-6 6-11z" />
        </symbol>
        <symbol id="sprout" viewBox="0 0 24 24">
            <path d="M12 21v-9M12 12c0-4-3-6-7-6 0 4 3 6 7 6zM12 14c0-3 2-5 6-5 0 3-2 5-6 5z" />
        </symbol>
        <symbol id="box" viewBox="0 0 24 24">
            <path d="M12 3l8 4v10l-8 4-8-4V7zM4 7l8 4 8-4M12 11v10" />
        </symbol>
        <symbol id="bars" viewBox="0 0 24 24">
            <path d="M5 20V10M12 20V4M19 20v-7" />
        </symbol>
        <symbol id="bell" viewBox="0 0 24 24">
            <path d="M6 17v-6a6 6 0 0 1 12 0v6l2 2H4zM10 21h4" />
        </symbol>
        <symbol id="gear" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="3" />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" />
        </symbol>
        <symbol id="wifi" viewBox="0 0 24 24">
            <path d="M3 9a14 14 0 0 1 18 0M6 13a9 9 0 0 1 12 0M9 17a4 4 0 0 1 6 0M12 20h.01" />
        </symbol>
        <symbol id="out" viewBox="0 0 24 24">
            <path d="M9 4H5v16h4M14 8l5 4-5 4M19 12H9" />
        </symbol>
        <symbol id="search" viewBox="0 0 24 24">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-4-4" />
        </symbol>
    </svg>

    <div class="app">
        <?php /* Sidebar. Each link jumps to a section of this page (#id). The badge counts dry fields. */ ?>
        <?php /* Reports shows only for roles in REPORT_ROLES, and Manage only for officers. */ ?>
       <nav class="side" id="dashboardSidebar">

    <div class="sidebar-top">
        <div class="logo">
            <span class="mk">🌱</span>
            <div class="side-label">
                AgriSensor
                <small>GROW SMARTER, TOGETHER</small>
            </div>
        </div>

        <button
            type="button"
            class="sidebar-toggle"
            id="sidebarToggle"
            aria-label="Collapse sidebar"
            aria-expanded="true"
            aria-controls="dashboardSidebar"
            title="Collapse sidebar"
        >
            <span aria-hidden="true">☰</span>
        </button>
    </div>

    <div class="wk">WORKSPACE</div>

    <a class="on" href="#overview">
        <?= ic('grid') ?>
        <span class="side-label">Overview</span>
    </a>

    <a href="#fields">
        <?=ic('leaf') ?>
        <span class="side-label">Crop fields</span>
    </a>

    <a href="#trend">
        <?= ic('drop') ?>
        <span class="side-label">Soil &amp; temperature</span>
        <?php if ($dry): ?>
            <b class="bd"><?= count($dry) ?></b>
        <?php endif ?>
    </a>

    <a href="#crops">
        <?= ic('sprout') ?>
        <span class="side-label">Production</span>
    </a>

    <a href="#inputs">
        <?= ic('box') ?>
        <span class="side-label">Farm inputs</span>
    </a>

    <?php if (can_report()): ?>
        <a href="#reports">
            <?= ic('bars') ?>
            <span class="side-label">Reports</span>
        </a>
    <?php endif ?>

    <a href="#alerts">
        <?= ic('bell') ?>
        <span class="side-label">Notifications</span>
        <?php if ($alerts): ?>
            <i class="dt"></i>
        <?php endif ?>
    </a>

    <?php if (($_SESSION['role'] ?? '') === 'officer'): ?>
        <a href="admin.php">
            <?= ic('gear') ?>
            <span class="side-label">Manage</span>
        </a>
    <?php endif ?>

 <button type="button" class="logout-trigger" id="openLogoutDialog">
    <?= ic('out') ?>
    <span class="side-label">Log out</span>
</button>

<div class="net">
    <?= ic('wifi') ?><b>Sensor network</b>
    <small><?= $online ?> of <?= count($fields) ?> fields reporting</small>
    <div class="pb">
        <b data-live="online-bar"
           style="width:<?= count($fields) ? round($online / count($fields) * 100) : 0 ?>%">
        </b>
    </div>
</div>

</nav>

        <?php /* Main area of the page. */ ?>
        <main>
            <?php /* Top bar: search box (filters the tables), average temperature, notification bell, Add record button (only if can_edit). */ ?>
            <div class="tb" id="overview">
                <label class="sr"><?= ic('search') ?><input placeholder="Search crops, fields, records..."
                        oninput="q(this.value)"></label>
                <div class="wx"><b data-live="avg-temperature"><?= $at ?? '–' ?>°C</b><small>Field average</small></div>
                <a class="bell" href="#alerts"><?= ic('bell') ?><?php if ($alerts): ?><i
                            class="dt"></i><?php endif ?></a>
                <?php if (can_edit()): ?><a class="cta" href="#crops">+ Add record</a><?php endif ?>
            </div>

            <?php /* Green banner: greeting by time of day, and a summary sentence built from the live data. */ ?>
            <section class="hero">
                <div>
                    <div class="dl"><?= strtoupper(date('l, F j')) ?> · BARANGAY CATUDAY</div>
                    <h1><?= $greet ?>,
                        <?= e($first) ?>.<br><em><?= $alerts ? 'Some fields need attention.' : (!$live ? 'Your farm dashboard is ready.' : 'Your fields are thriving.') ?></em>
                    </h1>
                    <p><?php if (!$live): ?>No sensor readings yet. Connect your sensor device and live conditions will appear here.<?php else: ?>Soil moisture averages <?= $am ?>% across <?= count($live) ?>
                            monitored
                            fields<?= $dry ? ', with ' . count($dry) . ' ready for watering' : '' ?>.<?php endif ?></p>
                    <a class="btn2" href="#fields">Explore live fields →</a>
                </div>
                <div>
                    <div class="gl"><small><span data-live="online-count"><?= $online ?></span> of <?= count($fields) ?> sensors
                            online</small><b data-live="avg-temperature"><?= $at ?? '–' ?>°C</b> <small style="display:inline">average
                            temperature</small></div>
                    <div class="gl"><small>Soil moisture</small><b data-live="avg-moisture"><?= $am ?? '–' ?>%</b>
                        <div class="pb"><b data-live="hero-moisture-bar" style="width:<?= (int) $am ?>%"></b></div>
                    </div>
                </div>
            </section>

            <?php /* Warning banner. Only printed when at least one field is dry or too hot. The x button hides it. */ ?>
            <?php if ($alerts): ?>
                <div class="warn">
                    <span class="tl r" style="margin:0"><?= ic('bell') ?></span>
                    <div><b><?= $alerts ?> alert<?= $alerts > 1 ? 's' : '' ?> need your attention</b><small>Check the
                            readings for <?= e($names) ?>.</small></div>
                    <a href="#alerts">Review alerts →</a><button onclick="this.parentNode.remove()">×</button>
                </div>
            <?php endif ?>

            <?php /* Four summary cards: soil moisture, temperature, active crops, next harvest. */ ?>
            <section class="stats">
                <div class="st">
                    <div class="tl" style="background:#e3f0f6">💧</div>
                    <div class="lb">SOIL MOISTURE</div>
                    <div class="nm"><span data-live="avg-moisture-card"><?= $am ?? '–' ?></span> <small>%</small></div>
                    <div class="pb"><b data-live="moisture-bar" style="width:<?= (int) $am ?>%"></b></div>
                    <div class="nt">Average across <span data-live="live-count"><?= count($live) ?></span> fields</div>
                </div>
                <div class="st">
                    <div class="tl" style="background:#fdeadf">🌡️</div>
                    <div class="lb">TEMPERATURE</div>
                    <div class="nm"><span data-live="avg-temperature-card"><?= $at ?? '–' ?></span> <small>°C</small></div>
                    <div class="pb"><b data-live="temperature-bar" style="width:<?= min(100, (int) ($at * 2)) ?>%"></b></div>
                    <div class="nt">
                        <?= $at === null ? 'No readings yet' : ($hot ? 'Above the limit in ' . count($hot) . ' field(s)' : 'Within optimal range') ?>
                    </div>
                </div>
                <div class="st">
                    <div class="tl" style="background:#e3f3e6">🌱</div>
                    <div class="lb">ACTIVE CROPS</div>
                    <div class="nm"><?= (int) $active['v'] ?> <small>varieties</small></div>
                    <div class="pb"><b style="width:<?= min(100, (int) $active['v'] * 12) ?>%"></b></div>
                    <div class="nt">Across <?= (int) $active['f'] ?> fields</div>
                </div>
                <div class="st">
                    <div class="tl" style="background:#f7f0d6">📅</div>
                    <div class="lb">NEXT HARVEST</div>
                    <div class="nm"><?= $nh ? (int) $nh['d'] : '–' ?> <small>days</small></div>
                    <div class="pb"><b style="width:<?= $nh ? max(5, 100 - (int) $nh['d']) : 0 ?>%"></b></div>
                    <div class="nt"><?= $nh ? e($nh['crop_type']) . ' · ' . e($nh['name']) : 'No harvest date set' ?>
                    </div>
                </div>
            </section>

            <div class="g2">
                <?php /* Moisture trend chart, drawn as SVG from the points calculated at the top. The ideal range 55 to 75 percent is the shaded band. */ ?>
                <section class="cd" id="trend">
                    <div class="hd">
                        <div>
                            <h3>Moisture trend</h3>
                            <div class="sub">Average soil moisture across all fields</div>
                        </div>
                        <div class="tabs">
                            <?php foreach ([7 => '7 days', 30 => '30 days', 90 => '3 months'] as $k => $t): ?><a
                                    class="<?= $range == $k ? 'on' : '' ?>"
                                    href="?range=<?= $k ?>#trend"><?= $t ?></a><?php endforeach ?></div>
                    </div>
                    <svg viewBox="0 0 640 230" style="width:100%;height:auto">
                        <defs>
                            <linearGradient id="ar" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0" stop-color="#2a7550" stop-opacity=".28" />
                                <stop offset="1" stop-color="#2a7550" stop-opacity="0" />
                            </linearGradient>
                        </defs>
                        <rect x="36" y="<?= $Y(75) ?>" width="596" height="<?= $Y(55) - $Y(75) ?>" fill="#2a755014" />
                        <?php foreach ([0, 25, 50, 75, 100] as $g): ?>
                            <line x1="36" x2="632" y1="<?= $Y($g) ?>" y2="<?= $Y($g) ?>" stroke="#ebe7da" /><text x="0"
                                y="<?= $Y($g) + 4 ?>" font-size="11" fill="#7a847c"><?= $g ?>%</text><?php endforeach ?>
                        <?php if ($n > 1): ?>
                            <path d="<?= $area ?>" fill="url(#ar)" />
                            <path d="<?= $d ?>" fill="none" stroke="#2a7550" stroke-width="3.5" stroke-linecap="round" />
                        <?php endif ?>
                        <text x="36" y="226" font-size="11" fill="#7a847c"><?= $range ?> days ago</text><text x="632"
                            y="226" font-size="11" fill="#7a847c" text-anchor="end">Today</text>
                    </svg>
                    <div class="nt">
                        <?= $n > 1 ? 'Shaded band: ideal range 55–75%' : 'Not enough readings yet. The chart needs at least two days of data.' ?>
                    </div>
                </section>

                <section class="cd">
                    <?php /* Quick facts from the live readings: average temperature, driest field, hottest field, sensors online. */ ?>
                    <h3>Field conditions</h3>
                    <div class="sub">Latest sensor readings</div>
                    <div class="nm"><?= $at ?? '–' ?>° <span class="ch <?= $at === null ? 'n' : ($hot ? 'r' : 'g') ?>"
                            style="font-size:12px"><?= $at === null ? 'Awaiting data' : ($hot ? 'Hot' : 'Normal') ?></span></div>
                    <div class="row"><span>Driest
                            field</span><b data-live="driest-field"><?= $driest ? e($driest['name']) . ' · ' . $driest['moisture'] . '%' : '–' ?></b>
                    </div>
                    <div class="row"><span>Hottest
                            field</span><b data-live="hottest-field"><?= $hottest ? e($hottest['name']) . ' · ' . $hottest['temperature'] . '°C' : '–' ?></b>
                    </div>
                    <div class="row"><span>Sensors online</span><b><span data-live="online-count"><?= $online ?></span> of <?= count($fields) ?></b></div>
                </section>
            </div>

            <div class="g2">
                <?php /* Field status table: one row per field, with a colored dot and a status chip from status(). */ ?>
                <section class="cd" id="fields">
                    <h3>Field status</h3>
                    <div class="sub">Live condition of your active fields</div>
                    <table>
                        <tr>
                            <th>FIELD / CROP</th>
                            <th>MOISTURE</th>
                            <th>TEMPERATURE</th>
                            <th>STATUS</th>
                        </tr>
                        <?php foreach ($fields as $f):
                            [$lb, $cl] = status($f); ?>
                            <tr data-field-id="<?= (int) $f['id'] ?>">
                                <td><span data-field-status-dot class="dot <?= $cl ?>"></span><b><?= e($f['name']) ?></b><small
                                        style="margin-left:21px"><?= e($f['crop'] ?: 'No crop yet') ?></small></td>
                                <td data-reading="moisture"><?= $f['moisture'] === null ? '–' : $f['moisture'] . '%' ?></td>
                                <td data-reading="temperature"><?= $f['temperature'] === null ? '–' : $f['temperature'] . '°C' ?></td>
                                <td><span data-field-status class="ch <?= $cl ?>"><?= $lb ?></span></td>
                            </tr>
                        <?php endforeach ?>
                    </table>
                </section>

                <?php /* Upcoming harvest card, filled from the nearest harvest date in the crop records. */ ?>
                <section class="cd hv">
                    <div class="im"><span class="pill">UPCOMING HARVEST</span></div>
                    <div class="bd2">
                        <?php if ($nh): ?>
                            <div class="hd">
                                <h3><?= e($nh['name']) ?></h3><span class="ch g"><?= e($nh['crop_type']) ?></span>
                            </div>
                            <div class="nt" style="margin-top:14px">Harvest in</div>
                            <div class="nm"><?= (int) $nh['d'] ?> <small>days</small></div>
                            <div class="box2">
                                <div class="nt">Est. harvest date</div>
                                <b><?= date('F j, Y', strtotime($nh['harvest_date'])) ?></b>
                            </div>
                            <a class="btn" style="width:100%" href="#crops">View harvest details →</a>
                        <?php else: ?>
                            <p class="sub">No upcoming harvest. Add a crop with a harvest date.</p><?php endif ?>
                    </div>
                </section>
            </div>

            <?php /* Crop production records: the add form and the table of the latest 20 records. */ ?>
            <section class="cd" id="crops">
                <h3>Crop production records</h3>
                <div class="sub">Crops planted in each field</div>
                <?php if (can_edit()): ?>
                    <?php /* Add crop form. It posts to add.php. It is only printed when can_edit() is true, and add.php checks the role again. */ ?>
                    <form class="mini" action="add.php" method="post">
                        <input type="hidden" name="kind" value="crop">
                        <select name="field_id" title="Field"><?= $opts ?></select>
                        <input name="crop_type" placeholder="Crop" required>
                        <input type="date" name="planting_date" title="Planting date" required>
                        <input type="date" name="harvest_date" title="Harvest date">
                        <button class="btn">Add crop</button>
                    </form>
                <?php endif ?>
                <table>
                    <tr>
                        <th>CROP</th>
                        <th>FIELD</th>
                        <th>PLANTING DATE</th>
                        <th>HARVEST DATE</th>
                    </tr>
                    <?php foreach ($crops as $c): ?>
                        <tr>
                            <td><?= e($c['crop_type']) ?></td>
                            <td><?= e($c['fname']) ?></td>
                            <td><?= e(displayDate($c['planting_date'])) ?></td>
                            <td><?= e(displayDate($c['harvest_date'])) ?></td>
                        </tr><?php endforeach ?>
                </table>
            </section>

            <?php /* Farm inputs: seeds, fertilizers and pesticides used. */ ?>
            <section class="cd" id="inputs">
                <h3>Farm inputs</h3>
                <div class="sub">Seeds, fertilizers and pesticides used</div>
                <?php if (can_edit()): ?>
                    <?php /* Add input form. Same idea: only for roles that can edit, and add.php checks again. */ ?>
                    <form class="mini" action="add.php" method="post">
                        <input type="hidden" name="kind" value="input">
                        <select name="field_id" title="Field"><?= $opts ?></select>
                        <input type="date" name="input_date" title="Date used" required>
                        <select name="type" title="Type">
                            <option value="seed">Seed</option>
                            <option value="fertilizer">Fertilizer</option>
                            <option value="pesticide">Pesticide</option>
                        </select>
                        <input name="item" placeholder="Item" required>
                        <input name="amount" placeholder="Amount" required>
                        <button class="btn">Add input</button>
                    </form>
                <?php endif ?>
                <table>
                    <tr>
                        <th>DATE</th>
                        <th>FIELD</th>
                        <th>TYPE</th>
                        <th>ITEM</th>
                        <th>AMOUNT</th>
                    </tr>
                    <?php foreach ($inputs as $i): ?>
                        <tr>
                            <td><?= e(displayDate($i['input_date'])) ?></td>
                            <td><?= e($i['fname']) ?></td>
                            <td><?= e(ucfirst($i['type'])) ?></td>
                            <td><?= e($i['item']) ?></td>
                            <td><?= e($i['amount']) ?></td>
                        </tr><?php endforeach ?>
                </table>
            </section>

            <div class="g2">
                <?php /* Notifications: the fields that are outside their limits right now. */ ?>
                <section class="cd" id="alerts">
                    <h3>Notifications</h3>
                    <div class="sub">Readings outside the alert limits</div>
                    <?php foreach ($dry as $f): ?>
                        <div class="al"><span class="ch r">Dry soil</span> <?= e($f['name']) ?> moisture is
                            <?= e($f['moisture']) ?>%, below <?= e($f['moisture_min']) ?>%.<div class="nt">
                                <?= e($f['read_at']) ?></div>
                        </div><?php endforeach ?>
                    <?php foreach ($hot as $f): ?>
                        <div class="al"><span class="ch w">Heat</span> <?= e($f['name']) ?> is at
                            <?= e($f['temperature']) ?>°C, above <?= e($f['temp_max']) ?>°C.<div class="nt">
                                <?= e($f['read_at']) ?></div>
                        </div><?php endforeach ?>
                    <?php if (!$alerts): ?>
                        <p class="nt"><?= $live ? 'No alerts. Current readings are within limits.' : 'No sensor alerts yet. Alerts will appear when readings are available.' ?></p><?php endif ?>
                </section>
                <?php /* Reports box. Only printed for roles allowed to download reports. */ ?>
                <?php if (can_report()): ?>
                    <section class="cd" id="reports">
                        <h3>Reports</h3>
                        <div class="sub">Download records as CSV. Excel opens them directly.</div>
                        <div class="btns"><a class="btn" href="report.php?t=crops">Crops</a><a class="btn ghost"
                                href="report.php?t=inputs">Inputs</a><a class="btn ghost"
                                href="report.php?t=readings">Sensor readings</a></div>
                    </section>
                <?php endif ?>
            </div>

            <div class="ft">AgriSense IoT Crop Management · Cooperative Farmers of Barangay Catuday <span id="sensor-refresh-state" aria-live="polite">· Live readings check every 60 seconds</span></div>
        </main>
    </div>
    <?php /* Search box script: hides table rows that do not contain the typed text. */ ?>
    <script>
        function q(v) {
            v = v.toLowerCase();
            document.querySelectorAll('tr').forEach(r => {
                if (r.querySelector('td')) r.style.display = r.textContent.toLowerCase().includes(v) ? '' : 'none'
            });
        }

        // Ask the server for the newest sensor readings every 60 seconds.
        // This updates sensor values without reloading the whole page or clearing the search box.

async function refreshSensorReadings() {
    const state = document.getElementById('sensor-refresh-state');

    try {
        const response = await fetch('api/latest_reading.php', {
            method: 'GET',
            headers: { 'Accept': 'application/json' },
            cache: 'no-store',
            credentials: 'same-origin'
        });

        if (!response.ok) {
            throw new Error('Could not load sensor readings');
        }

        const data = await response.json();

        // Update average values.
        document.querySelectorAll('[data-live="avg-moisture"]').forEach(el =>
            el.textContent = data.average_moisture === null
                ? '–%'
                : data.average_moisture + '%'
        );

        document.querySelectorAll('[data-live="avg-moisture-card"]').forEach(el =>
            el.textContent = data.average_moisture === null
                ? '–'
                : data.average_moisture
        );

        document.querySelectorAll('[data-live="avg-temperature"]').forEach(el =>
            el.textContent = data.average_temperature === null
                ? '–°C'
                : data.average_temperature + '°C'
        );

        document.querySelectorAll('[data-live="avg-temperature-card"]').forEach(el =>
            el.textContent = data.average_temperature === null
                ? '–'
                : data.average_temperature
        );

        // Update online counts and progress bars.
        document.querySelectorAll('[data-live="online-count"]').forEach(el =>
            el.textContent = data.online
        );

        document.querySelectorAll('[data-live="live-count"]').forEach(el =>
            el.textContent = data.live_count
        );

        document.querySelectorAll(
            '[data-live="moisture-bar"], [data-live="hero-moisture-bar"]'
        ).forEach(el => {
            const value = data.average_moisture;
            el.style.width = (
                value === null ? 0 : Math.max(0, Math.min(100, value))
            ) + '%';
        });

        document.querySelectorAll('[data-live="temperature-bar"]').forEach(el => {
            const value = data.average_temperature;
            el.style.width = (
                value === null ? 0 : Math.max(0, Math.min(100, value * 2))
            ) + '%';
        });

        document.querySelectorAll('[data-live="online-bar"]').forEach(el => {
            el.style.width = (
                data.fields.length
                    ? Math.round(data.online / data.fields.length * 100)
                    : 0
            ) + '%';
        });

        // Only complete readings that are not marked stale count as live.
        const freshFields = data.fields.filter(field =>
            field.status_label !== 'No signal' &&
            field.status_label !== 'No data' &&
            field.moisture !== null &&
            field.temperature !== null
        );

        const driest = freshFields
            .slice()
            .sort((a, b) => a.moisture - b.moisture)[0];

        const hottest = freshFields
            .slice()
            .sort((a, b) => b.temperature - a.temperature)[0];

        const driestEl = document.querySelector('[data-live="driest-field"]');
        const hottestEl = document.querySelector('[data-live="hottest-field"]');

        if (driestEl) {
            driestEl.textContent = driest
                ? driest.name + ' · ' + driest.moisture + '%'
                : '–';
        }

        if (hottestEl) {
            hottestEl.textContent = hottest
                ? hottest.name + ' · ' + hottest.temperature + '°C'
                : '–';
        }

        // Update each field's readings and status.
        data.fields.forEach(field => {
            const row = document.querySelector(
                'tr[data-field-id="' + field.id + '"]'
            );

            if (!row) return;

            const moistureEl = row.querySelector('[data-reading="moisture"]');
            const temperatureEl = row.querySelector('[data-reading="temperature"]');
            const statusEl = row.querySelector('[data-field-status]');
            const dotEl = row.querySelector('[data-field-status-dot]');

            if (moistureEl) {
                moistureEl.textContent =
                    field.moisture === null ? '–' : field.moisture + '%';
            }

            if (temperatureEl) {
                temperatureEl.textContent =
                    field.temperature === null ? '–' : field.temperature + '°C';
            }

            if (statusEl) {
                statusEl.textContent = field.status_label;
                statusEl.className = 'ch ' + field.status_class;
            }

            if (dotEl) {
                dotEl.className = 'dot ' + field.status_class;
            }
        });

        // Refresh the notification list using the same successful response.
        const alertsSection = document.getElementById('alerts');

        if (alertsSection) {
            alertsSection.querySelectorAll('.al, [data-empty-alerts]').forEach(el =>
                el.remove()
            );

            // Remove the original PHP empty-message paragraph, if present.
            alertsSection.querySelectorAll('p.nt').forEach(el => el.remove());

            if (data.alerts.length) {
                data.alerts.forEach(alert => {
                    const item = document.createElement('div');
                    item.className = 'al';

                    const chip = document.createElement('span');
                    chip.className = 'ch ' + alert.class;
                    chip.textContent = alert.type;

                    item.append(chip, document.createTextNode(' ' + alert.message));

                    const date = document.createElement('div');
                    date.className = 'nt';
                    date.textContent = alert.read_at || 'Time unavailable';

                    item.appendChild(date);
                    alertsSection.appendChild(item);
                });
            } else {
                const empty = document.createElement('p');
                empty.className = 'nt';
                empty.dataset.emptyAlerts = 'true';
                empty.textContent = data.live_count
                    ? 'No alerts. Current readings are within limits.'
                    : 'No sensor alerts yet. Alerts will appear when readings are available.';

                alertsSection.appendChild(empty);
            }
        }

        // Show when the last successful refresh finished.
        if (state) {
            state.textContent =
                '· Sensor readings checked at ' + new Date().toLocaleTimeString();
        }

    } catch (error) {
        console.error('CropTrack sensor refresh failed:', error);

        if (state) {
            state.textContent =
                '· Could not refresh sensor readings; will retry in 60 seconds';
        }
    }
}

// Run once when the page opens, then repeat every 60 seconds.
refreshSensorReadings();
window.setInterval(refreshSensorReadings, 60000);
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

<script>
  if (logoutDialog && openLogoutDialog && cancelLogout) {
    openLogoutDialog.addEventListener('click', () => {
        logoutDialog.showModal();
    });

    cancelLogout.addEventListener('click', () => {
        logoutDialog.close();
    });

    logoutDialog.addEventListener('close', () => {
        openLogoutDialog.focus();
    });
}
</script>

</body>
</html>