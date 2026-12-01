// Built-UI regression: isolated daemon on 18405; see docs/react-revision-preview.md.
// PW / CHROME optionally select an external Playwright module / Chromium executable.
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PW || 'playwright');
const origin = 'http://127.0.0.1:18405';
const day = '2000-10-29', otherDay = '2000-10-28';
const button = (root, name) => root.getByRole('button', { name, exact: true });
let browser, task, work, legacy, scale;

async function api(path, body) {
    const response = await fetch(origin + path, body === undefined ? {} : {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    assert(response.ok, `${path}: ${response.status} ${response.ok ? '' : await response.text()}`);
    return response.json();
}

before(async () => {
    const health = await api('/health');
    assert.match(health.db_file, /^\/tmp\/timetrace-revision-notebook\.[^/]+\/test\.db$/);
    assert.equal(health.db_file, process.env.TIMETRACE_DB_FILE);
    assert.deepEqual((await api('/timers')).timers, []);
    browser = await chromium.launch({ executablePath: process.env.CHROME });
    task = await api('/api/tasks', { title: 'Notebook evidence task' });
    work = await api('/recorded-work', { task_id: task.id, start_time: `${day}T08:00:12Z`, end_time: `${day}T08:30:34Z`,
        notes: 'Exact notebook interval', tags: '#notebook' });
    legacy = await api('/sessions', { start_time: `${day}T09:00:00Z`, end_time: `${day}T09:15:00Z`,
        notes: 'Legacy notebook evidence', tags: '#legacy' });
    scale = await api('/rating-definitions', { name: 'Notebook energy', target_type: 'day', min_score: 1, max_score: 5 });
    await api('/revision/day-review', { date_str: day, rating: 3, notes: 'Saved notebook baseline' });
    await api('/revision/day-review', { date_str: otherDay, rating: 2, notes: 'Other saved day' });
});
after(async () => { await browser?.close(); });

async function setup(width, enableSessionReview = true) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'UTC' });
    await context.addInitScript(settings => localStorage.setItem('timetrace_user_settings', JSON.stringify(settings)), {
        appearance: 'light', lightTheme: 'refined', idleDetectionEnabled: false, enableSessionReview,
    });
    // Never allow this regression to contact providers, native integrations or any external origin.
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const writes = [], errors = [];
    page.on('request', request => {
        if (!['GET', 'HEAD'].includes(request.method())) writes.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() });
    });
    page.on('pageerror', error => errors.push(error.message));
    const response = await page.goto(`${origin}/revision-preview?date=${day}`);
    assert.equal(response.status(), 200, 'Build must finish before the browser regression starts');
    const editor = page.getByRole('article', { name: `Day review ${day}`, exact: true });
    await button(editor, 'Save day review').waitFor();
    await page.waitForFunction(() => !document.querySelector('.revision-day:not([hidden]) .revision-day-save')?.disabled);
    return { context, page, editor, writes, errors };
}

