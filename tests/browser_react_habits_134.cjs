/* Built public UI with entirely fake API data; no daemon, DB, native or provider calls.
 * npm run build --prefix frontend/agenda
 * PW=/absolute/path/to/playwright CHROME=/path/to/chrome node --test tests/browser_react_habits_134.cjs
 * The static-only server binds the reserved loopback port 18407 and rejects writes.
 */
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { createServer } = require('node:http');
const { readFile } = require('node:fs/promises');
const { resolve, extname, sep } = require('node:path');
const { chromium } = require(process.env.PW || 'playwright');

const origin = 'http://127.0.0.1:18407';
const root = resolve(__dirname, '../src/timetrace/interfaces/api/static');
const today = '2026-12-10';
const checkId = '01900000-0000-7000-8000-000000000001';
const amountId = '01900000-0000-7000-8000-000000000002';
const button = (parent, name) => parent.getByRole('button', { name, exact: true });
let server, browser;

before(async () => {
    server = createServer(async (request, response) => {
        if (request.method !== 'GET') { response.writeHead(405).end(); return; }
        const path = new URL(request.url, origin).pathname;
        const file = path === '/habits-preview' ? resolve(root, 'react-agenda/index.html')
            : path.startsWith('/static/') ? resolve(root, path.slice(8)) : '';
        if (!file.startsWith(root + sep)) { response.writeHead(404).end(); return; }
        try {
            const bytes = await readFile(file);
            const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png' }[extname(file)];
            response.writeHead(200, { 'Content-Type': type || 'application/octet-stream' }).end(bytes);
        } catch { response.writeHead(404).end(); }
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(18407, '127.0.0.1', resolve); });
    browser = await chromium.launch({ executablePath: process.env.CHROME });
});
after(async () => {
    await browser?.close();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
});

function fixtures() {
    const log = (id, day, status, value) => ({ id: `${id}/${day}`, habit_id: id, date_str: day, status, value });
    return [
        { id: checkId, name: 'Read a chapter', habit_type: 'boolean', target_value: 1, unit: '', frequency: 'Weekdays',
            color: '#10b981', reminder_time: '18:30', logs: {
                [today]: log(checkId, today, 'completed', 1),
                '2026-12-09': log(checkId, '2026-12-09', 'failed', 0),
                '2026-12-08': log(checkId, '2026-12-08', 'skipped', 0),
            } },
        { id: amountId, name: 'Drink water', habit_type: 'numeric', target_value: 8, unit: 'cups', frequency: 'Every day',
            color: '#2184ab', reminder_time: null, logs: {
                [today]: log(amountId, today, 'pending', 0),
                '2026-12-09': log(amountId, '2026-12-09', 'in_progress', 3),
                '2026-12-08': log(amountId, '2026-12-08', 'completed', 8),
            } },
        { id: '01900000-0000-7000-8000-000000000003', name: 'Stretch', habit_type: 'boolean', target_value: 1,
            unit: '', frequency: 'Weekends', color: '#10b981', reminder_time: '', logs: {} },
    ];
}

