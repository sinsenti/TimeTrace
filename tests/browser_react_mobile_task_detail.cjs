// Public built-UI regression for #134. Use a fresh isolated daemon on port 18404,
// TIMETRACE_DB_FILE=/tmp/timetrace-mobile-task-detail.XXXXXX/test.db, idle/native off.
// PW and CHROME select an external Playwright installation and Chromium executable.
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PW || 'playwright');
const origin = 'http://127.0.0.1:18404';
let browser;

async function call(path, body) {
    const response = await fetch(origin + path, body && {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert(response.ok, `${path}: ${response.status} ${response.ok ? '' : await response.text()}`);
    return response.json();
}
const interval = (task_id, day, hours, notes) => ({
    task_id, start_time: `${day}T10:00:00Z`, end_time: `${day}T${String(10 + hours).padStart(2, '0')}:00:00Z`, notes,
});
async function fixture(fields = {}) {
    const task = await call('/api/tasks', { title: 'Field notes <literal>', estimated_minutes: 60, ...fields });
    const child = await call('/api/tasks', { title: 'Separate descendant', parent_id: task.id, status: 'Done' });
    await call('/sessions', interval(task.id, '2000-01-01', 2, 'Own history'));
    await call('/sessions', interval(task.id, '2099-01-01', 1, 'Own future legacy'));
    await call('/sessions', interval(child.id, '2000-01-02', 8, 'Descendant history excluded'));
    await call('/scheduled-sessions', interval(child.id, '2099-01-02', 4, 'Protected descendant plan'));
    await call('/api/task-reviews', { task_id: task.id, difficulty: 3, what_went_well: 'Published review', blockers: '', key_takeaways: '' });
    return { task, child };
}
async function open(width, task) {
    const context = await browser.newContext({ viewport: { width, height: 860 }, timezoneId: 'UTC' });
    await context.addInitScript(() => localStorage.setItem('timetrace_user_settings', JSON.stringify({
        appearance: 'light', lightTheme: 'refined', idleDetectorEnabled: false,
    })));
    const page = await context.newPage();
    const writes = [], errors = [], dialogs = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss(); });
    page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) writes.push({
        path: new URL(request.url()).pathname, method: request.method(), body: request.postDataJSON(),
    }); });
    const source = '/tasks-preview?view=outline&q=field%20notes#selection';
    await page.goto(`${origin}/task-detail-preview?task=${task.id}&return=${encodeURIComponent(source)}`);
    await page.getByRole('heading', { name: task.title, exact: true }).waitFor();
    await page.getByRole('textbox', { name: 'What went well', exact: true }).waitFor();
    return { context, page, writes, errors, dialogs, source };
}
async function jump(page, label, id) {
    await page.getByRole('navigation', { name: 'Task sections', exact: true }).getByRole('link', { name: label, exact: true }).click();
    assert.equal(await page.locator(`#${id}`).evaluate(node => document.activeElement === node), true, `${label} receives focus`);
    assert.equal(new URL(page.url()).hash, `#${id}`);
    const target = await page.locator(`#${id}`).boundingBox();
    const nav = await page.getByRole('navigation', { name: 'Task sections', exact: true }).boundingBox();
    assert(target.y >= 0 && target.y < 860, `${label} scrolls into view`);
    if (label !== 'Summary') assert(target.y >= nav.y + nav.height, `${label} is not hidden under sticky jumps`);
}

before(async () => {
    const health = await call('/health');
    assert.match(health.db_file, /^\/tmp\/timetrace-mobile-task-detail\.[^/]+\/test\.db$/);
    assert.equal(health.db_file, process.env.TIMETRACE_DB_FILE);
    assert.deepEqual((await call('/timers')).timers, []);
    browser = await chromium.launch({ executablePath: process.env.CHROME });
});
after(async () => { await browser?.close(); });

