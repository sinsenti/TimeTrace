// Run the built preview in Orca against isolated FastAPI on loopback :18202 (see docs).
async function probeReactAgendaDiscovery(label = 'Desktop') {
    const origin = 'http://127.0.0.1:18202';
    const key = 'timetrace.workspace.pins.v1';
    const assert = (ok, message) => { if (!ok) throw Error(message); };
    assert(location.href === `${origin}/agenda-preview`, 'Wrong scratch page');
    const api = async (url, body, method = body ? 'POST' : 'GET') => {
        const response = await fetch(url, {method, ...(body ? {headers:{'content-type':'application/json'}, body:JSON.stringify(body)} : {})});
        assert(response.ok, `${method} ${url} ${response.status}`);
        return response.status === 204 ? null : response.json();
    };
    assert(/\/react-design-review\/[^/]+\/daemon\/scratch\.db$/.test((await api('/health')).db_file), 'Wrong DB');
    const wait = async (check, message) => {
        for (let i = 0; i < 150; i++) {
            const value = check(); if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 40));
        }
        throw Error(message);
    };
    const field = name => [...document.querySelectorAll('label')].find(node => node.firstChild.textContent === name)?.querySelector('input');
    const button = (name, root = document) => [...root.querySelectorAll('button')].find(node => node.textContent.trim() === name);
    const named = (name, root = document) => [...root.querySelectorAll('[aria-label]')].find(node => node.getAttribute('aria-label') === name);
    const fill = (input, value) => {
        assert(input, `Missing input for ${value}`);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', {bubbles:true}));
        input.dispatchEvent(new Event('change', {bubbles:true}));
    };
    const create = (title, extra) => api('/api/tasks', {title, ...extra});
    const activity = document.querySelector('.activity-discovery');
    const filter = field('Filter activities');
    assert(filter && activity.contains(filter), 'Independent Filter activities control');
    const taskToTime = document.getElementById('task-search');
    const [high, low] = await Promise.all([
        create(`Orchid ${label} exact`, {priority:'high', tags:'metadata%orchid'}),
        create(`Orchid ${label} later`, {priority:'low', tags:'metadataXorchid'}),
    ]);
    const plan = await api('/scheduled-sessions', {task_id:high.id, start_time:new Date(Date.now()-120000).toISOString(),
        end_time:new Date(Date.now()+1800000).toISOString(), tags:'row%orchid'});
    const day = document.querySelector('.day-field input');
    const today = day.value;
    button('Previous day').click();
    await wait(() => day.value !== today, 'Change local date after seeding plan');
    button('Today').click();
    await wait(() => document.querySelector('.ledger')?.textContent.includes(high.title), 'Fresh day includes seeded plan');
    const tag = field('Task tag');
    const history = field('History task title');
    const originalFetch = window.fetch;
    const reads = [], taskReads = [], starts = [];
    let heldQuery, release, hasHeld = false, settledHeld = false, failTasks = false;
    window.fetch = async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.url, location.href);
        const method = init?.method ?? input.method;
        if (url.pathname === '/api/tasks/launcher') {
            reads.push(url.href);
            if (heldQuery && url.searchParams.get('q') === heldQuery && !hasHeld) {
                hasHeld = true;
                const response = await originalFetch(input, init);
                await new Promise(resolve => { release = resolve; });
                settledHeld = true;
                return response;
            }
        }
        if (method === 'GET' && /^\/api\/tasks\/[^/]+$/.test(url.pathname)) taskReads.push(url.pathname);
        if (url.pathname === `/api/tasks/${low.id}` && failTasks) return new Response('Unavailable', {status:503});
        if (method === 'POST' && url.pathname === '/timers') starts.push(await (typeof input === 'string' ? JSON.parse(init.body) : input.clone().json()));
        return originalFetch(input, init);
    };
    const group = priority => document.querySelector(`#activity-priority-${priority}`);
    const pinIds = () => JSON.parse(localStorage.getItem(key) ?? '[]');
    const primePins = ids => {
        localStorage.setItem(key, JSON.stringify(ids));
        window.dispatchEvent(new Event('timetrace:pins-changed'));
    };
    try {
        primePins([]);
        fill(taskToTime, 'Independent launcher');
        fill(history, `Orchid ${label}`);
        fill(filter, `Orchid ${label}`);
        await wait(() => group('high')?.textContent.includes(high.title) && group('low')?.textContent.includes(low.title), 'Two priority groups');
        const highGroup = () => [...activity.querySelectorAll('button')].find(node => node.getAttribute('aria-controls') === 'activity-priority-high');
        highGroup().click();
        await wait(() => highGroup().getAttribute('aria-expanded') === 'false' && group('high').hidden, 'Group collapse hides actions');
        highGroup().click();
        await wait(() => !group('high').hidden, 'Group expands again');
        assert(group('high').textContent.includes('Scheduled now'), 'Scheduled hint rendered');
        const priority = activity.querySelector('select');
        priority.value = 'low';
        priority.dispatchEvent(new Event('change', {bubbles:true}));
        await wait(() => group('low')?.textContent.includes(low.title) && !group('high'), 'Priority filter selects one group');
        priority.value = 'all';
        priority.dispatchEvent(new Event('change', {bubbles:true}));
        fill(tag, '  METADATA%orchid  ');
        await wait(() => group('high')?.textContent.includes(high.title) && !group('low'), 'Task tag filters priority results literally');
        assert(!document.querySelector('.ledger'), 'A metadata-only task tag does not match a saved plan');
        fill(tag, 'row%orchid');
        await wait(() => activity.textContent.includes('No matching activities.') && document.querySelector('.ledger')?.textContent.includes(high.title),
            'Saved row tag matches the ledger, not the task');
        fill(tag, '');
        heldQuery = high.title;
        fill(filter, high.title);
        await wait(() => release, 'Obsolete search response held');
        fill(filter, low.title);
        await wait(() => group('low')?.textContent.includes(low.title) && !group('high'), 'Latest activity filter wins');
        release();
        await wait(() => settledHeld, 'Obsolete search response released');
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        assert(group('low')?.textContent.includes(low.title) && !group('high'), 'Late search result cannot replace latest filter');
        // The API may suggest a typo, but filter-only discovery never presents it for launch.
        const fuzzyQuery = `Orhid ${label} exact`;
        const fuzzy = await api(`/api/tasks/launcher?q=${encodeURIComponent(fuzzyQuery)}&view=priority&limit=20`);
        assert(fuzzy.suggestions.some(task => task.id === high.id && task.match_kind === 'fuzzy'), 'Synthetic close match exists');
        fill(filter, fuzzyQuery);
        await wait(() => activity.textContent.includes('No matching activities.'), 'Discovery suppresses fuzzy matches');
        assert(starts.length === 0, 'No timer written by filters');
        fill(filter, high.title);
        const start = await wait(() => {
            const control = named(`Start timer for ${high.title}`, activity);
            return control && !control.disabled && control;
        }, 'Explicit Start enabled');
        const details = named(`Task details for ${high.title}`, activity);
        assert(details?.getAttribute('href') === `/tasks-detail/${high.id}` && (await fetch(details.href)).ok, 'Owning task detail route is reachable');
        const pauseWhenIdle = document.querySelector('.launch-idle input');
        if (pauseWhenIdle.checked) pauseWhenIdle.click();
        await wait(() => !pauseWhenIdle.checked, 'Shared pause-when-idle preference changed');
        start.click();
        await wait(() => activity.textContent.includes(`${high.title}: recording.`), 'Priority launch acknowledged');
        const firstTimer = (await api('/timers')).timers.find(timer => timer.task_id === high.id);
        assert(firstTimer && firstTimer.scheduled_session_id == null && starts.length === 1 && starts[0].pause_when_idle === false,
            'Explicit priority Start shared the checkbox but did not attach scheduled plan');
        assert(filter.value === high.title && taskToTime.value === 'Independent launcher' && history.value === `Orchid ${label}`,
            'Priority acknowledgement preserves all three input owners');
        const manager = button('Manage pins', activity);
        manager.click();
        const dialog = await wait(() => document.querySelector('dialog[open].pin-manager'), 'Pin manager opens');
        const search = field('Find an activity to pin');
        assert(dialog && document.activeElement === search, 'Manager opens and focuses its independent search');
        for (const task of [low, high]) {
            fill(search, task.title);
            (await wait(() => named(`Pin ${task.title}`, dialog), 'Explicit pin action')).click();
            await wait(() => named(`Unpin ${task.title}`, dialog), 'Pin appears in manager');
        }
        assert(JSON.stringify(pinIds()) === JSON.stringify([low.id, high.id]), 'Storage retains insertion order');
        button('Close', dialog).click();
        await wait(() => document.activeElement === manager, 'Close restores Manage pins focus');
        button('Pinned activities', activity).click();
        const pinnedStart = await wait(() => named(`Start timer for ${low.title}`, activity), 'Pinned Start enabled');
        assert([...activity.querySelectorAll('.activity-rows > li')].filter(row => row.getClientRects().length).map(row => row.querySelector('strong')?.textContent).join('|') ===
            `${low.title}|${high.title}`, 'Pinned view preserves order independently of filters');
        failTasks = true;
        pinnedStart.click();
        await wait(() => activity.textContent.includes('Could not refresh some pins.'), 'Stale metadata refuses pinned Start');
        assert(starts.length === 1, 'Failed metadata read sent no new Start');
        failTasks = false;
        button('Retry pinned activities', activity).click();
        (await wait(() => named(`Start timer for ${low.title}`, activity), 'Pinned task available after retry')).click();
        await wait(() => activity.textContent.includes(`${low.title}: check the timer bar.`), 'Pinned Start acknowledged');
        const secondTimer = (await api('/timers')).timers.find(timer => timer.task_id === low.id);
        assert(secondTimer && secondTimer.scheduled_session_id == null && starts.length === 2 && !('pause_when_idle' in starts[1]) &&
            starts.every(body => !('scheduled_session_id' in body) && !('start_time' in body) && !('notes' in body)), 'Only explicit task Starts, without inherited context');
        const unknown = crypto.randomUUID();
        primePins([low.id, unknown, high.id]);
        await wait(() => activity.textContent.includes(`Task unavailable · ${unknown.slice(-8)}`), 'Unknown pin is shown without Start');
        const fillers = await Promise.all(Array.from({length:18}, (_, i) => create(`Pinned ${label} fixture ${i}`, {})));
        taskReads.length = 0;
        primePins([low.id, ...fillers.map(task => task.id), high.id, unknown]);
        manager.click();
        const modal = await wait(() => document.querySelector('dialog[open].pin-manager'), 'Pin manager opens for pagination');
        await wait(() => modal.textContent.includes('1–20 of 21') && named(`Unpin ${high.title}`, modal), 'Manager first page only');
        assert(!taskReads.includes(`/api/tasks/${unknown}`), 'Do not even read pin 21 before advancing the page');
        button('Next', modal).click();
        const remove = await wait(() => named(`Unpin unavailable task ${unknown.slice(-8)}`, modal), 'Unavailable shortcut on page two');
        assert(!named(`Unpin ${low.title}`, modal) && modal.textContent.includes('21–21 of 21'), 'Manager second page does not display earlier rows');
        const realSetItem = Storage.prototype.setItem;
        try {
            Storage.prototype.setItem = function (storageKey, value) {
                if (this === localStorage && storageKey === key) throw new DOMException('test quota', 'QuotaExceededError');
                return realSetItem.call(this, storageKey, value);
            };
            remove.click();
            await wait(() => modal.textContent.includes('The pin change could not be saved.'), 'Storage failure explained in manager');
            assert(pinIds().at(-1) === unknown && modal.contains(remove), 'Failed write leaves old shortcut intact');
        } finally { Storage.prototype.setItem = realSetItem; }
        remove.click();
        await wait(() => modal.textContent.includes('Pinned on this browser (20)') && named(`Unpin ${low.title}`, modal), 'Removing last page clamps to first');
        assert(pinIds().length === 20 && (await api(`/api/tasks/${low.id}`)).id === low.id, 'Unpin changes storage, not task data');
        button('Close', modal).click();
        await wait(() => document.activeElement === manager, 'Manager closes before testing invalid storage');
        localStorage.setItem(key, '{malformed');
        window.dispatchEvent(new Event('timetrace:pins-changed'));
        await wait(() => activity.textContent.includes('Saved pins are unavailable; existing storage is unchanged.'), 'Malformed storage explicitly blocked');
        assert(localStorage.getItem(key) === '{malformed', 'Unreadable storage was not overwritten');
        primePins([low.id, high.id]);
        button('By priority', activity).click();
        assert(filter.value === high.title && tag.value === '', 'Priority view and shared tag remain independent of manager');
        assert(document.documentElement.scrollWidth <= innerWidth, 'No viewport overflow');
        assert(reads.length && reads.every(url => new URL(url).searchParams.get('limit') === '20'), 'Every preview launcher search is bounded');
        return { label, width: innerWidth, high: high.id, low: low.id, query: filter.value, plan: plan.id,
            firstTimer: firstTimer.id, secondTimer: secondTimer.id, starts, boundedLauncherReads: reads.length, pinned: pinIds() };
    } finally { window.fetch = originalFetch; }
}
