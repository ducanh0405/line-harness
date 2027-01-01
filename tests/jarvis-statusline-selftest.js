const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { render, parseUsage, parseCodexLimits, refreshDue, lowWindow, markLow } = require('../antigravity/jarvis/statusline.js');

const state = path.join(os.tmpdir(), `jarvis-state-${process.pid}.json`);
const quota = path.join(os.tmpdir(), `jarvis-quota-${process.pid}.json`);
const codexState = `${state}.codex`, codexQuota = `${quota}.codex`;
const plain = data => render(data, state, quota, codexState, codexQuota).replace(/\x1b\[[0-9;]*m/g, '');
const write = (value, file = state) => fs.writeFileSync(file, JSON.stringify(value));

let out = plain({});
assert.match(out, /Jarvis/);
assert.match(out, /agy · idle/);
assert.match(out, /quota: loading/);
assert.match(out, /codex · idle$/m);
assert.doesNotMatch(out, /5h/);

out = plain({ rate_limits: { five_hour: { used_percentage: 25 } } });
assert.match(out, /5h \S+ 75%/);

write({ mode: 'review', pid: process.pid, time: new Date().toISOString() });
assert.match(plain({}), /review running 0m/);
write({ mode: 'worker', pid: 0, time: new Date().toISOString() });
assert.match(plain({}), /worker stopped without a result/);
write({ mode: 'review', result: 'PASS', time: new Date().toISOString() });
assert.match(plain({}), /last review PASS/);
write({ mode: 'review', result: 'FAIL', time: new Date().toISOString() }, codexState);
out = plain({});
assert.match(out, /agy · last review PASS/);
assert.match(out, /codex · last review FAIL/);

// Shape taken from `account/rateLimits/read` of codex 0.173.0 on a free plan.
const windows = parseCodexLimits({ rateLimits: { primary: { usedPercent: 1, windowDurationMins: 43200, resetsAt: 1801296964 }, secondary: null } });
write({ time: new Date().toISOString(), windows }, codexQuota);
assert.match(plain({}), /codex · last review FAIL \d\d:\d\d · 30d \S+ 99% ↻ \d\d\/\d\d$/m);

// Shape taken from `agy usage --json` of agy 1.5.26.
const groups = parseUsage(JSON.stringify({ command: { data: { groups: [
  { name: 'Gemini Models', buckets: [
    { window: 'weekly', remaining_fraction: 0.679, reset_time: '2026-12-13T08:07:47Z' },
    { window: '5h', remaining_fraction: 0.955, reset_time: '2026-12-08T18:26:50Z' }] },
  { name: 'Claude and GPT models', buckets: [{ window: 'weekly', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' }] },
] } } }));
fs.writeFileSync(quota, JSON.stringify({ time: new Date().toISOString(), groups }));
out = plain({});
assert.match(out, /gemini +· 5h \S+ 96% · wk \S+ 68% ↻ 13\/12/);
assert.match(out, /claude\/gpt +· wk \S+ 100%$/m);
assert.doesNotMatch(out, /\(read /);

const stamp = `${quota}.stamp`;
assert.strictEqual(refreshDue(stamp), true);
assert.strictEqual(refreshDue(stamp), false);
assert.strictEqual(refreshDue(stamp, Date.now() + 11 * 60000), true);

// Switch at 20% or less left, only until the window resets.
const now = Date.now(), later = Math.floor(now / 1000) + 3600;
const limits = (five, week, resets_at = later) => ({
  five_hour: { used_percentage: five, resets_at }, seven_day: { used_percentage: week, resets_at: resets_at + 60 } });
assert.strictEqual(lowWindow(limits(79, 79), now), null);
assert.strictEqual(lowWindow(limits(80, 10), now).label, '5h');
assert.strictEqual(lowWindow(limits(95, 90), now).label, 'wk');
assert.strictEqual(lowWindow(limits(99, 99, Math.floor(now / 1000) - 3600), now), null);
assert.strictEqual(lowWindow(undefined, now), null);
const opus = { display_name: 'Opus 5.5' };
assert.match(plain({ model: opus, rate_limits: limits(85, 10) }), /Opus 5\.5[\s\S]*còn 15%/);
assert.match(plain({ model: opus, rate_limits: limits(10, 10) }), /Opus 5\.5/);

const flag = `${quota}.low`;
markLow(limits(85, 10), flag);
assert.strictEqual(fs.readFileSync(flag, 'utf8'), String(later));
markLow(limits(10, 10), flag);
assert.strictEqual(fs.existsSync(flag), false);

for (const file of [state, quota, stamp, codexState, codexQuota]) fs.unlinkSync(file);
console.log('jarvis-statusline: ok');
