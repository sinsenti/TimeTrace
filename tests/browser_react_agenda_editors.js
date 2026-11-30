/* Orca browser regression for the combined editors, against disposable port 18194 only. */
async function reactAgendaEditorsHarness() {
    const assert = (ok, message) => { if (!ok) throw Error(message); };
    assert(location.origin === 'http://127.0.0.1:18194' && location.pathname === '/agenda-preview', 'Wrong preview origin');
    const fetchReal = window.fetch;
    const api = async (path, body) => {
        const response = await fetchReal(path, body && {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        assert(response.ok, `${path}: ${response.status}`);
        return response.json();
    };
    assert(/\/react-design-review\/merge-editors-[^/]+\/daemon\/demo\.db$/.test((await api('/health')).db_file), 'Not isolated');
    const wait = async (pick, message) => {
        for (let i = 0; i < 200; i++) {
            const value = pick();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 25));
        }
        throw Error(message ?? `Timed out: ${pick}`);
    };
    const button = (label, root = document) => [...root.querySelectorAll('button')].find(node => node.textContent === label);
    const click = async (label, root = document) => (await wait(() => {
        const control = button(label, root);
        return control && !control.disabled && control;
    }, `No enabled ${label}`)).click();
    const fill = (field, value) => {
        const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const getDialog = () => wait(() => document.querySelector('dialog[open]'));
    const at = (day, time) => new Date(`${day}T${time}`).toISOString();
    const ledger = day => api(`/agenda?${new URLSearchParams({ start: at(day, '00:00'), end: at(day, '23:59') })}`);
    async function select(day, title, kind) {
        const picker = document.querySelector('input[type=date]');
        if (picker.value !== day) fill(picker, day);
        const row = await wait(() => [...document.querySelectorAll('.ledger button')].find(node =>
            node.textContent.includes(title) && node.querySelector(`[data-kind="${kind}"]`)), `Missing ${kind} ${title}`);
        const group = row.closest('details');
        if (group && !group.open) group.querySelector('summary').click();
        row.click();
        return row;
    }
    return { assert, api, wait, button, click, fill, getDialog, at, ledger, select, fetchReal };
}

// Part 1: two real commits deliberately lose their response, then leave both holds for reload.
async function beginReactAgendaEditorMerge(day) {
    const { assert, api, wait, button, click, fill, getDialog, at, ledger, select, fetchReal } = await reactAgendaEditorsHarness();
    const title = `Editor merge fixture ${crypto.randomUUID()}`;
    const task = await api('/api/tasks', { title });
    const plan = await api('/scheduled-sessions', { task_id: task.id, start_time: at(day, '09:00'), end_time: at(day, '10:00') });
    const traffic = [];
    window.fetch = async (request, ...options) => {
        const path = new URL(request.url ?? request, location.href).pathname;
        const response = await fetchReal(request, ...options);
        if (request.method === 'POST' && ['/recorded-work', `/scheduled-sessions/${plan.id}/extend`].includes(path)) {
            traffic.push([request.method, path, response.status]);
            if (response.ok) throw TypeError('Synthetic loss after a real commit');
        }
        return response;
    };
    try {
        if (document.querySelector('input[type=date]').value === day) {
            await click('Previous day');
            await wait(() => document.querySelector('input[type=date]').value !== day);
        }
        await select(day, title, 'scheduled_session');
        assert(!button('Edit entry note'), 'Plan exposed recorded-work controls');
        await click('Record work from this plan');
        let dialog = await getDialog();
        dialog.querySelector('input[type=checkbox]').click();
        fill(dialog.querySelector('input[type=datetime-local]'), `${day}T08:45`);
        fill(dialog.querySelector('textarea'), title);
        await click('Preview recording', dialog);
        await click('Save linked recorded work', dialog);
        await wait(() => dialog.textContent.includes('Recording not confirmed.'));
        await click('Close to check recording', dialog);
        assert(button('Record actual work')?.disabled && button('Record work from this plan')?.disabled, 'Recording hold did not gate both launchers');
        // Linking work advances the plan revision even when the browser loses its ACK.
        await click('Previous day');
        await wait(() => document.querySelector('input[type=date]').value !== day);
        await select(day, title, 'scheduled_session');
        await click('Extend current schedule');
        dialog = await getDialog();
        fill(dialog.querySelector('input[type=datetime-local]'), `${day}T11:00`);
        await click('Preview extension', dialog);
        await click('Apply extension', dialog);
        await wait(() => dialog.textContent.includes('Action not confirmed:'));
        await click('Close', dialog);
        await wait(() => button('Extend current schedule')?.disabled, 'Plan hold did not gate extension');
        const work = (await ledger(day)).items.filter(row => row.kind === 'recorded_work' && row.task_id === task.id);
        assert(work.length === 1 && work[0].scheduled_session_id === plan.id && Date.parse(work[0].start_time) === Date.parse(at(day, '08:45')), 'Expected one explicitly linked full interval');
        assert(traffic.length === 2 && traffic.every(([, , status]) => status < 300), 'Expected one accepted POST for each flow');
        return { day, title, task: task.id, plan: plan.id, work: work[0].id, traffic };
    } finally { window.fetch = fetchReal; }
}

// Part 2: run after real reload. Hold only plan receipt delivery while a work note is dirty.
async function finishReactAgendaEditorMerge(fixture) {
    const { assert, api, wait, button, click, fill, getDialog, at, ledger, select, fetchReal } = await reactAgendaEditorsHarness();
    const { day, title, task, plan, work } = fixture;
    const traffic = [];
    let release;
    let held = false;
    let awaitedReceiptId;
    const gate = new Promise(resolve => { release = resolve; });
    window.fetch = async (request, ...options) => {
        const path = new URL(request.url ?? request, location.href).pathname;
        const method = request.method ?? 'GET';
        if (path.startsWith('/operations/') || method !== 'GET') traffic.push([method, path]);
        const response = await fetchReal(request, ...options);
        if (path === `/operations/${encodeURIComponent(awaitedReceiptId)}`) {
            held = true;
            await gate;
        }
        return response;
    };
    try {
        await wait(() => button('Record actual work')?.disabled, 'Recording hold did not survive reload');
        await select(day, title, 'scheduled_session');
        await wait(() => button('Extend current schedule')?.disabled);
        await click('Check recording operation (read only)');
        await wait(() => button('Record actual work') && !button('Record actual work').disabled);
        assert(button('Check plan action (read only)'), 'Recording receipt cleared an independent plan hold');
        await select(day, title, 'recorded_work');
        await wait(() => button('Edit entry note'));
        assert(!button('Extend current schedule') && !button('Record work from this plan'), 'Work exposed plan controls');
        const planJournal = JSON.parse(sessionStorage.getItem('timetrace_react_plan_extension_attempt'));
        awaitedReceiptId = planJournal.operation_id;
        await click('Check plan action (read only)');
        await wait(() => held, 'Plan receipt did not reach delivery gate');
        await click('Edit entry note');
        const dialog = await getDialog();
        const draft = `${title} corrected note`;
        fill(dialog.querySelector('textarea'), draft);
        release();
        await wait(() => document.querySelector('.plan-recovery')?.textContent.includes('Extension saved.'));
        await wait(() => button('Extend current schedule') && !button('Extend current schedule').disabled);
        assert(dialog.open && dialog.querySelector('textarea').value === draft, 'Recovery discarded another editor’s draft');
        const departure = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(departure);
        assert(departure.defaultPrevented, 'The surviving draft lost its departure guard');
        const geometry = {
            viewport: [innerWidth, innerHeight], coarse: matchMedia('(pointer: coarse)').matches,
            documentOverflow: document.documentElement.scrollWidth - innerWidth,
            dialogOverflow: dialog.scrollWidth - dialog.clientWidth,
            saveHeight: button('Save entry note', dialog).getBoundingClientRect().height,
        };
        assert(geometry.documentOverflow <= 0 && geometry.dialogOverflow <= 0, 'Editor overflows horizontally');
        await click('Save entry note', dialog);
        await wait(() => !dialog.isConnected && document.body.textContent.includes('Entry note saved.'));
        const savedPlan = await api(`/scheduled-sessions/${plan}`);
        const savedWork = (await ledger(day)).items.filter(row => row.kind === 'recorded_work' && row.task_id === task);
        assert(Date.parse(savedPlan.original_end) === Date.parse(at(day, '10:00')) && Date.parse(savedPlan.end_time) === Date.parse(at(day, '11:00')), 'Recovery changed original plan or lost current schedule');
        assert(savedWork.length === 1 && savedWork[0].id === work && savedWork[0].scheduled_session_id === plan &&
            Date.parse(savedWork[0].start_time) === Date.parse(at(day, '08:45')) && savedWork[0].notes === draft, 'Draft wrote the wrong row or changed the full linked interval');
        assert(traffic.map(([method]) => method).join(',') === 'GET,GET,PATCH', 'A recovery replayed a write');
        return { result: 'PASS', plan, work, traffic, geometry };
    } finally { release(); window.fetch = fetchReal; }
}
