/* Orca probe for #92 contextual plan actions, against the isolated real daemon only. */
async function reactPlanContextFixture() {
    const assert = (condition, message) => { if (!condition) throw Error(message); };
    assert(location.origin === 'http://127.0.0.1:18201' && location.pathname === '/agenda-preview', 'Wrong preview origin');
    const api = async (path, body, method = body ? 'POST' : 'GET') => {
        const response = await fetch(path, {method, ...(body && {headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)})});
        if (!response.ok) throw Error(`${method} ${path}: ${response.status} ${await response.text()}`);
        return response.json();
    };
    assert(/\/react-design-review\/slice-92-plan-context[^/]*\/daemon\/scratch\.db$/.test((await api('/health')).db_file), 'Not a disposable daemon');
    const wait = async (pick, label) => {
        for (let i = 0; i < 200; i++) {
            const found = pick();
            if (found) return found;
            await new Promise(resolve => setTimeout(resolve, 25));
        }
        throw Error(`Missing ${label ?? pick}`);
    };
    const node = (selector, text, root = document) => [...root.querySelectorAll(selector)].find(n => n.textContent.trim() === text);
    const button = (text, root) => node('button:not(:disabled)', text, root);
    const fill = (input, value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', {bubbles:true}));
        input.dispatchEvent(new Event('change', {bubbles:true}));
    };
    const at = (day, time) => new Date(`${day}T${time}`).toISOString();
    const show = async (day, note) => {
        const input = document.querySelector('input[type=date]');
        if (input.value === day) {
            button('Previous day').click();
            await wait(() => input.value !== day);
        }
        fill(input, day);
        const row = await wait(() => [...document.querySelectorAll('.ledger button')].find(n => n.textContent.includes(note)));
        row.click();
    };
    const timers = async () => (await api('/timers')).timers;
    const planRead = id => api(`/scheduled-sessions/${id}`);
    const startRequests = [];
    let lose = false;
    const realFetch = window.fetch;
    window.fetch = async (request, ...options) => {
        const url = new URL(request.url ?? request, location.href);
        const isStart = request.method === 'POST' && url.pathname === '/timers';
        if (isStart) startRequests.push(await request.clone().json());
        const response = await realFetch(request, ...options);
        if (isStart && lose && response.ok) throw TypeError('Synthetic lost Start response after real commit');
        return response;
    };
    return {assert, api, wait, node, button, fill, at, show, timers, planRead, startRequests,
        dropStart: () => {lose = true;}, restore: () => {window.fetch = realFetch;}};
}

