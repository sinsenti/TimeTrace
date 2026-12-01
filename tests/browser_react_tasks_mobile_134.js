// Evaluate on a disposable daemon at 18403, with idleDetectorEnabled:false in browser settings.
// Run separately at 390x844 and 1440x1000 with distinct tokens; seed uses real HTTP APIs.
async function probeReactTasksMobile134(token) {
    if (location.origin !== 'http://127.0.0.1:18403' || location.pathname !== '/tasks-preview') throw Error('Wrong scratch origin/route');
    const assert = (value, label) => { if (!value) throw Error(label); };
    const wait = async (fn, label) => {
        for (let i = 0; i < 250; i++) {
            const value = fn();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 40));
        }
        throw Error(`Timed out: ${label}`);
    };
    const native = window.fetch.bind(window);
    const http = async (path, body) => {
        const response = await native(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
        assert(response.ok, `${path}: ${response.status}`);
        return response.json();
    };
    const set = (element, value) => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, value);
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const visible = element => Boolean(element?.getClientRects().length);
    const button = (root, text) => [...root.querySelectorAll('button')].find(el => el.textContent.trim().startsWith(text) && visible(el));
    const click = async (root, text) => (await wait(() => button(root, text), text)).click();
    const dialog = title => wait(() => [...document.querySelectorAll('dialog[open]')].find(el => el.querySelector('h2')?.textContent === title), title);
    const choose = async view => {
        set(document.getElementById('tasks-view'), view);
        await wait(() => document.querySelector(`.tasks-page--${view}`), view);
    };
    const card = title => [...document.querySelectorAll('.tasks-card')].find(el => el.getAttribute('aria-label') === title);
    const narrow = matchMedia('(width < 50rem)').matches;
    await wait(() => document.getElementById('tasks-view') && !button(document, 'Create task')?.disabled, 'initial ready board');
    assert(document.getElementById('tasks-view').value === (narrow ? 'grouped' : 'kanban'), 'Unconfigured viewport fallback');
    const task = await http('/api/tasks', {
        title: `${token} Field notes`, description: '<b>Secondary description stays text</b>',
        tags: '#compact134 #synthetic', estimated_minutes: 45, due_date: '2099-12-01',
        priority: 'high', category: 'study', attachments: 'https://example.invalid/synthetic',
    });
    const child = await http('/api/tasks', { title: `${token} Child`, parent_id: task.id, estimated_minutes: 0, assigned_date: '2099-12-02' });
    await http('/api/tasks', { title: `${token} Hidden`, status: 'Done' });
    for (let i = 0; i < 8; i++) await http('/api/tasks', { title: `${token} Row ${i}`, estimated_minutes: 15 });
    await http('/api/tasks', { title: `${token} ${'Long title '.repeat(16)}`, status: 'Ongoing' });
    dispatchEvent(new Event('pageshow'));
    await wait(() => card(task.title), 'seed refresh');
    await choose('grouped');
    set(document.querySelector('input[type="search"]'), token);
    await wait(() => document.querySelector('.tasks-list-summary')?.textContent.includes('1 task in hidden'), 'hidden status summary');
    assert(document.querySelectorAll('.tasks-card').length === 11, 'Search results lost or hidden status leaked');
    const row = card(task.title);
    const initialHeight = row.getBoundingClientRect().height;
    assert(visible(row.querySelector('.tasks-estimate')) && row.querySelector('.tasks-estimate').textContent.includes('45m'), 'Estimate missing');
    assert([...row.querySelectorAll('.tasks-chip')].some(el => visible(el) && el.textContent.includes('Due')), 'Due date missing');
    assert([...card(child.title).querySelectorAll('.tasks-chip')].some(el => visible(el) && el.textContent.includes('Target')), 'Target date missing');
    assert(!row.querySelector('b'), 'Description rendered as HTML');
    const link = row.querySelector('h3 a');
    const target = new URL(link.href);
    assert(target.searchParams.get('task') === task.id && target.searchParams.get('return').includes('view=grouped&q='), 'Exact detail/return contract');
    assert(link.target === '_blank', 'Details must not replace the board');
    let writes = [];
    let failRead = false;
    window.fetch = (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        if (!['GET', 'HEAD'].includes(request.method)) writes.push({ path: new URL(request.url).pathname, method: request.method, body: request.clone().text() });
        if (failRead && request.method === 'GET' && new URL(request.url).pathname === '/api/tasks') {
            failRead = false;
            return Promise.resolve(new Response('{}', { status: 503, headers: { 'Content-Type': 'application/json' } }));
        }
        return native(input, init);
    };
    try {
        if (narrow) {
            assert(initialHeight < 170, `Row is not compact: ${initialHeight}px`);
            assert(visible(row.querySelector('.tasks-row-status')), 'Row status missing');
            assert(!visible(row.querySelector('.tasks-description')) && !button(row, 'Edit') && !button(row, 'Schedule session'), 'Secondary details not collapsed');
            assert(button(row, 'Move').getBoundingClientRect().height >= 44, 'Move touch target too short');
            row.scrollIntoView({ block: 'center' });
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            for (const name of ['Move', 'More']) {
                const control = button(row, name), rect = control.getBoundingClientRect();
                assert(control.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)), `${name} target obstructed`);
            }
            await click(row, 'More');
            await wait(() => button(row, 'Less')?.getAttribute('aria-expanded') === 'true', 'expanded details');
            assert(visible(row.querySelector('.tasks-description')) && visible(row.querySelector('.tasks-tags')), 'Expanded details unavailable');
            assert(button(row, 'Edit') && button(row, 'Schedule session'), 'Expanded actions unavailable');
            assert(row.getBoundingClientRect().height > initialHeight, 'Disclosure did not expand');
            assert(writes.length === 0, 'Disclosure must not mutate tasks');
        } else {
            assert(visible(row.querySelector('.tasks-description')) && button(row, 'Edit') && button(row, 'Schedule session'), 'Desktop detail/actions changed');
            assert(!button(row, 'More'), 'Desktop should not require disclosure');
        }
        await click(row, 'Edit');
        const editor = await wait(() => [...document.querySelectorAll('dialog[open]')].find(el =>
            el.querySelector('h2')?.textContent === 'Edit task' && el.querySelector('input[data-task-initial]')), 'initialized editor');
        assert(editor.querySelector('input[data-task-initial]').value === task.title, 'Editor opened wrong task');
        await click(editor, 'Cancel');
        await wait(() => !editor.open, 'editor closed');
        await click(row, 'Schedule session');
        const schedule = await dialog('Schedule session');
        assert(schedule.textContent.includes(task.title), 'Schedule lost exact task');
        await click(schedule, 'Cancel');
        await wait(() => !schedule.isConnected, 'schedule closed');
        if (narrow) {
            await click(row, 'Less');
            await wait(() => !visible(row.querySelector('.tasks-description')), 'collapse details');
        }
        assert(writes.length === 0, 'Read-only row interactions wrote data');
        await click(row, 'Move');
        const move = await dialog('Move task');
        assert(button(move, 'Move task').disabled, 'Unchanged destination must be guarded');
        const statuses = await http('/api/tasks/statuses');
        set(move.querySelector('select'), statuses.find(status => status.name === 'Ongoing').id);
        await wait(() => !button(move, 'Move task').disabled, 'destination enabled');
        await click(move, 'Move task');
        await wait(() => !move.open && card(task.title)?.closest('section').getAttribute('aria-label') === 'Ongoing', 'acknowledged Move');
        assert(writes.length === 1 && writes[0].method === 'PUT' && writes[0].path === `/api/tasks/${task.id}`, 'Move write contract changed');
        assert(JSON.stringify(JSON.parse(await writes[0].body)) === JSON.stringify({ status: 'Ongoing' }), 'Move payload changed');
        const saved = await http(`/api/tasks/${task.id}`);
        assert(saved.status === 'Ongoing' && saved.estimated_minutes === 45 && saved.description === task.description, 'Move changed unrelated fields');
        failRead = true;
        dispatchEvent(new Event('pageshow'));
        await wait(() => document.querySelector('[role="alert"]')?.textContent.includes('Task refresh failed'), 'failed read fixture');
        assert(button(card(task.title), 'Move').disabled, 'Stale snapshot must not allow Move');
        await click(document, 'Retry task read');
        await wait(() => !button(card(task.title), 'Move').disabled, 'read-only retry');
        assert(writes.length === 1, 'Retry replayed a write');
        await click(document, 'Filter');
        const filter = await dialog('Advanced task filters');
        const priority = [...filter.querySelectorAll('label')].find(label => label.textContent.startsWith('Priority')).querySelector('select');
        set(priority, 'high');
        await click(filter, 'Apply filter');
        await wait(() => document.querySelectorAll('.tasks-card').length === 1, 'priority filter');
        await click(document, 'Filter');
        await click(await dialog('Advanced task filters'), 'Clear filter');
        await wait(() => document.querySelectorAll('.tasks-card').length === 11, 'clear filter');
        set(document.querySelector('input[type="search"]'), `${token}-no-matches`);
        await wait(() => !document.querySelector('.tasks-card'), 'no matching tasks');
        assert(document.querySelector('.tasks-groups').textContent.includes('No matching tasks'), 'No-match feedback missing');
        set(document.querySelector('input[type="search"]'), token);
        await wait(() => document.querySelectorAll('.tasks-card').length === 11, 'restore search');
        await choose('outline');
        const node = await wait(() => document.getElementById(`outline-node-${task.id}`), 'outline node');
        node.click();
        await wait(() => document.querySelector('.tasks-outline-inspector .td-inline'), 'retained inspector');
        await choose('kanban');
        assert(card(task.title), 'Kanban unavailable');
        await choose('grouped');
        assert(JSON.parse(localStorage.getItem('timetrace_user_settings')).taskView === 'grouped', 'Explicit view not remembered');
        assert(new URL(location.href).searchParams.get('q') === token, 'View switching lost search');
        assert(document.documentElement.scrollWidth <= innerWidth, 'Horizontal page overflow');
        assert(writes.length === 1, 'View/filter/inspector navigation wrote domain data');
        return { width: innerWidth, height: innerHeight, compact: narrow, initialRowHeight: initialHeight,
            visibleTasks: document.querySelectorAll('.tasks-card').length, confirmedMoveWrites: writes.length, task: task.id };
    } finally { window.fetch = native; }
}
