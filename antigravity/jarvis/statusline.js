// Jarvis status line, in the style of claude/statusline-ultrathink.js with Antigravity in Codex's place.
// Reads no token. agy quota comes from the official `agy usage --json`, run in the background at most every 10 minutes.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const QUOTA_FILE = path.join(__dirname, 'agy-quota.json');
const CODEX_QUOTA_FILE = path.join(__dirname, 'codex-quota.json');
const REFRESH_MS = 10 * 60000;
// At this much of a Claude window left, agy-do.ps1 moves the writing to Claude inside agy.
const LOW_LEFT = 20;

const RESET = '\x1b[0m', BOLD = '\x1b[1m';
const c = n => `\x1b[38;5;${n}m`;
const LAVENDER = c(141), PEACH = c(216), SKY = c(117), MINT = c(121), AMBER = c(214), CORAL = c(203),
  SLATE = c(248), SAGE = c(151), CLOUD = c(253), STEEL = c(110);
const SEP = ` ${SLATE}·${RESET} `;

// Bar of what is left: full means plenty remaining.
function bar(left, width = 10) {
  left = Math.max(0, Math.min(100, Math.round(left)));
  const filled = Math.round(left * width / 100);
  return `${left > 50 ? MINT : left > 20 ? AMBER : CORAL}${'▓'.repeat(filled)}${'░'.repeat(width - filled)} ${left}%${RESET}`;
}

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

function runRow(name, stateFile) {
  let s;
  try { s = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch {}
  const row = `  ${BOLD}${LAVENDER}⚡${RESET} ${PEACH}${name}${RESET}`;
  if (!s) return `${row}${SEP}${SLATE}idle${RESET}`;
  const mode = s.mode === 'review' ? 'review' : 'worker';
  const at = new Date(s.time), two = n => String(n).padStart(2, '0');
  if (!s.result) {
    if (!(s.pid > 0 && alive(s.pid))) return `${row}${SEP}${CORAL}${mode} stopped without a result${RESET}`;
    return `${row}${SEP}${AMBER}▶ ${mode} running ${Math.max(0, Math.floor((Date.now() - at) / 60000))}m${RESET}`;
  }
  const color = s.result === 'done' || s.result === 'PASS' ? MINT : CORAL;
  return `${row}${SEP}${SLATE}last ${mode}${RESET} ${color}${s.result}${RESET} ${SLATE}${two(at.getHours())}:${two(at.getMinutes())}${RESET}`;
}

function gitBranch(dir) {
  for (let d = dir; ; d = path.dirname(d)) {
    try {
      const head = fs.readFileSync(path.join(d, '.git', 'HEAD'), 'utf8').trim();
      return head.replace(/^ref: refs\/heads\//, '');
    } catch {}
    if (path.dirname(d) === d) return '';
  }
}

// Keep only what is shown from `agy usage --json`.
function parseUsage(text) {
  const groups = JSON.parse(text).command.data.groups;
  return groups.map(group => ({
    name: /gemini/i.test(group.name) ? 'gemini' : 'claude/gpt',
    buckets: group.buckets.map(b => ({ window: b.window, left: b.remaining_fraction * 100, reset: b.reset_time })),
  }));
}

function quotaRows(quotaFile) {
  let quota;
  try { quota = JSON.parse(fs.readFileSync(quotaFile, 'utf8')); } catch { return [`    ${SLATE}quota: loading${RESET}`]; }
  const two = n => String(n).padStart(2, '0');
  const read = new Date(quota.time);
  const age = Date.now() - read > 2 * REFRESH_MS ? ` ${AMBER}(read ${two(read.getHours())}:${two(read.getMinutes())})${RESET}` : '';
  return quota.groups.map(group => {
    let row = `    ${STEEL}${group.name.padEnd(10)}${RESET}`;
    for (const window of ['5h', 'weekly']) {
      const b = group.buckets.find(x => x.window === window);
      if (!b || !Number.isFinite(b.left)) continue;
      row += `${SEP}${SLATE}${window === '5h' ? '5h' : 'wk'}${RESET} ${bar(b.left)}`;
      const reset = new Date(b.reset);
      // An untouched limit reports 1970 as its reset time.
      if (window === 'weekly' && reset.getFullYear() > 2000) row += ` ${SLATE}↻ ${two(reset.getDate())}/${two(reset.getMonth() + 1)}${RESET}`;
    }
    return row + age;
  });
}

// What is left of each Codex window (the plan decides which: 5h and week, or 30 days), shown on the codex row.
function codexQuota(quotaFile) {
  let quota;
  try { quota = JSON.parse(fs.readFileSync(quotaFile, 'utf8')); } catch { return ''; }
  const two = n => String(n).padStart(2, '0');
  const read = new Date(quota.time);
  let text = '';
  for (const w of quota.windows) {
    const reset = new Date(w.reset);
    const label = w.mins === 10080 ? 'wk' : w.mins >= 1440 ? `${Math.round(w.mins / 1440)}d` : `${Math.round(w.mins / 60)}h`;
    text += `${SEP}${SLATE}${label}${RESET} ${bar(w.left)}`;
    if (w.mins >= 1440 && w.reset) text += ` ${SLATE}↻ ${two(reset.getDate())}/${two(reset.getMonth() + 1)}${RESET}`;
  }
  return text + (Date.now() - read > 2 * REFRESH_MS ? ` ${AMBER}(read ${two(read.getHours())}:${two(read.getMinutes())})${RESET}` : '');
}

// Keep only what is shown from the app-server's `account/rateLimits/read`.
function parseCodexLimits(result) {
  const { primary, secondary } = result.rateLimits;
  return [primary, secondary].filter(Boolean)
    .map(w => ({ mins: w.windowDurationMins, left: 100 - w.usedPercent, reset: w.resetsAt * 1000 }));
}

// The stamp is written before the call, so a failing agy is not retried until the next interval.
function refreshDue(stampFile, now = Date.now()) {
  try { if (now - fs.statSync(stampFile).mtimeMs < REFRESH_MS) return false; } catch {}
  try { fs.writeFileSync(stampFile, ''); return true; } catch { return false; }
}

function refreshQuota() {
  const agy = path.join(os.homedir(), '.gemini', 'bin', 'agy.exe');
  const text = execFileSync(agy, ['usage', '--json'], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  fs.writeFileSync(QUOTA_FILE, JSON.stringify({ time: new Date().toISOString(), groups: parseUsage(text) }));
}

// Asks the official Codex app-server, so no sign-in token is read here either.
function refreshCodexQuota() {
  const bin = path.join(process.env.APPDATA, 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  const child = spawn(process.execPath, [bin, 'app-server'], { cwd: os.homedir(), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const send = message => child.stdin.write(`${JSON.stringify(message)}\n`);
  let buffer = '';
  // Closing stdin ends the server. The tree kill is for a hung one: codex.js starts a native child.
  const timer = setTimeout(() => spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }), 30000);
  child.on('close', () => clearTimeout(timer));
  child.stdin.on('error', () => {});
  child.stdout.on('data', chunk => {
    const lines = (buffer + chunk).split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      try {
        const message = JSON.parse(line);
        if (message.id === 1) { send({ method: 'initialized' }); send({ id: 2, method: 'account/rateLimits/read' }); }
        if (message.id !== 2) continue;
        child.stdin.end();
        fs.writeFileSync(CODEX_QUOTA_FILE, JSON.stringify({ time: new Date().toISOString(), windows: parseCodexLimits(message.result) }));
      } catch {}
    }
  });
  send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'jarvis-statusline', title: 'Jarvis', version: '1' }, capabilities: null } });
}