async function probeReactAgendaPlanContext(loseExtension = false) {
    const p = await reactPlanContextFixture();
    const {assert, api, wait, node, button, fill, at, show, timers, planRead, startRequests} = p;
    const day = '2098-11-17', alternateDay = '2098-11-18';
    const title = `Context real ${crypto.randomUUID()}`;
    const newOther = `Independent ${crypto.randomUUID()}`;
    const task = await api('/api/tasks', {title});
    const other = await api('/api/tasks', {title:newOther});
    const p1 = await api('/scheduled-sessions', {task_id:task.id, start_time:at(day,'09:00'), end_time:at(day,'10:00'), tags:'synthetic', notes:'Synthetic plan note'});
    const p2 = await api('/scheduled-sessions', {task_id:task.id, start_time:at(alternateDay,'09:00'), end_time:at(alternateDay,'11:00')});
    const independent = (await api('/timers', {task_id:other.id, operation_id:crypto.randomUUID()})).timer;
    const timerRoot = document.querySelector('.timer-panel');
    try {
        button('Refresh timers', timerRoot).click();
        await show(day, title);
        (await wait(() => button('Start working', document.querySelector('#entry-details')), 'Start working from real plan')).click();
        let link = await wait(() => {
            const href = node('a', 'Open linked plan', timerRoot);
            return href && new URL(href.href).searchParams.get('entry') === p1.id && href;
        }, 'linked plan destination');
        let url = new URL(link.href);
        assert(url.pathname === '/agenda-view' && url.searchParams.get('date') === day && url.searchParams.get('entry') === p1.id,
            'Destination did not identify the exact linked plan and local date');
        assert(link.target === '_blank', 'Opening the linked plan would replace the preview with its independent drafts');
        assert(timerRoot.textContent.includes('Current schedule:'), 'Selected timer does not show current schedule');
        assert(startRequests.length === 1 && startRequests[0].scheduled_session_id === p1.id &&
            startRequests[0].expected_plan_revision === p1.revision && !('expected_projection_revision' in startRequests[0]) &&
            startRequests[0].tags === p1.tags && startRequests[0].notes === p1.notes, 'Start did not send the exact real plan checkpoint');
        const initial = (await timers()).find(t => t.task_id === task.id);
        assert(initial.scheduled_session_id === p1.id, 'Daemon did not link explicitly selected plan');
        (await wait(() => button('Pause', timerRoot))).click();
        await wait(() => button('Resume', timerRoot));
        const paused = (await timers()).find(t => t.id === initial.id);
        await show(alternateDay, title);
        p.dropStart();
        (await wait(() => button('Start working', document.querySelector('#entry-details')))).click();
        (await wait(() => button('Check saved operation', timerRoot))).click();
        await wait(() => timerRoot.textContent.includes('association and paused/frozen state were not changed'));
        link = await wait(() => node('a', 'Open linked plan', timerRoot));
        url = new URL(link.href);
        assert(url.searchParams.get('entry') === p1.id && url.searchParams.get('date') === day, 'Context followed the inspected rather than associated plan');
        const after = await timers();
        const stillPaused = after.filter(t => t.task_id === task.id);
        assert(stillPaused.length === 1 && stillPaused[0].id === paused.id && stillPaused[0].state === 'paused' &&
            stillPaused[0].revision === paused.revision && stillPaused[0].scheduled_session_id === p1.id, 'Existing timer resumed, changed association, or duplicated');
        assert(after.find(t => t.id === independent.id)?.revision === independent.revision && startRequests.length === 2 &&
            startRequests[1].scheduled_session_id === p2.id, 'Independent timer changed, or recovery replayed Start');
        const beforeExtend = await planRead(p1.id);
        const launcher = await wait(() => button('Extend current schedule', timerRoot));
        launcher.click();
        const dialog = await wait(() => document.querySelector('dialog[open]'));
        fill(dialog.querySelector('input[type=datetime-local]'), `${day}T12:00`);
        button('Preview extension', dialog).click();
        assert((await planRead(p1.id)).revision === beforeExtend.revision, 'Preview wrote before Apply');
        const fetchBeforeExtension = window.fetch;
        let extensionWrites = 0;
        window.fetch = async (request, ...options) => {
            const result = await fetchBeforeExtension(request, ...options);
            if (request.method === 'POST' && new URL(request.url).pathname.endsWith('/extend')) {
                extensionWrites++;
                if (loseExtension && result.ok) throw TypeError('Synthetic lost extension response after real commit');
            }
            return result;
        };
        button('Apply extension', dialog).click();
        if (loseExtension) {
            (await wait(() => button('Check operation (read only)', dialog))).click();
        }
        await wait(() => dialog.textContent.includes('Extension saved.'));
        assert(extensionWrites === 1, 'Extension recovery did not retain its read-only receipt path');
        const saved = await planRead(p1.id);
        const untouched = await planRead(p2.id);
        assert(Date.parse(saved.end_time) === Date.parse(at(day,'12:00')) && saved.original_end === beforeExtend.original_end &&
            untouched.revision === p2.revision, 'Extension changed the wrong plan or rewrote the original');
        button('Done', dialog).click();
        await wait(() => document.activeElement === launcher, 'focus restoration to timer extension');
        const layout = {width:innerWidth, documentWidth:document.documentElement.scrollWidth,
            openHeight:link.getBoundingClientRect().height, extendHeight:launcher.getBoundingClientRect().height};
        assert(layout.documentWidth <= layout.width && layout.openHeight >= 40 && layout.extendHeight >= 40, 'Overflow or undersized timer plan targets');
        return {result:'PASS', day, realPlan:p1.id, otherPlan:p2.id, pausedTimer:paused.id, layout, destination:link.href, loseExtension};
    } finally {p.restore();}
}