async function fixture(width, appearance = 'light') {
    const context = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'UTC',
        isMobile: width <= 600, hasTouch: width <= 600 });
    await context.addInitScript(settings => localStorage.setItem('timetrace_user_settings', JSON.stringify(settings)),
        { appearance, theme: 'midnight', lightTheme: 'refined', idleDetectionEnabled: false });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    await page.clock.install({ time: new Date(`${today}T12:00:00Z`) });
    const rows = fixtures(), writes = [], errors = [], unexpected = [];
    const controls = { failSave: false, failRead: false, hold: null };
    page.on('pageerror', error => errors.push(error.message));
    await context.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url());
        if (url.origin !== origin) { unexpected.push(url.href); await route.abort(); return; }
        if (url.pathname === '/habits-preview' || url.pathname.startsWith('/static/')) { await route.continue(); return; }
        const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (request.method() === 'GET') {
            if (url.pathname === '/habits') {
                if (controls.failRead) { controls.failRead = false; return json({}, 503); }
                // Match the list's bounded history; exact old-date receipts are visit-local.
                return json(rows.map(row => ({ ...row, logs: Object.fromEntries(Object.entries(row.logs)
                    .filter(([day]) => day >= '2025-12-10')) })));
            }
            if (url.pathname === `/habits/${amountId}/stats`) return json({
                history: Object.values(rows[1].logs).map(log => ({ date: log.date_str, value: log.value, status: log.status })),
                goal_history: [{ effective_from: '2026-12-01', target_value: 8 }],
            });
            if (url.pathname === '/timers') return json({ timers: [], revision: 1, observed_at: `${today}T12:00:00Z` });
            if (url.pathname === '/timer-notifications') return json({ notices: [] });
            if (url.pathname === '/google-calendar/status') return json({ connected: false, account: null, calendars: [],
                paused: true, roles: { plans: false, recorded_work: false }, window: { days_back: 0, days_ahead: 0 } });
        }
        const match = /^\/habits\/([^/]+)\/log$/.exec(url.pathname);
        if (request.method() === 'POST' && match) {
            const body = request.postDataJSON();
            writes.push({ id: match[1], body });
            if (controls.hold) await controls.hold;
            if (controls.failSave) { controls.failSave = false; return json({}, 503); }
            const habit = rows.find(row => row.id === match[1]);
            assert(habit, 'Wrong habit target');
            const { date_str: day, status, set_value: value } = body;
            if (status === 'erase') { delete habit.logs[day]; return json({ date_str: day, status: 'erased' }); }
            const row = { id: `${habit.id}/${day}`, habit_id: habit.id, date_str: day,
                status: status ?? (value === 0 ? 'pending' : value < habit.target_value ? 'in_progress' : 'completed'),
                value: value ?? Number(status === 'completed') };
            habit.logs[day] = row;
            return json(row);
        }
        unexpected.push(`${request.method()} ${url.pathname}`);
        return json({}, 503);
    });
    await page.goto(`${origin}/habits-preview`);
    const card = name => page.getByRole('article', { name, exact: true });
    await card('Read a chapter').waitFor();
    const sheet = name => page.getByRole('dialog', { name: `Log ${name}`, exact: true });
    async function open(name) {
        await card(name).getByRole('button', { name: /Log \/ correct/ }).click();
        await sheet(name).waitFor();
        assert(await sheet(name).locator('[aria-current="date"]').evaluate(node => node === document.activeElement), 'Selected date focused');
        return sheet(name);
    }
    return { page, card, sheet, open, rows, writes, controls, async close() {
        await context.close();
        assert.deepEqual(errors, [], 'No uncaught UI errors');
        assert.deepEqual(unexpected, [], 'No provider/native/unexpected API requests');
    } };
}

