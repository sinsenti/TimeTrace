// Real Orca Agenda probes, on the isolated final review daemon only (port 18209).
async function finalReviewApi(path, body) {
    const response = await fetch(path, body ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)} : {cache:'no-store'});
    if (!response.ok) throw Error(`${path}: ${response.status} ${await response.text()}`);
    return response.json();
}
async function finalReviewGuard(route) {
    if (location.origin !== 'http://127.0.0.1:18209' || location.pathname !== route ||
        !/\/react-design-review\/slice-92\.final\.[^/]+\/daemon\/scratch\.db$/.test((await finalReviewApi('/health')).db_file)) throw Error('Wrong scratch browser');
}
async function finalReviewUntil(check, detail) {
    const end = performance.now() + 6000;
    do {
        const result = await check();
        if (result) return result;
        await new Promise(resolve => setTimeout(resolve, 30));
    } while (performance.now() < end);
    throw Error(detail);
}
const finalReviewButton = (text, root = document) => [...root.querySelectorAll('button')].find(button => button.textContent.trim() === text && !button.disabled);
async function finalReviewClick(text, root = document) {
    const button = await finalReviewUntil(() => finalReviewButton(text, root), `Missing enabled ${text}`);
    button.focus(); button.click();
}
function finalReviewInput(input, value) {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', {bubbles:true}));
}
async function beginFinalPlanFallback() {
    await finalReviewGuard('/agenda-preview');
    await finalReviewClick('Plan session');
    const dialog = document.querySelector('dialog[open]');
    const note = `Fallback note ${crypto.randomUUID()}`;
    finalReviewInput(dialog.querySelector('textarea'), note);
    const realFetch = window.fetch;
    let payload = null, committed = null;
    window.fetch = async (input, init) => {
        const url = new URL(input.url ?? input, location.href);
        const response = await realFetch(input, init);
        if ((input.method ?? init?.method) === 'POST' && url.pathname === '/scheduled-sessions' && response.ok) {
            committed = await response.clone().json();
            throw Error('Drop actual commit reply');
        }
        return response;
    };
    try {
        await finalReviewClick('Add to schedule', dialog);
        await finalReviewUntil(() => finalReviewButton('Check scheduled day (read only)', dialog), 'Plan hold missing');
        payload = { id:committed.id, note, date:new URLSearchParams(location.search).get('date'), start:committed.start_time, end:committed.end_time };
        await finalReviewClick('Close', dialog);
        return payload;
    } finally { window.fetch = realFetch; }
}
async function legacyFinalPlanFallback(fixture, demonstrateDuplicate = false) {
    await finalReviewGuard('/agenda-view');
    await finalReviewClick('+ Plan session');
    const form = document.querySelector('#agenda-form');
    if (demonstrateDuplicate && !form.hidden) {
        document.querySelector('#agenda-notes').value = fixture.note;
        await finalReviewClick('Add to schedule', form);
        const duplicate = await finalReviewUntil(async () => (await finalReviewApi(`/agenda?start=${encodeURIComponent(fixture.start)}&end=${encodeURIComponent(fixture.end)}`)).items
            .filter(row => row.kind === 'scheduled_session' && row.notes === fixture.note).length === 2, 'Expected a duplicate on unfixed candidate');
        return {duplicate};
    }
    if (!form.hidden) throw Error('Legacy still permits a duplicate plan');
    const verify = document.querySelector('#agenda-plan-create-hold a');
    if (!verify?.href.includes('agenda-preview')) throw Error('Read-only verification route missing');
    await finalReviewClick('Add recorded work');
    if (form.hidden || document.querySelector('#agenda-save').getAttribute('aria-disabled') !== 'false') throw Error('Unrelated manual work cannot proceed');
    await finalReviewClick('Cancel', form);
    const matches = (await finalReviewApi(`/agenda?start=${encodeURIComponent(fixture.start)}&end=${encodeURIComponent(fixture.end)}`)).items
        .filter(row => row.kind === 'scheduled_session' && row.notes === fixture.note);
    if (matches.length !== 1 || matches[0].id !== fixture.id) throw Error('Exactly one original plan must remain');
    return {verify:verify.href, saved:matches[0].id};
}
// Call with the editor already opened (manual recording or saved-work note).
// Press Escape through Orca's keyboard after stage, and again after assertPrompt.
async function stageFinalDirtyWork() {
    await finalReviewGuard('/agenda-preview');
    const editor = await finalReviewUntil(() => document.querySelector('dialog.work-editor[open]:has(textarea)'), 'Open a work-note editor first');
    const note = editor.querySelector('textarea');
    const writes = [];
    const realFetch = window.fetch;
    window.fetch = (input, init) => {
        const method = input.method ?? init?.method ?? 'GET';
        if (!['GET','HEAD'].includes(method)) writes.push(method);
        return realFetch(input, init);
    };
    note.focus();
    finalReviewInput(note, `${note.value} Unsaved keyboard draft`);
    window.finalDirtyWork = {editor, note, value:note.value, writes, realFetch};
    return {active:document.activeElement === note};
}
function assertFinalDirtyWorkPrompt() {
    const dialog = document.querySelector('dialog.app-dialog[open]');
    const {editor, writes} = window.finalDirtyWork;
    if (!editor.open || !dialog?.textContent.includes('Discard unsaved') || document.activeElement.textContent !== 'Keep editing' || writes.length) {
        throw Error('Escape did not keep the work draft behind a safe confirmation');
    }
    return {safeDefault:true};
}
function assertFinalDirtyWorkKept() {
    const {editor, note, value, writes, realFetch} = window.finalDirtyWork;
    window.fetch = realFetch;
    if (!editor.open || document.querySelector('dialog.app-dialog[open]') || document.activeElement !== note || note.value !== value || writes.length) {
        throw Error('Dismissal cancel did not preserve draft, focus or absence of writes');
    }
    return {draftKept:true, focusRestored:true, writes:writes.length};
}
async function probeFinalTaskToTime() {
    await finalReviewGuard('/agenda-preview');
    const unique = crypto.randomUUID().slice(0,8);
    const title = `Scheduled first ${unique}`;
    const doneTitle = `Completed search ${unique}`;
    const scheduled = await finalReviewApi('/api/tasks', {title, priority:'low'});
    const statuses = await finalReviewApi('/api/tasks/statuses');
    const done = statuses.find(status => status.is_completed);
    if (!done) throw Error('Expected default completed status');
    await finalReviewApi('/api/tasks', {title:doneTitle, status:done.name});
    for (let i = 0; i < 20; i++) await finalReviewApi('/api/tasks', {title:`High ranked ${unique} ${i}`, priority:'high'});
    const minute = 60_000;
    await finalReviewApi('/scheduled-sessions', {
        task_id:scheduled.id, start_time:new Date(Date.now()-minute).toISOString(),
        end_time:new Date(Date.now()+minute*5).toISOString(),
    });
    const search = document.querySelector('#task-search');
    const rows = () => [...document.querySelectorAll('#task-search-results li')];
    const timers = (await finalReviewApi('/timers')).timers.map(timer=>timer.id);
    search.focus();
    // Refresh through the user's input; the initial paint predates this fixture.
    finalReviewInput(search, title);
    await finalReviewUntil(() => rows().some(row => row.textContent.includes(title)), 'Fixture was not searchable');
    finalReviewInput(search, '');
    await finalReviewUntil(() => search.getAttribute('aria-busy') === 'false' && rows().length, 'Initial ranked read did not finish');
    if (rows().length !== 20 || !rows()[0].textContent.includes('Scheduled now') ||
        !rows().some(row => row.textContent.includes(title))) throw Error('A scheduled-now task was cut from bounded empty-search suggestions');
    const activities = document.querySelector('#activity-priority-results');
    if (!activities) throw Error('Independent priority results missing');
    const priority = activities?.textContent;
    finalReviewInput(search, doneTitle);
    await finalReviewUntil(() => rows().length === 0 && search.getAttribute('aria-busy') === 'false', 'Completed task visible by default');
    const toggle = [...document.querySelectorAll('.discovery label')].find(label => label.textContent.includes('Include completed'))?.querySelector('input');
    if (!toggle) throw Error('Task to time has no explicit completed opt-in');
    toggle.click();
    await finalReviewUntil(() => rows().length === 1 && rows()[0].textContent.includes(doneTitle), 'Explicit inclusion did not show exact title');
    if (![...rows()[0].querySelectorAll('span')].some(badge => badge.textContent === 'Completed') || search.value !== doneTitle || priority !== activities?.textContent ||
        JSON.stringify(timers) !== JSON.stringify((await finalReviewApi('/timers')).timers.map(timer=>timer.id))) throw Error('Launcher options disturbed another surface or started a timer');
    return {rankedBound:20, scheduledNow:true, completedOptIn:true, viewport:innerWidth};
}
async function clearFinalPlanFallback(fixture) {
    await finalReviewGuard('/agenda-preview');
    await finalReviewClick('Plan session');
    await finalReviewClick('Check scheduled day (read only)');
    const dialog = document.querySelector('dialog[open]');
    await finalReviewUntil(() => dialog.textContent.includes(fixture.id), 'Read-only check did not show saved plan');
    await finalReviewClick('Close and allow a new plan, not a retry', dialog);
    return {cleared:true};
}
