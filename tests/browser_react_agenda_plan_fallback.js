// Orca browser probes for the same-tab Agenda fallback on isolated FastAPI daemons.
const planFallbackKey = 'timetrace_react_plan_create_attempt';
const planFallbackForm = () => document.querySelector('#agenda-form');
const planFallbackDialog = () => [...document.querySelectorAll('dialog[open]')].find(el => el.querySelector('h2')?.textContent === 'Plan session');
const planFallbackButton = (label, root = document) => [...root.querySelectorAll('button')].find(el => el.textContent.trim() === label);
function planFallbackAssert(condition, message) { if (!condition) throw Error(message); }
async function planFallbackUntil(check, message) {
    const deadline = performance.now() + 7000;
    do {
        const result = await check();
        if (result) return result;
        await new Promise(resolve => setTimeout(resolve, 30));
    } while (performance.now() < deadline);
    throw Error(message);
}
async function planFallbackApi(url) {
    const response = await fetch(url, {cache:'no-store'});
    planFallbackAssert(response.ok, `Unexpected read response ${response.status} from ${url}`);
    return response.json();
}
async function planFallbackGuard(surface) {
    const scratch = new Map([['18211', 'slice-92-inverse-18211'], ['18213', 'slice-92-pending-18213']]);
    const fixture = scratch.get(location.port);
    planFallbackAssert(fixture && location.origin === `http://127.0.0.1:${location.port}` && location.pathname === `/agenda-${surface}` &&
        (await planFallbackApi('/health')).db_file.endsWith(`/react-design-review/${fixture}/daemon/scratch.db`), 'Wrong scratch daemon or page');
}
function planFallbackInput(el, value) {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
    el.dispatchEvent(new Event('input', {bubbles:true}));
}
function planFallbackTap(button) {
    planFallbackAssert(button && !button.disabled, 'Missing enabled button');
    button.focus();
    button.click();
}
async function openPlanFallbackEditor(surface) {
    const legacy = surface === 'view';
    const launcher = await planFallbackUntil(() => planFallbackButton(legacy ? '+ Plan session' : 'Plan session'), 'Plan launcher missing');
    planFallbackTap(launcher);
    return planFallbackUntil(() => legacy ? !planFallbackForm().hidden && planFallbackForm() : planFallbackDialog(), 'Plan editor missing');
}
function planFallbackWatch(onRequest) {
    const real = window.fetch, writes = [], reads = [];
    window.fetch = async (input, init) => {
        const url = new URL(input.url ?? input, location.href);
        const method = input.method ?? init?.method ?? 'GET';
        if (method === 'GET') reads.push(url.pathname);
        else writes.push([method, url.pathname]);
        const proceed = () => real(input, init);
        return onRequest ? onRequest({input, init, url, method, proceed}) : proceed();
    };
    return {writes, reads, restore:() => { window.fetch = real; }};
}
async function savedPlanFallbackRows(fixture) {
    const {items} = await planFallbackApi(`/agenda?${new URLSearchParams({start:fixture.start, end:fixture.end})}`);
    const plans = items.filter(row => row.kind === 'scheduled_session' && row.notes === fixture.note);
    planFallbackAssert(plans.length === Number(Boolean(fixture.id)) && (!fixture.id || plans[0].id === fixture.id), 'Saved plans count or identity changed');
    if (fixture.id) planFallbackAssert(plans[0].start_time === fixture.start && plans[0].end_time === fixture.end, 'Saved interval changed');
    return plans;
}
async function beginPlanFallback(surface, committed) {
    await planFallbackGuard(surface);
    const editor = await openPlanFallbackEditor(surface);
    const date = new URLSearchParams(location.search).get('date');
    const note = `Fallback ${surface} ${committed} ${date}`;
    planFallbackInput(editor.querySelector('textarea'), note);
    let fixture;
    const interception = planFallbackWatch(async ({input, init, url, method, proceed}) => {
        if (url.pathname !== '/scheduled-sessions' || method !== 'POST') return proceed();
        const draft = input instanceof Request ? await input.clone().json() : JSON.parse(init.body);
        const hold = JSON.parse(sessionStorage.getItem(planFallbackKey));
        planFallbackAssert(hold?.start_time === draft.start_time && hold.end_time === draft.end_time &&
            (hold.task_id ?? null) === (draft.task_id ?? null) && !('notes' in hold) && !('tags' in hold), 'Missing fixed pre-POST intent');
        fixture = {date, note, start:draft.start_time, end:draft.end_time, id:null};
        if (committed) {
            const response = await proceed();
            planFallbackAssert(response.status === 201, `Expected actual scheduled-session commit, got ${response.status}`);
            const saved = await response.clone().json();
            Object.assign(fixture, {id:saved.id, start:saved.start_time, end:saved.end_time});
        }
        throw Error(committed ? 'Dropped the actual successful response' : 'Request never reached FastAPI');
    });
    try {
        planFallbackTap(planFallbackButton('Add to schedule', editor));
        await planFallbackUntil(() => surface === 'view'
            ? document.querySelector('#agenda-edit-status').textContent.includes('Save not confirmed')
            : planFallbackButton('Check scheduled day (read only)', editor), 'Ambiguous outcome was not shown');
        planFallbackAssert(fixture && Boolean(fixture.id) === committed, 'Transport simulation did not happen');
        if (surface === 'view') {
            planFallbackAssert(editor.querySelector('textarea').value === note, 'Legacy draft was lost');
            planFallbackTap(planFallbackButton('Add to schedule', editor));
        }
        planFallbackTap(planFallbackButton(surface === 'view' ? 'Cancel' : 'Close', editor));
        await savedPlanFallbackRows(fixture);
        planFallbackAssert(interception.writes.length === 1 && sessionStorage.getItem(planFallbackKey), 'Write replay or hold loss');
        return {...fixture, attemptedPosts:1, viewport:innerWidth, coarse:matchMedia('(pointer: coarse)').matches};
    } finally { interception.restore(); }
}
async function inspectPlanFallback(surface, fixture, verify = false, reset = false) {
    await planFallbackGuard(surface);
    const legacy = surface === 'view';
    const watch = planFallbackWatch();
    try {
        if (legacy) {
            await planFallbackUntil(() => planFallbackButton('+ Plan session')?.getAttribute('aria-disabled') === 'true', 'Legacy plan launcher not held');
            planFallbackTap(planFallbackButton('+ Plan session'));
            planFallbackAssert(planFallbackForm().hidden, 'Legacy permits a second plan');
        }
        planFallbackTap(await planFallbackUntil(() => planFallbackButton(legacy ? 'Add recorded work' : 'Record actual work'), 'Manual recording launcher missing'));
        if (legacy) {
            await planFallbackUntil(() => !planFallbackForm().hidden && document.querySelector('#agenda-save').getAttribute('aria-disabled') === 'false', 'Manual recording blocked');
            planFallbackTap(planFallbackButton('Cancel', planFallbackForm()));
        } else {
            const work = await planFallbackUntil(() => document.querySelector('dialog.work-editor[open]'), 'Manual recording blocked');
            planFallbackAssert(work.querySelector('textarea'), 'No record work editor');
            planFallbackTap(planFallbackButton('Discard draft', work));
        }
        const root = legacy ? document.querySelector('#agenda-plan-create-hold') : await openPlanFallbackEditor(surface);
        const check = planFallbackButton('Check scheduled day (read only)', root);
        const mayReset = () => {
            const button = planFallbackButton('Close and allow a new plan, not a retry', root);
            return button && !button.hidden && button;
        };
        const link = root.querySelector('a');
        if (legacy) planFallbackAssert(new URL(link.href).search === `?date=${fixture.date}`, 'Wrong day in Verify in React Agenda link');
        planFallbackAssert(check && !mayReset() && !planFallbackButton('Add to schedule', root), 'Hold absent or prematurely clearable');
        const checkTarget = check.getBoundingClientRect().height;
        if (matchMedia('(pointer: coarse)').matches) planFallbackAssert(checkTarget >= 44, 'Scheduled-day check touch target is too small');
        let verificationReads = 0;
        if (verify) {
            const before = watch.reads.filter(path => path === '/agenda').length;
            planFallbackTap(check);
            await planFallbackUntil(mayReset, 'Scheduled-day check did not finish');
            verificationReads = watch.reads.filter(path => path === '/agenda').length - before;
            const text = root.textContent;
            planFallbackAssert(fixture.id ? text.includes(fixture.id) && text.includes(fixture.note) && text.includes('possible matches') : text.includes('does not prove'), 'Check misrepresented the outcome');
            planFallbackAssert(verificationReads >= 1 && sessionStorage.getItem(planFallbackKey), 'Check was not an explicit read or it cleared the hold');
            if (reset) {
                planFallbackTap(mayReset());
                planFallbackAssert(sessionStorage.getItem(planFallbackKey) === null, 'Explicitly verified hold did not clear');
                const clean = await openPlanFallbackEditor(surface);
                planFallbackAssert(planFallbackButton('Add to schedule', clean), 'No new plan allowed after clearance');
                planFallbackTap(planFallbackButton('Cancel', clean));
            }
        }
        const saved = await savedPlanFallbackRows(fixture);
        planFallbackAssert(watch.writes.length === 0, `Verification/fallback replayed ${JSON.stringify(watch.writes)}`);
        const overflow = document.documentElement.scrollWidth > innerWidth + 1;
        const dialogOverflow = !legacy && root.isConnected && root.scrollWidth > root.clientWidth + 1;
        planFallbackAssert(!overflow && !dialogOverflow, 'Verification UI overflowed');
        return {surface, verify, reset, verificationReads, checkTarget, savedIds:saved.map(row => row.id), writes:0,
            verifyLink:legacy ? link.href : null, viewport:innerWidth, coarse:matchMedia('(pointer: coarse)').matches};
    } finally { watch.restore(); }
}
async function planFallbackAvailable(surface, fixture) {
    await planFallbackGuard(surface);
    const watch = planFallbackWatch();
    try {
        const editor = await openPlanFallbackEditor(surface);
        planFallbackAssert(!sessionStorage.getItem(planFallbackKey) && planFallbackButton('Add to schedule', editor), 'Clearance did not reach the other view');
        planFallbackTap(planFallbackButton('Cancel', editor));
        const rows = await savedPlanFallbackRows(fixture);
        planFallbackAssert(!watch.writes.length, 'Cleared hold replayed a write');
        return {savedIds:rows.map(row => row.id), available:true, writes:0, viewport:innerWidth};
    } finally { watch.restore(); }
}
async function planFallbackLegacyErrors() {
    await planFallbackGuard('view');
    const form = await openPlanFallbackEditor('view');
    const note = 'Direct ACK after real rejection';
    planFallbackInput(form.querySelector('textarea'), note);
    const task = document.querySelector('#agenda-task');
    const missing = new Option('Deleted fixture task', '00000000-0000-7000-8000-000000000000');
    task.append(missing);
    task.value = missing.value;
    const responses = [];
    const watch = planFallbackWatch(async ({method, url, proceed}) => {
        const response = await proceed();
        if (method === 'POST' && url.pathname === '/scheduled-sessions') responses.push(response.status);
        return response;
    });
    try {
        planFallbackTap(planFallbackButton('Add to schedule', form));
        const status = document.querySelector('#agenda-edit-status');
        await planFallbackUntil(() => status.textContent.includes('not found'), 'Definitive missing task rejection not shown');
        planFallbackAssert(sessionStorage.getItem(planFallbackKey) === null && form.querySelector('textarea').value === note &&
            document.querySelector('#agenda-save').getAttribute('aria-disabled') === 'false', 'Definitive rejection lost draft or kept hold');
        task.value = '';
        planFallbackTap(planFallbackButton('Add to schedule', form));
        await planFallbackUntil(() => status.textContent.includes('Schedule saved.'), 'Actual acknowledgement missing');
        planFallbackAssert(sessionStorage.getItem(planFallbackKey) === null && responses.join(',') === '404,201' && watch.writes.length === 2, 'Definite rejection or acknowledgement history wrong');
        return {responses, viewport:innerWidth};
    } finally { watch.restore(); }
}
async function beginPendingPlanFallback(surface) {
    await planFallbackGuard(surface);
    const legacy = surface === 'view';
    const editor = await openPlanFallbackEditor(surface);
    const date = new URLSearchParams(location.search).get('date');
    const launcher = planFallbackButton(legacy ? '+ Plan session' : 'Plan session');
    const submit = planFallbackButton('Add to schedule', editor);
    const form = legacy ? editor : submit.form;
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let posts = 0, draft, saved, workId;
    const watch = planFallbackWatch(async ({input, init, url, method, proceed}) => {
        if (method === 'POST' && url.pathname === '/scheduled-sessions') {
            posts++;
            if (posts !== 1) throw Error('Duplicate create attempted');
            draft = input instanceof Request ? await input.clone().json() : JSON.parse(init.body);
            await gate;
            const response = await proceed();
            planFallbackAssert(response.status === 201, `Expected actual FastAPI commit, got ${response.status}`);
            saved = await response.clone().json();
            throw new TypeError('Dropped original real 201');
        }
        const response = await proceed();
        if (method === 'POST' && url.pathname === '/recorded-work') {
            planFallbackAssert(response.status === 201, `Expected unrelated work save, got ${response.status}`);
            workId = (await response.clone().json()).id;
        }
        return response;
    });
    try {
        planFallbackTap(submit);
        await planFallbackUntil(() => draft, 'Original create did not reach the delayed boundary');
        const held = sessionStorage.getItem(planFallbackKey);
        planFallbackAssert(held && !saved, 'Missing pre-POST hold');
        const root = legacy ? document.querySelector('#agenda-plan-create-hold') : editor;
        const noRecovery = () => {
            planFallbackAssert(!planFallbackButton('Check scheduled day (read only)', root) &&
                !planFallbackButton('Close and allow a new plan, not a retry', root), 'Live attempt exposes recovery/clear');
            planFallbackAssert(sessionStorage.getItem(planFallbackKey) === held && posts === 1, 'Live attempt was cleared or redispatched');
        };
        // Exercise both the button activation and a submit event even if normal controls are disabled.
        submit.click();
        form.dispatchEvent(new SubmitEvent('submit', {bubbles:true, cancelable:true, submitter:submit}));
        noRecovery();
        launcher.click();
        noRecovery();
        window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}));
        noRecovery();
        if (legacy) {
            planFallbackTap(planFallbackButton('Cancel', editor));
            launcher.click();
            planFallbackAssert(editor.hidden, 'Pending plan reopened after leaving its editor');
            noRecovery();
            planFallbackTap(planFallbackButton('Add recorded work'));
            await planFallbackUntil(() => !editor.hidden && document.querySelector('#agenda-save').textContent === 'Save recorded work', 'Unrelated work not available');
            const [start, end] = editor.querySelectorAll('input[type=datetime-local]');
            planFallbackInput(start, `${date}T06:00`);
            planFallbackInput(end, `${date}T07:00`);
            planFallbackAssert(document.querySelector('#agenda-save').getAttribute('aria-disabled') === 'false', 'Pending plan blocked unrelated work');
            planFallbackTap(planFallbackButton('Save recorded work', editor));
            await planFallbackUntil(() => workId && document.querySelector('#agenda-edit-status').textContent.includes('Recorded work saved'), 'Unrelated work did not save');
            planFallbackAssert(await planFallbackApi(`/recorded-work/${encodeURIComponent(workId)}`).then(row => row.id === workId), 'Unrelated saved record not found');
            noRecovery();
        } else {
            editor.dispatchEvent(new Event('cancel', {cancelable:true}));
            planFallbackAssert(editor.open && planFallbackDialog() === editor, 'React replaced the live editor');
            noRecovery();
        }
        const before = await savedPlanFallbackRows({start:draft.start_time, end:draft.end_time, note:draft.notes, id:null});
        planFallbackAssert(!before.length, 'Original plan committed before gate release');
        release();
        await planFallbackUntil(() => saved?.id && planFallbackButton('Check scheduled day (read only)', root), 'Ambiguity did not expose recovery after settle');
        planFallbackAssert(held === sessionStorage.getItem(planFallbackKey) && posts === 1, 'Settled ambiguity did not preserve original hold');
        if (legacy) {
            if (!editor.hidden) planFallbackTap(planFallbackButton('Cancel', editor));
            launcher.click();
            planFallbackAssert(editor.hidden, 'Legacy allows a second plan after ambiguous settle');
        } else planFallbackTap(planFallbackButton('Close', editor));
        const fixture = {date, note:saved.notes, start:saved.start_time, end:saved.end_time, id:saved.id};
        await savedPlanFallbackRows(fixture);
        return {...fixture, posts, workId:workId ?? null, pendingHoldPreserved:true, viewport:innerWidth, coarse:matchMedia('(pointer: coarse)').matches};
    } finally { release(); watch.restore(); }
}
async function planFallbackStorageFailure(surface) {
    await planFallbackGuard(surface);
    const editor = await openPlanFallbackEditor(surface);
    const note = editor.querySelector('textarea');
    planFallbackInput(note, 'Unsaved draft for the storage failure');
    const watch = planFallbackWatch();
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
        if (this === sessionStorage && key === planFallbackKey) throw new DOMException('Synthetic quota failure', 'QuotaExceededError');
        return original.call(this, key, value);
    };
    try {
        planFallbackTap(planFallbackButton('Add to schedule', editor));
        await planFallbackUntil(() => document.body.textContent.includes('No plan was sent.'), 'Storage failure not explained');
        planFallbackAssert(note.value === 'Unsaved draft for the storage failure' && !watch.writes.length && sessionStorage.getItem(planFallbackKey) === null, 'Storage failure sent a write or lost the draft');
        planFallbackTap(planFallbackButton('Cancel', editor));
        if (surface === 'preview') await planFallbackUntil(() => planFallbackButton('Discard changes', editor), 'Discard confirmation missing').then(planFallbackTap);
        return {surface, writes:0, keptDraft:true, viewport:innerWidth};
    } finally { Storage.prototype.setItem = original; watch.restore(); }
}