for (const width of [320, 390, 600]) for (const appearance of ['light', 'dark']) {
    test(`compact roster and focused sheet at ${width}px ${appearance}`, async () => {
        const f = await fixture(width, appearance);
        try {
            const { page, card } = f;
            assert.equal(await page.locator('.habit-roster-open').count(), 3);
            assert.equal(await page.getByRole('button', { name: 'Save', exact: true }).count(), 0);
            assert.match(await card('Drink water').innerText(), /Pending \(0 cups\)/);
            assert.match(await card('Stretch').innerText(), /No record/);
            const box = await card('Read a chapter').boundingBox();
            assert(box.height < 155, 'A roster row is not a full editor card');
            let dialog = await f.open('Read a chapter');
            assert.equal(await dialog.locator('.habit-preview-week button').count(), 7);
            assert.equal(await dialog.locator('time').getAttribute('datetime'), today);
            await button(dialog, 'Close').focus();
            await page.keyboard.press('Shift+Tab');
            const focusBoundary = await dialog.evaluate(node => ({ inside: node.contains(document.activeElement),
                active: document.activeElement?.tagName, modal: node.matches(':modal') }));
            // Native dialogs may tab to browser chrome (activeElement is BODY),
            // but must never focus an underlying page control.
            assert(focusBoundary.modal && (focusBoundary.inside || focusBoundary.active === 'BODY'));
            await dialog.locator('[aria-current="date"]').focus();
            await card('Read a chapter').locator('.habit-roster-open').evaluate(node => node.focus());
            assert(await dialog.locator('[aria-current="date"]').evaluate(node => node === document.activeElement), 'Background remains inert');
            for (const control of await dialog.locator('button').all()) {
                const bounds = await control.boundingBox();
                assert(bounds.height >= 44 && bounds.width >= 24, 'Visible phone controls have usable bounds');
            }
            await button(dialog, 'Failed').click();
            await button(dialog, 'Cancel').click();
            assert.equal(await page.getByRole('dialog').count(), 0);
            assert(await card('Read a chapter').locator('.habit-roster-open').evaluate(node => node === document.activeElement));
            dialog = await f.open('Read a chapter');
            assert.equal(await button(dialog, 'Done').getAttribute('aria-pressed'), 'true', 'Cancel discarded only the draft');
            await button(dialog, 'Skipped').click();
            await page.keyboard.press('Escape');
            assert.equal(await page.getByRole('dialog').count(), 0);
            assert(await card('Read a chapter').locator('.habit-roster-open').evaluate(node => node === document.activeElement));
            assert.equal(f.writes.length, 0, 'Open, stage, Cancel and Escape do not save');
            assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal page overflow');
        } finally { await f.close(); }
    });
}

test('phone windows and drafts remain independent across dates, habits, Close and Cancel', async () => {
    const f = await fixture(390);
    try {
        let dialog = await f.open('Drink water');
        await button(dialog, 'Previous week').click();
        await dialog.getByRole('spinbutton').fill('2');
        await button(dialog, 'Close').click();
        assert.match(await f.card('Drink water').innerText(), /2026-12-03.*Every day/);
        assert.match(await f.card('Drink water').innerText(), /Unsaved/);
        dialog = await f.open('Read a chapter');
        assert.equal(await dialog.locator('time').getAttribute('datetime'), today);
        await button(dialog, 'Failed').click();
        await button(dialog, 'Close').click();
        dialog = await f.open('Drink water');
        assert.equal(await dialog.getByRole('spinbutton').inputValue(), '2');
        await dialog.locator('.habit-preview-week button').nth(5).click();
        await dialog.getByRole('spinbutton').fill('5');
        await dialog.locator('.habit-preview-week button').nth(6).click();
        await button(dialog, 'Cancel').click();
        dialog = await f.open('Drink water');
        assert.equal(await dialog.getByRole('spinbutton').inputValue(), '', 'Selected date discarded');
        await dialog.locator('.habit-preview-week button').nth(5).click();
        assert.equal(await dialog.getByRole('spinbutton').inputValue(), '5', 'Other date retained');
        await button(dialog, 'Close').click();
        dialog = await f.open('Read a chapter');
        assert.equal(await button(dialog, 'Failed').getAttribute('aria-pressed'), 'true', 'Other habit retained');
        await button(dialog, 'Cancel').click();
        assert.equal(f.writes.length, 0);
    } finally { await f.close(); }
});

