/* Public built Statistics page with synthetic HTTP fixtures; no daemon, DB or provider calls.
 * Build first, then PW=/absolute/path/to/playwright CHROME=/path/to/chrome node --test this-file.
 */
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { resolve, extname } = require('node:path');
const { chromium } = require(process.env.PW || 'playwright');

const origin = 'http://127.0.0.1:18406';
const staticRoot = resolve(__dirname, '../src/timetrace/interfaces/api/static');
const boardId = '00000000-0000-7000-8000-000000000134';
const emptyId = '00000000-0000-7000-8000-000000000135';
const fixedRange = { preset: 'custom', start_date: '2000-01-05', end_date: '2000-01-06' };
const fixedBaseline = { mode: 'custom', start_date: '1999-12-01', end_date: '1999-12-02' };
const query = overrides => ({ source: 'sessions', measure: 'sum_duration', chart: 'tile', group_by: [],
    date_range: fixedRange, comparison: fixedBaseline, limit: 200, sort: 'value_desc', fill_gaps: false,
    tag_attribution: 'fan_out', filters: [{ field: 'tag', op: 'in', values: ['#a', '#b'] }], ...overrides });
const savedWidgets = [
    { id: 'tile', title: 'Total Time Logged', seed_key: 'total_time', width: 'half',
        spec: { mode: 'structured', query: query({}) } },
    { id: 'chart', title: 'Tag comparison with a long saved title', width: 'half',
        spec: { mode: 'structured', query: query({ chart: 'bar', group_by: ['tag'], date_range: { preset: 'last_14_days' } }) } },
    { id: 'table', title: 'Elapsed recorded time by task', width: 'full',
        spec: { mode: 'structured', query: query({ source: 'recorded_work', measure: 'elapsed_recorded_time', chart: 'table',
            group_by: ['task'], date_range: { preset: 'all_time' }, comparison: null, limit: 1 }) } },
    { id: 'sql', title: 'Retained SQL', width: 'half',
        spec: { mode: 'sql', sql: { sql: 'SELECT 134 AS saved_value', chart: 'table', limit: 100 } } },
].map((widget, position) => ({ dashboard_id: boardId, position, ...widget }));
const boardName = 'Pocket dashboard with a deliberately long saved name';
const caps = { sql_enabled: false, sources: [{ source: 'sessions',
    measures: [{ value: 'sum_duration', label: 'Stored duration' }], dimensions: [{ value: 'tag', label: 'Tag' }] }] };
const button = (root, name) => root.getByRole('button', { name, exact: true });
let browser, server;

before(async () => {
    // Serve only the already-built public shell and static assets, never import TimeTrace.
    server = createServer(async (req, res) => {
        const path = new URL(req.url, origin).pathname;
        const file = path === '/stats-preview' ? resolve(staticRoot, 'react-agenda/index.html')
            : path.startsWith('/static/') ? resolve(staticRoot, path.slice('/static/'.length)) : '';
        if (!file.startsWith(staticRoot + '/')) { res.writeHead(404).end(); return; }
        try {
            const bytes = await readFile(file);
            res.setHeader('Content-Type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html',
                '.png': 'image/png' }[extname(file)] || 'application/octet-stream');
            res.end(bytes);
        } catch { res.writeHead(404).end(); }
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(18406, '127.0.0.1', resolve); });
    browser = await chromium.launch({ executablePath: process.env.CHROME });
});
after(async () => {
    await browser?.close();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
});

