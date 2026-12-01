// Built UI acceptance against a synthetic daemon, no provider connection or personal data.
// PW and CHROME may point to an external Playwright install and browser executable.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PW || 'playwright');
const source = readFileSync(`${__dirname}/browser_react_agenda_day_planner.js`, 'utf8');
const origin = 'http://127.0.0.1:18401';
let browser, fixture;
async function open(width) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390,
        hasTouch: width === 390, timezoneId: 'America/New_York' });
    await context.addInitScript(() => localStorage.setItem('timetrace_user_settings', JSON.stringify({
        appearance: 'light', lightTheme: 'refined', firstDayOfWeek: 1,
    })));
    const page = await context.newPage();
    await page.goto(`${origin}/agenda-preview?date=2000-11-15`);
    await page.waitForSelector('#history-title');
    await page.addScriptTag({ content: source });
    return page;
}
before(async () => {
    const health = await fetch(`${origin}/health`).then(response => response.json());
    assert.match(health.db_file, /^\/tmp\/timetrace-day-planner\.[^/]+\/test\.db$/);
    assert.equal(health.db_file, process.env.TIMETRACE_DB_FILE);
    browser = await chromium.launch({ executablePath: process.env.CHROME });
    const page = await open(390);
    fixture = await page.evaluate(() => seedAgendaDayPlanner());
    await page.context().close();
});
after(async () => { await browser?.close(); });
for (const width of [390, 1440]) test(`Agenda day planner public UI at ${width}px`, async () => {
    const page = await open(width);
    try {
        const result = await page.evaluate(({ fixture, narrow }) => probeAgendaDayPlanner(fixture, narrow), { fixture, narrow: width === 390 });
        assert.equal(result.writes, 0);
        console.log(JSON.stringify(result));
    } finally { await page.context().close(); }
});

test('Phone Agenda surfaces live timer status and quick start before the week picker', async () => {
    const page = await open(390);
    try {
        const live = page.locator('.agenda-live-summary');
        await live.waitFor();
        assert.match(await live.innerText(), /Running|Paused/);
        const quickStart = page.getByRole('button', { name: 'Start unassigned', exact: true });
        const week = page.getByRole('navigation', { name: 'Agenda week', exact: true });
        assert((await live.boundingBox()).y < (await quickStart.boundingBox()).y);
        assert((await quickStart.boundingBox()).y < (await week.boundingBox()).y);
        const controls = await week.locator('.agenda-week-controls > button, .agenda-week-jump > summary').evaluateAll(nodes =>
            nodes.map(el => el.getBoundingClientRect().toJSON()));
        assert(controls.every(el => el.height >= 44 && el.width >= 44 && el.x >= 0 && el.right <= 390), JSON.stringify(controls));
    } finally { await page.context().close(); }
});

test('Responsive Agenda keeps the inspected entry and open manual-recording draft', async () => {
    const page = await open(390);
    try {
        await page.locator('.agenda-day-timeline button').first().click();
        await page.locator('#entry-details h3').waitFor();
        const inspected = await page.locator('#entry-details').innerText();
        await page.locator('.agenda-history-filters > summary').click();
        await page.getByRole('searchbox', { name: 'Entry or plan note', exact: true }).fill('planner needle');
        await page.locator('.agenda-activity-options > summary').click();
        await page.getByRole('searchbox', { name: 'Filter activities', exact: true }).fill('retained discovery filter');
        await page.locator('#task-search').fill('independent launcher query');
        const stableNodes = await Promise.all(['#task-search', '.history', '.agenda-plan-launch', '.history .agenda-ledger-tools > button:first-child', '.activity-filter-fields input[type="search"]']
            .map(selector => page.locator(selector).elementHandle()));
        const recordLauncher = await page.getByRole('button', { name: 'Record actual work', exact: true }).elementHandle();
        await recordLauncher.click();
        const editor = page.locator('.work-editor[open]');
        await editor.getByRole('textbox', { name: 'Entry note', exact: true }).fill('keep this recording draft');
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: 844 });
            await page.waitForFunction(narrow => !!document.querySelector('.agenda-week-strip') === narrow, width === 390);
            assert.equal(await editor.getByRole('textbox', { name: 'Entry note', exact: true }).inputValue(), 'keep this recording draft');
            assert(await editor.evaluate(element => element.matches(':modal')));
            assert.equal(await page.locator('#task-search').inputValue(), 'independent launcher query');
            assert.equal(await page.locator('#entry-details').innerText(), inspected);
            assert.equal(await page.getByRole('searchbox', { name: 'Entry or plan note', exact: true }).inputValue(), 'planner needle');
            assert.equal(await page.getByRole('searchbox', { name: 'Filter activities', exact: true }).inputValue(), 'retained discovery filter');
            for (const node of stableNodes) assert(await node.evaluate(element => element.isConnected), 'Responsive reorder replaced an owning node');
        }
        await editor.getByRole('button', { name: 'Discard draft', exact: true }).click();
        await page.waitForFunction(element => element === document.activeElement, recordLauncher);
        await page.getByRole('button', { name: 'Plan session', exact: true }).click();
        const planEditor = page.locator('.plan-dialog[open]');
        await planEditor.locator('textarea').fill('keep this planning draft');
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: 844 });
            await page.waitForFunction(narrow => !!document.querySelector('.agenda-week-strip') === narrow, width === 390);
            assert.equal(await planEditor.locator('textarea').inputValue(), 'keep this planning draft');
            assert(await planEditor.evaluate(element => element.matches(':modal')));
            for (const node of stableNodes) assert(await node.evaluate(element => element.isConnected));
        }
        await planEditor.getByRole('button', { name: 'Cancel', exact: true }).click();
        await planEditor.getByRole('button', { name: 'Discard changes', exact: true }).click();
        await page.waitForFunction(() => document.activeElement?.classList.contains('agenda-plan-launch'));
        const noteLauncher = await page.getByRole('button', { name: 'Edit entry note', exact: true }).elementHandle();
        await noteLauncher.click();
        const noteEditor = page.locator('.work-editor[open]');
        await noteEditor.locator('textarea').fill('keep this inspector-owned note draft');
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: 844 });
            await page.waitForFunction(narrow => !!document.querySelector('.agenda-week-strip') === narrow, width === 390);
            assert.equal(await noteEditor.locator('textarea').inputValue(), 'keep this inspector-owned note draft');
            assert(await noteEditor.evaluate(element => element.matches(':modal')), 'Responsive reorder removed the note editor from the modal layer');
        }
        await noteEditor.getByRole('button', { name: 'Discard note draft', exact: true }).click();
        await page.waitForFunction(element => element === document.activeElement, noteLauncher);
    } finally { await page.context().close(); }
});

