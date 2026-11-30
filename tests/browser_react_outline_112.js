// Evaluate in Orca on the disposable #112 FastAPI daemon; use a new token for each run.
async function probeReactOutline(token) {
    if (location.origin !== 'http://127.0.0.1:18232' || location.pathname !== '/tasks-preview') throw Error('Wrong scratch page');
    const check = (ok, message) => { if (!ok) throw Error(message); };
    const wait = async (label, read) => {
        for (let i = 0; i < 200; i++) {
            const value = read();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 35));
        }
        throw Error(`Timed out: ${label}`);
    };
    const http = async (path, body) => {
        const response = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
        check(response.ok, `${path} returned ${response.status}`);
        return response.json();
    };
    const button = (root, name) => [...(root?.querySelectorAll('button') ?? [])].find(el => el.textContent.trim() === name && !el.disabled);
    const click = async (root, name) => (await wait(name, () => button(root, name))).click();
    const value = (el, text) => {
        const type = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
        Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(el, text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const field = (root, name) => [...root.querySelectorAll('label')].find(el => el.childNodes[0].textContent.trim() === name)?.querySelector('input, textarea, select');
    const panel = () => document.querySelector('[aria-label="Inline task inspector"]');
    const hierarchy = () => document.querySelector('[aria-label="Task hierarchy"]');
    const search = await wait('task controls', () => document.querySelector('input[type=search]'));
    const parent = await http('/api/tasks', { title: `${token} Parent #bench`, status: 'Scheduled' });
    const child = await http('/api/tasks', { title: `${token} Child`, parent_id: parent.id });
    const future = { start_time: '2099-02-02T10:00:00Z', end_time: '2099-02-02T11:00:00Z' };
    const old = await http('/sessions', { ...future, task_id: parent.id, notes: 'Own legacy session' });
    const plan = await http('/scheduled-sessions', { ...future, task_id: parent.id });
    const descendant = await http('/sessions', { ...future, task_id: child.id });
    window.dispatchEvent(new Event('pageshow'));
    value(document.getElementById('tasks-view'), 'outline');
    value(search, token);
    await wait('outline hierarchy', hierarchy);
    await click(hierarchy(), parent.title);
    await wait('selected inline editor', () => panel()?.querySelector('h2#task-properties'));
    check(field(panel(), 'Task title (quick syntax supported)').value === parent.title, 'Exact selected task');
    const description = field(panel(), 'Description');
    value(description, `${token} dirty draft`);
    await click(hierarchy(), child.title);
    const discard = await wait('dirty change confirmation', () => document.querySelector('dialog[open]'));
    await click(discard, 'Cancel');
    check(field(panel(), 'Description').value === `${token} dirty draft`, 'Cancel must keep draft');
    check(button(hierarchy(), parent.title).getAttribute('aria-current') === 'true', 'Cancel must keep selected node');
    await click(hierarchy(), `Collapse ${parent.title}`);
    value(document.getElementById('tasks-view'), 'grouped');
    await wait('hidden inspector in grouped view', () => panel().hidden);
    value(document.getElementById('tasks-view'), 'outline');
    await wait('restored outline', () => !panel().hidden);
    check(!button(hierarchy(), child.title), 'Switching view must retain expansion');
    check(field(panel(), 'Description').value === `${token} dirty draft`, 'Switching view must retain the draft');
    value(search, child.title);
    await wait('filtered ancestor can expose the matching child', () => button(hierarchy(), child.title));
    await click(hierarchy(), child.title);
    await click(await wait('discard before child', () => document.querySelector('dialog[open]')), 'Discard changes');
    await wait('exact child receipt', () => field(panel(), 'Task title (quick syntax supported)')?.value === child.title);
    await click(hierarchy(), parent.title);
    await wait('returned exact parent', () => field(panel(), 'Task title (quick syntax supported)')?.value === parent.title);
    value(search, token);
    value(field(panel(), 'Description'), `${token} saved inline`);
    value(field(panel(), 'Status'), 'To Do');
    const nativeFetch = window.fetch;
    let release, reached = false, updates = 0;
    const hold = new Promise(resolve => { release = resolve; });
    window.fetch = async (input, init) => {
        const req = input instanceof Request ? input : new Request(new URL(input, location.origin), init);
        const update = req.method === 'PUT' && new URL(req.url).pathname === `/api/tasks/${parent.id}`;
        if (update) updates++;
        const response = await nativeFetch(input, init);
        if (update) { reached = true; await hold; }
        return response;
    };
    try {
        await click(panel(), 'Save task changes');
        await wait('held real update acknowledgement', () => reached);
        if (button(hierarchy(), `Expand ${parent.title}`)) await click(hierarchy(), `Expand ${parent.title}`);
        await click(hierarchy(), child.title);
        await wait('pending prevents ownership change', () => panel().textContent.includes('Wait for the current task action'));
        check(button(hierarchy(), parent.title).getAttribute('aria-current') === 'true', 'Pending save must keep same owner');
        check(updates === 1, 'Pending change must not submit another write');
    } finally { release(); window.fetch = nativeFetch; }
    const policy = await wait('inline completion policy', () => document.querySelector('dialog[open]'));
    check(policy.textContent.includes('Own legacy') || policy.textContent.includes('legacy'), 'Policy should distinguish legacy scope');
    const ownCheck = [...policy.querySelectorAll('input[type=checkbox]')].find(el => el.checked && !el.disabled);
    if (ownCheck) ownCheck.click();
    const subtree = [...policy.querySelectorAll('input[type=checkbox]')].find(el => /subtasks|descendant/i.test(el.parentElement.textContent));
    check(subtree, 'Separate descendant scope');
    subtree.click();
    const clear = [...policy.querySelectorAll('button')].find(b => /^Clear /i.test(b.textContent.trim()) && !b.disabled);
    check(clear, 'Explicit clear action');
    clear.click();
    await wait('dismissed acknowledged policy', () => !document.querySelector('dialog[open]'));
    const saved = await http(`/api/tasks/${parent.id}`);
    check(saved.description === `${token} saved inline` && saved.status === 'To Do', 'Saved inline fields from exact task');
    await http(`/sessions/${old.id}`);
    await http(`/scheduled-sessions/${plan.id}`);
    check((await fetch(`/sessions/${descendant.id}`)).status === 404, 'Only selected subtree cleared');
    if (button(hierarchy(), `Collapse ${parent.title}`)) await click(hierarchy(), `Collapse ${parent.title}`);
    check(!button(hierarchy(), child.title), 'Collapsed branch must hide child');
    const local = [...panel().querySelectorAll('a')];
    const current = local.find(a => a.textContent.includes('Open current exact task'));
    const detail = new URL(local.find(a => a.textContent.includes('Open full Task details')).href);
    check([`/task-inspector/${parent.id}`, `/tasks-detail/${parent.id}`].includes(new URL(current.href).pathname) &&
        current.target === '_blank', 'Current fallback stays on the exact ID');
    check(detail.searchParams.get('task') === parent.id && new URL(detail.searchParams.get('return'), location.origin).searchParams.get('selected') === parent.id, 'Full details exact return context');
    const selected = new URL(location.href).searchParams.get('selected');
    check(selected === parent.id && search.value === token, 'Outline selection and search in return context');
    await click(panel(), 'Back to hierarchy');
    await wait('hierarchy receives focus without closing the editor', () => document.activeElement.id === `outline-node-${parent.id}`);
    const beside = panel().getBoundingClientRect().left > hierarchy().getBoundingClientRect().left;
    check(beside === (innerWidth >= 960), 'Desktop alongside and narrow stacked');
    check(document.documentElement.scrollWidth <= innerWidth, 'Outline must not require horizontal panning');
    return { parent: parent.id, child: child.id, width: innerWidth, coarse: matchMedia('(pointer: coarse)').matches,
        selected, beside, scrollWidth: document.documentElement.scrollWidth };
}
