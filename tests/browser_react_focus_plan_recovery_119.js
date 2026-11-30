// Orca, real loopback daemon: a persisted plan linked to the selected running
// timer and a separate running bystander. Run loseFocusExtension(), reload the
// *same tab*, then pass the returned object to recoverFocusExtension().
// Reapply Orca's viewport override after reload when checking 390px.
function focusPlanProbe() {
    const assert = (condition, message) => { if (!condition) throw Error(message); };
    // Orca's eval result can reorder object keys before the next invocation.
    const stable = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
    const same = (a, b) => stable(a) === stable(b);
    assert(location.origin === 'http://127.0.0.1:18239' && location.pathname === '/timer-settings-preview', 'Wrong preview origin');
    const realFetch = window.fetch;
    const get = async path => {
        const response = await realFetch(path, { cache: 'no-store' });
        assert(response.ok, `GET ${path}: ${response.status}`);
        return response.json();
    };
    const wait = async (getValue, label) => {
        for (let i = 0; i < 120; i++) {
            const value = await getValue();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw Error(`Missing ${label}`);
    };
    const btn = (label, root = document) => [...root.querySelectorAll('button')].find(node => node.textContent.trim() === label);
    const currentTimer = new URL(location.href).searchParams.get('timer');
    const timers = async () => (await get('/timers')).timers.map(t => ({
        id: t.id, revision: t.revision, task: t.task_id, state: t.state, plan: t.scheduled_session_id,
        runningStart: t.running_start, runningSegment: t.running_segment_id, idle: t.pause_when_idle,
    })).sort((a,b) => a.id.localeCompare(b.id));
    const verifyDaemon = async () => assert((await get('/health')).db_file.includes('/react-design-review/119-plan-recovery/'), 'Not the isolated recovery fixture');
    return { assert, same, realFetch, get, wait, btn, currentTimer, timers, verifyDaemon };
}

async function loseFocusExtension() {
    const { assert, same, realFetch, get, wait, btn, currentTimer, timers, verifyDaemon } = focusPlanProbe();
    await verifyDaemon();
    const cohort = await timers();
    const planId = cohort.find(t => t.id === currentTimer)?.plan;
    assert(cohort.length === 2 && planId && cohort.every(t => t.state === 'running'), 'Expected linked and independent running timers');
    const path = `/scheduled-sessions/${planId}`;
    const before = await get(path);
    const writes = [];
    let release;
    const blockedReply = new Promise(resolve => { release = resolve; });
    let committed = false;
    const extend = () => btn('Extend current schedule', document.querySelector('.timer-panel'));
    window.fetch = async (request, ...options) => {
        const url = new URL(request.url ?? request, location.href);
        const method = request.method ?? options[0]?.method ?? 'GET';
        const write = !['GET', 'HEAD'].includes(method);
        if (write) writes.push({ method, path: url.pathname, body: await request.clone().json() });
        const response = await realFetch(request, ...options);
        if (write && url.pathname === `${path}/extend` && response.ok) {
            committed = true;
            await blockedReply;
            throw TypeError('Probe lost the reply after the actual extension committed');
        }
        return response;
    };
    try {
        (await wait(() => { const b = extend(); return b && !b.disabled && b; }, 'active linked-plan launcher')).click();
        const dialog = await wait(() => document.querySelector('dialog[open]'), 'extension dialog');
        const input = dialog.querySelector('input[type=datetime-local]');
        const end = new Date(Date.parse(before.end_time) + 30 * 60_000);
        const local = new Date(end - end.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, local);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        btn('Preview extension', dialog).click();
        assert(same(await get(path), before), 'Preview wrote before consent');
        btn('Apply extension', dialog).click();
        await wait(() => committed, 'actual extension commit with response withheld');
        const pendingHold = Boolean(extend()?.disabled);
        release();
        await wait(() => dialog.textContent.includes('Action not confirmed'), 'unknown extension outcome');
        btn('Close', dialog).click();
        await wait(() => !document.querySelector('dialog[open]'), 'closed form before reload');
        const saved = await get(path);
        assert(writes.length === 1 && writes[0].path === `${path}/extend` && Date.parse(saved.end_time) === +end, 'Exactly one actual intended extension');
        assert(saved.start_time === before.start_time && saved.original_start === before.original_start &&
            saved.original_end === before.original_end && saved.revision === before.revision + 1, 'Only the current end and revision changed');
        assert(same(await timers(), cohort), 'Extending changed a timer');
        return { path, write: writes[0], cohort, before, saved, pendingHold, unknownHold: extend().disabled, width: innerWidth };
    } finally { release(); window.fetch = realFetch; }
}

async function recoverFocusExtension(attempt, width) {
    const { assert, same, realFetch, get, wait, btn, timers, verifyDaemon } = focusPlanProbe();
    await verifyDaemon();
    const extend = () => btn('Extend current schedule', document.querySelector('.timer-panel'));
    await wait(() => extend() && document.querySelector('.timer-plan-context').textContent.includes('Current schedule:'), 'loaded linked-plan context after reload');
    const recovery = () => btn('Check plan action (read only)');
    assert(extend().disabled && recovery(), 'Reload did not show the separate plan hold and read-only recovery');
    assert(attempt.pendingHold && attempt.unknownHold, 'Extension launcher stayed enabled while pending or unconfirmed');
    const pause = btn('Pause', document.querySelector('.timer-panel'));
    assert(pause && !pause.disabled, 'Plan hold unexpectedly blocked timer controls');
    assert(width ? innerWidth === width && attempt.width === width : innerWidth > 390 && attempt.width > 390, 'Incorrect viewport');
    const operation = `/operations/${attempt.write.body.operation_id}`;
    const requests = [];
    let release;
    const reply = new Promise(resolve => { release = resolve; });
    let receipt;
    window.fetch = async (request, ...options) => {
        const path = new URL(request.url ?? request, location.href).pathname;
        const method = request.method ?? options[0]?.method ?? 'GET';
        if (path.startsWith('/operations/') || !['GET', 'HEAD'].includes(method)) requests.push({ method, path });
        const response = await realFetch(request, ...options);
        if (path === operation) { receipt = await response.clone().json(); await reply; }
        return response;
    };
    try {
        recovery().click();
        await wait(() => receipt, 'read-only receipt lookup');
        assert(extend().disabled && btn('Checking plan action…')?.disabled, 'The linked plan unlocked while checking the receipt');
        release();
        await wait(() => document.querySelector('.plan-recovery')?.textContent.includes('Extension saved.') && !extend()?.disabled, 'confirmed read-only recovery and refreshed plan');
        assert(same(requests, [{ method: 'GET', path: operation }]), 'Recovery did not perform exactly one matching read and no mutations');
        const saved = await get(attempt.path);
        assert(receipt.status === 'finalized' && same(receipt.result, attempt.saved) &&
            same(saved, attempt.saved), 'Receipt and plan no longer identify the exact single saved interval');
        assert(same(await timers(), attempt.cohort), 'Recovery changed an unrelated or linked timer');
        assert(document.documentElement.scrollWidth <= innerWidth, 'Horizontal overflow');
        return { operation, width: innerWidth, documentWidth: document.documentElement.scrollWidth, requests, saved, timersUnchanged: true };
    } finally { release(); window.fetch = realFetch; }
}