for (const [from, to] of [[390, 1440], [1440, 390]]) test(`Record cancel restores the visible launcher after ${from} → ${to}`, async () => {
    const page = await open(from);
    try {
        const record = page.getByRole('button', { name: 'Record actual work', exact: true });
        const original = await record.elementHandle();
        await record.click();
        const editor = page.locator('.work-editor:modal');
        await editor.getByRole('textbox', { name: 'Entry note', exact: true }).fill('discard this draft');
        await page.setViewportSize({ width: to, height: 844 });
        await page.waitForFunction(narrow => !!document.querySelector('.agenda-week-strip') === narrow, to === 390);
        assert.equal(await editor.getByRole('textbox', { name: 'Entry note', exact: true }).inputValue(), 'discard this draft');
        assert.equal(await original.isVisible(), false);
        const visibleLauncher = await page.locator('.agenda-preview-body button:visible').filter({ hasText: /^Record actual work$/ }).elementHandle();
        await editor.getByRole('button', { name: 'Discard draft', exact: true }).click();
        await page.waitForFunction(element => document.activeElement === element, visibleLauncher, { timeout: 1500 });
    } finally { await page.context().close(); }
});

test('Mobile Tab/Shift+Tab follows the visible panel order and Activities disclosure', async () => {
    const page = await open(390);
    try {
        await page.locator('.agenda-day-timeline').waitFor();
        const group = () => page.evaluate(() => {
            const panels = [
                ['.agenda-day-controls', 'day'], ['.timer-panel', 'timers'], ['.discovery', 'launcher'],
                ['.ledger-progress', 'progress'], ['.google-events', 'events'], ['.history', 'history'],
                ['.agenda-activity-options', 'activities'],
            ];
            return panels.find(([selector]) => document.activeElement?.closest(selector))?.[1] || 'outside';
        });
        const firstTimer = page.getByRole('button', { name: 'Refresh timers', exact: true });
        const activities = page.locator('.agenda-activity-options > summary');
        await firstTimer.focus();
        const forward = ['timers'];
        for (let i = 0; i < 160 && await group() !== 'activities'; i++) {
            await page.keyboard.press('Tab');
            const current = await group();
            if (forward.at(-1) !== current) forward.push(current);
        }
        const expected = ['timers', 'launcher', 'day', 'progress', 'events', 'history', 'activities'];
        assert.deepEqual(forward, expected);
        assert(await activities.evaluate(element => element === document.activeElement));
        await page.keyboard.press('Enter');
        await page.keyboard.press('Tab');
        assert(await page.getByRole('button', { name: 'Manage pins', exact: true }).evaluate(element => element === document.activeElement));
        await page.keyboard.press('Shift+Tab');
        assert(await activities.evaluate(element => element === document.activeElement));
        await page.keyboard.press('Enter');
        const backward = ['activities'];
        for (let i = 0; i < 160 && !(await firstTimer.evaluate(element => element === document.activeElement)); i++) {
            await page.keyboard.press('Shift+Tab');
            const current = await group();
            if (backward.at(-1) !== current) backward.push(current);
        }
        assert.deepEqual(backward, [...expected].reverse());
        assert(await firstTimer.evaluate(element => element === document.activeElement));
        console.log(JSON.stringify({ tabOrder: forward, shiftTabOrder: backward, disclosureTraversal: true }));
    } finally { await page.context().close(); }
});

