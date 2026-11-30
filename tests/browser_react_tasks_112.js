// Manual Orca probe: evaluate at /tasks-preview on the isolated daemon, not on a personal DB.
// Use a distinct token at desktop and at 390px. API seed and assertions use the real daemon.
async function probeReactTasks(token, phase) {
    if (location.origin !== 'http://127.0.0.1:18232' || location.pathname !== '/tasks-preview') throw Error('Wrong scratch origin/route');
    const assert = (condition, message) => { if (!condition) throw Error(message); };
    const wait = async (fn, label) => {
        for (let i = 0; i < 300; i++) {
            const value = fn();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 40));
        }
        throw Error(`Timed out: ${label}`);
    };
    const native = window.fetch.bind(window);
    const http = async (path, body, method = body ? 'POST' : 'GET') => {
        const response = await native(path, { method, ...(body && { headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body) }) });
        assert(response.ok, `${method} ${path}: ${response.status}`);
        return response.status === 204 ? undefined : response.json();
    };
    const select = (element, val) => {
        const prototype = Object.getPrototypeOf(element);
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, val);
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const button = (name, root = document) => [...root.querySelectorAll('button')].find(el => el.textContent.trim() === name && !el.disabled);
    const click = async (name, root = document) => (await wait(() => button(name, root), name)).click();
    const dialog = (title) => wait(() => [...document.querySelectorAll('dialog[open]')].find(el => el.querySelector('h2').textContent === title), title);
    const field = (dialog, label) => [...dialog.querySelectorAll('label')].find(el => el.childNodes[0].textContent.trim() === label)?.querySelector('input, select, textarea');
    const workspace = () => document.querySelector('section[aria-label="Kanban board"], section[aria-label="Grouped task list"], section[aria-label="Task hierarchy"]');
    const card = (title) => [...(workspace()?.querySelectorAll('article') ?? [])].find(el => el.getAttribute('aria-label') === title);
    const getBoard = () => http('/api/tasks?status=all&sort=smart_gap_filler');
    const parentTitle = `${token} Field notes`;
    const childTitle = `${token} Index cards`;
    const statuses = await http('/api/tasks/statuses');
    const column = name => statuses.find(row => row.name === name);
    assert(column('Done').is_hide_by_default, 'Expected default hidden Done');
    const hidden = await http('/api/tasks', { title: `${token} Hidden task`, status: 'Done', tags: '#field112' });
    await wait(workspace, 'board read');
    const search = document.querySelector('input[type="search"]');
    select(search, token);
    await wait(() => workspace()?.textContent.includes('No matching tasks'), 'empty search');
    assert(!card(hidden.title), 'Hidden status leaked into board');
    await click('Create task');
    const create = await dialog('Create task');
    const [more, settings, subtasks] = create.querySelectorAll('details');
    const scroll = create.querySelector('.task-editor-scroll');
    const actions = () => ['Cancel', 'Save task'].map(name => button(name, create));
    const actionsVisible = () => actions().every(el => {
        const {left, top, width, height} = el.getBoundingClientRect();
        return top >= 0 && top + height <= innerHeight && el.contains(document.elementFromPoint(left + width / 2, top + height / 2));
    });
    assert(document.activeElement === field(create, 'Task title'), 'Task title did not receive focus');
    assert(!more.open && !settings.open && !subtasks.open && scroll.scrollTop === 0, 'Create task should start compact');
    assert(actionsVisible(), 'Create task actions must be visible without scrolling');
    const title = field(create, 'Task title');
    select(title, `${parentTitle} [45m] !high #fie`);
    await click('#field112', create);
    assert(title.value.includes('#field112'), 'Title did not insert the existing tag');
    await new Promise(resolve => requestAnimationFrame(resolve));
    const defaultTags = field(create, 'Default tags');
    defaultTags.focus();
    select(defaultTags, 'fie');
    await click('#field112', create);
    assert(defaultTags.value.trim() === '#field112', 'Default tags did not complete a bare token');
    select(field(create, 'Status'), 'Scheduled');
    more.querySelector('summary').click();
    assert(!settings.open, 'Opening task details must not expand recurrence/review/color');
    const description = field(create, 'Description');
    const shortHeight = description.clientHeight;
    select(description, 'one\ntwo\nthree\nfour\nfive');
    await new Promise(resolve => requestAnimationFrame(resolve));
    if (CSS.supports('field-sizing', 'content')) assert(description.clientHeight > shortHeight, 'Description did not grow');
    select(description, 'Synthetic optional details');
    select(create.querySelector('[aria-label="Pick target day from calendar"]'), '2091-01-29');
    const due = field(create, 'Due day (local time)');
    select(due, '2091-02-01 14:45');
    select(create.querySelector('[aria-label="Pick due day (local time) from calendar"]'), '2091-02-02');
    assert(due.value === '2091-02-02 14:45', 'Calendar selection discarded the entered due time');
    subtasks.querySelector('summary').click();
    scroll.scrollTop = scroll.scrollHeight;
    assert(scroll.scrollTop > 0 && actionsVisible(), 'Expanding and scrolling the task form hid its actions');
    select(field(create, 'Subtask title'), childTitle);
    await click('Add subtask', create);
    more.querySelector('summary').click();
    subtasks.querySelector('summary').click();
    await click('Save task', create);
    await wait(() => !create.open, 'task save acknowledgement');
    if (phase !== 'compact-editor') await wait(() => card(parentTitle) && card(childTitle), 'quick add cards');
    const board = await getBoard();
    const parent = board.find(row => row.title === parentTitle);
    const child = board.find(row => row.title === childTitle);
    assert(parent.estimated_minutes === 45 && parent.priority === 'high' && parent.tags === '#field112', 'Server title parsing');
    assert(child.parent_id === parent.id && child.tags === parent.tags, 'Exact child parent/tags');
    assert(parent.description === 'Synthetic optional details', 'Collapsing optional details lost the draft');
    assert(parent.assigned_date === '2091-01-29' && +new Date(parent.due_date) === +new Date('2091-02-02T14:45'), 'Calendar days did not save precisely');
    if (phase === 'compact-editor') return {width: innerWidth, height: innerHeight, parent: parent.id, child: child.id};
    await click('Filter');
    const filter = await dialog('Advanced task filters');
    select(field(filter, 'Priority'), 'high');
    await click('Apply filter', filter);
    await wait(() => card(parentTitle) && !card(childTitle), 'advanced filter');
    await click('Filter · ON');
    await click('Clear filter', await dialog('Advanced task filters'));
    await wait(() => card(childTitle), 'filter cleared');
    select(document.getElementById('tasks-view'), 'outline');
    select(search, childTitle);
    const node = title => button(title, workspace());
    await wait(() => node(parentTitle) && node(childTitle) && workspace().textContent.includes('Parent context'), 'outline ancestor context');
    select(search, token);
    await click(`Collapse ${parentTitle}`);
    await wait(() => !node(childTitle), 'collapsed hierarchy');
    await click(`Expand ${parentTitle}`);
    select(document.getElementById('tasks-view'), 'grouped');
    select(search, token);
    await wait(() => card(parentTitle) && card(childTitle), 'grouped list');
    const detail = new URL(card(parentTitle).querySelector('a').href);
    assert(detail.pathname === '/task-detail-preview' && detail.searchParams.get('task') === parent.id && detail.searchParams.get('return') === `/tasks-preview?view=grouped&q=${token}`, 'Exact detail and return context');
    const schedule = [...document.querySelectorAll('a')].find(a => a.textContent === 'Schedule / Timer in current task' && a.closest('article')?.getAttribute('aria-label') === parentTitle);
    assert(schedule && new URL(schedule.href).pathname === `/task-inspector/${parent.id}`, 'Schedule / Timer remains on the exact current owner');
    const fallback = new URL([...document.querySelectorAll('a')].find(a => a.textContent === 'Back to current Tasks').href);
    assert(fallback.pathname === '/tasks' && fallback.searchParams.get('q') === token && fallback.searchParams.get('view') === 'grouped', 'Exact same-data fallback URL');

    const future = { start_time: '2099-02-02T10:00:00Z', end_time: '2099-02-02T11:00:00Z' };
    const own = await http('/sessions', { ...future, task_id: parent.id, notes: 'own future session' });
    const childSession = await http('/sessions', { ...future, task_id: child.id });
    const protectedPlan = await http('/scheduled-sessions', { ...future, task_id: parent.id });
    const work = await http('/recorded-work', { task_id: parent.id, start_time: '2000-02-02T10:00:00Z', end_time: '2000-02-02T11:00:00Z' });
    const puts = [], clears = [];
    let failRefresh = false;
    window.fetch = async (input, init) => {
        const req = input instanceof Request ? input : new Request(new URL(input, location.origin), init);
        const path = new URL(req.url).pathname;
        if (path === `/api/tasks/${parent.id}` && req.method === 'PUT') {
            puts.push(await req.clone().json());
            const response = await native(input, init);
            failRefresh = true; // Force the first post-ACK status refresh to fail, not the write.
            return response;
        }
        if (path === '/api/tasks/statuses' && req.method === 'GET' && failRefresh) {
            failRefresh = false;
            return new Response('{}', { status: 503, headers: {'Content-Type': 'application/json'} });
        }
        if (path === `/api/tasks/${parent.id}/clear-scheduled-sessions` && req.method === 'POST') clears.push(await req.clone().json());
        return native(input, init);
    };
    try {
        await click(`Move ${parentTitle}`, card(parentTitle));
        const move = await dialog('Move task');
        select(field(move, 'Destination status'), column('Done').id);
        await click('Move task', move);
        let policy = await dialog('Task completed');
        assert(policy.textContent.includes('Plan (clear unavailable)'), 'Explicit plan distinguished');
        await click('Keep them', policy);
        await wait(() => !card(parentTitle), 'completed hidden after refresh');
        assert(puts.length === 1 && clears.length === 0, 'Keep/failed refresh must not replay a status write or clear');
        assert((await http(`/sessions/${own.id}`)).id === own.id && (await http(`/sessions/${childSession.id}`)).id === childSession.id, 'Keep preserves own and child sessions');
        assert((await http(`/api/tasks/${parent.id}`)).status === 'Done', 'Saved Done despite failed refresh');
        await http(`/api/tasks/${parent.id}`, { status: 'Scheduled' }, 'PUT');
        // Reconcile an external edit with the same supported read path as a return from Task details.
        window.dispatchEvent(new Event('pageshow'));
        await wait(() => card(parentTitle)?.querySelector('button:not([disabled])'), 'updated task after page return');
        await click(`Move ${parentTitle}`, card(parentTitle));
        const leave = await dialog('Move task');
        select(field(leave, 'Destination status'), column('To Do').id);
        await click('Move task', leave);
        policy = await dialog('Task status changed');
        const ownControl = [...policy.querySelectorAll('label')].find(row => row.textContent.includes('own future session')).querySelector('input');
        ownControl.click();
        [...policy.querySelectorAll('label')].find(row => row.textContent.includes('on subtasks')).querySelector('input').click();
        await click('Clear selected schedules', policy);
        await wait(() => !document.querySelector('dialog[open]'), 'completion save');
        assert(puts.length === 2 && clears.length === 1 && !clears[0].session_ids.length && clears[0].include_subtasks, 'Exact independent subtree clear scope');
        assert((await native(`/sessions/${childSession.id}`)).status === 404, 'Only selected subtree cleared');
        assert((await http(`/sessions/${own.id}`)).id === own.id, 'Unselected own session preserved');
        assert((await http(`/scheduled-sessions/${protectedPlan.id}`)).id === protectedPlan.id, 'Explicit plan preserved');
        assert((await http(`/recorded-work/${work.id}`)).id === work.id, 'Recorded work preserved');
    } finally { window.fetch = native; }
    assert(document.documentElement.scrollWidth <= innerWidth, 'Tasks must not require horizontal panning');
    return { token, parent: parent.id, child: child.id, detail: detail.href, fallback: fallback.href,
        width: innerWidth, coarse: matchMedia('(pointer: coarse)').matches, writes: puts.length, clears };
}
