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
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    return page;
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
        const grid = page.locator('.fc-timeGridDay-view');
        await grid.waitFor();
        const options = page.getByRole('button', { name: 'Calendar options', exact: true });
        const sheet = page.getByRole('dialog', { name: 'Calendar options', exact: true });
        await options.click();
        await sheet.getByRole('button', { name: 'Show as list', exact: true }).click();
        await grid.waitFor({ state: 'detached' });
        await options.click();
        await sheet.getByRole('button', { name: 'Show calendar grid', exact: true }).click();
        await grid.waitFor();
        assert.equal(await mobileNav(page).locator('[aria-current="page"]').innerText(), 'Calendar');
    } finally { await page.context().close(); }
});

test('Calendar phone toolbar fits one row, jumps to a local date and opens options', async () => {
    const page = await open(320);
    try {
        await page.goto(`${origin}/calendar-preview?date=2000-11-15&view=timeGridDay`);
        const toolbar = page.getByRole('group', { name: 'Calendar controls', exact: true });
        await toolbar.waitFor();
        const labels = await toolbar.getByRole('button').evaluateAll(elements => elements.map(el => ({
            name: el.getAttribute('aria-label') ?? el.textContent, ...el.getBoundingClientRect().toJSON(),
        })));
        assert.deepEqual(labels.map(el => el.name), ['Previous', 'Go to date: Wed, Nov 15', 'Next', 'Calendar options']);
        assert(labels.every(el => Math.abs(el.y + el.height / 2 - labels[0].y - labels[0].height / 2) <= 1 &&
            el.x >= 0 && el.right <= 320 && el.height >= 44 && el.width >= 44), JSON.stringify(labels));
        await toolbar.getByRole('button', { name: 'Next', exact: true }).click();
        assert.equal(new URL(page.url()).searchParams.get('date'), '2000-11-16');
        await toolbar.getByRole('button', { name: 'Previous', exact: true }).click();
        assert.equal(new URL(page.url()).searchParams.get('date'), '2000-11-15');
        const jump = toolbar.getByRole('button', { name: /^Go to date:/ });
        await jump.click();
        const picker = page.getByRole('dialog', { name: 'Go to date', exact: true });
        await picker.getByLabel('Local date').fill('2000-12-01');
        await picker.getByRole('button', { name: 'Go to date', exact: true }).click();
        await picker.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => document.activeElement?.classList.contains('calendar-phone-date'));
        assert.equal(new URL(page.url()).searchParams.get('date'), '2000-12-01');
        assert.match(await jump.innerText(), /Fri, Dec 1/);
        await page.locator('.fc-timeGridDay-view').waitFor();
        assert.equal(await page.locator('.fc-timeGridDay-view .fc-col-header').count(), 0, 'Single-day grid does not repeat the date');
        const options = toolbar.getByRole('button', { name: 'Calendar options', exact: true });
        await options.click();
        const sheet = page.getByRole('dialog', { name: 'Calendar options', exact: true });
        assert.equal(await sheet.getByRole('button', { name: 'Day', exact: true }).getAttribute('aria-pressed'), 'true');
        assert.equal(await sheet.getByRole('button', { name: 'Go to date', exact: true }).count(), 0);
        const plan = sheet.getByRole('button', { name: 'Plan session', exact: true });
        await plan.click();
        const editor = page.getByRole('dialog', { name: /Plan session|Schedule session/i });
        await editor.waitFor();
        assert.equal(await editor.getByLabel('Start', { exact: true }).getAttribute('type'), 'datetime-local');
        assert.equal(await editor.getByLabel('End', { exact: true }).getAttribute('type'), 'datetime-local');
        const chooseTask = editor.getByRole('button', { name: 'Choose a task', exact: true });
        await chooseTask.click();
        const taskPicker = page.getByRole('dialog', { name: 'Choose a task', exact: true });
        assert(await taskPicker.evaluate(el => el.matches(':modal')));
        const search = taskPicker.getByRole('searchbox', { name: 'Find a task' });
        await taskPicker.getByRole('list', { name: 'Suggested tasks' }).getByRole('button', { name: task.title }).waitFor();
        await search.fill(task.title);
        await taskPicker.getByRole('button', { name: task.title }).click();
        await taskPicker.waitFor({ state: 'hidden' });
        await editor.getByText(`Task: ${task.title}`, { exact: true }).waitFor();
        await page.waitForFunction(() => document.activeElement?.textContent === 'Choose a task');
        await page.keyboard.press('Escape');
        await editor.getByRole('button', { name: 'Discard changes', exact: true }).click();
        await editor.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => document.activeElement?.textContent === 'Plan session');
        await sheet.getByRole('button', { name: '3 Day', exact: true }).click();
        await sheet.waitFor({ state: 'hidden' });
        await page.locator('.fc-timeGridThreeDay-view').waitFor();
        assert.equal(new URL(page.url()).searchParams.get('view'), 'timeGridThreeDay');
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Calendar options');
        const today = await page.evaluate(() => new Date().toISOString().slice(0, 10));
        assert.equal(await toolbar.getByRole('button', { name: /today/i }).count(), 0);
        await jump.click();
        await picker.getByRole('button', { name: 'Today', exact: true }).click();
        await picker.waitFor({ state: 'hidden' });
        assert.equal(new URL(page.url()).searchParams.get('date'), today);
    } finally { await page.context().close(); }
});

