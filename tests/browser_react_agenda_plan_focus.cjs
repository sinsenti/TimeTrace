/* Native Chromium keyboard probe against the built preview and a disposable daemon; see docs/react-agenda-preview.md. */
const assert = require('node:assert/strict');
const { isAbsolute } = require('node:path');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PW || 'playwright');

const origin = 'http://127.0.0.1:18215';
const day = '2000-11-15';
const db = process.env.TIMETRACE_DB_FILE;
const button = (root, name) => root.getByRole('button', { name, exact: true });
let browser, planId;

before(async () => {
    assert(isAbsolute(db || '') && /\/react-design-review\/issue-93-18215\.[^/]+\/daemon\/scratch\.db$/.test(db),
        'Set TIMETRACE_DB_FILE to the absolute disposable #93 path');
    const health = await fetch(`${origin}/health`).then(r => r.json());
    assert.equal(health.db_file, db, 'Wrong scratch daemon');
    browser = await chromium.launch({ executablePath: process.env.CHROME });
    const plan = await fetch(`${origin}/scheduled-sessions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ start_time: `${day}T13:00:00Z`, end_time: `${day}T14:00:00Z`, notes: 'Synthetic focus fixture' }),
    });
    assert.equal(plan.status, 201);
    planId = (await plan.json()).id;
});
after(async () => { await browser?.close(); });

async function withPage(width, run, entry = '') {
    const context = await browser.newContext({ viewport: { width, height: 844 }, timezoneId: 'Europe/Warsaw',
        ...(width < 500 && { isMobile: true, hasTouch: true, deviceScaleFactor: 3 }) });
    try {
        await context.route('**/*', route => new URL(route.request().url()).origin === origin
            ? route.continue() : route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(7500);
        await page.goto(`${origin}/agenda-preview?date=${day}${entry}`);
        await run(page);
    } finally { await context.close(); }
}

async function expectFocus(page, expected, step) {
    const actual = await page.evaluate(() => {
        const element = document.activeElement;
        return `${element.tagName}: ${element.getAttribute('aria-label') || element.textContent.trim().slice(0, 50)}`;
    });
    const focus = await expected.evaluate(element => ({ active: element === document.activeElement,
        visible: element.matches(':focus-visible'), outline: getComputedStyle(element).outlineStyle }));
    assert.equal(focus.active, true, `${step}: expected ${expected}, got ${actual}`);
    assert.equal(focus.visible, true, `${step}: no focus-visible on ${actual}`);
    assert.equal(focus.outline, 'solid', `${step}: no solid outline on ${actual}`);
}

async function openCreate(page) {
    const launcher = button(page, 'Plan session');
    if (page.viewportSize().width > 704) {
        await button(page, 'Next day').focus();
        await page.keyboard.press('Tab');
        await expectFocus(page, launcher, 'Tab to opener');
    } else await launcher.focus();
    const target = await launcher.elementHandle();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Plan session' });
    await dialog.waitFor();
    const heading = dialog.getByRole('heading', { name: 'Plan session' });
    await expectFocus(page, heading, 'initial focus');
    return { dialog, heading, target };
}

async function closeAndRestore(page, dialog, target) {
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.waitForFunction(opener => opener === document.activeElement, target);
    assert(await target.evaluate(opener => opener.matches(':focus-visible')), 'Restored opener lost keyboard focus-visible');
}

for (const width of [1440, 390, 320]) {
    test(`${width}: Tab after the final action wraps to native Start input`, () => withPage(width, async page => {
        const { dialog, heading, target } = await openCreate(page);
        const start = dialog.getByLabel('Start', { exact: true });
        await page.keyboard.press('Tab');
        await expectFocus(page, start, 'native Tab from heading');
        await page.keyboard.press('Shift+Tab');
        await expectFocus(page, heading, 'native Shift+Tab from first input segment');
        await button(dialog, 'Cancel').focus();
        await page.keyboard.press('Tab');
        await expectFocus(page, start, 'Tab from Cancel');
        await closeAndRestore(page, dialog, target);
    }));

    test(`${width}: Shift+Tab from the initial heading wraps to Cancel; Escape protects the draft`,
        () => withPage(width, async page => {
            const { dialog, target } = await openCreate(page);
            await page.keyboard.press('Shift+Tab');
            await expectFocus(page, button(dialog, 'Cancel'), 'Shift+Tab from heading');
            const start = dialog.getByLabel('Start', { exact: true });
            await page.keyboard.press('Tab');
            await expectFocus(page, start, 'Tab back to Start');
            const originalStart = await start.inputValue();
            await page.keyboard.press('ArrowUp');
            assert.notEqual(await start.inputValue(), originalStart, 'Start must still accept native date/time keys');
            await start.fill(`${day}T08:31`);
            const notes = dialog.getByLabel('Plan notes');
            await notes.fill('Synthetic draft');
            await page.keyboard.press('Escape');
            await expectFocus(page, button(dialog, 'Keep editing'), 'dirty Escape');
            await page.keyboard.press('Enter');
            assert.equal(await notes.inputValue(), 'Synthetic draft');
            assert.match(await start.inputValue(), /T08:31/);
            await page.keyboard.press('Escape');
            await page.keyboard.press('Tab');
            await expectFocus(page, button(dialog, 'Discard changes'), 'Tab in discard confirmation');
            await page.keyboard.press('Enter');
            await dialog.waitFor({ state: 'hidden' });
            await page.waitForFunction(opener => opener === document.activeElement, target);
        }));

    test(`${width}: Retry tasks keeps visible focus without stealing it after the read`,
        () => withPage(width, async page => {
            let capture;
            const holdSearch = () => new Promise(resolve => { capture = resolve; });
            const unavailable = route => route.fulfill({ status: 503, json: { detail: 'Synthetic search outage' } });
            await page.route(`${origin}/api/tasks/launcher?**`, route => {
                if (!capture) return unavailable(route);
                const release = capture;
                capture = undefined;
                release(route);
            });
            const { dialog, target } = await openCreate(page);
            const notes = dialog.getByLabel('Plan notes');
            await notes.fill('Synthetic draft while retrying');
            await button(dialog, 'Choose a task').click();
            const popup = width <= 704;
            const picker = popup ? page.getByRole('dialog', { name: 'Choose a task', exact: true }) : dialog;
            const search = picker.getByRole('searchbox', { name: 'Find a task' });
            const retry = button(picker, 'Retry tasks');
            const next = popup ? button(picker, 'Cancel task selection') : dialog.getByLabel('Tags');
            await search.fill('focus regression: no matching synthetic task');
            await retry.waitFor();

            async function retryWithKeyboard() {
                await page.keyboard.press('Tab');
                await expectFocus(page, retry, 'native Tab to failed search Retry');
                const held = holdSearch();
                await page.keyboard.press('Enter');
                await picker.getByText('Loading tasks…', { exact: true }).waitFor();
                await expectFocus(page, search, 'native Enter while retry remains pending');
                return held;
            }

            await unavailable(await retryWithKeyboard());
            await retry.waitFor();
            await expectFocus(page, search, 'repeat search error');

            async function succeed(route) {
                const response = await route.fetch();
                assert.equal(response.status(), 200, 'Retry must reach the real search API');
                await route.fulfill({ response });
                await picker.getByText('No matching tasks.', { exact: true }).waitFor();
            }
            await succeed(await retryWithKeyboard());
            await expectFocus(page, search, 'successful retry');

            const query = 'another missing synthetic task';
            await search.fill(query);
            await retry.waitFor();
            const held = await retryWithKeyboard();
            await page.keyboard.press('Tab');
            await expectFocus(page, next, 'user moves away while search is pending');
            await succeed(held);
            await expectFocus(page, next, 'late search result leaves deliberate focus alone');
            assert.equal(await search.inputValue(), query);
            if (popup) {
                await page.keyboard.press('Escape');
                await picker.waitFor({ state: 'hidden' });
                await expectFocus(page, button(dialog, 'Choose a task'), 'closing picker restores focus');
            }
            assert.equal(await notes.inputValue(), 'Synthetic draft while retrying');
            await page.keyboard.press('Escape');
            await expectFocus(page, button(dialog, 'Keep editing'), 'Escape still protects the draft');
            await page.keyboard.press('Tab');
            await page.keyboard.press('Enter');
            await dialog.waitFor({ state: 'hidden' });
            await page.waitForFunction(opener => opener === document.activeElement, target);
        }));

    test(`${width}: focus remains in pending Plan with no enabled controls, then cycles in recovery`,
        () => withPage(width, async page => {
            let intercepted = 0, capture;
            await page.route(`${origin}/scheduled-sessions`, route => {
                if (route.request().method() !== 'POST') return route.continue();
                intercepted++;
                capture = route;
            });
            const { dialog, heading, target } = await openCreate(page);
            const submit = button(dialog, 'Add to schedule');
            await submit.focus();
            await page.keyboard.press('Enter');
            await dialog.getByText('Saving schedule…', { exact: true }).waitFor();
            assert(await submit.isDisabled() && await button(dialog, 'Cancel').isDisabled());
            await expectFocus(page, heading, 'focus after controls become disabled');
            for (const key of ['Tab', 'Shift+Tab', 'Escape']) {
                await page.keyboard.press(key);
                await expectFocus(page, heading, `${key} while pending`);
            }
            assert(capture, 'The browser must be holding the one original POST');
            const committed = await capture.fetch();
            assert.equal(committed.status(), 201);
            await capture.abort(); // Lose only the response to a real, committed creation.
            await dialog.getByText(/Save not confirmed/).waitFor();
            const close = button(dialog, 'Close');
            await page.keyboard.press('Shift+Tab');
            await expectFocus(page, close, 'reverse wrap in recovery');
            await page.keyboard.press('Tab');
            await expectFocus(page, button(dialog, 'Check scheduled day (read only)'), 'forward wrap in recovery');
            await page.keyboard.press('Enter');
            await button(dialog, 'Close and allow a new plan, not a retry').waitFor();
            assert.equal(intercepted, 1, 'Recovery must not repeat the POST');
            await closeAndRestore(page, dialog, target);
        }));
}

for (const [opener, title, first] of [
    ['Edit current schedule', 'Edit current schedule', 'Start'],
    ['Extend current schedule', 'Extend current schedule', 'Proposed current scheduled end'],
    ['Remove, delete or fit schedule', 'Review scheduled session actions', 'Exact manifest and dependencies (UTC)'],
]) {
    test(`${title}: the shared Plan dialog wraps and restores its own opener`, () => withPage(1440, async page => {
        const launcher = button(page, opener);
        await launcher.focus();
        const target = await launcher.elementHandle();
        await page.keyboard.press('Enter');
        const dialog = page.getByRole('dialog', { name: title });
        const start = first.startsWith('Exact manifest') ? dialog.getByText(first, { exact: true }) : dialog.getByLabel(first, { exact: true });
        await start.waitFor();
        await page.keyboard.press('Shift+Tab');
        await expectFocus(page, button(dialog, 'Cancel'), 'reverse wrap from heading');
        await page.keyboard.press('Tab');
        await expectFocus(page, start, 'forward wrap from Cancel');
        await closeAndRestore(page, dialog, target);
    }, `&entry=${planId}`));
}