for (const width of [320, 390, 1280]) test(`Task details summary, independent drafts and saves at ${width}px`, async () => {
    const { task, child } = await fixture();
    const { context, page, writes, errors, dialogs, source } = await open(width, task);
    const properties = page.getByRole('region', { name: 'Edit task properties', exact: true });
    const review = page.getByRole('region', { name: 'Task post-mortem', exact: true });
    const summary = page.getByRole('region', { name: task.title, exact: true });
    const jumps = page.getByRole('navigation', { name: 'Task sections', exact: true });
    try {
        for (const [label, expected] of [['Logged', '2 h'], ['Scheduled ahead', '1 h'], ['Logged / estimate', '200%'],
            ['Remaining', '-1 h (over estimate)'], ['Unscheduled', '-2 h (overallocated)']]) {
            assert.equal(await summary.locator('dl > div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd').innerText(), expected);
        }
        assert.equal(await summary.locator('img').count(), 0, 'Literal title stays text');
        assert.equal(await page.getByRole('link', { name: 'Return to source', exact: true }).getAttribute('href'), source);
        assert.equal(new URL(await page.getByRole('link', { name: child.title, exact: true }).getAttribute('href'), origin).searchParams.get('task'), child.id);
        const history = page.getByRole('region', { name: 'Own session history', exact: true });
        assert.equal(await history.locator('li').count(), 2);
        assert(!(await history.innerText()).includes('Descendant history excluded'));
        await properties.getByRole('textbox', { name: 'Description', exact: true }).fill('Property draft retained');
        await review.getByRole('textbox', { name: 'What went well', exact: true }).fill('Review draft retained');
        if (width <= 620) {
            assert(await jumps.isVisible());
            assert.deepEqual(await jumps.getByRole('link').allTextContents(), ['Summary', 'Properties', 'Subtasks', 'History', 'Review']);
            assert.equal(await summary.locator('progress').isVisible(), false, 'Own totals do not include descendant progress');
            const subtasks = page.getByRole('region', { name: 'Subtasks hierarchy', exact: true });
            assert.equal(await subtasks.locator('progress').evaluate(node => node.value), 1);
            assert.equal(await subtasks.locator('progress').evaluate(node => node.max), 1);
            for (const [label, id] of [['Subtasks', 'task-hierarchy'], ['History', 'task-history'], ['Review', 'td-postmortem'],
                ['Properties', 'task-properties'], ['Summary', 'details-title'], ['Review', 'td-postmortem']]) await jump(page, label, id);
            await page.keyboard.press('Tab');
            assert(await review.getByRole('combobox', { name: 'Difficulty', exact: true }).evaluate(node => document.activeElement === node), 'Tab continues inside destination');
        } else {
            assert.equal(await jumps.isVisible(), false, 'Desktop has no new jump bar');
            assert.equal(await summary.locator('progress').isVisible(), true, 'Desktop summary retains descendant progress');
            const headings = await page.locator('main > section > h2').allTextContents();
            assert.deepEqual(headings, ['Edit task properties', 'Subtasks hierarchy', 'Own session history', 'Task post-mortem']);
        }
        assert.deepEqual(writes, [], 'Section jumps and draft editing neither save nor discard');
        assert.deepEqual(dialogs, [], 'Section jumps do not prompt to save/discard');
        assert.equal(new URL(page.url()).searchParams.get('task'), task.id);
        assert.equal(new URL(page.url()).searchParams.get('return'), source);
        await page.getByRole('button', { name: 'Refresh task', exact: true }).click();
        await page.waitForFunction(() => ![...document.querySelectorAll('button')].find(node => node.textContent === 'Refresh task')?.disabled);
        assert.equal(await properties.getByRole('textbox', { name: 'Description', exact: true }).inputValue(), 'Property draft retained');
        assert.equal(await review.getByRole('textbox', { name: 'What went well', exact: true }).inputValue(), 'Review draft retained');
        await properties.getByRole('button', { name: 'Save task changes', exact: true }).click();
        await page.getByText('Task saved. Refresh reads only; it does not resubmit changes.', { exact: true }).waitFor();
        assert.equal((await call(`/api/tasks/${task.id}`)).description, 'Property draft retained');
        assert.equal((await call(`/api/task-reviews/${task.id}`)).what_went_well, 'Published review');
        assert.equal(await review.getByRole('textbox', { name: 'What went well', exact: true }).inputValue(), 'Review draft retained');
        await page.waitForFunction(() => ![...document.querySelectorAll('button')].find(node => node.textContent === 'Refresh task')?.disabled);
        await properties.getByLabel('Tags', { exact: true }).fill('#still-unsaved');
        if (width <= 620) await jump(page, 'Review', 'td-postmortem');
        await review.getByRole('button', { name: 'Save task review', exact: true }).click();
        await page.getByText('Review saved. Later edits stay unsaved.', { exact: true }).waitFor();
        assert.equal((await call(`/api/task-reviews/${task.id}`)).what_went_well, 'Review draft retained');
        assert.equal((await call(`/api/tasks/${task.id}`)).tags, task.tags);
        assert.equal(await properties.getByLabel('Tags', { exact: true }).inputValue(), '#still-unsaved');
        assert.deepEqual(writes.map(({ method, path }) => [method, path]), [['PUT', `/api/tasks/${task.id}`], ['POST', '/api/task-reviews']]);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'No horizontal page overflow');
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('Phone completion keeps own selection separate from protected descendant plans', async () => {
    const { task, child } = await fixture();
    const { context, page, writes, errors } = await open(390, task);
    try {
        await jump(page, 'Properties', 'task-properties');
        await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('Done');
        await page.getByRole('button', { name: 'Save task changes', exact: true }).click();
        const policy = page.getByRole('dialog', { name: 'Task completed', exact: true });
        await policy.waitFor();
        assert.equal(await policy.getByRole('checkbox').count(), 2);
        assert.equal(await policy.getByRole('checkbox').nth(0).isChecked(), true);
        assert.equal(await policy.getByRole('checkbox').nth(1).isChecked(), false);
        assert.equal(await policy.getByRole('checkbox').nth(1).isDisabled(), true);
        await policy.getByRole('button', { name: 'Keep schedules', exact: true }).click();
        await policy.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => ![...document.querySelectorAll('button')].find(node => node.textContent === 'Refresh task')?.disabled);
        const stats = await call(`/api/tasks/${task.id}/stats`);
        assert.equal(stats.task.status, 'Done');
        assert.equal(stats.scheduled_hours, 1);
        assert.equal((await call(`/api/tasks/${child.id}/stats`)).scheduled_hours, 4);
        assert.deepEqual(writes.map(({ method, path }) => [method, path]), [['PUT', `/api/tasks/${task.id}`]]);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

for (const fields of [{ estimated_minutes: 0 }, { is_recurring: true, recurrence_rule: 'daily' }]) {
    test(`Phone summary retains unbounded accounting: ${JSON.stringify(fields)}`, async () => {
        const { task } = await fixture(fields);
        const { context, page, errors } = await open(390, task);
        try {
            const summary = page.getByRole('region', { name: task.title, exact: true });
            assert((await summary.innerText()).includes('Unbounded'));
            assert.equal(await summary.getByText(fields.is_recurring ? '200%' : 'N/A', { exact: true }).count(), 1, 'Keep the daemon’s per-occurrence percentage without treating the series as a finite budget');
            assert.equal(await summary.getByText('Unscheduled', { exact: true }).count(), 0);
            assert.equal(await summary.getByText('Estimate per occurrence', { exact: true }).count(), fields.is_recurring ? 1 : 0);
            await jump(page, 'History', 'task-history');
            assert.deepEqual(errors, []);
        } finally { await context.close(); }
    });
}

test('Phone section jumps retain drafts and the last snapshot through a failed refresh', async () => {
    const { task } = await fixture();
    const { context, page, writes, dialogs, errors } = await open(390, task);
    try {
        const description = page.getByRole('textbox', { name: 'Description', exact: true });
        const review = page.getByRole('textbox', { name: 'What went well', exact: true });
        await description.fill('Keep through failed read');
        await review.fill('Independent review through failed read');
        await page.route(`**/api/tasks/${task.id}/stats`, route => route.fulfill({ status: 503, json: { detail: 'Synthetic read failure' } }));
        await page.getByRole('button', { name: 'Refresh task', exact: true }).click();
        await page.getByText('Refresh unavailable. Last saved details and drafts were kept; Retry refresh reads only.', { exact: true }).waitFor();
        await jump(page, 'Review', 'td-postmortem');
        await jump(page, 'Properties', 'task-properties');
        assert.equal(await description.inputValue(), 'Keep through failed read');
        assert.equal(await review.inputValue(), 'Independent review through failed read');
        await page.unroute(`**/api/tasks/${task.id}/stats`);
        await page.getByRole('button', { name: 'Retry refresh', exact: true }).click();
        await page.waitForFunction(() => ![...document.querySelectorAll('button')].find(node => node.textContent === 'Refresh task')?.disabled);
        assert.equal(await description.inputValue(), 'Keep through failed read');
        assert.equal(await review.inputValue(), 'Independent review through failed read');
        assert.deepEqual(writes, []);
        assert.deepEqual(dialogs, []);
        assert.deepEqual(errors, []);
    } finally { await context.close(); }
});

test('Unavailable exact task has no dead section jumps or substitute identity', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 860 } });
    const page = await context.newPage();
    try {
        await page.goto(`${origin}/task-detail-preview?task=0196f000-0000-7000-a000-000000000001`);
        await page.getByText('This exact task is unavailable or was deleted.', { exact: true }).waitFor();
        assert.equal(await page.getByRole('navigation', { name: 'Task sections', exact: true }).count(), 0);
        assert.equal(await page.locator('#details-title').count(), 0);
    } finally { await context.close(); }
});