test('Phone Month keeps long event labels inside each date and opens overflow details', async () => {
    const page = await open(320);
    try {
        const items = Array.from({ length: 5 }, (_, i) => ({
            id: `fixture-${i}`, kind: 'recorded_work', start_time: `2000-12-01T1${i}:00:00Z`, end_time: `2000-12-01T1${i}:30:00Z`,
            notes: `Very long example Calendar entry ${i}`, tags: '', task_id: null,
        }));
        await page.route(url => url.pathname === '/agenda', route => route.fulfill({ json: { items, task_titles: {} } }));
        await page.goto(`${origin}/calendar-preview?date=2000-12-01&view=dayGridMonth`);
        const day = page.locator('.fc-daygrid-day[data-date="2000-12-01"]');
        const events = day.locator('.fc-event:visible');
        await events.first().waitFor();
        assert.equal(await events.count(), 2);
        const overflow = await events.evaluateAll(nodes => nodes.map(event => ({
            right: event.getBoundingClientRect().right - event.closest('.fc-daygrid-day').getBoundingClientRect().right,
            scroll: event.scrollWidth - event.clientWidth, overflow: getComputedStyle(event).overflowX,
        })));
        assert(overflow.every(event => event.right <= 1 && (event.scroll <= 1 || event.overflow === 'hidden')), JSON.stringify(overflow));
        await day.getByText('+3').click();
        const popover = page.locator('.fc-more-popover');
        await popover.waitFor();
        assert.equal(await popover.locator('.fc-event').count(), 5);
        await popover.getByText('Very long example Calendar entry 4', { exact: true }).click();
        await page.waitForURL(/entry=fixture-4/);
    } finally { await page.context().close(); }
});

for (const [width, uncertain] of [[320, false], [390, false], [1440, false], [1440, true]]) test(
    `Calendar keeps ${uncertain ? 'assignment recovery' : 'optional assignment'} inside Timers at ${width}px`, async () => {
    const page = await open(width);
    try {
        const prompt = {
            stop_id: 'stop-fixture', hidden: true, selected_ids: ['work-fixture'], destination: { kind: 'existing', task_id: task.id },
            works: [{ id: 'work-fixture', revision: 1, start_time: '2000-11-15T10:00:00Z', end_time: '2000-11-15T10:15:00Z' }],
        };
        await page.addInitScript(saved => sessionStorage.setItem('timetrace_work_assignment_v1', JSON.stringify(saved)), {
            prompt, queued: [], journal: uncertain ? { outcome: 'uncertain', payload: { operation_id: 'assignment-fixture' } } : null,
        });
        const writes = [];
        page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) writes.push(request.url()); });
        await page.goto(`${origin}/calendar-preview?date=2000-11-15`);
        const panel = page.locator('.calendar-timer-panel');
        const recovery = panel.locator('[data-assignment-recovery]');
        await recovery.waitFor({ state: 'attached' });
        assert.equal(await panel.evaluate(el => el.open), false);
        assert.equal(await recovery.isVisible(), false);
        const toggle = panel.locator(':scope > summary');
        assert.equal((await toggle.innerText()).includes('Assignment needs review'), uncertain);
        await toggle.click();
        await recovery.waitFor();
        const retry = recovery.getByRole('button', { name: 'Check or retry assignment' });
        const reopen = recovery.getByRole('button', { name: 'Assign saved time' });
        if (uncertain) {
            assert(await retry.isEnabled());
            assert.equal(await reopen.count(), 0);
        } else {
            assert.equal(await retry.count(), 0);
            await reopen.click();
            await panel.getByRole('heading', { name: 'Assign saved time' }).waitFor();
            const check = panel.getByRole('checkbox', { name: /10:00.*10:15/ });
            assert(await check.isChecked());
            assert.equal(await check.getAttribute('value'), 'work-fixture');
            const assign = panel.getByRole('button', { name: 'Assign to task', exact: true });
            const keep = panel.getByRole('button', { name: 'Keep unassigned', exact: true });
            assert(await assign.isEnabled());
            for (const control of [assign, keep]) {
                const box = await control.boundingBox();
                assert(box && box.x >= 0 && box.x + box.width <= width && box.height >= 44);
            }
            await check.uncheck();
            assert(await assign.isDisabled());
            assert.equal(await panel.getByRole('button', { name: 'Refresh saved entries' }).count(), 0);
            await keep.click();
            await reopen.waitFor();
        }
        await toggle.click();
        assert.equal(await panel.getByRole('region', { name: 'Optional saved work assignment' }).count(), 0);
        assert.deepEqual(writes, [], 'Showing or hiding assignment does not send a write');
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