// The Claude window with LOW_LEFT percent or less that has not reset yet, the last to reset first.
function lowWindow(limits, now = Date.now()) {
  return [['5h', 'five_hour'], ['wk', 'seven_day']]
    .map(([label, key]) => ({ label, left: 100 - limits?.[key]?.used_percentage, reset: limits?.[key]?.resets_at * 1000 }))
    .filter(w => w.left <= LOW_LEFT && w.reset > now)
    .sort((a, b) => b.reset - a.reset)[0] || null;
}

// agy-do.ps1 reads this file: it holds the reset time while the quota is low, and is gone otherwise.
function markLow(limits, file) {
  const low = lowWindow(limits);
  try {
    if (low) fs.writeFileSync(file, String(Math.floor(low.reset / 1000)));
    else fs.rmSync(file, { force: true });
  } catch {}
}

function render(data, stateFile, quotaFile, codexStateFile, codexQuotaFile) {
  const low = lowWindow(data.rate_limits);
  const model = String(data.model?.display_name || '?').replace(/^Claude /, '');
  const first = `${BOLD}${LAVENDER}✦ Jarvis${RESET}${SEP}${SKY}${model}${RESET}`
    + `${SEP}${SLATE}ctx${RESET} ${bar(100 - (data.context_window?.used_percentage || 0))}`
    + `${SEP}${CLOUD}$${Number(data.cost?.total_cost_usd || 0).toFixed(2)}${RESET}`;
  let claude = `  ${BOLD}${LAVENDER}⚡${RESET} ${PEACH}claude${RESET}`;
  // rate_limits appears only for subscribers, after the first reply of a session.
  for (const [label, key] of [['5h', 'five_hour'], ['wk', 'seven_day']]) {
    const used = data.rate_limits?.[key]?.used_percentage;
    if (typeof used === 'number') claude += `${SEP}${SLATE}${label}${RESET} ${bar(100 - used)}`;
  }
  const cwd = data.workspace?.current_dir || data.cwd || process.cwd();
  const branch = gitBranch(cwd);
  const folder = `  ${STEEL}📁 ${path.basename(cwd) || cwd}${RESET}` + (branch ? `${SEP}${SAGE}⎇ ${branch}${RESET}` : '');
  if (low) claude += `${SEP}${CORAL}còn ${Math.round(low.left)}%: code giao Claude Opus trong agy${RESET}`;
  const codex = runRow('codex', codexStateFile) + codexQuota(codexQuotaFile);
  return [first, claude, runRow('agy', stateFile), ...quotaRows(quotaFile), codex, folder].join('\n') + '\n';
}

module.exports = { render, parseUsage, parseCodexLimits, refreshDue, lowWindow, markLow };

if (require.main === module && process.argv.includes('--refresh')) {
  try { refreshQuota(); } catch {}
  try { refreshCodexQuota(); } catch {}
} else if (require.main === module) {
  if (refreshDue(`${QUOTA_FILE}.stamp`)) {
    try { spawn(process.execPath, [__filename, '--refresh'], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch {}
  }
  let data = {};
  // readFileSync(0) can throw EOF on Windows pipes, so read in a loop.
  try {
    const chunks = [], buffer = Buffer.alloc(65536);
    let n;
    while ((n = fs.readSync(0, buffer, 0, buffer.length)) > 0) chunks.push(Buffer.from(buffer.subarray(0, n)));
    data = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^﻿/, ''));
  } catch {}
  // Absent before the first reply of a session: keep what the last one left.
  if (data?.rate_limits) markLow(data.rate_limits, path.join(__dirname, 'claude-low'));
  process.stdout.write(render(data || {}, path.join(__dirname, 'agy-state.json'), QUOTA_FILE,
    path.join(__dirname, 'codex-state.json'), CODEX_QUOTA_FILE));
}