test('Empty mobile day explicitly offers the existing Plan and Record editors', async () => {
    const page = await open(390);
    try {
        const jump = page.locator('.agenda-week-jump summary');
        await jump.click();
        await page.locator('.day-field input').fill('2000-11-16');
        await jump.click();
        await page.getByText('No history or plans for this day.', { exact: true }).waitFor();
        assert.equal(await page.locator('.agenda-day-timeline').count(), 0);
        const writes = [];
        page.on('request', request => { if (request.method() !== 'GET') writes.push(request.url()); });
        const plan = page.getByRole('button', { name: 'Plan session', exact: true });
        const record = page.getByRole('button', { name: 'Record actual work', exact: true });
        assert(await plan.isEnabled() && await record.isEnabled());
        await plan.click();
        await page.locator('.plan-dialog[open]').getByRole('button', { name: 'Cancel', exact: true }).click();
        await record.click();
        await page.locator('.work-editor[open]').getByRole('button', { name: 'Discard draft', exact: true }).click();
        assert.equal(writes.length, 0);
    } finally { await page.context().close(); }
});

test('Mobile projected occurrence remains distinct from a saved scheduled session', async () => {
    const page = await open(390);
    try {
        const jump = page.locator('.agenda-week-jump summary');
        await jump.click();
        await page.locator('.day-field input').fill(fixture.projectionDay);
        await jump.click();
        const timeline = page.locator('.agenda-day-timeline');
        const projected = timeline.getByRole('button').filter({ hasText: 'Projected occurrence' });
        const scheduled = timeline.getByRole('button').filter({ hasText: 'Scheduled plan' });
        await projected.waitFor();
        await scheduled.waitFor();
        assert.match(await projected.innerText(), new RegExp(fixture.projectedTitle));
        assert.equal(await timeline.locator('[data-kind="recorded_work"]').count(), 0);
        await projected.click();
        await page.locator('#entry-details').getByText('Original schedule (provisional)', { exact: true }).waitFor();
        assert.equal(await page.locator('#entry-details .agenda-classification').textContent(), 'Projected occurrence');
        await scheduled.click();
        await page.locator('#entry-details').getByText('Original schedule', { exact: true }).waitFor();
        assert.equal(await page.locator('#entry-details .agenda-classification').textContent(), 'Scheduled plan');
    } finally { await page.context().close(); }
});

test('Agenda all-day, pins and help dialogs retain native modality, drafts and cancel focus on resize', async () => {
    const page = await open(390);
    try {
        const writes = [];
        page.on('request', request => { if (request.method() !== 'GET') writes.push(request.url()); });
        const allDayLauncher = await page.locator('.google-list-event').elementHandle();
        await allDayLauncher.click();
        const allDay = page.locator('.plan-dialog[open]');
        await allDay.getByRole('button', { name: 'Edit', exact: true }).click();
        await allDay.locator('textarea').fill('keep this all-day draft');
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: 844 });
            await page.waitForFunction(narrow => !!document.querySelector('.agenda-week-strip') === narrow, width === 390);
            assert(await allDay.evaluate(element => element.matches(':modal') && element.contains(document.activeElement)));
            assert.equal(await allDay.locator('textarea').inputValue(), 'keep this all-day draft');
            assert.equal(await allDay.evaluate(element => element.parentElement.className), 'agenda-preview-body');
        }
        await allDay.getByRole('button', { name: 'Cancel', exact: true }).click();
        await page.waitForFunction(element => element === document.activeElement, allDayLauncher);
        await page.locator('.agenda-activity-options > summary').click();
        const pinsLauncher = await page.getByRole('button', { name: 'Manage pins', exact: true }).elementHandle();
        await pinsLauncher.click();
        const pins = page.locator('.pin-manager[open]');
        await pins.getByRole('searchbox').fill('retained pin query');
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: 844 });
            await page.waitForFunction(narrow => !!document.querySelector('.agenda-week-strip') === narrow, width === 390);
            assert(await pins.evaluate(element => element.matches(':modal')));
            assert.equal(await pins.getByRole('searchbox').inputValue(), 'retained pin query');
        }
        await pins.getByRole('button', { name: 'Close', exact: true }).click();
        await page.waitForFunction(element => element === document.activeElement, pinsLauncher);
        const helpLauncher = await page.getByRole('button', { name: 'Shortcuts & help', exact: true }).elementHandle();
        await helpLauncher.click();
        const help = page.locator('.agenda-help-dialog[open]');
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: 844 });
            await page.waitForFunction(narrow => !!document.querySelector('.agenda-week-strip') === narrow, width === 390);
            assert(await help.evaluate(element => element.matches(':modal')));
        }
        await help.getByRole('button', { name: 'Close', exact: true }).click();
        await page.waitForFunction(element => element === document.activeElement, helpLauncher);
        assert.equal(writes.length, 0);
    } finally { await page.context().close(); }
});

