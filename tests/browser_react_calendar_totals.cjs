// Built-UI regression: run against an isolated loopback daemon on port 18412.
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PW || 'playwright');
const origin = 'http://127.0.0.1:18412';
let browser;

before(async () => {
    const response = await fetch(`${origin}/health`);
    assert(response.ok);
    const health = await response.json();
    assert.match(health.db_file, /^\/tmp\/timetrace-calendar-totals\.[^/]+\/test\.db$/);
    assert.equal(health.db_file, process.env.TIMETRACE_DB_FILE);
    browser = await chromium.launch({ executablePath: process.env.CHROME });
});
after(async () => { await browser?.close(); });

async function open(width) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    page.setDefaultTimeout(7500);
    await page.addInitScript(() => localStorage.setItem('timetrace_user_settings', JSON.stringify({
        totalsVisible: true, hideRightSidebar: 'auto', lastHideRightSidebar: false, idleDetectorEnabled: false,
    })));
    await page.route(url => url.pathname === '/sessions', route => route.fulfill({ json: [{
        id: 'fixture', task_id: null, start_time: '2026-02-13T10:00:00Z', end_time: '2026-02-13T11:30:00Z',
        duration_seconds: 5400, tags: '#Reading', notes: '',
    }] }));
    await page.goto(`${origin}/calendar-preview?date=2026-02-13&view=timeGridDay`);
    return page;
}

test('Desktop totals card keeps the grid, filters and resize behavior with an optional accounting note', async () => {
    const page = await open(1440);
    try {
        const totals = page.locator('#calendar-totals');
        const summary = totals.locator(':scope > summary');
        assert.match(await summary.innerText(), /Day total\s+1\.5h/);
        assert(await totals.getByText('Includes more than recorded work.', { exact: false }).isVisible());
        const method = totals.locator('.calendar-totals-method');
        assert(!(await method.locator('p').isVisible()));
        await method.getByText('How totals are counted').press('Enter');
        assert.match(await method.locator('p').innerText(), /uncertain legacy rows and projected occurrences/);
        assert(await totals.evaluate(el => el.open));
        await method.locator('summary').press('Enter');
        assert(!(await method.locator('p').isVisible()));
        const filter = totals.getByRole('button', { name: /Reading.*1\.5h.*100\.0/ });
        await filter.click();
        assert.equal(new URL(page.url()).searchParams.get('tag'), '#Reading');
        assert.equal(await filter.getAttribute('aria-pressed'), 'true');
        assert.match(await summary.innerText(), /1\.5h/);
        await filter.click();
        assert.equal(new URL(page.url()).searchParams.has('tag'), false);
        const grid = await page.locator('.calendar-grid').boundingBox();
        assert(grid && (await totals.boundingBox()).x > grid.x);
        const divider = page.getByRole('separator', { name: 'Resize totals' });
        await divider.press('Home');
        assert(await totals.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
        await summary.press('Enter');
        await totals.locator(':scope[open]').waitFor({ state: 'hidden' });
        await page.waitForFunction(() => JSON.parse(localStorage.getItem('timetrace_user_settings')).totalsVisible === false);
    } finally { await page.context().close(); }
});

test('Narrow laptop gets the redesigned card above the grid without adding a side rail', async () => {
    const page = await open(1024);
    try {
        const totals = page.locator('#calendar-totals');
        await totals.getByText('How totals are counted').waitFor();
        assert(!(await totals.locator('.calendar-totals-full-note').isVisible()));
        assert(!(await page.locator('.calendar-totals-resize').isVisible()));
        const grid = await page.locator('.calendar-grid').boundingBox();
        assert(grid && (await totals.boundingBox()).y < grid.y);
    } finally { await page.context().close(); }
});

test('Phone totals keeps the existing disclosure and full inline accounting note', async () => {
    const page = await open(390);
    try {
        const totals = page.locator('#calendar-totals');
        await totals.locator('.calendar-totals-full-note').waitFor();
        assert.match(await totals.locator(':scope > summary').innerText(), /Day total: 1\.5h/);
        assert(!(await totals.getByText('How totals are counted').isVisible()));
    } finally { await page.context().close(); }
});