test('phone explicit numeric zero, clamp, rejection, pending and read-only refresh retry', async () => {
    const f = await fixture(390);
    try {
        const dialog = await f.open('Drink water');
        await button(dialog, 'Previous week').click();
        await dialog.getByRole('spinbutton').fill('-2');
        assert.equal(await dialog.getByRole('spinbutton').inputValue(), '0');
        assert.match(await dialog.innerText(), /clamped to zero/);
        assert.equal(f.writes.length, 0);
        f.controls.failSave = true;
        await dialog.getByRole('spinbutton').press('Control+Enter');
        await dialog.getByText('Save was not acknowledged.', { exact: false }).waitFor();
        assert.equal(await dialog.getByRole('spinbutton').inputValue(), '0');
        let release;
        f.controls.hold = new Promise(resolve => { release = resolve; });
        f.controls.failRead = true;
        await button(dialog, 'Save').click();
        await button(dialog, 'Saving…').waitFor();
        assert(await dialog.getByRole('spinbutton').getAttribute('readonly') !== null);
        // aria-disabled blocks pointer automation; dispatch explicitly to test the controller's duplicate-write guard.
        await button(dialog, 'Saving…').evaluate(node => node.click());
        await button(dialog, 'Close').click();
        const reopened = await f.open('Drink water');
        await button(reopened, 'Saving…').waitFor();
        release(); f.controls.hold = null;
        await reopened.getByText('Day saved.', { exact: true }).waitFor();
        assert.match(await reopened.locator('.habit-selected-result').innerText(), /Pending \(0 cups\)/);
        await button(reopened, 'Close').click();
        await button(f.page, 'Retry refresh').click();
        await f.page.getByText('Could not refresh habits.', { exact: false }).waitFor({ state: 'hidden' });
        assert.deepEqual(f.writes, Array(2).fill({ id: amountId, body: { date_str: '2026-12-03', set_value: 0 } }));
        assert.equal(f.rows[1].logs['2026-12-03'].value, 0, 'Zero is stored, not erased');
    } finally { await f.close(); }
});

test('phone older-date unknowns and receipts preserve the loaded history window', async () => {
    const f = await fixture(390);
    try {
        const dialog = await f.open('Read a chapter');
        for (let week = 0; week < 53; week++) await button(dialog, 'Previous week').click();
        const day = await dialog.locator('time').getAttribute('datetime');
        assert.equal(day, '2025-12-04');
        assert.match(await dialog.locator('.habit-selected-result').innerText(), /Unknown/);
        assert.match(await dialog.innerText(), /Outside loaded history/);
        await button(dialog, 'Done').click();
        await button(dialog, 'Save').click();
        await dialog.getByText('Day saved.', { exact: true }).waitFor();
        assert.deepEqual(f.writes, [{ id: checkId, body: { date_str: day, status: 'completed' } }]);
        await button(dialog, 'Close').click();
        const reopened = await f.open('Read a chapter');
        assert.equal(await reopened.locator('time').getAttribute('datetime'), day);
        assert.match(await reopened.locator('.habit-selected-result').innerText(), /Done/);
        await button(reopened, 'Close').click();
        await button(f.page, 'Progress').click();
        await f.page.getByText('Selected habits: 3 · Completed days: 2 · Compliance score: 33%', { exact: true }).waitFor();
        assert.equal(f.writes.length, 1, 'Old receipt does not expand the chart cohort');
    } finally { await f.close(); }
});

test('phone boolean saves, exact clear confirmation, edit cancellation and focus', async () => {
    const f = await fixture(390);
    try {
        const dialog = await f.open('Read a chapter');
        await dialog.locator('.habit-preview-week button').nth(5).click();
        for (const [label, status] of [['Skipped', 'skipped'], ['Failed', 'failed'], ['Done', 'completed']]) {
            await button(dialog, label).click();
            await button(dialog, 'Save').click();
            await dialog.getByText('Day saved.', { exact: true }).waitFor();
            assert.deepEqual(f.writes.at(-1), { id: checkId, body: { date_str: '2026-12-09', status } });
        }
        await button(dialog, 'Edit').click();
        const edit = f.page.getByRole('dialog', { name: 'Edit Habit', exact: true });
        assert.equal(await edit.getByLabel('Habit Name').inputValue(), 'Read a chapter');
        await edit.getByLabel('Habit Name').fill('Unsaved definition');
        await button(edit, 'Cancel').click();
        assert(await button(dialog, 'Edit').evaluate(node => node === document.activeElement));
        await button(dialog, 'Clear day').click();
        let confirm = f.page.getByRole('dialog', { name: 'Clear habit record', exact: true });
        assert.match(await confirm.innerText(), /Read a chapter on 2026-12-09/);
        assert(await button(confirm, 'Cancel').evaluate(node => node === document.activeElement));
        await button(confirm, 'Cancel').click();
        assert(await button(dialog, 'Clear day').evaluate(node => node === document.activeElement));
        assert.equal(f.writes.length, 3);
        await button(dialog, 'Clear day').click();
        confirm = f.page.getByRole('dialog', { name: 'Clear habit record', exact: true });
        await button(confirm, 'Clear record').click();
        await dialog.getByText('Day cleared.', { exact: true }).waitFor();
        assert.deepEqual(f.writes.at(-1), { id: checkId, body: { date_str: '2026-12-09', status: 'erase' } });
        assert(f.rows[0].logs[today] && f.rows[0].logs['2026-12-08'], 'Other history retained');
        assert.equal(f.writes.length, 4);
        assert(await button(dialog, 'Save').evaluate(node => node === document.activeElement), 'Cleared disabled trigger falls back to Save');
    } finally { await f.close(); }
});

