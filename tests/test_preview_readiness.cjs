const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { summarize, distribution } = require('../scripts/preview-readiness/probe.js');

test('exports only known route labels and numeric timings, separating repeated polls', () => {
  const origin = 'https://private.example.invalid';
  const fetch = (path, startTime, responseEnd, responseStatus = 200) => ({
    name: origin + path, startTime, responseEnd, responseStatus, initiatorType: 'fetch',
    headers: { authorization: 'DO-NOT-EXPORT' }, body: 'DO-NOT-EXPORT',
  });
  const report = summarize({ origin, route: 'taskDetail', ready: 151, observed: 700, resources: [
    fetch('/api/workspace/capabilities', 10, 30),
    fetch('/api/workspace/preferences?secret=DO-NOT-EXPORT', 31, 51),
    fetch('/api/tasks/01a24f19-5a54-7096-804b-fc06f42261cb?name=DO-NOT-EXPORT', 52, 150),
    fetch('/timers', 52, 57), fetch('/timers', 80, 90),
    fetch('/sensitive/DO-NOT-EXPORT', 52, 60),
    fetch('/not-ready', 70, 600),
    { ...fetch('', 40, 80), name: 'https://external.invalid/DO-NOT-EXPORT' },
    { ...fetch('/static/react-agenda/assets/DO-NOT-EXPORT.js', 52, 60), initiatorType: 'script', transferSize: 321 },
    fetch('/rating-definitions', 160, 170, 503),
  ] });
  assert.doesNotMatch(JSON.stringify(report), /DO-NOT-EXPORT|https:|01a24f19|sensitive|external\.invalid/);
  assert.deepEqual(report.api.throughReady.map(entry => entry.route), [
    'capabilities', 'preferences', 'task', 'timers',
  ]);
  assert.deepEqual(report.api.polls, [{ route: 'timers', status: 200, startMs: 80, durationMs: 10 }]);
  assert.deepEqual(report.api.chain, { routes: ['capabilities', 'preferences', 'task'], elapsedMs: 140 });
  assert.equal(report.api.otherCount, 3);
  assert.equal(report.api.later[0].status, 503);
  assert.equal(report.assets.transferBytes, 321);
  assert.deepEqual(distribution([9, 1, 5, 3, 7]), { n: 5, min: 1, median: 5, max: 9 });
  assert.deepEqual(distribution([2, 1]), { n: 2, min: 1, median: 1.5, max: 2 });
  assert.equal(distribution([null]), null);
});

test('summary cannot combine different deployment revisions into the same distribution', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'tt-readiness-summary-'));
  try {
    const path = join(scratch, 'samples.jsonl');
    const shared = { environment: 'frankfurt-preview', mode: 'post-navigation-upper-bound',
      viewport: { coarse: false, width: 1240, height: 945 }, chromium: '156.0.8078.129',
      fixture: 'busy-165', historyAnchor: '2026-12-05', tasksView: 'kanban',
      run: 1, phase: 'warm-navigation', route: 'agenda', outcome: 'PASS', note: 'DO-NOT-EXPORT' };
    writeFileSync(path, [{ ...shared, sha: 'a'.repeat(40), readyMs: 100 },
      { ...shared, sha: 'b'.repeat(40), readyMs: 200 }].map(row => JSON.stringify(row)).join('\n'));
    const output = execFileSync(process.execPath, [join(__dirname, '../scripts/preview-readiness/summarize.cjs'), path],
      { encoding: 'utf8' });
    assert.doesNotMatch(output, /DO-NOT-EXPORT/);
    assert.deepEqual(output.trim().split('\n').map(line => {
      const report = JSON.parse(line);
      return [report.sha, report.readyMs];
    }), [['a'.repeat(40), { n: 1, min: 100, median: 100, max: 100 }],
      ['b'.repeat(40), { n: 1, min: 200, median: 200, max: 200 }]]);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