for (const width of [320, 390, 704, 705, 800, 1280]) test(`Day notebook and evidence at ${width}px`, async () => {
    const { context, page, editor, writes, errors } = await setup(width);
    try {
        const evidence = editor.getByRole('region', { name: 'Recorded activity', includeHidden: true });
        const toggle = button(editor, 'Show evidence');
        assert.equal(await toggle.isVisible(), width <= 704);
        assert.equal(await evidence.isVisible(), width > 704);
        assert.equal(await page.getByLabel('Review date').inputValue(), day);
        const notes = editor.getByRole('textbox', { name: 'Notes', exact: true });
        await notes.fill(`Unsaved notebook at ${width}`);
        await editor.getByLabel('Overall day rating').selectOption('5');
        await editor.getByRole('slider', { name: 'Notebook energy' }).focus();
        await page.keyboard.press('Home');
        for (let step = 0; step < 3; step++) await page.keyboard.press('ArrowRight');
        const owner = await notes.elementHandle();
        const evidenceOwner = await evidence.elementHandle();
        if (width <= 704) {
            const reflection = await editor.locator('.revision-retrospective').boundingBox();
            const disclosure = await toggle.boundingBox();
            assert(reflection.y + reflection.height <= disclosure.y, 'Daily reflection leads the evidence control');
            assert(disclosure.height >= 44, 'Evidence has a phone-sized keyboard/touch control');
            await toggle.focus();
            await page.keyboard.press('Enter');
            assert.equal(await button(editor, 'Hide evidence').getAttribute('aria-expanded'), 'true');
            assert.equal(await button(editor, 'Hide evidence').getAttribute('aria-controls'), await evidence.getAttribute('id'));
            assert.equal(await evidence.isVisible(), true);
        }
        await button(evidence, 'Tasks').click();
        await evidence.getByRole('button', { name: /Notebook evidence task/ }).first().click();
        assert.equal(await evidence.locator('.revision-session-row').count(), 1);
        const calendar = new URL(await editor.getByRole('link', { name: 'Open in Calendar' }).getAttribute('href'), origin);
        assert.equal(calendar.searchParams.get('date'), day);
        assert.equal(calendar.searchParams.get('task'), task.id);
        if (width <= 704) {
            await button(editor, 'Hide evidence').click();
            assert.equal(await evidence.isVisible(), false);
            await button(editor, 'Show evidence').click();
            assert(await evidenceOwner.evaluate(element => element.isConnected), 'Evidence stays mounted');
            assert.equal(await button(evidence, 'Tasks').getAttribute('aria-pressed'), 'true');
            assert.equal(await evidence.locator('.revision-session-row').count(), 1, 'Evidence filter is retained');
        }
        await evidence.locator('.revision-session-row').click();
        const dialog = page.getByRole('dialog', { name: 'Session review', exact: true });
        await dialog.getByText(`Selected interval: ${work.id}`, { exact: true }).waitFor();
        assert((await dialog.innerText()).includes('8:00:12'), 'Exact start seconds remain inspectable');
        assert((await dialog.innerText()).includes('8:30:34'), 'Exact end seconds remain inspectable');
        const agenda = new URL(await dialog.getByRole('link', { name: /Open this interval in Agenda/ }).getAttribute('href'), origin);
        assert.equal(agenda.searchParams.get('entry'), work.id);
        assert.equal(agenda.searchParams.get('date'), day);
        const taskDetails = new URL(await dialog.getByRole('link', { name: /Open exact Task details/ }).getAttribute('href'), origin);
        assert(taskDetails.href.includes(task.id));
        assert(taskDetails.searchParams.get('return').includes(work.id));
        await button(dialog, 'Close session review').click();
        await page.getByLabel('Review date').fill(otherDay);
        await page.getByRole('article', { name: `Day review ${otherDay}`, exact: true }).getByRole('textbox', { name: 'Notes', exact: true }).waitFor();
        await page.goBack();
        await notes.waitFor();
        assert.equal(await notes.inputValue(), `Unsaved notebook at ${width}`);
        assert(await owner.evaluate(element => element.isConnected), 'Date navigation retains the original form');
        assert.equal(await editor.getByLabel('Overall day rating').inputValue(), '5');
        assert.equal(await editor.getByLabel('Notebook energy').inputValue(), '4');
        assert.equal(await button(evidence, 'Tasks').getAttribute('aria-pressed'), 'true');
        await page.getByRole('link', { name: 'Task Inspector', exact: true }).click();
        await page.getByRole('link', { name: 'Day workspace', exact: true }).click();
        assert.equal(await notes.inputValue(), `Unsaved notebook at ${width}`);
        if (width <= 704) {
            await button(editor, 'Hide evidence').click();
            await page.setViewportSize({ width: 1280, height: 900 });
            assert.equal(await evidence.isVisible(), true, 'A closed phone disclosure cannot hide desktop evidence');
            assert.equal(await editor.locator('.revision-columns').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length), 2);
            await page.setViewportSize({ width, height: 900 });
            assert.equal(await evidence.isVisible(), false, 'Phone disclosure state survives resize');
        } else {
            assert.equal(await editor.locator('.revision-columns').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length), width > 900 ? 2 : 1);
        }
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow');
        assert.deepEqual(writes, [], 'Evidence, intervals, date and mode navigation never autosave');
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('Optional Session Review stays optional; session and day saves stay separate', async () => {
    const { context, page, editor, writes, errors } = await setup(390, false);
    try {
        assert.equal(await page.getByRole('link', { name: 'Sessions Review', exact: true }).count(), 0);
        await editor.getByRole('textbox', { name: 'Notes', exact: true }).fill('Day draft independent of interval');
        await button(editor, 'Show evidence').click();
        await editor.getByRole('button', { name: /Legacy notebook evidence/ }).click();
        const dialog = page.getByRole('dialog', { name: 'Session review', exact: true });
        await dialog.getByRole('textbox', { name: 'Session notes', exact: true }).fill('Explicitly saved session note');
        await button(dialog, 'Save session review').click();
        await dialog.getByRole('status').filter({ hasText: 'Saved submitted values.' }).waitFor();
        assert.equal((await api(`/sessions/${legacy.id}`)).notes, 'Explicitly saved session note');
        assert.equal((await api(`/revision/day-summary?date_str=${day}`)).day_review.notes, 'Saved notebook baseline');
        assert.deepEqual(writes.map(row => row.path), [`/sessions/${legacy.id}`]);
        await button(dialog, 'Close session review').click();
        assert.equal(await editor.getByRole('textbox', { name: 'Notes', exact: true }).inputValue(), 'Day draft independent of interval');
        await button(editor, 'Hide evidence').click();
        await editor.getByRole('slider', { name: 'Notebook energy' }).press('End');
        // Deliberate one-shot rating rejection: the day ACK must not be replayed on retry.
        let rejected = false;
        await page.route('**/rating-entries', async route => {
            if (route.request().method() !== 'POST' || rejected) return route.continue();
            rejected = true;
            await route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"Synthetic rating rejection"}' });
        });
        await button(editor, 'Save day review').click();
        await editor.getByRole('status').filter({ hasText: 'Ratings save incomplete.' }).waitFor();
        assert.equal((await api(`/revision/day-summary?date_str=${day}`)).day_review.notes, 'Day draft independent of interval');
        await button(editor, 'Show evidence').click();
        assert.equal(await editor.getByLabel('Notebook energy').inputValue(), '5');
        await button(editor, 'Hide evidence').click();
        await editor.getByRole('textbox', { name: 'Notes', exact: true }).focus();
        await page.keyboard.press('Control+Enter');
        await editor.getByRole('status').filter({ hasText: 'Saved submitted values.' }).waitFor();
        const saved = await api(`/revision/day-summary?date_str=${day}`);
        assert.equal(saved.custom_ratings.find(row => row.rating_definition_id === scale.id).score, 5);
        assert.deepEqual(writes.map(row => row.path), [`/sessions/${legacy.id}`, '/revision/day-review', '/rating-entries', '/rating-entries']);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});