async function probeReactAgendaProjectionStart() {
    const p = await reactPlanContextFixture();
    const {assert, api, wait, node, button, at, show, timers, planRead, startRequests} = p;
    const day = '2098-12-02', next = '2098-12-03';
    const title = `Context projection ${crypto.randomUUID()}`;
    const task = await api('/api/tasks', {title, is_recurring:true, recurrence_rrule:'FREQ=DAILY;COUNT=2',
        recurrence_dtstart:at(day,'09:00'), recurrence_duration_minutes:30,
        recurrence_timezone:Intl.DateTimeFormat().resolvedOptions().timeZone});
    const read = async d => (await api(`/agenda?${new URLSearchParams({start:at(d,'00:00'), end:at(d,'23:59')})}`)).items.filter(row => row.task_id === task.id);
    try {
        const [projection] = await read(day);
        assert(projection?.is_virtual, 'Expected a projection before Start');
        await show(day, title);
        const inspector = document.querySelector('#entry-details');
        (await wait(() => button('Start working', inspector))).click();
        const link = await wait(() => {
            const href = node('a', 'Open linked plan', document.querySelector('.timer-panel'));
            return href && new URL(href.href).searchParams.get('date') === day && href;
        }, 'new selection’s linked plan');
        const rows = await read(day);
        const [saved] = rows;
        const [following] = await read(next);
        const linkedTimer = (await timers()).find(t => t.task_id === task.id);
        assert(startRequests.length === 1 && startRequests[0].scheduled_session_id === projection.id &&
            startRequests[0].expected_projection_revision === projection.projection_revision && !('expected_plan_revision' in startRequests[0]),
            'Start did not send the exact projection revision');
        assert(rows.length === 1 && !saved.is_virtual && saved.id !== projection.id && following.is_virtual &&
            linkedTimer.scheduled_session_id === saved.id && (await planRead(saved.id)).original_start === projection.original_start,
            'Exactly this occurrence should materialize, keeping the original plan');
        assert(new URL(link.href).searchParams.get('entry') === saved.id, 'Destination used the old virtual ID');
        await wait(() => inspector.textContent.includes(title) && inspector.textContent.includes('Scheduled plan'), 'materialized selection from acknowledgement');
        return {result:'PASS', projected:projection.id, materialized:saved.id, following:following.id, destination:link.href};
    } finally {p.restore();}
}

async function probeReactAgendaUnlinkedPlanStart() {
    const p = await reactPlanContextFixture();
    const {assert, api, wait, node, button, show, timers} = p;
    const title = `Context unlinked ${crypto.randomUUID()}`;
    const task = await api('/api/tasks', {title});
    const now = new Date();
    const day = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
    const plan = await api('/scheduled-sessions', {task_id:task.id,
        start_time:new Date(+now - 900_000).toISOString(), end_time:new Date(+now + 900_000).toISOString()});
    const {timer} = await api('/timers', {task_id:task.id, operation_id:crypto.randomUUID()});
    const timerRoot = document.querySelector('.timer-panel');
    try {
        button('Refresh timers', timerRoot).click();
        await show(day, title);
        (await wait(() => button('Start working', document.querySelector('#entry-details')))).click();
        await wait(() => timerRoot.querySelector('.timer-current')?.textContent.includes(title) &&
            timerRoot.textContent.includes('association and paused/frozen state were not changed') &&
            !timerRoot.querySelector('.timer-plan-context')?.textContent.includes('last known'));
        const context = timerRoot.querySelector('.timer-plan-context');
        assert(context.textContent.trim() === 'No linked plan' && !node('a', 'Open linked plan', context) &&
            !button('Extend current schedule', context), 'A same-task overlap was shown as a linked plan');
        const unfinished = (await timers()).filter(t => t.task_id === task.id);
        assert(unfinished.length === 1 && unfinished[0].id === timer.id && unfinished[0].revision === timer.revision &&
            unfinished[0].scheduled_session_id === null, 'An existing unlinked timer was changed');
        return {result:'PASS', task:task.id, timer:timer.id, overlappingPlan:plan.id};
    } finally {p.restore();}
}