for (const width of [390, 1440]) test(`progress metrics, goal zero, reminders and edit remain available at ${width}px`, async () => {
    const f = await fixture(width);
    try {
        await button(f.page, 'Progress').click();
        const inspector = f.page.getByRole('region', { name: 'Charts and Inspector' });
        assert.match(await inspector.innerText(), /Selected habits: 3 · Completed days: 2 · Compliance score: 33%/);
        const share = inspector.locator('section').filter({ has: f.page.getByRole('heading', { name: 'Overall Compliance Share' }) });
        assert.deepEqual(await share.locator('dd').allTextContents(), ['2', '1', '1']);
        await button(inspector, 'Deselect All').click();
        await button(inspector, 'Drink water').click();
        assert.match(await inspector.innerText(), /Selected habits: 1 · Completed days: 1 · Compliance score: 33%/);
        await inspector.getByText('Goal and log values', { exact: true }).click();
        await inspector.getByText('Target 8 · Logged 0', { exact: true }).waitFor();
        await button(f.page, 'Reminders').click();
        const reminder = f.page.getByRole('article', { name: 'Read a chapter reminder', exact: true });
        assert.match(await reminder.innerText(), /Weekdays · Time: 18:30/);
        await button(reminder, 'Edit').click();
        await button(f.page.getByRole('dialog', { name: 'Edit Habit', exact: true }), 'Cancel').click();
        await button(f.page, 'Log').click();
        assert.equal(f.writes.length, 0, 'Metrics and navigation are read-only');
    } finally { await f.close(); }
});

test('wide cards preserve inline editor, date window, explicit saves and breakpoint handoff', async () => {
    const f = await fixture(1440);
    try {
        assert.equal(await f.page.locator('.habit-roster-open').count(), 0);
        const check = f.card('Read a chapter'), amount = f.card('Drink water');
        assert.equal(await check.locator('.habit-preview-week button').count(), 7);
        await button(amount, 'Previous week').click();
        await amount.getByRole('spinbutton').fill('4');
        assert.equal(await check.locator('time').getAttribute('datetime'), today);
        assert.equal(f.writes.length, 0);
        await button(amount, 'Save').click();
        await amount.getByText('Day saved.', { exact: true }).waitFor();
        assert.deepEqual(f.writes, [{ id: amountId, body: { date_str: '2026-12-03', set_value: 4 } }]);
        await f.page.setViewportSize({ width: 390, height: 900 });
        const sheet = await f.open('Drink water');
        assert.equal(await sheet.locator('time').getAttribute('datetime'), '2026-12-03');
        await sheet.getByRole('spinbutton').fill('6');
        await f.page.setViewportSize({ width: 1440, height: 900 });
        await f.page.getByRole('dialog').waitFor({ state: 'hidden' });
        assert.equal(await amount.getByRole('spinbutton').inputValue(), '6');
        assert(await amount.locator('[aria-current="date"]').evaluate(node => node === document.activeElement), 'Focus follows the retained date to desktop');
        await button(amount, 'Cancel').click();
        assert.equal(await amount.getByRole('spinbutton').inputValue(), '4');
        assert.equal(f.writes.length, 1);
        assert(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    } finally { await f.close(); }
});
