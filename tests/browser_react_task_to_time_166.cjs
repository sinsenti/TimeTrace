// Built React against a dedicated, initially empty SQLite daemon (see docs/react-web-preview.md).
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { after, before, test } = require('node:test');
const { chromium } = require(process.env.PW || 'playwright');

const origin = `http://127.0.0.1:${process.env.TIMETRACE_PORT || 18566}`;
let browser, reading, completed;

async function call(path, body) {
    const response = await fetch(origin + path, body && {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert(response.ok, `${path}: ${response.status} ${response.statusText}`);
    return response.json();
}

before(async () => {
    const health = await call('/health');
    assert.match(health.db_file, /^\/tmp\/timetrace-166\.[^/]+\/local\.db$/);
    assert.equal(health.db_file, process.env.TIMETRACE_DB_FILE);
    assert.deepEqual((await call('/timers')).timers, []);
    const done = (await call('/api/tasks/statuses')).find(status => status.is_completed);
    assert.deepEqual((await call('/api/tasks/launcher')).suggestions, []);
    reading = await call('/api/tasks', { title: 'Reading' });
    completed = await call('/api/tasks', { title: 'Finished fixture', status: done.name });
    browser = await chromium.launch({ executablePath: process.env.CHROME });
});
after(async () => { await browser?.close(); });

const launcher = page => page.getByRole('region', { name: 'Task to time', exact: true });
const keyboardHelp = panel => panel.getByText('Use ↑/↓ to choose and Enter to start.', { exact: false });
const rankHelp = panel => panel.getByText('Up to 20 suggestions:', { exact: false });
const timerStart = response => response.url() === `${origin}/timers` && response.request().method() === 'POST';

async function discard(timer) {
    await call(`/timers/${timer.id}/discard`, { operation_id: randomUUID(), expected_revision: timer.revision });
}

test('Phone Agenda offers an explicit touch Start for close matches without desktop instructions', async () => {
    const page = await browser.newPage({ viewport: { width: 320, height: 720 }, hasTouch: true, isMobile: true });
    page.setDefaultTimeout(6000);
    try {
        await page.goto(`${origin}/agenda-preview`);
        assert(await page.evaluate(() => matchMedia('(pointer: coarse)').matches));
        const panel = launcher(page);
        const search = panel.getByRole('searchbox', { name: 'Search by task title' });
        await search.tap();
        await search.fill('raeding');
        await panel.getByText('Close match', { exact: true }).waitFor();
        assert.equal(await keyboardHelp(panel).isVisible(), false);
        assert.equal(await rankHelp(panel).isVisible(), false);
        await panel.getByRole('status').filter({ hasText: /^No task selected\.$/ }).waitFor();
        assert.deepEqual((await call('/timers')).timers, []);

        const includeCompleted = panel.getByText('Include completed', { exact: true });
        await search.fill(completed.title);
        await panel.getByText('No matching tasks.', { exact: true }).waitFor();
        await includeCompleted.tap();
        await panel.getByRole('button', { name: `Start timer for ${completed.title}` }).waitFor();
        await includeCompleted.tap();
        await panel.getByText('No matching tasks.', { exact: true }).waitFor();

        await search.fill('raeding');
        const start = panel.getByRole('button', { name: 'Start timer for Reading', exact: true });
        const [response] = await Promise.all([page.waitForResponse(timerStart), start.tap()]);
        assert(response.ok(), await response.text());
        const { timer } = await response.json();
        try {
            assert.equal(timer.task_id, reading.id);
            await panel.getByText('Reading: recording.', { exact: true }).waitFor();
            assert.equal(await search.inputValue(), '');
        } finally { await discard(timer); }
    } finally { await page.context().close(); }
});

test('Desktop launcher help and keyboard choice survive a phone-width resize', async () => {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    page.setDefaultTimeout(6000);
    try {
        await page.goto(`${origin}/calendar-preview`);
        await page.getByText('Timers', { exact: true }).click();
        const panel = launcher(page);
        const search = panel.getByRole('searchbox', { name: 'Search by task title' });
        const noSelection = /^No task selected\./;
        await search.fill('raeding');
        await panel.getByText('Close match', { exact: true }).waitFor();
        await keyboardHelp(panel).waitFor();
        await rankHelp(panel).waitFor();
        assert.equal(await search.getAttribute('aria-describedby'), await keyboardHelp(panel).getAttribute('id'));
        assert.equal(await search.getAttribute('aria-controls'),
            await panel.getByRole('list', { name: 'Task suggestions' }).getAttribute('id'));

        await page.setViewportSize({ width: 390, height: 844 });
        await keyboardHelp(panel).waitFor({ state: 'hidden' });
        await rankHelp(panel).waitFor({ state: 'hidden' });
        assert.equal(await search.inputValue(), 'raeding');
        const touchHelp = panel.getByText('Use the Start button beside the task you want to time.', { exact: true });
        assert.equal(await search.getAttribute('aria-describedby'), await touchHelp.getAttribute('id'));
        assert((await touchHelp.boundingBox()).height <= 1, 'Touch help should not occupy a visible line');
        await page.setViewportSize({ width: 1200, height: 900 });
        await keyboardHelp(panel).waitFor();
        await rankHelp(panel).waitFor();

        await search.press('Enter');
        await panel.getByRole('status').filter({ hasText: noSelection }).waitFor();
        assert.deepEqual((await call('/timers')).timers, []);
        await search.press('ArrowDown');
        const selection = panel.getByRole('status').filter({ hasText: /^Selected: Reading$/ });
        await selection.waitFor();
        await search.press('Escape');
        await selection.waitFor({ state: 'hidden' });
        assert.equal(await search.inputValue(), 'raeding');
        await search.press('Enter');
        assert.deepEqual((await call('/timers')).timers, []);
        await search.press('Tab');
        assert(await panel.getByRole('checkbox', { name: 'Include completed' }).evaluate(el => el === document.activeElement));
        assert.deepEqual((await call('/timers')).timers, []);

        await search.focus();
        await panel.getByRole('status').filter({ hasText: noSelection }).waitFor();
        await search.press('ArrowUp');
        await selection.waitFor();
        const [response] = await Promise.all([page.waitForResponse(timerStart), search.press('Enter')]);
        assert(response.ok(), await response.text());
        const { timer } = await response.json();
        try { assert.equal(timer.task_id, reading.id); } finally { await discard(timer); }
    } finally { await page.context().close(); }
});
