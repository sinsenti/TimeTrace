/* Public Weekly Review behavior on a synthetic 18408 daemon; see docs/react-weekly-review-preview.md. */
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PW || 'playwright');

const origin = 'http://127.0.0.1:18408';
const week = '2000-04-03';
const db = process.env.TIMETRACE_DB_FILE;
let browser, task, evidence;
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function request(path, payload, method = 'POST') {
    const response = await fetch(origin + path, payload === undefined ? undefined : {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    assert(response.ok, `${path}: ${response.status} ${await response.clone().text()}`);
    return response.json();
}
const readWeek = () => request(`/weekly-review?week_start=${week}&context_revision=1&timezone=UTC&first_day_of_week=1`);

before(async () => {
    assert(/^\/tmp\/timetrace-weekly-134\.[^/]+\/demo\.sqlite$/.test(db), 'Use a private synthetic 18408 database');
    assert.equal((await request('/health')).db_file, db, 'Wrong scratch daemon');
    assert.equal((await request('/api/tasks')).length, 0, 'Use a fresh fixture, not an existing database');
    task = await request('/api/tasks', { title: 'Weekly overview synthetic task', estimated_duration: 4 });
    const save = extra => request('/recorded-work', {
        start_time: `${week}T09:00:00Z`, end_time: `${week}T10:00:00Z`, ...extra,
    });
    await save({ task_id: task.id });
    await save({ task_id: task.id }); // Same-task overlap: summed work differs from both union measures.
    await save({ start_time: `${week}T09:30:00Z`, end_time: `${week}T10:30:00Z` });
    const plan = await request('/scheduled-sessions', {
        task_id: task.id, start_time: `${week}T09:00:00Z`, end_time: `${week}T10:00:00Z`,
    });
    await request(`/scheduled-sessions/${plan.id}`, {
        start_time: `${week}T10:00:00Z`, end_time: `${week}T12:00:00Z`, expected_revision: plan.revision,
    }, 'PUT');
    await request('/sessions', {
        task_id: task.id, start_time: `${week}T13:00:00Z`, end_time: `${week}T14:00:00Z`, notes: 'Synthetic uncertain legacy',
    });
    await request('/goals', {
        operation_id: 'weekly-134-goal', owner_kind: 'global', cadence: 'week', target_seconds: 3600,
        timezone: 'UTC', first_day_of_week: 1,
    });
    await request('/goal-reporting-context', {
        operation_id: 'weekly-134-epoch', expected_revision: 1, first_day_of_week: 0,
    }, 'PUT');
    evidence = await readWeek();
    assert.equal(evidence.available, true);
    assert.deepEqual(['summed_recorded_work', 'elapsed_recorded_time', 'taskless_summed_recorded_work', 'recorded_task_time']
        .map(key => evidence[key].total), [3, 1.5, 1, 1]);
    browser = await chromium.launch({ executablePath: process.env.CHROME });
});
after(async () => { await browser?.close(); });

async function open(width, appearance = 'light') {
    const context = await browser.newContext({ viewport: { width, height: 844 }, timezoneId: 'UTC' });
    await context.addInitScript(settings => localStorage.setItem('timetrace_user_settings', JSON.stringify(settings)),
        { appearance, theme: 'midnight', firstDayOfWeek: 1, idleDetectionEnabled: false });
    const writes = [], reads = [], errors = [];
    await context.route('**/*', route => {
        const req = route.request();
        if (new URL(req.url()).origin !== origin) return route.abort();
        if (req.method() !== 'GET') { writes.push(`${req.method()} ${req.url()}`); return route.abort(); }
        if (new URL(req.url()).pathname === '/weekly-review') reads.push(req.url());
        return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${origin}/weekly-review-preview?week_start=${week}&view=A&context_revision=1`);
    await page.getByRole('definition').first().waitFor();
    return { context, page, writes, reads, errors };
}

for (const appearance of ['light', 'dark']) for (const width of [390, 1440]) {
    test(`${appearance} Weekly Overview to full report at ${width}px preserves evidence and scope without writes`, async () => {
        const { context, page, writes, reads, errors } = await open(width, appearance);
        try {
            const totals = page.getByRole('definition');
            assert.deepEqual(await totals.allTextContents(), ['3.00h', '1.50h', '1.00h', '1.00h']);
            assert.deepEqual(await page.getByRole('term').allTextContents(), [
                'Summed recorded work', 'Elapsed recorded time · union', 'Taskless summed work', 'Recorded task time · within-task union',
            ]);
            const days = page.getByRole('heading', { name: 'Your daily rhythm', exact: true });
            const goals = page.getByRole('heading', { name: 'Personal goals · independent of estimates', exact: true });
            const entry = button(page, 'Open full report');
            assert(await days.isVisible());
            assert.equal(await goals.isVisible(), width > 480);
            assert.equal(await entry.isVisible(), width <= 480);
            assert.equal(await page.getByRole('link', { name: 'Day review', exact: true }).count(), 7);
            assert.equal(new URL(await page.getByRole('link', { name: 'Day review', exact: true }).first().getAttribute('href'), origin)
                .searchParams.get('date'), week);
            assert((await page.getByText('Context epochs are incomparable; never add totals across epochs.', { exact: true }).isVisible()));
            assert.equal(await page.getByRole('combobox', { name: 'Weekly reporting context epoch' }).inputValue(), '1');
            if (width <= 480) {
                assert(await page.getByText('Separate measures:', { exact: false }).isVisible());
                const rhythm = await days.boundingBox(), action = await entry.boundingBox();
                const lastDay = await page.getByRole('link', { name: 'Day review', exact: true }).last().boundingBox();
                const lastTotal = await totals.last().boundingBox();
                assert(lastTotal.y + lastTotal.height <= rhythm.y, 'Labeled totals precede daily rhythm');
                assert(lastDay.y + lastDay.height <= action.y, 'Full report entry follows all seven days');
                assert.deepEqual(await page.locator('.weekly-comparison li').first().locator('strong').allTextContents(), ['2.00h', '3.00h']);
                assert(await page.locator('.weekly-reader').evaluate(el => el.scrollWidth <= el.clientWidth), 'No horizontal report overflow');
            }
            const initialReads = reads.length;
            await (width <= 480 ? entry : button(page, 'Review this week')).click();
            await page.getByRole('heading', { name: '01 · What did you put in?', exact: true }).waitFor();
            assert(await goals.isVisible());
            assert(await page.getByRole('heading', { name: '02 · Where did your attention go?', exact: true }).isVisible());
            assert(await page.getByRole('heading', { name: '03 · How did reality differ from the plan?', exact: true }).isVisible());
            assert(await page.getByText('Synthetic uncertain legacy', { exact: true }).isVisible());
            for (const name of ['Statistics', 'Calendar', 'Agenda / corrections / export']) {
                const href = new URL(await page.getByRole('link', { name, exact: true }).last().getAttribute('href'), origin);
                assert.equal(href.searchParams.get('date'), week);
            }
            const detail = new URL(await page.getByRole('link', { name: task.title, exact: true }).getAttribute('href'), origin);
            assert.equal(detail.searchParams.get('task'), task.id);
            const returnTo = new URL(detail.searchParams.get('return'), origin);
            assert.equal(returnTo.searchParams.get('view'), 'C');
            assert.equal(returnTo.searchParams.get('context_revision'), '1');
            assert.equal(returnTo.searchParams.get('week_start'), week);
            assert.deepEqual(await totals.allTextContents(), ['3.00h', '1.50h', '1.00h', '1.00h']);
            assert.equal(reads.length, initialReads, 'Mode change must not refetch or reclassify evidence');
            await button(page, 'Return to weekly overview').click();
            await days.waitFor();
            assert(await button(page, 'Review this week').evaluate(el => el === document.activeElement));
            await page.goBack();
            await page.getByRole('heading', { name: '01 · What did you put in?', exact: true }).waitFor();
            assert.equal(new URL(page.url()).searchParams.get('context_revision'), '1');
            await page.goForward();
            await days.waitFor();
            await button(page, 'Next week').click();
            await page.getByText('2000-04-10 – 2000-04-16', { exact: true }).waitFor();
            assert.equal(new URL(page.url()).searchParams.get('context_revision'), '1');
            await button(page, 'Previous week').click();
            await days.waitFor();
            assert.deepEqual(await totals.allTextContents(), ['3.00h', '1.50h', '1.00h', '1.00h']);
            assert.deepEqual(writes, [], 'Reading, navigation and view changes submit nothing');
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    });
}

test('Phone Weekly Overview retains unavailable-context warning and read-only failure recovery', async () => {
    const { context, page, writes, errors } = await open(390);
    try {
        // Explicit response-boundary fixtures: unavailable frozen epoch, then failed GET, then real retry.
        await page.route('**/weekly-review?*', route => route.fulfill({ json: {
            ...evidence, available: false, warnings: ['Synthetic unavailable frozen epoch'],
        } }));
        await button(page, 'Refresh weekly evidence').click();
        await page.getByText('Synthetic unavailable frozen epoch', { exact: true }).waitFor();
        assert(await page.getByText('The frozen reporting context is unavailable', { exact: false }).isVisible());
        assert.equal(await page.getByRole('definition').count(), 0, 'No fallback totals');
        assert.equal(await button(page, 'Open full report').count(), 0);
        await page.unroute('**/weekly-review?*');
        await page.route('**/weekly-review?*', route => route.fulfill({ status: 503, body: 'Synthetic read failure' }));
        await button(page, 'Refresh weekly evidence').click();
        await page.getByRole('alert').filter({ hasText: 'Weekly evidence unavailable.' }).waitFor();
        await page.unroute('**/weekly-review?*');
        await button(page, 'Refresh weekly evidence').click();
        await button(page, 'Open full report').waitFor();
        assert.deepEqual(await page.getByRole('definition').allTextContents(), ['3.00h', '1.50h', '1.00h', '1.00h']);
        assert.deepEqual(writes, []);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});
