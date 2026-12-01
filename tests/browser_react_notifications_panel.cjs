// Built-UI layout regression: use a fresh isolated daemon on port 18411
// with /tmp/timetrace-notifications-panel.XXXXXX/test.db and idle/native alerts disabled.
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PW || 'playwright');
const origin = 'http://127.0.0.1:18411';
let browser;

before(async () => {
    const response = await fetch(`${origin}/health`);
    assert(response.ok);
    const health = await response.json();
    assert.match(health.db_file, /^\/tmp\/timetrace-notifications-panel\.[^/]+\/test\.db$/);
    assert.equal(health.db_file, process.env.TIMETRACE_DB_FILE);
    browser = await chromium.launch({ executablePath: process.env.CHROME });
});
after(async () => { await browser?.close(); });

async function open(width) {
    const context = await browser.newContext({ viewport: { width, height: 760 } });
    await context.addInitScript(() => localStorage.setItem('timetrace_user_settings', JSON.stringify({
        appearance: 'light', lightTheme: 'refined', idleDetectorEnabled: false,
    })));
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    return page;
}

for (const width of [320, 390, 1280]) test(`Notifications control and empty panel at ${width}px`, async () => {
    const page = await open(width);
    try {
        await page.goto(`${origin}/agenda-preview`);
        const launcher = page.getByRole('button', { name: 'Notifications', exact: true });
        await launcher.waitFor();
        const assistant = page.getByRole('button', { name: 'Assistant', exact: true });
        assert.equal((await launcher.boundingBox()).height, (await assistant.boundingBox()).height,
            'Header controls have the same height');
        assert.equal(await launcher.locator('svg[aria-hidden="true"]').count(), 1);
        await launcher.click();
        const panel = page.getByRole('dialog', { name: 'Notifications', exact: true });
        await panel.getByText("You're all caught up", { exact: true }).waitFor();
        assert(await panel.evaluate(el => el.matches(':modal')));
        assert.equal(await launcher.getAttribute('aria-expanded'), 'true');
        const box = await panel.boundingBox();
        if (width <= 704) assert(Math.abs(box.y + box.height - 760) <= 1, 'Phone uses a bottom sheet');
        else assert(box.width <= 480 && Math.abs(box.x + box.width / 2 - 640) <= 1, 'Laptop panel is compact and centered');
        const close = panel.getByRole('button', { name: 'Close Notifications', exact: true });
        const closeBox = await close.boundingBox();
        assert(closeBox.height >= 44 && closeBox.y < box.y + 48, 'Close is a touch target in the panel header');
        await close.click();
        await panel.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => document.activeElement?.classList.contains('notifications-launcher'));
        await launcher.click();
        await panel.waitFor();
        await page.keyboard.press('Escape');
        await panel.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => document.activeElement?.classList.contains('notifications-launcher'));
    } finally { await page.context().close(); }
});

test('Long phone notice list scrolls without moving the close button and acknowledges only the requested notice', async () => {
    const page = await open(390);
    const notices = Array.from({ length: 28 }, (_, index) => ({
        id: `fixture-${index}`, timer_id: `timer-${index}`, kind: 'two_hour', generation: 0,
        due_at: '2000-01-01T10:00:00Z', status: 'accepted', channel: null, acknowledged: false,
    }));
    const writes = [];
    await page.route('**/timer-notifications', route => route.fulfill({ json: { notices } }));
    await page.route('**/timer-notifications/*/ack', route => {
        const path = new URL(route.request().url()).pathname;
        const id = path.split('/').at(-2);
        const row = notices.find(item => item.id === id);
        writes.push(path);
        row.acknowledged = true;
        return route.fulfill({ json: row });
    });
    try {
        await page.goto(`${origin}/agenda-preview`);
        const launcher = page.locator('.notifications-launcher');
        await page.waitForFunction(() => document.querySelector('.notifications-count')?.textContent === '28');
        await launcher.click();
        const dialog = page.getByRole('dialog', { name: 'Notifications', exact: true });
        const close = dialog.getByRole('button', { name: 'Close Notifications', exact: true });
        const initial = await close.boundingBox();
        await dialog.locator('.notifications-body').evaluate(el => { el.scrollTop = el.scrollHeight; });
        assert((await dialog.locator('.notifications-body').evaluate(el => el.scrollTop)) > 0);
        assert.equal((await close.boundingBox()).y, initial.y, 'Header remains visible while notices scroll');
        await dialog.getByRole('button', { name: 'Dismiss notice', exact: true }).last().click();
        await page.waitForFunction(() => document.querySelector('.notifications-count')?.textContent === '27');
        assert.deepEqual(writes, ['/timer-notifications/fixture-27/ack']);
        assert.equal(await dialog.getByText("You're all caught up", { exact: true }).count(), 0);
    } finally { await page.context().close(); }
});
