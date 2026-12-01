// Built-UI regression: npm --prefix frontend/agenda run build; isolated daemon on 18433.
// Set TIMETRACE_DB_FILE=/tmp/timetrace-revision-header.XXXXXX/test.db before daemon imports;
// disable idle/native notifications. PW / CHROME optionally select external Playwright / Chromium.
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PW || 'playwright');
const origin = 'http://127.0.0.1:18433';
const day = '2000-10-29', otherDay = '2000-10-28';
let browser, task, session;
const labels = ['Day workspace', 'Sessions Review', 'Task Inspector', 'Custom Ratings'];
const button = (root, name) => root.getByRole('button', { name, exact: true });

async function api(path, body) {
    const response = await fetch(origin + path, body === undefined ? {} : {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    assert(response.ok, `${path}: ${response.status}`);
    return response.json();
}

before(async () => {
    const health = await api('/health');
    assert.match(health.db_file, /^\/tmp\/timetrace-revision-header\.[^/]+\/test\.db$/);
    assert.equal(health.db_file, process.env.TIMETRACE_DB_FILE);
    assert.deepEqual((await api('/timers')).timers, []);
    browser = await chromium.launch({ executablePath: process.env.CHROME });
    task = await api('/api/tasks', { title: 'Header retained task' });
    session = await api('/sessions', { task_id: task.id, start_time: `${day}T08:00:00Z`, end_time: `${day}T08:15:00Z`,
        notes: 'Header interval', tags: '#header' });
    await api('/rating-definitions', { name: 'Header energy', target_type: 'day', min_score: 1, max_score: 5 });
    for (const date of [day, otherDay]) await api('/revision/day-review', { date_str: date, rating: 3, notes: `Saved ${date}` });
});
after(async () => { await browser?.close(); });

async function setup(width, { dark = false, enableSessionReview = true, query = '' } = {}) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'UTC' });
    await context.addInitScript(settings => localStorage.setItem('timetrace_user_settings', JSON.stringify(settings)), {
        appearance: dark ? 'dark' : 'light', theme: 'midnight', lightTheme: 'refined', idleDetectionEnabled: false, enableSessionReview,
    });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const writes = [], errors = [];
    page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) writes.push(new URL(request.url()).pathname); });
    page.on('pageerror', error => errors.push(error.message));
    assert.equal((await page.goto(`${origin}/revision-preview?date=${day}${query}`)).status(), 200);
    const nav = page.getByRole('navigation', { name: 'Revision views', exact: true });
    const picker = nav.getByRole('combobox', { name: 'Section', exact: true });
    await nav.waitFor();
    return { context, page, nav, picker, writes, errors };
}