async function openPage(width, { failChart = false, search = `?dashboard=${boardId}&date=2026-12-01`, appearance = 'light' } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'UTC',
        hasTouch: width < 768, isMobile: width < 768 });
    await context.addInitScript(appearance => localStorage.setItem('timetrace_user_settings', JSON.stringify({
        appearance, theme: 'midnight', lightTheme: 'refined', firstDayOfWeek: 0, idleDetectorEnabled: false,
    })), appearance);
    const state = { widgets: structuredClone(savedWidgets), reports: [], writes: [], unexpected: [], errors: [], failChart };
    await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) { state.unexpected.push(request.url()); await route.abort(); return; }
        const path = url.pathname;
        if (request.method() === 'GET' && (path === '/stats-preview' || path.startsWith('/static/'))) {
            await route.continue(); return;
        }
        const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (request.method() === 'GET') {
            if (path === '/api/dashboards') return json([
                { id: boardId, name: boardName, widget_count: 4, is_seeded: true },
                { id: emptyId, name: 'Empty dashboard', widget_count: 0 },
            ]);
            if (path === `/api/dashboards/${boardId}`) return json({ id: boardId, name: boardName, widgets: state.widgets, is_seeded: true });
            if (path === `/api/dashboards/${emptyId}`) return json({ id: emptyId, name: 'Empty dashboard', widgets: [] });
            if (path === '/analytics/capabilities') return json(caps);
            if (path === '/google-calendar/status') return json({ connected: false, account: null, calendars: [], roles: {} });
            if (path === '/timers') return json({ timers: [], revision: 1, observed_at: '2000-01-05T12:00:00Z' });
            // The shared Timers disclosure reads suggestions even while collapsed.
            if (path === '/api/tasks/launcher') return json({ suggestions: [], measurement_at: '2000-01-05T12:00:00Z',
                timezone: 'UTC', warnings: [] });
            if (path === '/timer-notifications') return json({ notices: [] });
        }
        if (request.method() === 'POST' && path === '/analytics/query') {
            const body = request.postDataJSON();
            state.reports.push(body);
            const q = body.query;
            if (q.chart === 'bar' && state.failChart) {
                state.failChart = false;
                return json({ detail: 'Synthetic independent chart failure' }, 503);
            }
            const dimension = q.group_by[0];
            const recorded = q.source === 'recorded_work';
            const labels = dimension === 'task' ? ['A very long task label '.repeat(6)] : ['#a'];
            return json({ columns: [...(dimension ? [{ kind: 'dimension', label: dimension, name: dimension }] : []),
                { kind: 'measure', label: 'Hours', name: 'value', unit: 'hours' }],
                rows: [{ keys: dimension ? ['a'] : [], labels: dimension ? labels : [], value: recorded ? 1.5 : 3,
                    comparison_value: recorded ? null : 1, delta: recorded ? null : 2, delta_pct: recorded ? null : 200 }],
                row_count: 1, total: recorded ? 1.5 : dimension ? null : 3, comparison_total: recorded ? null : 1,
                comparison: q.comparison ? { label: 'Saved December baseline', alignment: 'by_key', dropped_keys: 2,
                    range_start_utc: '1999-12-01T00:00:00Z', range_end_utc: '1999-12-03T00:00:00Z' } : null,
                meta: { timezone: 'UTC', first_day_of_week: 0, tag_attribution: 'fan_out', totals_overlap: !recorded,
                    truncated: recorded, warnings: ['Synthetic warning: effective timezone and overlapping attribution remain report-local.'],
                    range_start_utc: '2000-01-05T00:00:00Z', range_end_utc: '2000-01-07T00:00:00Z',
                    ...(recorded ? { basis: 'recorded_work_union', cohort: 'Explicit recorded intervals only.' } : {}) } });
        }
        if (request.method() === 'POST' && path === '/analytics/sql') {
            state.reports.push({ sql: request.postDataJSON() });
            return json({ detail: 'SQL widgets are disabled on this daemon.' }, 403);
        }
        state.writes.push({ method: request.method(), path, body: request.postDataJSON() });
        if (request.method() === 'POST' && path === `/api/dashboards/${boardId}/widgets/reorder`) {
            const ids = request.postDataJSON().widget_ids;
            state.widgets = ids.map((id, position) => ({ ...state.widgets.find(widget => widget.id === id), position }));
            return json(state.widgets);
        }
        state.unexpected.push(`${request.method()} ${path}`);
        return json({ detail: 'Unexpected fixture request' }, 500);
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => state.errors.push(error.message));
    await page.goto(origin + '/stats-preview' + search);
    await page.getByRole('heading', { name: 'Statistics', exact: true }).waitFor();
    const finish = async () => {
        try { assert.deepEqual(state.unexpected, []); assert.deepEqual(state.errors, []); }
        finally { await context.close(); }
    };
    return { page, state, finish };
}

async function ready(page) {
    await page.locator('#widget_sql [role=alert]').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('article.statistics-widget').length === 4
        && !document.querySelector('article.statistics-widget[aria-busy=true]'));
}
const order = page => page.locator('article.statistics-widget').evaluateAll(cards => cards.map(card => card.id));
const summary = page => page.locator('.statistics-pocket-actions > summary');

