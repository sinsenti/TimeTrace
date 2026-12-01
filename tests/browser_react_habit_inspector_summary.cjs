/* Phone summary regression against the built UI and synthetic API fixtures only.
 * npm run build --prefix frontend/agenda
 * PW=/path/to/playwright CHROME=/path/to/chrome node --test tests/browser_react_habit_inspector_summary.cjs
 * Static-only loopback server; no daemon, database, provider calls or accepted writes.
 */
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { resolve, extname, sep } = require('node:path');
const { chromium } = require(process.env.PW || 'playwright');

const root = resolve(__dirname, '../src/timetrace/interfaces/api/static');
let server, browser, origin;
const button = (parent, name) => parent.getByRole('button', { name, exact: true });

before(async () => {
    server = createServer(async (request, response) => {
        if (request.method !== 'GET') { response.writeHead(405).end(); return; }
        const path = new URL(request.url, origin).pathname;
        const file = path === '/habits-preview' ? resolve(root, 'react-agenda/index.html')
            : path.startsWith('/static/') ? resolve(root, path.slice(8)) : '';
        if (!file.startsWith(root + sep)) { response.writeHead(404).end(); return; }
        try {
            const bytes = await readFile(file);
            const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html' }[extname(file)];
            response.writeHead(200, { 'Content-Type': type || 'application/octet-stream' }).end(bytes);
        } catch { response.writeHead(404).end(); }
    });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ executablePath: process.env.CHROME });
});
after(async () => {
    await browser?.close();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
});

function habit(id, name, habit_type, statuses) {
    return { id, name, habit_type, target_value: 8, unit: 'pages', frequency: 'Every day', color: '#10b981', reminder_time: null,
        logs: Object.fromEntries(statuses.map((status, i) => {
            const day = `2026-12-${String(i + 1).padStart(2, '0')}`;
            // Deliberately do not infer status from the value or current target.
            return [day, { id: `${id}/${day}`, habit_id: id, date_str: day, status, value: 0 }];
        })) };
}
const fixtures = () => [
    habit('01900000-0000-7000-8000-000000000001', 'Read a few pages', 'boolean', ['completed', 'failed', 'skipped']),
    habit('01900000-0000-7000-8000-000000000002', 'Read a longer book with a title that wraps on a phone', 'numeric',
        ['completed', 'completed', 'completed', 'skipped', 'pending', 'in_progress']),
    habit('01900000-0000-7000-8000-000000000003', 'An empty imported habit', 'custom', []),
    habit('01900000-0000-7000-8000-000000000004', 'A consistent habit', 'boolean',
        ['completed', 'completed', 'completed', 'skipped']),
];

async function fixture(width, appearance = 'light', rows = fixtures()) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'UTC',
        isMobile: width <= 600, hasTouch: width <= 600 });
    await context.addInitScript(settings => localStorage.setItem('timetrace_user_settings', JSON.stringify(settings)),
        { appearance, theme: 'midnight', lightTheme: 'refined', idleDetectionEnabled: false });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [], unexpected = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        const json = body => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
        if (url.origin === origin && request.method() === 'GET') {
            if (url.pathname === '/habits-preview' || url.pathname.startsWith('/static/')) return route.continue();
            if (url.pathname === '/habits') return json(rows);
            if (url.pathname === `/habits/${rows[1]?.id}/stats`) return json({ history: [], goal_history: [] });
            if (url.pathname === '/timers') return json({ timers: [], revision: 1, observed_at: '2026-12-10T12:00:00Z' });
            if (url.pathname === '/timer-notifications') return json({ notices: [] });
            if (url.pathname === '/google-calendar/status') return json({ connected: false, account: null, calendars: [],
                paused: true, roles: { plans: false, recorded_work: false }, window: { days_back: 0, days_ahead: 0 } });
        }
        unexpected.push(`${request.method()} ${url.href}`);
        return route.abort();
    });
    await page.goto(`${origin}/habits-preview`);
    await page.getByText('Loading habits…', { exact: true }).waitFor({ state: 'hidden' });
    await button(page, 'Progress').click();
    await page.getByRole('heading', { name: 'Habit Inspector', exact: true }).waitFor();
    return { page, rows, card: name => page.getByRole('article', { name: `${name} completeness`, exact: true }),
        async close() {
            await context.close();
            assert.deepEqual(errors, [], 'No uncaught UI errors');
            assert.deepEqual(unexpected, [], 'No writes or unexpected requests');
        } };
}

test('Phone daily progress separates equal bars and keeps exact counts available', async () => {
    const f = await fixture(320);
    try {
        const card = f.page.locator('.habit-daily-progress');
        await card.getByRole('heading', { name: 'Habits completed per day', exact: true }).waitFor();
        const bars = await card.locator('.habit-preview-bars > div > span').evaluateAll(nodes =>
            nodes.map(el => ({ cell: el.parentElement.clientWidth, width: el.clientWidth, height: el.clientHeight })));
        assert.equal(bars.length, 6);
        assert(bars.every(bar => bar.width < bar.cell));
        assert(bars[0].height > bars[1].height && bars[1].height === bars[2].height && bars[1].height > 0);
        assert.equal(bars[3].height, 0);
        await card.getByText('Daily counts', { exact: true }).click();
        assert.deepEqual(await card.locator('dd').allTextContents(), ['3', '2', '2', '0', '0', '0']);
    } finally { await f.close(); }
});

