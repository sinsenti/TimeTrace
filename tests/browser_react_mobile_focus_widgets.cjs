// Built-UI regression. Serve the built app on port 18402 with a fresh
// /tmp/timetrace-mobile-focus.XXXXXX/test.db and idle/native alerts disabled.
// PW and CHROME can point to an external Playwright module and Chromium executable.
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PW || 'playwright');
const origin = 'http://127.0.0.1:18402';
let browser, timer, minimum, cap;

async function call(path, body) {
    const response = await fetch(origin + path, body && {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert(response.ok, `${path}: ${response.status} ${response.ok ? '' : await response.text()}`);
    return response.json();
}

before(async () => {
    const health = await call('/health');
    assert.match(health.db_file, /^\/tmp\/timetrace-mobile-focus\.[^/]+\/test\.db$/);
    assert.equal(health.db_file, process.env.TIMETRACE_DB_FILE);
    assert.deepEqual((await call('/timers')).timers, []);
    const task = await call('/api/tasks', { title: 'Read field notes' });
    const now = Date.now();
    await call('/recorded-work', {
        task_id: task.id, start_time: new Date(now - 3_720_000).toISOString(), end_time: new Date(now - 120_000).toISOString(),
    });
    const goal = (owner_kind, operation_id, direction, task_id) => call('/goals', {
        owner_kind, operation_id, direction, task_id, cadence: 'week', target_seconds: 7200, timezone: 'UTC', first_day_of_week: 1,
    });
    await goal('global', 'mobile-minimum', 'at_least');
    await goal('task', 'mobile-cap', 'at_most', task.id);
    const enrolled = (await call('/goals?include_disabled=true')).goals;
    minimum = enrolled.find(item => item.direction === 'at_least');
    cap = enrolled.find(item => item.direction === 'at_most');
    const defaults = await call('/timer-focus/defaults');
    await call('/timer-focus/defaults', { operation_id: 'mobile-routine', expected_revision: defaults.revision,
        enabled: true, work_minutes: 25, break_minutes: 5, behavior: 'notify_only', sound_enabled: false });
    const started = (await call('/timers', { operation_id: 'mobile-timer', task_id: task.id })).timer;
    timer = (await call(`/timers/${started.id}/focus-settings`, { operation_id: 'mobile-next-period',
        expected_revision: started.revision, enabled: true, work_minutes: 31, break_minutes: 5, behavior: 'notify_only' })).timer;
    browser = await chromium.launch({ executablePath: process.env.CHROME });
});
after(async () => { await browser?.close(); });

for (const width of [320, 390, 1280]) test(`Focus and goal widgets at ${width}px`, async () => {
    const context = await browser.newContext({ viewport: { width, height: 860 }, timezoneId: 'UTC' });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    const writes = [];
    page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) writes.push(request.url()); });
    try {
        await page.goto(`${origin}/timer-settings-preview?scope=timer&timer=${timer.id}`);
        const minimumCard = page.getByRole('article', { name: 'All activities goal · week' });
        const capCard = page.getByRole('article', { name: 'Read field notes goal · week' });
        await minimumCard.waitFor();
        const progress = minimumCard.locator('progress');
        assert.equal(await progress.evaluate(bar => bar.value), minimum.summed_recorded_work_seconds);
        assert.equal(await progress.evaluate(bar => bar.max), minimum.target_seconds);
        assert.equal(await capCard.locator('progress').count(), 0, 'At-most cap is not a progress bar looking for completion');
        assert((await capCard.innerText()).includes(cap.cap_display), 'Use the daemon’s cap status');
        assert.equal(await minimumCard.locator('.focus-widget-value').isVisible(), width <= 640);
        if (width <= 640) assert((await minimumCard.innerText()).includes('Recorded work only'));
        await page.getByRole('button', { name: 'Add goal', exact: true }).click();
        const owner = page.getByRole('combobox', { name: 'Activity or task group' });
        const option = owner.getByRole('option', { name: 'Read field notes', exact: true });
        await option.waitFor({ state: 'attached' });
        const ownerId = await option.getAttribute('value');
        assert.equal(ownerId, timer.task_id);
        await owner.selectOption(ownerId);
        assert.equal(await owner.inputValue(), timer.task_id);
        await page.getByRole('button', { name: 'Cancel goal edit', exact: true }).click();
        await page.getByRole('button', { name: 'Focus & breaks', exact: true }).click();
        const routine = page.locator('.focus-routine-card');
        const live = page.locator('.focus-live-widget');
        await routine.getByText('31 min', { exact: true }).waitFor();
        if (width <= 640) {
            await live.waitFor();
            assert((await live.innerText()).includes('Read field notes'));
            assert((await live.innerText()).includes('As of the last timer check'));
            assert.equal(await live.locator('progress').evaluate(bar => bar.max), 1500, 'Saved next-period settings do not rewrite the live duration');
            assert((await live.boundingBox()).y < (await routine.boundingBox()).y, 'Live period leads the narrow layout');
        } else {
            assert.equal(await live.isVisible(), false);
            assert((await routine.innerText()).includes('Current period: work'));
        }
        await page.getByRole('combobox', { name: 'Apply to' }).selectOption('defaults');
        await routine.getByText('25 min', { exact: true }).waitFor();
        assert.equal(await live.count(), 0, 'Future defaults do not have a live period');
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.getByRole('button', { name: 'Goals', exact: true }).click();
        const weekly = page.getByRole('link', { name: 'Weekly overview / review', exact: true });
        const href = await weekly.getAttribute('href');
        await weekly.click();
        await page.waitForURL(new URL(href, origin).href);
        assert.equal(context.pages().length, 1, 'Weekly overview reuses the active browser tab');
        assert.deepEqual(writes, [], 'Viewing progress and changing scope do not write');
    } finally { await context.close(); }
});