for (const [width, appearance] of [[320, 'light'], [390, 'dark'], [767, 'light']]) {
    test(`Statistics pocket picker, ordered cards and readable results at ${width}px/${appearance}`, async () => {
        const { page, state, finish } = await openPage(width, { appearance });
        try {
            await ready(page);
            assert.equal(await page.getByRole('combobox', { name: 'Dashboard', exact: true }).inputValue(), boardId);
            assert.equal(await page.getByRole('navigation', { name: 'Saved dashboards' }).count(), 0);
            assert.equal(await button(page, 'Add widget').isVisible(), false);
            assert.equal(await summary(page).innerText(), 'Actions');
            assert.deepEqual(await order(page), ['widget_tile', 'widget_chart', 'widget_table', 'widget_sql']);
            const boxes = await page.locator('article.statistics-widget').evaluateAll(cards => cards.map(card => {
                const { x, y, width, bottom } = card.getBoundingClientRect(); return { x, y, width, bottom };
            }));
            boxes.forEach((box, i) => {
                assert.equal(box.width, boxes[0].width);
                assert.equal(box.x, boxes[0].x);
                if (i) assert(box.y >= boxes[i - 1].bottom, 'One saved widget per row');
            });
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No page-wide overflow');
            const tile = page.locator('#widget_tile');
            assert((await tile.innerText()).includes('Stored session duration'));
            assert((await tile.innerText()).includes('future legacy rows'));
            assert((await tile.innerText()).includes('+2h (+200%) vs Saved December baseline'));
            assert(!(await tile.innerText()).includes('Totals overlap.'));
            const chart = page.locator('#widget_chart');
            assert(await chart.getByRole('img').isVisible());
            assert((await chart.innerText()).includes('Totals overlap.'));
            await chart.getByText('Details', { exact: true }).click();
            assert(await chart.getByRole('columnheader', { name: 'Saved December baseline', exact: true }).isVisible());
            assert(await chart.getByRole('columnheader', { name: 'Change %', exact: true }).isVisible());
            await tile.getByText('Details', { exact: true }).click();
            await tile.getByText('Saved definition', { exact: true }).click();
            assert((await tile.innerText()).includes('custom · 2000-01-05 to 2000-01-06'));
            const table = page.locator('#widget_table');
            assert(!(await table.innerText()).includes('Elapsed recorded time (clock coverage)'));
            await table.getByText('Details', { exact: true }).click();
            assert((await table.innerText()).includes('Elapsed recorded time (clock coverage)'));
            assert((await table.innerText()).includes('Showing the first 1 rows.'));
            const region = table.getByRole('region', { name: 'Elapsed recorded time by task values' });
            assert(await region.isVisible());
            await region.focus();
            assert(await region.evaluate(element => element === document.activeElement));
            assert((await page.locator('.statistics-warning').first().evaluate(element => parseFloat(getComputedStyle(element).fontSize))) >= 13);
            await summary(page).click();
            for (const name of ['Add widget', 'Performed time preset', 'Rename dashboard', 'Reset Overview', 'Delete dashboard', 'Refresh', 'New dashboard']) {
                const box = await button(page, name).boundingBox();
                assert(box && box.height >= 44 && box.x >= 0 && box.x + box.width <= width, name);
            }
            await summary(page).click();
            assert.equal(state.writes.length, 0);
            assert.deepEqual(state.widgets, savedWidgets, 'Viewing must not rewrite persisted widths/specs/order');
            for (const widget of savedWidgets.filter(widget => widget.spec.mode === 'structured')) {
                const body = state.reports.find(body => JSON.stringify(body.query) === JSON.stringify(widget.spec.query));
                assert(body, 'Saved query sent exactly, not replaced with the navigation date or a global range');
                assert.equal(body.first_day_of_week, 0);
                assert.equal(body.timezone, 'UTC');
            }
        } finally { await finish(); }
    });
}

test('Statistics independently retries a failed report and retains disabled SQL and its editor', async () => {
    const { page, state, finish } = await openPage(390, { failChart: true });
    try {
        await ready(page);
        const before = structuredClone(state.reports);
        await button(page, 'Retry Tag comparison with a long saved title').click();
        await page.locator('#widget_chart').getByRole('img').waitFor();
        assert.equal(state.reports.length, before.length + 1);
        assert.deepEqual(state.reports.at(-1), before.find(body => body.query?.chart === 'bar'));
        assert.equal(state.writes.length, 0);
        await page.getByLabel('More actions for Retained SQL', { exact: true }).click();
        await button(page, 'Edit Retained SQL').click();
        const dialog = page.getByRole('dialog');
        await dialog.getByText('This saved SQL widget is retained, but SQL widgets are unavailable in this workspace.', { exact: true }).waitFor();
        assert(await button(dialog, 'Save widget').isDisabled());
        assert.equal(await dialog.getByLabel('Title', { exact: true }).inputValue(), 'Retained SQL');
        await button(dialog, 'Cancel').click();
        assert.deepEqual(state.widgets, savedWidgets);
        assert.equal(state.writes.length, 0);
    } finally { await finish(); }
});

