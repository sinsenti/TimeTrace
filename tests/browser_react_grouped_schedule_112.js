// Manual Orca probe. Load /tasks-preview?view=grouped on the isolated FastAPI daemon on 18232.
async function probeGroupedSchedule(token) {
    if (location.origin !== 'http://127.0.0.1:18232' || location.pathname !== '/tasks-preview') throw Error('Wrong scratch page');
    const check = (ok, message) => { if (!ok) throw Error(message); };
    const wait = async (label, find) => {
        for (let i = 0; i < 220; i++) {
            const result = find();
            if (result) return result;
            await new Promise(r => setTimeout(r, 35));
        }
        throw Error(`Timed out: ${label}`);
    };
    const native = window.fetch.bind(window);
    const get = async (path, body) => {
        const response = await native(path, body ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)} : {});
        check(response.ok, `${path} returned ${response.status}`);
        return response.json();
    };
    const button = (root, name) => [...(root?.querySelectorAll('button') ?? [])].find(b => b.textContent.trim() === name && !b.matches(':disabled'));
    const click = async (root, name) => (await wait(name, () => button(root, name))).click();
    const dialog = title => wait(title, () => [...document.querySelectorAll('dialog[open]')].find(d => d.querySelector('h2')?.textContent === title));
    const control = (root, label) => [...root.querySelectorAll('label')].find(l => l.childNodes[0].textContent.trim() === label)?.querySelector('input,textarea,select');
    const set = (el, value) => {
        const type = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
        Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(el, value);
        el.dispatchEvent(new Event('input', {bubbles:true}));
        el.dispatchEvent(new Event('change', {bubbles:true}));
    };
    const long = await get('/api/tasks', {title:`${token} Original`, estimated_minutes:180, tags:'#origin #seed', status:'To Do'});
    const other = await get('/api/tasks', {title:`${token} Replacement`, description:'Find this distinct replacement', estimated_minutes:null, tags:'#other', status:'Backlog'});
    const search = await wait('board controls', () => document.querySelector('input[type=search]'));
    set(document.getElementById('tasks-view'), 'grouped');
    set(search, token);
    window.dispatchEvent(new Event('pageshow'));
    const card = task => wait(task.title, () => [...document.querySelectorAll('article')].find(row => row.getAttribute('aria-label') === task.title));
    const open = async task => {
        const row = await card(task);
        check([...row.querySelectorAll('a')].some(a => new URL(a.href).pathname === `/task-inspector/${task.id}`), 'Exact current fallback');
        await click(row, 'Schedule session');
        const ui = await dialog('Schedule session');
        check(![...ui.querySelectorAll('button')].some(b => /start now|start timer/i.test(b.textContent)), 'Schedule-only, no start');
        return ui;
    };
    const writes = [], plans = [];
    let delayAndLose = false, loseTask = false, arrived = false, release;
    window.fetch = async (input, init) => {
        const request = input instanceof Request ? input : new Request(new URL(input, location.origin), init);
        const path = new URL(request.url).pathname;
        if (request.method !== 'GET') writes.push({path, method:request.method, body: await request.clone().json().catch(() => null)});
        const response = await native(input, init);
        if (loseTask && request.method === 'POST' && path === '/api/tasks') {
            check(response.ok, 'Real nested task was saved');
            throw Error('Test dropped the nested task write acknowledgement');
        }
        if (request.method === 'POST' && path === '/scheduled-sessions') {
            const saved = await response.clone().json();
            check(response.ok, 'Real plan was saved');
            plans.push(saved);
            if (delayAndLose) {
                arrived = true;
                await new Promise(r => { release = r; });
                throw Error('Test dropped the response after a real commit');
            }
        }
        return response;
    };
    const wall = (day, hours) => `2097-08-${day}T${hours}:00`;
    const shift = (ui, day) => { set(control(ui, 'Start'), wall(day,'10:00')); set(control(ui, 'End'), wall(day,'11:00')); };
    const defaults = (ui, task, tags, minutes) => {
        const start = new Date(control(ui, 'Start').value), end = new Date(control(ui, 'End').value);
        check(ui.textContent.includes(task.title) && control(ui, 'Tags').value === tags, 'Exact row attachment and tags');
        check(Math.abs(Date.now() - +start) < 120000 && (end-start) === minutes*60000, 'Current wall minute and legacy duration');
    };
    async function save(ui, task, tags, note, day) {
        await click(ui, 'Add to schedule');
        await wait('schedule acknowledgement', () => ui.textContent.includes('Schedule saved.'));
        const row = await get(`/scheduled-sessions/${plans.at(-1).id}`);
        check(row.task_id === (task?.id ?? null) && row.tags === tags && row.notes === note, 'Exact attached task, tags and note readback');
        check(Date.parse(row.start_time) === +new Date(wall(day,'10:00')) && Date.parse(row.end_time) === +new Date(wall(day,'11:00')), 'Exact schedule readback');
        await click(ui, 'Done');
    }
    try {
        let ui = await open(long);
        defaults(ui, long, '#origin #seed', 30);
        await click(ui, 'Cancel');
        await wait('pristine seed cancels without draft prompt', () => !ui.isConnected || !ui.open);
        check(!writes.length, 'Cancel sent no mutation');
        ui = await open(long);
        shift(ui, '02');
        set(control(ui, 'Plan notes'), 'Attached to original');
        await click(ui, 'Cancel');
        await click(ui, 'Keep editing');
        check(control(ui, 'Plan notes').value === 'Attached to original' && !writes.length, 'Dirty cancel retained draft');
        await save(ui, long, '#origin #seed', 'Attached to original', '02');
        ui = await open(other);
        defaults(ui, other, '#other', 15);
        await click(ui, 'Cancel');
        ui = await open(other);
        shift(ui, '07');
        set(control(ui, 'End'), wall('07', '09:00'));
        await click(ui, 'Choose a task');
        set(control(ui, 'Find a task'), long.title);
        const found = await wait('original task for invalid end', () => [...ui.querySelectorAll('button')].find(b => b.textContent.includes(long.id.slice(-8))));
        found.click();
        await wait('replacement default duration', () => +new Date(control(ui, 'End').value) === +new Date(wall('07','10:30')));
        await click(ui, 'Cancel');
        await click(ui, 'Discard changes');
        check(writes.length === 1, 'Cancel after changing assignment sent no write');
        ui = await open(long);
        shift(ui,'03');
        await click(ui, 'Choose a task');
        set(control(ui, 'Find a task'), 'distinct replacement');
        const replacement = await wait('replacement suggestion', () => [...ui.querySelectorAll('button')].find(b => b.textContent.includes(other.title) && b.textContent.includes(other.id.slice(-8))));
        replacement.click();
        await wait('reassignment applied', () => control(ui,'Tags').value === '#other');
        check(+new Date(control(ui, 'End').value) === +new Date(wall('03','11:00')), 'Reassign updates task tags, not valid times');
        await save(ui, other, '#other', '', '03');
        ui = await open(long);
        shift(ui,'04');
        await click(ui, 'Use no task');
        await save(ui, null, '#origin #seed', '', '04');
        ui = await open(long);
        shift(ui,'05');
        set(control(ui, 'Tags'), '#kept');
        set(control(ui, 'Plan notes'), 'Retained through nested editor');
        await click(ui, 'Create and attach task');
        let nested = await dialog('Create task');
        set(control(nested, 'Task title'), 'Discard this nested draft');
        await click(nested, 'Cancel');
        await wait('nested cancel settled', () => !nested.isConnected || !nested.open);
        check(control(ui, 'Plan notes').value === 'Retained through nested editor' && ui.textContent.includes(long.title) && writes.length === 3, 'Nested cancel restores draft without writes');
        await click(ui, 'Create and attach task');
        nested = await dialog('Create task');
        set(control(nested, 'Task title'), `${token} Created [25m] #fresh`);
        await click(nested, 'Save task');
        await wait('opened acknowledged attachment', () => (!nested.isConnected || !nested.open) && ui.textContent.includes(`${token} Created`));
        const task = (await get('/api/tasks?status=all')).find(task => task.title === `${token} Created`);
        check(task?.estimated_minutes === 25 && task.tags === '#fresh', 'Nested quick syntax remains server owned');
        check(control(ui, 'Tags').value === '#kept' && control(ui, 'Plan notes').value === 'Retained through nested editor', 'Create-and-attach changes only attachment');
        await save(ui, task, '#kept', 'Retained through nested editor', '05');
        ui = await open(long);
        shift(ui,'06');
        delayAndLose = true;
        await click(ui, 'Add to schedule');
        await wait('actual response held', () => arrived);
        check(!button(ui, 'Cancel') && !button(ui, 'Add to schedule') && writes.length === 6, 'Pending owns save, cancel and duplicate protection');
        release();
        await wait('loss warning', () => ui.textContent.includes('Save not confirmed'));
        await click(ui, 'Close');
        ui = await open(other);
        check(!button(ui, 'Add to schedule'), 'Another grouped row does not bypass hold');
        await click(ui, 'Check scheduled day (read only)');
        await wait('visible possible exact plan', () => ui.textContent.includes(plans.at(-1).id));
        await click(ui, 'Close and allow a new plan, not a retry');
        check(writes.length === 6, 'Recovery did not replay plan');
        delayAndLose = false;
        ui = await open(long);
        await click(ui, 'Create and attach task');
        nested = await dialog('Create task');
        set(control(nested, 'Task title'), `${token} Lost task acknowledgement`);
        loseTask = true;
        await click(nested, 'Save task');
        await wait('unconfirmed nested creation fenced', () => nested.textContent.includes('write was not confirmed'));
        check(!button(nested, 'Save task'), 'No replay inside unconfirmed nested editor');
        await click(nested, 'Close');
        await wait('original attachment retained without guessing', () => (!nested.isConnected || !nested.open) && ui.textContent.includes(long.id.slice(-8)));
        const lost = (await get('/api/tasks?status=all')).find(t => t.title === `${token} Lost task acknowledgement`);
        check(lost && !ui.textContent.includes(lost.title) && control(ui, 'Tags').value === '#origin #seed', 'Saved but unconfirmed task did not replace attachment');
        await click(ui, 'Cancel');
        check(writes.length === 7 && plans.length === 5 && writes.every(row => row.method === 'POST' && ['/scheduled-sessions','/api/tasks'].includes(row.path)), 'Exact write budget; no status, timer, recorded work or retry mutation');
        check((await get(`/api/tasks/${long.id}`)).status === 'To Do' && (await get(`/api/tasks/${other.id}`)).status === 'Backlog', 'Scheduling did not change either task status');
        check(document.documentElement.scrollWidth <= innerWidth, 'No horizontal panning');
        return {width:innerWidth, coarse:matchMedia('(pointer: coarse)').matches, plans:plans.map(row=>[row.id,row.task_id]), writes, original:long.id, other:other.id, created:task.id};
    } finally { release?.(); window.fetch = native; }
}