test('Phone header keeps only the utilities; Appearance is still available in Preferences and on desktop', async () => {
    const page = await open(1280);
    try {
        await page.goto(`${origin}/agenda-preview`);
        const theme = page.getByRole('combobox', { name: 'Light theme', exact: true });
        await theme.waitFor();
        await theme.focus();
        await page.setViewportSize({ width: 320, height: 844 });
        await mobileNav(page).waitFor();
        await page.waitForFunction(() => document.activeElement?.classList.contains('assistant-launcher'));
        assert.equal(await theme.count(), 0);
        const header = page.locator('.preview-app-bar');
        const assistant = await header.getByRole('button', { name: 'Assistant', exact: true }).boundingBox();
        const notices = await header.getByRole('button', { name: 'Notifications', exact: true }).boundingBox();
        assert.equal(assistant.y, notices.y, 'Header utilities share one row');
        assert(assistant.height >= 44 && notices.height >= 44 && notices.x + notices.width <= 320);
        await moreButton(page).click();
        await page.getByRole('dialog', { name: 'More pages' }).getByRole('link', { name: 'Preferences', exact: true }).click();
        await page.getByRole('navigation', { name: 'Preferences categories' }).getByRole('link', { name: /^Browser preferences/ }).click();
        await page.getByText('Appearance is manual, never automatic.', { exact: false }).waitFor();
        await page.setViewportSize({ width: 1280, height: 844 });
        await theme.waitFor();
        assert.equal(await mobileNav(page).count(), 0);
    } finally { await page.context().close(); }
});

test('Phone Tasks leads with Create and leaves View, Search, Filter and Manage available', async () => {
    const page = await open(390);
    try {
        await page.goto(`${origin}/tasks-preview`);
        const toolbar = page.getByRole('region', { name: 'Task controls', exact: true });
        const create = toolbar.getByRole('button', { name: 'Create task', exact: true });
        const view = toolbar.getByRole('combobox', { name: 'View', exact: true });
        const search = toolbar.getByRole('searchbox', { name: 'Search tasks', exact: true });
        const manage = toolbar.getByText('Manage tasks', { exact: true });
        await create.waitFor();
        assert((await create.boundingBox()).y < (await view.boundingBox()).y);
        assert.equal(await toolbar.getByRole('button', { name: 'Statuses Config', exact: true }).count(), 0);
        await search.fill('retained query');
        await create.click();
        const editor = page.getByRole('dialog', { name: 'Create task', exact: true });
        await editor.waitFor();
        await page.keyboard.press('Escape');
        await editor.waitFor({ state: 'hidden' });
        assert.equal(await search.inputValue(), 'retained query');
        await manage.click();
        const statuses = toolbar.getByRole('button', { name: 'Statuses Config', exact: true });
        const clear = toolbar.getByRole('button', { name: 'Clear Completed', exact: true });
        assert(await clear.isVisible());
        await statuses.click();
        const statusEditor = page.getByRole('dialog', { name: 'Task statuses', exact: true });
        await statusEditor.waitFor();
        await page.keyboard.press('Escape');
        await statusEditor.waitFor({ state: 'hidden' });
        await page.setViewportSize({ width: 1280, height: 844 });
        await deskNav(page).waitFor();
        assert.equal(await manage.isVisible(), false);
        assert(await statuses.isVisible() && await clear.isVisible());
        assert.equal(await search.inputValue(), 'retained query');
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
