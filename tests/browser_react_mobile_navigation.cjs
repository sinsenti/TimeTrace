// Built-UI checks on a fresh isolated daemon at port 18410. PW and CHROME
// may point to an external Playwright module and Chromium executable.
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PW || 'playwright');
const origin = 'http://127.0.0.1:18410';
let browser, task;

async function call(path, body) {
    const response = await fetch(origin + path, body && {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert(response.ok, `${path} failed: ${response.status}`);
    return response.json();
}

before(async () => {
    const health = await call('/health');
    assert.match(health.db_file, /^\/tmp\/timetrace-mobile-tabs\.[^/]+\/test\.db$/);
    assert.equal(health.db_file, process.env.TIMETRACE_DB_FILE);
    assert.deepEqual((await call('/timers')).timers, []);
    task = await call('/api/tasks', { title: 'Mobile navigation fixture' });
    await call('/timers', { task_id: task.id, operation_id: 'mobile-tabs-timer', pause_when_idle: false });
    browser = await chromium.launch({ executablePath: process.env.CHROME });
});
after(async () => { await browser?.close(); });

const mobileNav = page => page.getByRole('navigation', { name: 'TimeTrace mobile navigation', exact: true });
const deskNav = page => page.getByRole('navigation', { name: 'TimeTrace destinations', exact: true });
const moreButton = page => mobileNav(page).getByRole('button', { name: 'More', exact: true });
async function open(width) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, timezoneId: 'UTC' });
    await context.addInitScript(() => localStorage.setItem('timetrace_user_settings', JSON.stringify({ idleDetectorEnabled: false })));
    return context.newPage();
}

for (const width of [320, 390]) test(`Agenda dock and navigation fit and do not overlap at ${width}px`, async () => {
    const page = await open(width);
    try {
        await page.goto(`${origin}/agenda-preview?date=2000-11-15`);
        const nav = mobileNav(page);
        await nav.waitFor();
        const dock = page.getByRole('group', { name: 'Selected timer', exact: true });
        await dock.waitFor();
        assert.equal(await deskNav(page).count(), 0, 'Mobile should not show the header links twice');
        assert.equal(await nav.locator('[aria-current="page"]').innerText(), 'Agenda');
        const a = await nav.boundingBox(), b = await dock.boundingBox();
        assert(a.x >= 0 && a.x + a.width <= width && b.x >= 0 && b.x + b.width <= width);
        assert(a.y + a.height <= 844 && b.y + b.height <= a.y, 'Dock sits above the bottom navigation');
        const heights = await nav.locator('a,button').evaluateAll(elements => elements.map(el => el.getBoundingClientRect().height));
        assert(heights.every(height => height >= 44));
        assert(await page.evaluate(() => getComputedStyle(document.body).paddingBottom !== '0px'));
        await nav.getByRole('link', { name: 'Calendar', exact: true }).click();
        await page.waitForURL(/\/calendar-preview\?/);
        const calendar = new URL(page.url());
        assert.equal(calendar.searchParams.get('date'), '2000-11-15');
        assert.equal(calendar.searchParams.get('view'), 'timeGridDay');
        // Calendar retains its existing narrow list/grid toggle and the time grid is still available.
        await page.getByRole('button', { name: 'Show calendar grid', exact: true }).click();
        await page.locator('.fc').waitFor({ state: 'attached' });
        assert.equal(await mobileNav(page).locator('[aria-current="page"]').innerText(), 'Calendar');
    } finally { await page.context().close(); }
});

test('More uses a modal sheet and restores focus on Escape and a wider viewport', async () => {
    const page = await open(390);
    try {
        await page.goto(`${origin}/tasks-preview`);
        await moreButton(page).click();
        const sheet = page.getByRole('dialog', { name: 'More pages' });
        await sheet.waitFor();
        assert(await sheet.evaluate(el => el.matches(':modal')));
        const links = await sheet.getByRole('link').allTextContents();
        assert.deepEqual(links, ['Statistics', 'Habits', 'Revision', 'Focus & goals', 'Weekly review', 'Preferences']);
        await page.keyboard.press('Escape');
        await sheet.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => document.activeElement?.textContent === 'More');
        await moreButton(page).click();
        await sheet.waitFor();
        await page.setViewportSize({ width: 1280, height: 840 });
        await sheet.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => document.activeElement?.closest('.preview-desktop-nav'));
        assert.equal(await mobileNav(page).count(), 0);
        assert.equal(await deskNav(page).locator('[aria-current="page"]').innerText(), 'Tasks');
        assert.equal(await page.evaluate(() => getComputedStyle(document.body).paddingBottom), '0px');
    } finally { await page.context().close(); }
});

test('All React destinations share one phone bar and highlight the correct section', async () => {
    const page = await open(390);
    try {
        const paths = ['agenda', 'calendar', 'tasks', 'stats', 'habits', 'revision', 'timer-settings', 'weekly-review', 'settings'];
        for (const [path, active] of [...paths.map((path, i) => [`/${path}-preview`, ['Agenda', 'Calendar', 'Tasks'][i] ?? 'More']),
            [`/task-detail-preview?task=${task.id}`, 'Tasks']]) {
            await page.goto(origin + path);
            const nav = mobileNav(page);
            await nav.waitFor();
            assert.equal(await nav.count(), 1, path);
            assert.equal(await nav.locator('[aria-current]').innerText(), active, path);
            assert(await page.getByRole('button', { name: 'Assistant', exact: true }).isVisible(), path);
            assert(await page.getByRole('button', { name: 'Notifications', exact: true }).isVisible(), path);
        }
        await moreButton(page).click();
        await page.getByRole('dialog', { name: 'More pages' }).getByRole('link', { name: 'Habits', exact: true }).click();
        await page.waitForURL(/\/habits-preview/);
        await moreButton(page).click();
        assert.equal(await page.getByRole('dialog', { name: 'More pages' }).locator('[aria-current="page"]').innerText(), 'Habits');
    } finally { await page.context().close(); }
});

test('A bottom tab does not bypass an existing unsaved Preferences guard', async () => {
    const page = await open(390);
    try {
        await page.goto(`${origin}/settings-preview?category=browser`);
        const field = page.locator('select[name="calendarDensity"]');
        await field.waitFor();
        const before = await field.inputValue(), next = before === '56' ? '72' : '56';
        await field.selectOption(next);
        const agenda = mobileNav(page).getByRole('link', { name: 'Agenda', exact: true });
        await agenda.click();
        const dialog = page.getByRole('dialog', { name: 'Leave editor?', exact: true });
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await page.waitForFunction(() => document.activeElement?.closest('.mobile-tab-bar'));
        assert.equal(new URL(page.url()).pathname, '/settings-preview');
        assert.equal(await field.inputValue(), next);
    } finally { await page.context().close(); }
});
