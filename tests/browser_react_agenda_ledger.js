// Run via Orca eval on the built preview backed by fresh disposable loopback :18198 (see docs).
async function probeReactAgendaLedger(day = '2000-11-15') {
    if (location.origin !== 'http://127.0.0.1:18198' || location.pathname !== '/agenda-preview') throw Error('Wrong scratch page');
    const assert = (value, message) => { if (!value) throw Error(message); };
    const wait = async (get, message) => {
        const until = performance.now() + 5000;
        while (performance.now() < until) {
            const value = get(); if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 40));
        }
        throw Error(message);
    };
    const api = async (url, body) => {
        const response = await fetch(url, body ? {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body)} : {});
        if (!response.ok) throw Error(`${url} ${response.status}: ${await response.text()}`);
        return response.json();
    };
    const {db_file: dbFile} = await api('/health');
    assert(/\/react-design-review\/[^/]+\/daemon\/scratch\.db$/.test(dbFile), 'Not a disposable review DB');
    const act = (name, root = document) => [...root.querySelectorAll('button')].find(button => button.textContent.trim() === name);
    const field = (label, root = document) => [...root.querySelectorAll('label')].find(node => node.textContent.trim() === label)?.querySelector('input');
    const fill = (input, value) => {
        assert(input, `Missing input for ${value}`);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', {bubbles:true}));
        input.dispatchEvent(new Event('change', {bubbles:true}));
    };
    const local = (time, offset = 0) => {
        const date = new Date(`${day}T${time}:00`);
        date.setDate(date.getDate() + offset);
        return date;
    };
    const interval = (start, end) => ({start_time:local(start).toISOString(), end_time:local(end).toISOString()});
    const op = () => crypto.randomUUID();
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const [a, b] = await Promise.all([
        api('/api/tasks', {title:'Ledger twin', tags:'task-tag-alone', description:'NOT AN ENTRY NOTE'}),
        api('/api/tasks', {title:'Ledger twin'}),
    ]);
    const plan = await api('/scheduled-sessions', {task_id:a.id, ...interval('00:15', '00:55'), notes:'plan note needle', tags:'plan-tag'});
    const a1 = await api('/recorded-work', {task_id:a.id, ...interval('00:20', '00:50'), notes:'keep needle', tags:'entry-tag',
        scheduled_session_id:plan.id, expected_plan_revision:plan.revision});
    const a2 = await api('/recorded-work', {task_id:a.id, ...interval('01:00', '01:20'), notes:'second entry', tags:'entry-tag'});
    await api('/recorded-work', {task_id:b.id, ...interval('00:25', '00:40'), notes:'same title, other identity', tags:'twin-tag'});
    await api('/recorded-work', {...interval('00:30', '00:40'), notes:'taskless'});
    await api('/sessions', {task_id:a.id, ...interval('10:00', '10:30'), notes:'legacy note'});
    const carry = await api('/recorded-work', {task_id:a.id, start_time:local('23:50', -1).toISOString(),
        end_time:local('00:10').toISOString(), notes:'keep needle (carry-in)', tags:'entry-tag'});
    const original = await api('/recorded-work', {task_id:a.id, ...interval('09:00', '09:30'), notes:'split evidence'});
    const definition = await api('/rating-definitions', {name:`Ledger review ${day}`});
    const rating = await api('/rating-entries', {rating_definition_id:definition.id,target_type:'session',target_id:original.id,score:8});
    await api('/timers/correction-initialize', {operation_id:op()});
    const exclusion = await api(`/recorded-work/${original.id}/correction-preview`, {
        target:{kind:'saved',work_id:original.id,expected_revision:original.revision},
        change:{kind:'exclude',start_utc:local('09:10').toISOString(),end_utc:local('09:15').toISOString(),timezone:zone,
            start_local_datetime:`${day}T09:10:00`,end_local_datetime:`${day}T09:15:00`,
            start_offset_seconds: -local('09:10').getTimezoneOffset() * 60,
            end_offset_seconds: -local('09:15').getTimezoneOffset() * 60},
    });
    const correction = await api(`/recorded-work/${original.id}/correction`, {operation_id:op(),preview:exclusion});
    const fragmentId = correction.correction.created_work_ids[0];

    const ledger = () => document.querySelector('.ledger');
    const groups = () => [...ledger().querySelectorAll('summary')];
    const dayInput = document.querySelector('.day-field input');
    fill(dayInput, day);
    await wait(() => ledger()?.querySelectorAll('button').length === 9, 'All nine distinct overlapping entries are present');
    const inspector = document.querySelector('#entry-details');
    assert(groups().length === 5, 'Group by local start day, exact task identity, and kind');
    assert(groups().some(group => group.textContent.includes(`${day} · Ledger twin · Recorded work · 4 intervals`)),
        'Midnight start (previous UTC date in Warsaw) belongs to the same displayed start-day group');
    assert(groups().some(group => group.textContent.includes('Uncertain legacy')) && groups().some(group => group.textContent.includes('Carry-in')),
        'Uncertain and carry-in have separate groups');
    const main = await wait(() => document.querySelector('.work-summary-main'), 'Authoritative day summary loads');
    assert(main.textContent.includes('1h 15m') && main.textContent.includes('1h 30m task credit') && main.textContent.includes('0h 10m unassigned'),
        `Day progress excludes carry-in/legacy, uses union and task-credit scopes (${main.textContent})`);

    const historyTitle = field('History task title');
    const tag = document.querySelector('#agenda-task-tag');
    const note = field('Entry or plan note');
    const launcher = document.querySelector('#task-search');
    fill(launcher, 'Keep launcher independent');
    fill(historyTitle, '  TWIN ');
    fill(note, 'NOT AN ENTRY NOTE');
    await wait(() => !ledger() && document.querySelector('.history').textContent.includes('match these filters'), 'No task description match');
    fill(note, 'plan note');
    await wait(() => ledger()?.querySelectorAll('button').length === 1 && ledger().textContent.includes('Scheduled plan'), 'Plan notes searched');
    ledger().querySelector('button').click();
    await wait(() => document.querySelector('.work-summary-details').textContent.includes('fill for selected plan: 0.5 h'), 'Selected plan fill is server supplied');
    fill(note, 'keep NEEDLE');
    fill(tag, 'task-tag-alone');
    await wait(() => !ledger(), 'Task metadata tags are not row tags');
    fill(tag, ' entry-TAG ');
    await wait(() => ledger()?.querySelectorAll('button').length === 2, 'Case-insensitive row tags + notes + history title (includes carry-in)');
    assert(inspector.textContent.includes('Current schedule'), 'Filtering did not reset the captured inspector selection');
    assert(document.querySelector('.work-summary-main') === main || document.querySelector('.work-summary-main').textContent === main.textContent,
        'Filtering did not change day progress');
    assert(launcher.value === 'Keep launcher independent', 'Filters did not change launcher input');

    const realFetch = window.fetch.bind(window);
    const requests = [];
    window.fetch = (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.url, location.href);
        const method = init?.method ?? input.method;
        if (method === 'POST' && ['/api/agenda/history-export/preview','/timers'].includes(url.pathname)) {
            if (typeof input === 'string') requests.push([url.pathname, JSON.parse(init.body)]);
            else void input.clone().json().then(body => requests.push([url.pathname, body]));
        }
        return realFetch(input, init);
    };
    try {
        const opener = act('Export saved history');
        opener.click();
        const dialog = document.querySelector('#history-export-dialog');
        assert(dialog.open && [...dialog.querySelectorAll('input[type=date]')].every(input => input.value === day),
            'Export opens on the selected local day');
        const report = () => dialog.querySelector('textarea').value;
        act('Preview all filtered matches', dialog).click();
        await wait(report, 'Filtered preview completes');
        assert(report().includes(a1.id) && !report().includes(a2.id) && !report().includes(carry.id) && !report().includes(plan.id),
            'Start-day export uses filters, excluding carry-in and plan');
        const body = requests.find(([path]) => path === '/api/agenda/history-export/preview')[1];
        assert(body.title === 'TWIN' && body.tag === 'entry-TAG' && body.note === 'keep NEEDLE', 'Exact scoped filters sent');
        act('Load eligible rows', dialog).click();
        await wait(() => dialog.querySelector(`#history-export-rows input[aria-label="Select ${a1.id}"]`), 'Eligible saved row');
        assert(!report(), 'Loading selection does not silently generate downloadable output');
        act('Preview checkbox selection', dialog).click();
        await wait(report, 'Explicit empty selection produces report');
        assert(!report().includes(a1.id), 'Empty selection exports zero, not the whole filtered cohort');
        dialog.querySelector(`#history-export-rows input[aria-label="Select ${a1.id}"]`).click();
        assert(!report() && act('Download preview', dialog).disabled, 'Selecting invalidates immutable preview');
        act('Preview checkbox selection', dialog).click();
        await wait(report, 'Selected preview completes');
        assert(report().includes(a1.id), 'Selected report contains exact identity');
        act('Close', dialog).click();
        assert(!dialog.open && document.activeElement === opener && note.value === 'keep NEEDLE', 'Export restores opener and preserves ledger filters');

        const startGroup = groups().find(group => group.textContent.startsWith(day));
        startGroup.click(); startGroup.parentElement.querySelector('button').click();
        await wait(() => inspector.textContent.includes('Linked to a scheduled plan'), 'Linked saved history selected');
        assert(inspector.querySelector('a[href^="/tasks-detail/"]').getAttribute('href') === `/tasks-detail/${a.id}`, 'Task details destination');
        const startAgain = await wait(() => { const button = act('Start again', inspector); return button && !button.disabled && button; }, 'Start again available');
        startAgain.click();
        await wait(() => inspector.textContent.includes('Timer ready'), 'Start checkpoint is acknowledged');
        const starts = requests.filter(([path]) => path === '/timers');
        assert(starts.length === 1 && starts[0][1].task_id === a.id && Object.keys(starts[0][1]).sort().join(',') === 'operation_id,task_id',
            'Task only — no copied notes, tags, times or link');
        const timer = (await api('/timers')).timers.find(timer => timer.task_id === a.id);
        assert(timer && !timer.scheduled_session_id && timer.state === 'running', 'Real server started a new timer without historical association');
        assert(launcher.value === 'Keep launcher independent', 'Start again leaves launcher text intact');

        fill(tag, ''); fill(note, 'split evidence');
        await wait(() => ledger()?.querySelectorAll('button').length === 2, 'Both correction fragments visible');
        const summary = groups()[0]; if (!summary.parentElement.open) summary.click();
        const parts = summary.parentElement.querySelectorAll('button');
        parts[0].click();
        await wait(() => inspector.textContent.includes('Corrected original'), 'Original identity keeps its ratings');
        parts[1].click();
        await wait(() => inspector.textContent.includes('not an independent rating'), 'Fragment lineage explained');
        const ratings = inspector.querySelector('a[href^="/rating-entries?"]');
        const path = `/rating-entries?target_type=session&target_id=${original.id}`;
        assert(inspector.querySelectorAll('a[href^="/rating-entries?"]').length === 1 &&
            ratings.getAttribute('href') === path && ratings.target === '_blank' && (await api(path))[0].id === rating.id,
            'Read-only rating destination is the original rating identity');
        assert((await api(`/rating-entries?target_type=session&target_id=${fragmentId}`)).length === 0, 'No rating copied to fragment');

        const bPlan = await api('/scheduled-sessions', {task_id:b.id, start_time:new Date().toISOString(),
            end_time:new Date(Date.now() + 3600000).toISOString()});
        const activeB = (await api('/timers', {task_id:b.id, operation_id:op(), scheduled_session_id:bPlan.id,
            expected_plan_revision:bPlan.revision, notes:'live note only', pause_when_idle:false})).timer;
        const pausedB = (await api(`/timers/${activeB.id}/pause`, {expected_revision:activeB.revision, operation_id:op()})).timer;
        const selectedButton = () => document.querySelector(`[aria-label$=" · ${pausedB.id.slice(-8)}"]`);
        await wait(selectedButton, 'Daemon poll observes other paused timer');
        fill(note, 'live note only');
        await wait(() => !ledger(), 'Live timer note is not history');
        fill(note, 'other identity');
        await wait(ledger, 'Same-title other task is available');
        const twinGroup = groups()[0]; twinGroup.click(); twinGroup.parentElement.querySelector('button').click();
        await wait(() => inspector.querySelector(`a[href="/tasks-detail/${b.id}"]`), 'Inspect the exact other task');
        const again = await wait(() => {const button = act('Start again', inspector); return button && !button.disabled && button;}, 'Can start again for the paused task');
        again.click();
        await wait(() => inspector.textContent.includes('Existing timer unchanged'), 'Existing timer result is labeled');
        assert(selectedButton().getAttribute('aria-pressed') === 'true', 'Existing timer is now selected');
        const matches = (await api('/timers')).timers.filter(timer => timer.task_id === b.id);
        assert(matches.length === 1 && matches[0].id === pausedB.id && matches[0].state === 'paused' &&
            matches[0].revision === pausedB.revision && matches[0].scheduled_session_id === bPlan.id,
            'Start again leaves existing paused timer and current plan unchanged');
        return {day, zone, plan:plan.id, timer:timer.id, existingPaused:pausedB.id, original:original.id, fragment:fragmentId,
            displayWidth:document.documentElement.clientWidth, scrollWidth:document.documentElement.scrollWidth};
    } finally { window.fetch = realFetch; }
}