test('Statistics touch actions edit without saving and explicitly reorder the exact saved widgets', async () => {
    const { page, state, finish } = await openPage(390);
    try {
        await ready(page);
        await summary(page).click();
        await button(page, 'New dashboard').click();
        await page.getByRole('dialog').getByLabel('Dashboard name').waitFor();
        await button(page.getByRole('dialog'), 'Cancel').click();
        await button(page, 'Add widget').click();
        await page.getByRole('dialog').getByLabel('Title', { exact: true }).waitFor();
        await button(page.getByRole('dialog'), 'Cancel').click();
        await summary(page).click();
        await page.getByLabel('More actions for Stored session duration', { exact: true }).click();
        await button(page, 'Edit Stored session duration').click();
        const dialog = page.getByRole('dialog');
        assert.equal(await dialog.getByLabel('Range start (local date)').inputValue(), fixedRange.start_date);
        assert.equal(await dialog.getByLabel('Range end (inclusive)').inputValue(), fixedRange.end_date);
        assert.equal(await dialog.getByLabel('Baseline start').inputValue(), fixedBaseline.start_date);
        await button(dialog, 'Cancel').click();
        assert.equal(state.writes.length, 0);
        const reads = state.reports.length;
        await button(page, 'Move Stored session duration later').click();
        await page.waitForFunction(() => document.querySelector('article.statistics-widget')?.id === 'widget_chart');
        assert.deepEqual(await order(page), ['widget_chart', 'widget_tile', 'widget_table', 'widget_sql']);
        assert.deepEqual(state.writes, [{ method: 'POST', path: `/api/dashboards/${boardId}/widgets/reorder`,
            body: { widget_ids: ['chart', 'tile', 'table', 'sql'] } }]);
        assert.equal(state.reports.length, reads, 'Reorder does not rerun reports');
        assert.deepEqual(state.widgets.map(widget => widget.spec), [savedWidgets[1].spec, savedWidgets[0].spec, savedWidgets[2].spec, savedWidgets[3].spec]);
    } finally { await finish(); }
});

test('Statistics picker preserves exact empty/missing selection, date, reload and Back without writes', async () => {
    const { page, state, finish } = await openPage(390);
    try {
        await ready(page);
        const picker = page.getByRole('combobox', { name: 'Dashboard', exact: true });
        await picker.selectOption(emptyId);
        await page.getByText('This dashboard has no saved widgets.', { exact: true }).waitFor();
        assert.equal(new URL(page.url()).searchParams.get('dashboard'), emptyId);
        assert.equal(new URL(page.url()).searchParams.get('date'), '2026-12-01');
        await page.reload();
        await page.getByText('This dashboard has no saved widgets.', { exact: true }).waitFor();
        assert.equal(await picker.inputValue(), emptyId);
        await page.goBack();
        await ready(page);
        assert.equal(await picker.inputValue(), boardId);
        await page.goto(`${origin}/stats-preview?dashboard=missing`);
        await page.getByText('That saved dashboard is no longer available. Choose another dashboard.', { exact: false }).waitFor();
        assert.equal(await picker.inputValue(), '');
        assert.equal(await page.locator('article.statistics-widget').count(), 0);
        assert.equal(new URL(page.url()).searchParams.get('dashboard'), 'missing');
        await summary(page).click();
        assert(await button(page, 'New dashboard').isVisible());
        assert.equal(state.writes.length, 0);
    } finally { await finish(); }
});

test('Statistics desktop canvas stays intact and resizing preserves an open dashboard draft', async () => {
    const { page, state, finish } = await openPage(1440);
    try {
        await ready(page);
        assert(await page.getByRole('navigation', { name: 'Saved dashboards' }).isVisible());
        assert.equal(await page.getByRole('combobox', { name: 'Dashboard', exact: true }).count(), 0);
        assert(await button(page, 'Add widget').isVisible());
        assert.equal(await summary(page).count(), 0);
        assert.equal(await page.locator('.statistics-grid').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length), 4);
        const widths = await page.locator('article.statistics-widget').evaluateAll(cards => cards.map(card => card.getBoundingClientRect().width));
        assert(widths[0] < widths[1] && widths[1] < widths[2], 'Saved desktop tile/half/full hierarchy');
        await button(page, 'Rename dashboard').click();
        const input = page.getByRole('dialog').getByLabel('Dashboard name');
        await input.fill('Retained draft across breakpoint');
        await page.setViewportSize({ width: 390, height: 900 });
        assert.equal(await input.inputValue(), 'Retained draft across breakpoint');
        await button(page.getByRole('dialog'), 'Cancel').click();
        await button(page.getByRole('dialog'), 'Discard changes').click();
        await page.waitForFunction(() => document.activeElement?.id === 'statistics-dashboard-title');
        assert(await page.getByRole('combobox', { name: 'Dashboard', exact: true }).isVisible());
        assert.deepEqual(state.widgets, savedWidgets);
        assert.equal(state.writes.length, 0);
    } finally { await finish(); }
});