test('Calendar keeps its time grid and default no-host Plan/Record dialog behavior', async () => {
    const page = await open(1440);
    try {
        await page.goto(`${origin}/calendar-preview?date=${fixture.day}&view=timeGridDay`);
        await page.locator('.calendar-page .fc-timegrid').waitFor();
        assert.equal(await page.locator('.agenda-week-strip, .agenda-preview-body').count(), 0);
        const writes = [];
        page.on('request', request => { if (request.method() !== 'GET') writes.push(request.url()); });
        const planLauncher = await page.getByRole('button', { name: 'Plan session', exact: true }).elementHandle();
        await planLauncher.click();
        const plan = page.locator('.plan-dialog[open]');
        assert(await plan.evaluate(element => element.matches(':modal') && element.parentElement.matches('.calendar-page')));
        assert.notEqual(await plan.evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0)');
        await plan.getByRole('button', { name: 'Cancel', exact: true }).click();
        await page.waitForFunction(element => element === document.activeElement, planLauncher);
        const recordLauncher = await page.getByRole('button', { name: 'Record actual work', exact: true }).elementHandle();
        await recordLauncher.click();
        const work = page.locator('.work-editor[open]');
        assert(await work.evaluate(element => element.matches(':modal') && element.parentElement.matches('.calendar-page')));
        await work.getByRole('button', { name: 'Discard draft', exact: true }).click();
        await page.waitForFunction(element => element === document.activeElement, recordLauncher);
        assert(await page.locator('.calendar-page .fc-timegrid').isVisible());
        assert.equal(writes.length, 0);
        console.log(JSON.stringify({ calendarGrid: true, defaultNoHost: true, planAndRecordCancelFocus: true, writes: 0 }));
    } finally { await page.context().close(); }
});

test('Narrow dark Agenda keeps the strip, timeline and dock within the viewport', async () => {
    const page = await open(320);
    try {
        await page.evaluate(() => setAppearancePreference('appearance', 'dark'));
        await page.locator('.agenda-day-timeline').waitFor();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        const dock = await page.locator('.agenda-timer-dock').boundingBox();
        assert(dock.x >= 0 && dock.x + dock.width <= 320);
        assert.equal(await page.locator('.agenda-week-strip button').count(), 7);
    } finally { await page.context().close(); }
});

test('Mobile pending/unknown timer outcome remains visible with optional controls collapsed', async () => {
    const page = await open(390);
    try {
        const dock = page.getByRole('group', { name: 'Selected timer', exact: true });
        const pause = dock.getByRole('button', { name: 'Pause', exact: true });
        await pause.waitFor();
        await page.waitForFunction(() => !document.querySelector('.agenda-timer-dock button[aria-keyshortcuts="Alt+Shift+P"]').disabled);
        let release, sent;
        const requestSent = new Promise(resolve => { sent = resolve; });
        const gate = new Promise(resolve => { release = resolve; });
        const writes = [];
        page.on('request', request => { if (request.method() !== 'GET') writes.push(request.url()); });
        await page.route('**/timers/*/pause', async route => {
            await route.fetch(); // The real daemon acknowledges; only its response is lost.
            sent();
            await gate;
            await route.abort('failed');
        });
        await pause.click();
        await requestSent;
        await page.getByText('Submitting timer operation…', { exact: true }).waitFor();
        assert.equal(await page.locator('.agenda-activity-options').getAttribute('open'), null);
        assert.equal(await page.getByRole('button', { name: 'More timer controls', exact: true }).getAttribute('aria-expanded'), 'false');
        release();
        const check = page.getByRole('button', { name: 'Check saved operation', exact: true });
        await check.waitFor();
        assert(await check.isVisible(), 'Recovery was hidden in optional controls');
        await check.click();
        await dock.getByRole('button', { name: 'Resume', exact: true }).waitFor();
        await page.waitForFunction(() => !document.querySelector('[aria-label="Operation recovery"]'));
        assert.equal(writes.length, 1, 'Receipt check replayed a timer mutation');
        console.log(JSON.stringify({ pendingVisible: true, recoveryVisible: true, receiptCheckWrites: 0 }));
    } finally { await page.context().close(); }
});
