<?php
// ViperVocs learning stats on the server (one JSON file, no database).
//
//   GET  api/stats.php             → current stats
//   POST api/stats.php  {words:…}  → merges the posted stats, returns the result
//
// Every request needs the header "X-Vocs-Key: <key>". config.php holds the
// SHA-256 of the key and is written by the deploy workflow (see README).
// Merge rule as in js/srs.js: per word the entry with the later "last" wins,
// on the same day the one with more "asked".

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function fail($code, $message) {
    http_response_code($code);
    echo json_encode(['error' => $message]);
    exit;
}

$configFile = __DIR__ . '/config.php';
if (!is_file($configFile)) fail(500, 'config.php fehlt');
$config = require $configFile;

$key = isset($_SERVER['HTTP_X_VOCS_KEY']) ? $_SERVER['HTTP_X_VOCS_KEY'] : '';
if ($key === '' || !hash_equals($config['key_sha256'], hash('sha256', $key))) fail(401, 'Falscher oder fehlender Schlüssel');

$dataDir = __DIR__ . '/data';
$dataFile = $dataDir . '/stats.json';
if (!is_dir($dataDir) && !mkdir($dataDir, 0750, true)) fail(500, 'Datenordner nicht anlegbar');

// Empty maps must stay JSON objects, not [].
function output($stats) {
    $stats['words'] = (object)$stats['words'];
    $stats['course'] = (object)$stats['course'];
    $stats['path'] = (object)$stats['path'];
    echo json_encode($stats, JSON_UNESCAPED_UNICODE);
}

function load_stats($fp) {
    rewind($fp);
    $data = json_decode(stream_get_contents($fp), true);
    if (!is_array($data)) $data = [];
    return [
        'version' => 2,
        'words' => isset($data['words']) && is_array($data['words']) ? $data['words'] : [],
        'course' => isset($data['course']) && is_array($data['course']) ? $data['course'] : [],
        'path' => isset($data['path']) && is_array($data['path']) ? $data['path'] : [],
    ];
}

function normalize_progress_entry($raw) {
    if (!is_array($raw)) return null;
    $out = [
        'done' => !array_key_exists('done', $raw) || $raw['done'] !== false,
        'last' => isset($raw['last']) && is_string($raw['last']) ? $raw['last'] : '',
        'updated' => isset($raw['updated']) && is_numeric($raw['updated']) ? (int)$raw['updated'] : 0,
    ];
    if (isset($raw['best']) && is_numeric($raw['best'])) $out['best'] = (int)$raw['best'];
    if (isset($raw['errors']) && is_numeric($raw['errors'])) $out['errors'] = (int)$raw['errors'];
    return $out;
}

function merge_progress_map(&$target, $incoming) {
    if (!is_array($incoming)) return false;
    $changed = false;
    foreach ($incoming as $k => $raw) {
        $s = normalize_progress_entry($raw);
        if ($s === null) continue;
        $t = isset($target[$k]) ? normalize_progress_entry($target[$k]) : null;
        if ($t === null) {
            $target[$k] = $s;
            $changed = true;
            continue;
        }
        $incomingWins = false;
        if ($s['updated'] !== $t['updated']) {
            $incomingWins = $s['updated'] > $t['updated'];
        } elseif ($s['last'] !== $t['last']) {
            $incomingWins = strcmp($s['last'], $t['last']) > 0;
        } elseif ($s['done'] !== $t['done']) {
            $incomingWins = $s['done'];
        } else {
            $sBest = isset($s['best']) ? $s['best'] : -1;
            $tBest = isset($t['best']) ? $t['best'] : -1;
            $incomingWins = $sBest > $tBest;
        }
        $winner = $incomingWins ? $s : $t;
        if ($s['done'] && $t['done'] && (isset($s['best']) || isset($t['best']))) {
            $winner['best'] = max(isset($s['best']) ? $s['best'] : 0, isset($t['best']) ? $t['best'] : 0);
        }
        if ($winner !== $t) {
            $target[$k] = $winner;
            $changed = true;
        }
    }
    return $changed;
}

$fp = fopen($dataFile, 'c+');
if (!$fp) fail(500, 'Datei nicht lesbar');

$method = $_SERVER['REQUEST_METHOD'];
if ($method === 'GET') {
    flock($fp, LOCK_SH);
    $stats = load_stats($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    output($stats);
    exit;
}
if ($method !== 'POST') fail(405, 'Nur GET und POST');

$in = json_decode(file_get_contents('php://input'), true);
if (!is_array($in) || !isset($in['words']) || !is_array($in['words'])) fail(400, 'Erwartet {"words": {…}}');

flock($fp, LOCK_EX);
$stats = load_stats($fp);
$changed = false;
foreach ($in['words'] as $pl => $s) {
    if (!is_array($s) || !isset($s['asked'], $s['correct'], $s['last'])) continue;
    $t = isset($stats['words'][$pl]) ? $stats['words'][$pl] : null;
    if ($t === null || strcmp($s['last'], $t['last']) > 0 || ($s['last'] === $t['last'] && $s['asked'] > $t['asked'])) {
        $stats['words'][$pl] = [
            'de' => isset($s['de']) ? (string)$s['de'] : '',
            'asked' => (int)$s['asked'],
            'correct' => (int)$s['correct'],
            'last' => (string)$s['last'],
            'box' => isset($s['box']) ? (int)$s['box'] : 0,
            'due' => isset($s['due']) ? (string)$s['due'] : (string)$s['last'],
        ];
        $changed = true;
    }
}
if (isset($in['course']) && merge_progress_map($stats['course'], $in['course'])) $changed = true;
if (isset($in['path']) && merge_progress_map($stats['path'], $in['path'])) $changed = true;

if ($changed) {
    // One backup per day, the last 14 are kept.
    $backup = $dataDir . '/stats-' . date('Y-m-d') . '.json';
    if (!is_file($backup) && filesize($dataFile) > 0) {
        copy($dataFile, $backup);
        $backups = glob($dataDir . '/stats-*.json');
        sort($backups);
        foreach (array_slice($backups, 0, -14) as $old) unlink($old);
    }
    ksort($stats['words']);
    ksort($stats['course']);
    ksort($stats['path']);
    ftruncate($fp, 0);
    rewind($fp);
    fwrite($fp, json_encode([
        'version' => 2,
        'words' => (object)$stats['words'],
        'course' => (object)$stats['course'],
        'path' => (object)$stats['path'],
    ], JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT));
    fflush($fp);
}
flock($fp, LOCK_UN);
fclose($fp);
output($stats);
