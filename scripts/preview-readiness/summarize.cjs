/* Consume sanitized run.py JSONL files; output only fixed labels, counts and distributions. */
const fs = require('node:fs');
const { distribution, paths } = require('./probe.js');

const groups = new Map();
const outcomes = ['PASS', 'FAIL', 'UNRUN'];
const phases = ['initial-visit', 'warm-navigation', 'reload-primer', 'warm-reload'];
const environments = ['loopback-postgresql', 'frankfurt-preview'];
const modes = ['document-start', 'post-navigation-upper-bound'];
const safeInteger = value => Number.isSafeInteger(value) ? value : null;
const match = (pattern, value) => typeof value === 'string' && pattern.test(value) ? value : null;
for (const filename of process.argv.slice(2)) {
  for (const line of fs.readFileSync(filename, 'utf8').trim().split('\n').filter(Boolean)) {
    const row = JSON.parse(line);
    if (!Object.hasOwn(paths, row.route) || !outcomes.includes(row.outcome) || !phases.includes(row.phase) ||
        !environments.includes(row.environment) || ![1, 2].includes(row.run)) continue;
    const width = safeInteger(row.viewport?.width);
    const height = safeInteger(row.viewport?.height);
    const coarse = typeof row.viewport?.coarse === 'boolean' ? row.viewport.coarse : null;
    const mode = modes.includes(row.mode) ? row.mode : null;
    const sha = match(/^[a-f0-9]{40}$/, row.sha);
    const historyAnchor = match(/^\d{4}-\d{2}-\d{2}$/, row.historyAnchor);
    const chromium = match(/^\d+(?:\.\d+){0,3}$/, row.chromium);
    const tasksView = ['kanban', 'outline'].includes(row.tasksView) ? row.tasksView : null;
    const deviceZone = ['America/Los_Angeles', 'UTC', 'Europe/Berlin', 'other'].includes(row.reportingDeviceZone)
      ? row.reportingDeviceZone : null;
    if (!sha || !historyAnchor || row.fixture !== 'busy-165') continue;
    const key = JSON.stringify([row.environment, mode, width, height, coarse, sha, historyAnchor,
      chromium, tasksView, deviceZone, row.run, row.phase, row.route]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
}

for (const [key, rows] of groups) {
  const [environment, mode, width, height, coarse, sha, historyAnchor, chromium, tasksView, deviceZone,
    run, phase, route] = JSON.parse(key);
  const values = read => distribution(rows.map(read));
  const counts = Object.fromEntries(outcomes.map(outcome => [outcome, rows.filter(row => row.outcome === outcome).length]));
  console.log(JSON.stringify({ environment, mode, width, height, coarse, sha, fixture: 'busy-165', historyAnchor,
    chromium, tasksView, deviceZone, run, phase, route, counts,
    ttfbMs: values(row => row.document?.ttfbMs), fcpMs: values(row => row.document?.fcpMs),
    shellMs: values(row => row.shellMs), readyMs: values(row => row.readyMs), firstWidgetMs: values(row => row.firstWidgetMs),
    assetCount: values(row => row.assets?.count), assetTransferBytes: values(row => row.assets?.transferBytes),
    assetBodyBytes: values(row => row.assets?.bodyBytes), chainMs: values(row => row.api?.chain?.elapsedMs),
    apiThroughReady: values(row => row.readyMs == null ? null : row.api?.throughReady?.length),
    apiThroughFirstWidget: values(row => row.firstWidgetMs == null ? null : row.api?.throughFirstWidget?.length),
    observedPolls: values(row => row.api?.polls?.length),
  }));
}
