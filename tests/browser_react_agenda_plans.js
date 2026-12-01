/* Orca browser probe, only against a disposable #90 daemon. See docs/react-agenda-preview.md. */
async function reactPlanProbe() {
    const assert = (ok, message) => { if (!ok) throw Error(message); };
    assert(location.origin === 'http://127.0.0.1:18190' && location.pathname === '/agenda-preview', 'Wrong preview origin');
    assert((await fetch('/health').then(r => r.json())).db_file.startsWith('/tmp/timetrace-react-agenda-'), 'Not a scratch daemon');
    const wait = async pick => {
        for (let i = 0; i < 160; i++) {
            const found = pick();
            if (found) return found;
            await new Promise(resolve => setTimeout(resolve, 25));
        }
        throw Error(`Timed out: ${pick}`);
    };
    const button = (text, root = document) => [...root.querySelectorAll('button')].find(node => node.textContent === text && !node.disabled);
    const fill = (input, value) => {
        const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const api = async (path, body, method = body ? 'POST' : 'GET') => {
        const response = await fetch(path, { method, ...(body && {headers:{'Content-Type':'application/json'}, body: JSON.stringify(body)}) });
        if (!response.ok) throw Error(`${method} ${path}: ${response.status} ${await response.text()}`);
        return response.json();
    };
    const at = (day, time) => new Date(`${day}T${time}`).toISOString();
    const showDay = async (day, title) => {
        const picker = document.querySelector('input[type=date]');
        if (picker.value === day) {
            button('Previous day').click();
            await wait(() => picker.value !== day);
        }
        fill(picker, day);
        return wait(() => [...document.querySelectorAll('.ledger button')].find(node => node.textContent.includes(title)));
    };
    return { assert, wait, button, fill, api, at, showDay };
}

async function probeReactAgendaPlanCreate() {
    const { assert, wait, button, fill } = await reactPlanProbe();
    const launcher = button('Plan session');
    assert(launcher, 'Missing Plan session');
    launcher.click();
    const dialog = await wait(() => document.querySelector('dialog[open]'));
    const field = name => [...dialog.querySelectorAll('label')].find(node => node.textContent.trim() === name)?.control;
    const note = `Synthetic React plan ${crypto.randomUUID()}`;
    fill(field('Plan notes'), note);
    const start = new Date(field('Start').value).toISOString();
    const end = new Date(field('End').value).toISOString();
    const read = async () => (await fetch(`/agenda?${new URLSearchParams({ start, end })}`).then(r => r.json())).items;
    const before = await read();
    const save = button('Add to schedule', dialog);
    save.click();
    save.click();
    await wait(() => dialog.textContent.includes('Schedule saved.'));
    const after = await read();
    const saved = after.filter(row => row.notes === note);
    assert(saved.length === 1 && saved[0].kind === 'scheduled_session' && !saved[0].is_virtual, 'Expected one persisted plan');
    assert(Date.parse(saved[0].original_start) === Date.parse(start) && Date.parse(saved[0].original_end) === Date.parse(end), 'Create did not preserve the original');
    assert(JSON.stringify(before.filter(row => row.kind !== 'scheduled_session')) === JSON.stringify(after.filter(row => row.kind !== 'scheduled_session')), 'Create changed recorded or legacy work');
    button('Done', dialog).click();
    await wait(() => document.activeElement === launcher);
    return { result: 'PASS', saved: saved[0].id, day: start };
}

async function probeReactAgendaLostCreate() {
    const { assert, wait, button, fill, api } = await reactPlanProbe();
    const name = `Plan task ${crypto.randomUUID()}`;
    const task = await api('/api/tasks', { title: name, status: 'Done' });
    const launcher = button('Plan session');
    launcher.click();
    let dialog = await wait(() => document.querySelector('dialog[open]'));
    button('Choose a task', dialog).click();
    const picker = () => document.querySelector('.plan-task-dialog[open]') ?? dialog;
    fill(await wait(() => picker().querySelector('input[type=search]')), name);
    (await wait(() => [...picker().querySelectorAll('li button')].find(node => node.textContent.includes(name)))).click();
    await wait(() => dialog.textContent.includes(`Task: ${name}`));
    const realFetch = window.fetch;
    const traffic = [];
    window.fetch = async (request, ...options) => {
        const url = new URL(request.url ?? request, location.href);
        if (url.pathname === '/scheduled-sessions' || url.pathname === '/agenda') traffic.push(`${request.method ?? 'GET'} ${url.pathname}`);
        const response = await realFetch(request, ...options);
        if (url.pathname === '/scheduled-sessions' && response.ok) throw TypeError('Synthetic lost acknowledgement after create committed');
        return response;
    };
    try {
        button('Add to schedule', dialog).click();
        await wait(() => dialog.textContent.includes('Save not confirmed.'));
        button('Close', dialog).click();
        await wait(() => !document.querySelector('dialog[open]'));
        launcher.click();
        dialog = await wait(() => document.querySelector('dialog[open]'));
        assert(!button('Add to schedule', dialog), 'Unconfirmed plan was submittable again');
        button('Check scheduled day (read only)', dialog).click();
        await wait(() => dialog.textContent.includes('Review possible matches'));
        button('Close and allow a new plan, not a retry', dialog).click();
        await wait(() => !document.querySelector('dialog[open]'));
        assert(traffic.filter(call => call.startsWith('POST')).length === 1 && traffic.includes('GET /agenda'), 'Recovery replayed create or skipped readback');
        const selected = await wait(() => [...document.querySelectorAll('.ledger button')].find(node => node.textContent.includes(name)));
        assert(selected.textContent.includes('Scheduled plan'), 'The selected task did not receive one plan');
        return {result:'PASS', task:task.id, traffic};
    } finally { window.fetch = realFetch; }
}

async function probeReactAgendaPlanEdit() {
    const { assert, wait, button, fill, api, at, showDay } = await reactPlanProbe();
    const day = '2098-06-10';
    const title = `Scoped edit ${crypto.randomUUID()}`;
    const task = await api('/api/tasks', { title, is_recurring: true, recurrence_rrule: 'FREQ=DAILY;COUNT=2',
        recurrence_dtstart: at(day, '09:00'), recurrence_duration_minutes: 30,
        recurrence_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    const read = d => api(`/agenda?${new URLSearchParams({start:at(d,'00:00'),end:at(d,'23:59')})}`);
    const original = (await read(day)).items.find(row => row.task_id === task.id);
    assert(original?.is_virtual, 'Expected virtual starting occurrence');
    (await showDay(day, title)).click();
    (await wait(() => button('Edit current schedule'))).click();
    const dialog = await wait(() => document.querySelector('dialog[open]'));
    const field = name => [...dialog.querySelectorAll('label')].find(node => node.textContent.trim() === name)?.control;
    fill(field('End'), `${day}T10:00`);
    field('All future occurrences').click();
    button('Save current schedule', dialog).click();
    await wait(() => dialog.textContent.includes('Schedule saved.'));
    const selected = (await read(day)).items.filter(row => row.task_id === task.id);
    const following = (await read('2098-06-11')).items.find(row => row.task_id === task.id);
    assert(selected.length === 1 && !selected[0].is_virtual && selected[0].id !== original.id, 'Virtual edit must materialize once');
    assert(Date.parse(selected[0].original_end) === Date.parse(original.end_time), 'Original changed');
    assert(selected[0].duration_seconds === 3600 && following?.is_virtual && following.duration_seconds === 3600, 'Future duration not updated');
    button('Done', dialog).click();
    await wait(() => document.querySelector('#entry-details')?.textContent.includes('Scheduled plan'));
    return { result:'PASS', materialized:selected[0].id, following:following.id };
}

async function probeReactAgendaPlanExtension() {
    const { assert, wait, button, fill, api, at, showDay } = await reactPlanProbe();
    const day = '2026-10-16';
    const title = `Extension ${crypto.randomUUID()}`;
    const task = await api('/api/tasks', {title});
    const plan = await api('/scheduled-sessions', {task_id:task.id, start_time:at(day,'09:00'), end_time:at(day,'10:00')});
    (await showDay(day, title)).click();
    (await wait(() => button('Extend current schedule'))).click();
    const dialog = await wait(() => document.querySelector('dialog[open]'));
    fill(dialog.querySelector('input[type=datetime-local]'), `${day}T11:00`);
    button('Preview extension', dialog).click();
    await wait(() => button('Apply extension', dialog));
    const read = () => api(`/scheduled-sessions/${plan.id}`);
    assert((await read()).revision === plan.revision, 'Preview wrote without Apply');
    const realFetch = window.fetch;
    const traffic = [];
    window.fetch = async (request, ...options) => {
        const url = new URL(request.url ?? request, location.href);
        if (url.pathname.startsWith('/operations/') || url.pathname.endsWith('/extend')) traffic.push(request.method);
        const response = await realFetch(request, ...options);
        if (url.pathname.endsWith('/extend') && response.ok) throw TypeError('Synthetic lost response after real commit');
        return response;
    };
    try {
        const apply = button('Apply extension', dialog);
        apply.click(); apply.click();
        await wait(() => dialog.textContent.includes('not confirmed'));
        (await wait(() => button('Check operation (read only)', dialog))).click();
        await wait(() => dialog.textContent.includes('Extension saved.'));
        const saved = await read();
        assert(traffic.join(',') === 'POST,GET', 'Recovery wrote or doubled the Apply');
        assert(saved.revision === plan.revision + 1 && saved.original_end === plan.original_end && Date.parse(saved.end_time) === Date.parse(at(day,'11:00')), 'Extension changed original or wrong current end');
        button('Done', dialog).click();
        return {result:'PASS', plan:plan.id, traffic};
    } finally { window.fetch = realFetch; }
}

async function probeReactAgendaPlanRemoval(action = 'Delete everything') {
    const { assert, wait, button, api, at, showDay } = await reactPlanProbe();
    const day = '2026-10-18';
    const title = `Removal ${crypto.randomUUID()}`;
    const task = await api('/api/tasks', {title});
    const plan = await api('/scheduled-sessions', {task_id:task.id, start_time:at(day,'09:00'), end_time:at(day,'10:00')});
    const linked = await api('/recorded-work', {task_id:task.id, scheduled_session_id:plan.id, expected_plan_revision:plan.revision,
        start_time:at(day,'08:45'), end_time:at(day,'10:15'), notes:'Whole linked interval'});
    const other = await api('/recorded-work', {task_id:task.id, start_time:at(day,'09:15'), end_time:at(day,'09:30'), notes:'Overlap is not ownership'});
    const readOther = () => api(`/recorded-work/${other.id}`);
    const before = await readOther();
    const ledgerItem = await showDay(day, title);
    // The carry-in record starts earlier, so select the named plan, not the first same-task entry.
    const target = [...document.querySelectorAll('.ledger button')].find(node => node.textContent.includes(title) && node.textContent.includes('Scheduled plan'));
    assert(ledgerItem && target, 'Expected plan and work');
    target.click();
    (await wait(() => button('Remove, delete or fit schedule'))).click();
    let dialog = await wait(() => document.querySelector('dialog[open]'));
    await wait(() => button(action, dialog));
    assert(dialog.textContent.includes(linked.id) && dialog.textContent.includes('Whole linked interval') && !dialog.textContent.includes(other.id), 'Manifest not exactly owned work');
    button('Cancel', dialog).click();
    await wait(() => !document.querySelector('dialog[open]'));
    assert(await api(`/recorded-work/${linked.id}`), 'Cancel mutated work');
    (await wait(() => button('Remove, delete or fit schedule'))).click();
    dialog = await wait(() => document.querySelector('dialog[open]'));
    (await wait(() => button(action, dialog))).click();
    await wait(() => button('Done', dialog));
    const response = await fetch(`/recorded-work/${linked.id}`);
    const reread = await fetch(`/scheduled-sessions/${plan.id}`);
    if (action === 'Delete everything') {
        assert(response.status === 404 && reread.status === 404, 'Delete did not remove exact plan and whole linked work');
    } else if (action === 'Remove schedule only — keep recorded work') {
        const detached = await response.json();
        assert(response.ok && reread.status === 404 && detached.scheduled_session_id === null && detached.notes === 'Whole linked interval', 'Remove did not preserve and explicitly detach linked work');
    } else {
        const fit = await reread.json();
        assert(response.ok && reread.ok && fit.original_start === plan.original_start && fit.original_end === plan.original_end &&
            Date.parse(fit.start_time) === Date.parse(at(day,'08:45')) && Date.parse(fit.end_time) === Date.parse(at(day,'10:15')), 'Fit failed to preserve the original or cover whole work');
    }
    assert(JSON.stringify(await readOther()) === JSON.stringify(before), 'Unlinked overlapping work was changed');
    button('Done', dialog).click();
    return {result:'PASS', action, plan:plan.id, linked:linked.id, unrelated:other.id};
}

async function probeReactAgendaVirtualSkip() {
    const { assert, wait, button, api, at, showDay } = await reactPlanProbe();
    const day = '2098-07-10';
    const title = `Skip projected plan ${crypto.randomUUID()}`;
    const task = await api('/api/tasks', { title, is_recurring:true, recurrence_rrule:'FREQ=DAILY;COUNT=2',
        recurrence_dtstart:at(day,'09:00'), recurrence_duration_minutes:45, recurrence_timezone:Intl.DateTimeFormat().resolvedOptions().timeZone });
    const read = d => api(`/agenda?${new URLSearchParams({start:at(d,'00:00'),end:at(d,'23:59')})}`);
    const expected = (await read(day)).items.find(row => row.task_id === task.id);
    assert(expected?.is_virtual, 'Expected a virtual plan');
    (await showDay(day, title)).click();
    (await wait(() => button('Remove, delete or fit schedule'))).click();
    const dialog = await wait(() => document.querySelector('dialog[open]'));
    const skip = await wait(() => button('Remove schedule only — keep recorded work', dialog));
    assert(!button('Delete everything', dialog) && !button('Fit schedule to recorded work', dialog), 'Virtual preview exposed unsupported actions');
    skip.click();
    await wait(() => dialog.textContent.includes('This projected occurrence was skipped.'));
    assert(!(await read(day)).items.some(row => row.task_id === task.id), 'This projected occurrence did not stay skipped');
    assert((await read('2098-07-11')).items.some(row => row.task_id === task.id && row.is_virtual), 'Another occurrence was removed');
    button('Done', dialog).click();
    return {result:'PASS', skipped:expected.id};
}

async function probeReactAgendaStaleRemoval() {
    const { assert, wait, button, api, at, showDay } = await reactPlanProbe();
    const day = '2026-10-19';
    const title = `Changed ownership ${crypto.randomUUID()}`;
    const task = await api('/api/tasks', {title});
    const plan = await api('/scheduled-sessions', {task_id:task.id, start_time:at(day,'09:00'), end_time:at(day,'10:00')});
    (await showDay(day, title)).click();
    (await wait(() => button('Remove, delete or fit schedule'))).click();
    const dialog = await wait(() => document.querySelector('dialog[open]'));
    const remove = await wait(() => button('Delete everything', dialog));
    const newWork = await api('/recorded-work', {task_id:task.id, scheduled_session_id:plan.id, expected_plan_revision:plan.revision,
        start_time:at(day,'08:45'), end_time:at(day,'10:15')});
    remove.click();
    await wait(() => dialog.querySelector('[role=alert]')?.textContent.includes('Preview again'));
    assert(!button('Delete everything', dialog), 'Stale consent can still be applied');
    assert((await api(`/recorded-work/${newWork.id}`)).scheduled_session_id === plan.id, 'Stale consent changed the new linkage');
    assert((await api(`/scheduled-sessions/${plan.id}`)).id === plan.id, 'Stale consent removed the plan');
    button('Close', dialog).click();
    return {result:'PASS', plan:plan.id, protectedWork:newWork.id};
}

async function probeReactAgendaBusyPlan() {
    const { assert, wait, button, fill, api, at, showDay } = await reactPlanProbe();
    const day = '2026-10-25';
    const fixture = await api(`/agenda?${new URLSearchParams({start:at(day,'00:00'),end:at(day,'23:59'),include_task_titles:'true'})}`);
    assert(fixture.items.length >= 200, 'Seed the documented dense day first');
    const title = 'Planning the field visit';
    const plan = fixture.items.find(row => row.kind === 'scheduled_session' && fixture.task_titles[row.task_id] === title);
    (await showDay(day,title)).click();
    (await wait(() => button('Edit current schedule'))).click();
    const dialog = await wait(() => document.querySelector('dialog[open]'));
    const end = [...dialog.querySelectorAll('label')].find(label => label.textContent === 'End').control;
    fill(end, `${day}T11:00`);
    const realFetch = window.fetch;
    let release, writes = 0, failRead = true;
    window.fetch = async (request, ...options) => {
        const url = new URL(request.url ?? request,location.href);
        if (failRead && url.pathname === '/agenda') return new Response(null,{status:503});
        const response = await realFetch(request,...options);
        if (request.method === 'PUT' && url.pathname === `/scheduled-sessions/${plan.id}`) {
            writes++;
            return new Promise(resolve => { release = () => resolve(response); });
        }
        return response;
    };
    try {
        const started = performance.now();
        button('Save current schedule',dialog).click();
        await wait(() => release && dialog.textContent.includes('Saving schedule…'));
        const writeResponseMs = Math.round(performance.now() - started);
        assert(!button('Save current schedule',dialog), 'Pending Save remains active');
        release();
        await wait(() => dialog.textContent.includes('Schedule saved.'));
        button('Done',dialog).click();
        const retry = await wait(() => document.querySelector('button[aria-label="Retry this day"]'));
        assert(writes === 1, 'Failed display refresh repeated a saved write');
        failRead = false;
        const retryStart = performance.now();
        retry.click();
        await wait(() => document.querySelectorAll('.ledger button').length >= 200);
        const retryMs = Math.round(performance.now() - retryStart);
        const actual = await api(`/scheduled-sessions/${plan.id}`);
        assert(actual.original_end === plan.original_end && Date.parse(actual.end_time) === Date.parse(at(day,'11:00')), 'Busy-day readback has wrong original/current times');
        assert(writes === 1, 'Retry replayed plan write');
        return {result:'PASS', rows:fixture.items.length, writes, writeResponseMs, retryMs};
    } finally { release?.(); window.fetch = realFetch; }
}

async function probeReactAgendaStaleEdit() {
    const { assert, wait, button, fill, api, at, showDay } = await reactPlanProbe();
    const day = '2026-10-20';
    const title = `Changed plan ${crypto.randomUUID()}`;
    const task = await api('/api/tasks', {title});
    const plan = await api('/scheduled-sessions', { task_id:task.id, start_time:at(day,'09:00'), end_time:at(day,'10:00') });
    (await showDay(day,title)).click();
    (await wait(() => button('Edit current schedule'))).click();
    const dialog = await wait(() => document.querySelector('dialog[open]'));
    const end = [...dialog.querySelectorAll('label')].find(label => label.textContent === 'End').control;
    fill(end, `${day}T11:00`);
    const changed = await api(`/scheduled-sessions/${plan.id}`, {start_time:plan.start_time, end_time:at(day,'12:00'), expected_revision:plan.revision}, 'PUT');
    button('Save current schedule',dialog).click();
    (await wait(() => button('Check saved schedule (read only)',dialog))).click();
    await wait(() => dialog.textContent.includes('Latest saved schedule:'));
    assert(end.value.startsWith(`${day}T11:00`) && !button('Save current schedule',dialog), 'Conflict lost draft or allowed replay');
    assert((await api(`/scheduled-sessions/${plan.id}`)).revision === changed.revision, 'Stale edit replayed a mutation');
    button('Close',dialog).click();
    (await wait(() => button('Discard changes',dialog))).click();
    return {result:'PASS', plan:plan.id, revision:changed.revision};
}

// Run before and after a browser reload to prove recovery does not depend on the selected row.
async function beginReactAgendaLostRemoval() {
    const { assert, wait, button, api, at, showDay } = await reactPlanProbe();
    const day = '2026-10-21';
    const title = `Lost removal ${crypto.randomUUID()}`;
    const task = await api('/api/tasks', {title});
    const plan = await api('/scheduled-sessions', {task_id:task.id, start_time:at(day,'09:00'), end_time:at(day,'10:00')});
    (await showDay(day,title)).click();
    (await wait(() => button('Remove, delete or fit schedule'))).click();
    const dialog = await wait(() => document.querySelector('dialog[open]'));
    const apply = await wait(() => button('Remove schedule only — keep recorded work',dialog));
    const realFetch = window.fetch;
    const traffic = [];
    window.fetch = async (request, ...options) => {
        const url = new URL(request.url ?? request,location.href);
        if (url.pathname.endsWith('/removal')) traffic.push(request.method);
        const response = await realFetch(request,...options);
        if (url.pathname.endsWith('/removal') && response.ok) throw TypeError('Synthetic lost acknowledgement after removal committed');
        return response;
    };
    try {
        apply.click(); apply.click();
        await wait(() => dialog.textContent.includes('Action not confirmed:'));
        assert(traffic.join(',') === 'POST' && (await fetch(`/scheduled-sessions/${plan.id}`)).status === 404, 'Expected one accepted removal');
        return {result:'READY TO RELOAD', gone:plan.id, traffic};
    } finally { window.fetch = realFetch; }
}

async function recoverReactAgendaLostRemoval() {
    const { assert, wait, button } = await reactPlanProbe();
    const control = await wait(() => button('Check plan action (read only)'));
    const realFetch = window.fetch;
    const traffic = [];
    window.fetch = async (request, ...options) => {
        const url = new URL(request.url ?? request,location.href);
        if (url.pathname.endsWith('/removal') || url.pathname.startsWith('/operations/')) traffic.push(request.method);
        return realFetch(request,...options);
    };
    try {
        control.click();
        await wait(() => document.querySelector('[aria-label="Scheduled session recovery"]')?.textContent.includes('Schedule removed.'));
        assert(traffic.join(',') === 'GET' && !button('Check plan action (read only)'), 'Recovery did not clear its hold without replay');
        return {result:'PASS', traffic};
    } finally { window.fetch = realFetch; }
}