async function stats(card) {
    return card.locator('dl > div').evaluateAll(nodes => Object.fromEntries(nodes.map(node =>
        [node.querySelector('dt').textContent, node.querySelector('dd').textContent.replace(/\s+/g, ' ').trim()])));
}

for (const width of [320, 390, 600]) for (const appearance of ['light', 'dark']) {
    test(`phone compliance leads compact labeled counts at ${width}px ${appearance}`, async () => {
        const f = await fixture(width, appearance);
        try {
            for (const [i, expected] of [
                { 'Total logs': '3', Completed: '1', Failed: '1', Skipped: '1', Compliance: '33% · Needs Focus' },
                { 'Total logs': '6', Completed: '3', Failed: '0', Skipped: '1', Compliance: '50% · Needs Focus' },
                { 'Total logs': '0', Completed: '0', Failed: '0', Skipped: '0', Compliance: '0% · Needs Focus' },
                { 'Total logs': '4', Completed: '3', Failed: '0', Skipped: '1', Compliance: '75% · Optimal' },
            ].entries()) {
                const card = f.card(f.rows[i].name);
                assert.deepEqual(await stats(card), expected, 'Counts, denominator, rounding and assessment are unchanged');
                assert.equal(await card.locator('.habit-inspector-kind').innerText(), i === 1 ? '8 pages' : 'Checkmark');
                const geometry = await card.evaluate(node => {
                    const groups = [...node.querySelectorAll('dl > div')];
                    const boxes = groups.map(group => group.getBoundingClientRect());
                    const edit = node.querySelector('button').getBoundingClientRect();
                    return { counts: boxes.slice(0, 4).map(({ x, y, width, height }) => ({ x, y, width, height })),
                        complianceBottom: boxes[4].bottom, editWidth: edit.width, editHeight: edit.height,
                        rate: parseFloat(getComputedStyle(node.querySelector('.habit-inspector-rate')).fontSize),
                        label: parseFloat(getComputedStyle(node.querySelector('dt')).fontSize),
                        overflow: node.scrollWidth > node.clientWidth };
                });
                assert(geometry.editWidth >= 44 && geometry.editHeight >= 44, 'Edit keeps a 44px target');
                assert(geometry.rate >= 1.8 * geometry.label && geometry.label >= 13, 'Readable compliance hierarchy');
                assert(geometry.counts.every(box => box.y >= geometry.complianceBottom), 'Compliance leads the counts');
                assert.equal(geometry.counts[0].y, geometry.counts[1].y, 'First pair shares a row');
                assert.equal(geometry.counts[2].y, geometry.counts[3].y, 'Second pair shares a row');
                assert(geometry.counts[2].y > geometry.counts[0].y, 'Counts occupy two compact rows');
                assert(!geometry.overflow, 'Long habit names and counts do not overflow the card');
                for (const label of Object.keys(expected)) {
                    assert(await card.getByText(label, { exact: true }).isVisible(), `${label} remains visible`);
                }
                assert(await card.locator('.habit-inspector-assessment').isVisible(), 'Assessment is readable text');
                await button(card, 'Edit').click();
                const dialog = f.page.getByRole('dialog', { name: 'Edit Habit', exact: true });
                assert.equal(await dialog.getByLabel('Habit Name', { exact: true }).inputValue(), f.rows[i].name);
                await button(dialog, 'Cancel').click();
            }
            assert(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No page overflow');
            await button(f.page, 'Deselect All').click();
            await f.page.getByText('No habits selected. Choose habits to inspect.', { exact: true }).waitFor();
            assert.equal(await f.page.locator('.habit-inspector-summary').count(), 0);
            await button(f.page, 'Select All').click();
            assert.equal(await f.page.locator('.habit-inspector-summary').count(), 4);
        } finally { await f.close(); }
    });
}

for (const width of [601, 1280]) {
    test(`desktop summary keeps its five-row layout at ${width}px`, async () => {
        const f = await fixture(width);
        try {
            const card = f.card('Read a few pages');
            const layout = await card.evaluate(node => {
                const rows = [...node.querySelectorAll('dl > div')].map(row => row.getBoundingClientRect().y);
                return { display: getComputedStyle(node.querySelector('dl')).display, rows,
                    separator: getComputedStyle(node.querySelector('.habit-inspector-separator')).display,
                    rate: getComputedStyle(node.querySelector('.habit-inspector-rate')).fontSize,
                    dd: getComputedStyle(node.querySelector('dd')).fontSize };
            });
            assert.equal(layout.display, 'block');
            assert(layout.rows.every((y, i) => i === 0 || y > layout.rows[i - 1]), 'Original five stacked rows');
            assert.equal(layout.separator, 'inline');
            assert.equal(layout.rate, layout.dd, 'No phone emphasis leaks onto desktop');
            assert.match((await stats(card)).Compliance, /^33% · Needs Focus$/);
        } finally { await f.close(); }
    });
}

test('phone inspector retains the no-habits empty state', async () => {
    const f = await fixture(390, 'light', []);
    try {
        await f.page.getByText('No habits available.', { exact: true }).waitFor();
        assert.equal(await f.page.locator('.habit-inspector-summary').count(), 0);
    } finally { await f.close(); }
});