for (const width of [320, 390, 704, 705, 1280]) for (const dark of [false, true]) {
    test(`Revision header ${width}px ${dark ? 'Midnight' : 'Refined'}`, async () => {
        const { context, page, nav, picker, writes, errors } = await setup(width, { dark });
        try {
            await button(page, 'Save day review').waitFor();
            const phone = width <= 704;
            assert.equal(await picker.isVisible(), phone);
            assert.equal(await nav.getByRole('link').count(), phone ? 0 : 4);
            const heading = page.getByRole('heading', { name: 'Revision', exact: true });
            const titleSize = await heading.evaluate(element => parseFloat(getComputedStyle(element).fontSize));
            assert.equal(titleSize, phone ? 28 : 18, 'Only the phone heading is enlarged');
            const toolbarHeading = page.locator('.revision-toolbar > h2');
            assert.equal(await toolbarHeading.evaluate(element => getComputedStyle(element).position), phone ? 'absolute' : 'static');
            if (phone) {
                assert.deepEqual(await picker.locator('option').allTextContents(), labels);
                assert.equal(await picker.inputValue(), 'day');
                const box = await picker.boundingBox();
                assert(box.height >= 44 && box.x >= 0 && box.x + box.width <= width);
                const navBox = await nav.boundingBox();
                assert(navBox.height <= 52, 'One compact row, not a wrapped tab box');
                assert.equal(await nav.evaluate(element => getComputedStyle(element).borderTopWidth), '0px');
                const titleBox = await heading.boundingBox();
                assert(titleBox.y + titleBox.height <= navBox.y, 'Revision heading leads the section control');
            } else {
                assert.equal(await nav.evaluate(element => getComputedStyle(element).display), 'flex');
                assert.equal(await nav.evaluate(element => getComputedStyle(element).borderTopWidth), '1px');
                assert.equal(await nav.getByRole('link', { name: 'Day workspace', exact: true }).getAttribute('aria-current'), 'page');
            }
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal overflow');
            assert.deepEqual(writes, []);
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    });
}

test('Section picker retains drafts, filters, exact task/date routes and Back/Forward without saving', async () => {
    const { context, page, nav, picker, writes, errors } = await setup(390, { query: `&task=${task.id}` });
    try {
        const editor = page.getByRole('article', { name: `Day review ${day}`, exact: true });
        const notes = editor.getByRole('textbox', { name: 'Notes', exact: true });
        await notes.fill('Unsaved header day');
        const owner = await notes.elementHandle();
        await editor.getByLabel('Overall day rating').selectOption('5');
        await editor.getByRole('slider', { name: 'Header energy' }).press('End');
        await button(editor, 'Show evidence').click();
        const evidence = editor.getByRole('region', { name: 'Recorded activity' });
        await button(evidence, 'Tasks').click();
        await evidence.getByRole('button', { name: /Header retained task/ }).first().click();
        await picker.selectOption('tasks');
        await page.waitForURL(url => url.searchParams.get('tab') === 'tasks');
        assert.equal(new URL(page.url()).searchParams.get('task'), task.id);
        assert.equal(new URL(page.url()).searchParams.get('date'), day);
        const taskDraft = page.getByRole('textbox', { name: 'What went well', exact: true });
        await taskDraft.fill('Unsaved header task');
        const taskOwner = await taskDraft.elementHandle();
        await picker.selectOption('sessions');
        await page.getByRole('heading', { name: 'Sessions Review', exact: true }).waitFor();
        await page.getByRole('searchbox', { name: 'Search sessions', exact: true }).fill('Header interval');
        await button(page, 'Missed review').click();
        await picker.focus();
        await page.keyboard.press('End');
        await page.keyboard.press('Enter');
        await page.waitForURL(url => url.searchParams.get('tab') === 'ratings');
        assert.equal(await picker.evaluate(element => element === document.activeElement), true, 'Keyboard selection retains picker focus');
        await page.goBack();
        assert.equal(await picker.inputValue(), 'sessions');
        assert.equal(await page.getByRole('searchbox', { name: 'Search sessions', exact: true }).inputValue(), 'Header interval');
        assert.equal(await button(page, 'Missed review').getAttribute('aria-pressed'), 'true');
        await page.goForward();
        assert.equal(await picker.inputValue(), 'ratings');
        await picker.selectOption('tasks');
        assert.equal(await taskDraft.inputValue(), 'Unsaved header task');
        assert(await taskOwner.evaluate(element => element.isConnected));
        await picker.selectOption('day');
        await notes.waitFor();
        assert.equal(await notes.inputValue(), 'Unsaved header day');
        assert(await owner.evaluate(element => element.isConnected));
        assert.equal(await editor.getByLabel('Overall day rating').inputValue(), '5');
        assert.equal(await editor.getByLabel('Header energy').inputValue(), '5');
        assert.equal(await button(evidence, 'Tasks').getAttribute('aria-pressed'), 'true');
        assert.equal(await button(evidence, 'Clear filter').isVisible(), true);
        const interval = evidence.getByRole('button', { name: /Header interval/ });
        await interval.click();
        await button(page.getByRole('dialog', { name: 'Session review', exact: true }), 'Close session review').click();
        await page.waitForFunction(() => document.activeElement?.matches('.revision-day-evidence .revision-session-row'));
        assert.equal(await interval.evaluate(element => element === document.activeElement), true, 'Close returns to the original evidence row');
        await page.getByLabel('Review date').fill(otherDay);
        await page.getByRole('article', { name: `Day review ${otherDay}`, exact: true }).getByRole('textbox', { name: 'Notes', exact: true }).waitFor();
        await page.goBack();
        assert.equal(await notes.inputValue(), 'Unsaved header day');
        await picker.focus();
        await page.setViewportSize({ width: 1280, height: 900 });
        const activeLink = nav.getByRole('link', { name: 'Day workspace', exact: true });
        await page.waitForFunction(() => document.activeElement?.matches('.revision-tabs a[aria-current]'));
        assert.equal(await activeLink.evaluate(element => element === document.activeElement), true);
        await page.setViewportSize({ width: 390, height: 900 });
        await page.waitForFunction(() => document.activeElement?.matches('.revision-section-picker select'));
        assert.equal(await notes.inputValue(), 'Unsaved header day');
        // Hidden owners must still install the same beforeunload departure guard.
        await picker.selectOption('ratings');
        const dialogSeen = page.waitForEvent('dialog');
        const departure = page.goto(origin + '/settings').catch(() => null);
        const dialog = await dialogSeen;
        assert.equal(dialog.type(), 'beforeunload');
        await dialog.dismiss();
        await departure;
        assert.equal(new URL(page.url()).pathname, '/revision-preview');
        await picker.selectOption('day');
        assert.equal(await notes.inputValue(), 'Unsaved header day');
        assert.deepEqual(writes, [], 'Section/date/resize navigation and canceled departure never autosave');
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('Optional Sessions, overview/hash aliases and modal close/resize keep their existing semantics', async () => {
    const { context, page, nav, picker, writes, errors } = await setup(390, { enableSessionReview: false,
        query: `&tab=overview&session=${session.id}&task=${task.id}` });
    try {
        assert.deepEqual(await picker.locator('option').allTextContents(), labels.filter(label => label !== 'Sessions Review'));
        assert.equal(await picker.inputValue(), 'day');
        const dialog = page.getByRole('dialog', { name: 'Session review', exact: true });
        const close = button(dialog, 'Close session review');
        await close.focus();
        await page.setViewportSize({ width: 1280, height: 900 });
        assert.equal(await close.evaluate(element => element === document.activeElement), true, 'Resize cannot steal modal focus');
        await page.setViewportSize({ width: 390, height: 900 });
        await close.click();
        await page.waitForFunction(() => document.activeElement?.matches('.revision-tabs'));
        assert.equal(new URL(page.url()).searchParams.get('session'), null);
        assert.equal(new URL(page.url()).searchParams.get('task'), task.id);
        assert.equal(await button(page, 'Hide history').isVisible(), true, 'Overview still opens history');
        await page.evaluate(() => { location.hash = 'tasks'; });
        await page.waitForFunction(() => document.querySelector('.revision-section-picker select')?.value === 'tasks');
        await picker.selectOption('day');
        assert.equal(new URL(page.url()).hash, '');
        assert.equal(new URL(page.url()).searchParams.get('tab'), 'day');
        await page.evaluate(() => { location.hash = 'sessions'; });
        await page.waitForFunction(() => location.hash === '#sessions');
        assert.equal(await picker.inputValue(), 'day', 'Disabled Sessions context retains the Day fallback');
        assert.equal(await nav.getByRole('link', { name: 'Sessions Review', includeHidden: true }).count(), 0);
        assert.deepEqual(writes, []);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});
