/* Run in Orca against the isolated React preview on port 18189. */
async function reactStopFixture() {
    const assert = (condition, detail) => { if (!condition) throw Error(detail); };
    assert(location.origin === 'http://127.0.0.1:18189' && location.pathname === '/agenda-preview', 'Use the isolated preview');
    const fetchReal = window.fetch;
    async function api(url, body, method = 'POST') {
        const response = await fetchReal(url, body ? {method, headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)} : {cache:'no-store'});
        const result = await response.json();
        assert(response.ok, `${url}: ${JSON.stringify(result)}`);
        return result;
    }
    assert(/\/react-design-review\/slice-89-[^/]+\/scratch.db$/.test((await api('/health')).db_file), 'Use the disposable Stop database');
    const wait = async (predicate, detail) => {
        const deadline = performance.now() + 7000;
        while (!predicate()) {
            assert(performance.now() < deadline, detail);
            await new Promise(resolve => setTimeout(resolve, 25));
        }
    };
    const dialog = () => document.querySelector('.stop-review-dialog[open]');
    const button = (name, root = document) => [...root.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent) === name);
    const click = async (name, root = document) => {
        await wait(() => button(name, root) && !button(name, root).disabled, `No enabled ${name}`);
        button(name, root).focus();
        button(name, root).click();
    };
    const start = async title => {
        const task = await api('/api/tasks', {title});
        const {timer} = await api('/timers', {task_id:task.id, operation_id:crypto.randomUUID(), pause_when_idle:false});
        return timer;
    };
    const select = async timer => {
        const observed = () => document.querySelector('.timer-panel time')?.dateTime;
        const before = observed();
        await click('Refresh timers');
        await wait(() => observed() && observed() !== before, 'Fresh status after fixture changes');
        if (document.querySelector('.agenda-dock-timer strong')?.textContent === timer.task_title) return;
        await click(`Select ${timer.task_title} · ${timer.id.slice(-8)}`);
    };
    const choosePlan = async plan => {
        const select = dialog().querySelector('select');
        assert([...select.options].some(option => option.value === plan.id), 'Same-task plan is an explicit candidate');
        select.value = plan.id;
        select.dispatchEvent(new Event('change', {bubbles:true}));
        await wait(() => dialog()?.querySelector('select')?.value === plan.id && dialog().textContent.includes('Original plan:'), 'Selected preview did not settle');
    };
    const open = async () => {
        await click('Stop & record');
        await wait(() => dialog()?.querySelector('select'), 'Authoritative Stop preview did not open');
        return dialog();
    };
    return {api, fetchReal, assert, wait, dialog, button, click, start, select, open, choosePlan};
}

async function probeReactStopCancel() {
    const {api, assert, wait, dialog, click, start, select, open} = await reactStopFixture();
    const target = await start('Synthetic Stop cancel');
    const other = await start('Synthetic independent timer');
    await select(target);
    const review = await open();
    const paused = await api(`/timers/${target.id}`);
    assert(paused.state === 'paused' && paused.stop_review?.cutoff, 'Review durably paused the selected timer');
    await click('Cancel — leave paused', review);
    await wait(() => !dialog(), 'Cancel closes the review');
    const unchanged = await api(`/timers/${target.id}`);
    assert(unchanged.state === 'paused' && unchanged.revision === paused.revision, 'Cancel sends no write');
    const stillRunning = await api(`/timers/${other.id}`);
    assert(stillRunning.state === 'running' && stillRunning.revision === other.revision, 'Independent timer untouched');
    assert(document.activeElement?.textContent === 'Stop & record' ||
        document.activeElement?.textContent === 'Refresh timers', 'Cancel returned focus to the timer controls');
    return {cancelled:target.id, other:other.id, cutoff:paused.stop_review.cutoff};
}

async function probeReactStopPolicy(policy) {
    const {api, assert, wait, dialog, button, click, start, select, open, choosePlan} = await reactStopFixture();
    assert(['fit', 'split', 'scheduled'].includes(policy), 'Expected a reviewed optional policy');
    const timer = await start(`Synthetic Stop ${policy}`);
    const began = Date.parse(timer.running_start);
    const stamp = offset => new Date(began + offset).toISOString();
    const plan = await api('/scheduled-sessions', {task_id:timer.task_id, start_time:stamp(-60000), end_time:stamp(policy === 'scheduled' ? 30 : 60000)});
    if (policy === 'split') {
        const paused = (await api(`/timers/${timer.id}/pause`, {operation_id:crypto.randomUUID(), expected_revision:timer.revision})).timer;
        await api(`/timers/${timer.id}/resume`, {operation_id:crypto.randomUUID(), expected_revision:paused.revision});
    }
    await wait(() => Date.now() > began + 50, 'The reviewed cutoff must follow the short synthetic plan end');
    await select(timer);
    await open();
    assert(button('Save work and fit schedule', dialog()).disabled && button('Record as scheduled', dialog()).disabled,
        'Optional policy can never infer consent from a single candidate');
    await choosePlan(plan);
    if (policy !== 'scheduled') assert(button('Record as scheduled', dialog()).disabled && dialog().textContent.includes('scheduled end is after'), 'Future scheduled replacement is ineligible');
    if (policy === 'split') assert(button('Save work and fit schedule', dialog()).disabled && dialog().textContent.includes('2 actual work parts'), 'A gap must not be counted by fitting continuous outer bounds');
    const reviewed = await api(`/timers/${timer.id}`);
    const expected = reviewed.segments.map(part => [Date.parse(part.start_time), Date.parse(part.end_time)]);
    await click({fit:'Save work and fit schedule', split:'Save work and split schedule', scheduled:'Record as scheduled'}[policy], dialog());
    await wait(() => !dialog(), `${policy} not confirmed`);
    const day = await api(`/agenda?start=${encodeURIComponent(stamp(-86400000))}&end=${encodeURIComponent(stamp(86400000))}`);
    const rows = day.items.filter(row => row.kind === 'recorded_work' && row.task_id === timer.task_id);
    const times = row => [Date.parse(row.start_time), Date.parse(row.end_time)];
    assert(JSON.stringify(rows.map(times)) === JSON.stringify(policy === 'scheduled' ? [times(plan)] : expected), `Exact ${policy} endpoints`);
    const source = await api(`/scheduled-sessions/${plan.id}`);
    assert(source.original_start === plan.original_start && source.original_end === plan.original_end, 'Original plan survived');
    const expectedSchedule = policy === 'scheduled' ? times(plan) : expected[0];
    assert(JSON.stringify(times(source)) === JSON.stringify(expectedSchedule), 'Current source schedule has expected endpoints');
    const linked = await Promise.all(rows.map(row => api(`/scheduled-sessions/${row.scheduled_session_id}`)));
    assert(linked[0].id === plan.id && linked.every((row, i) => JSON.stringify(times(row)) === JSON.stringify(times(rows[i]))), 'Each interval has the explicit correct plan/part');
    return {policy, work:rows.map(row => row.id), plans:linked.map(row => row.id)};
}

async function probeReactStopStale() {
    const {api, assert, wait, dialog, button, click, start, select, open, choosePlan} = await reactStopFixture();
    const timer = await start('Synthetic stale Stop');
    const stamp = offset => new Date(Date.parse(timer.running_start) + offset).toISOString();
    const plan = await api('/scheduled-sessions', {task_id:timer.task_id, start_time:stamp(-60000), end_time:stamp(60000)});
    await select(timer);
    await open();
    await choosePlan(plan);
    const changed = await api(`/scheduled-sessions/${plan.id}`, {start_time:plan.start_time, end_time:stamp(90000), expected_revision:plan.revision}, 'PUT');
    await click('Save work and fit schedule', dialog());
    await wait(() => dialog()?.textContent.includes('Selected plan changed'), 'Commit must reject the previously previewed plan revision');
    assert(button('Save work and fit schedule', dialog()).disabled, 'Stale approval cannot be submitted again');
    const paused = await api(`/timers/${timer.id}`);
    assert(paused.state === 'paused' && paused.segments.every(part => !part.recorded_work_id), 'Stale consent saved no work');
    assert((await api(`/scheduled-sessions/${plan.id}`)).revision === changed.revision, 'Stale consent did not touch the schedule');
    await click('Close — inspect operation', dialog());
    await open();
    await click('Continue timing', dialog());
    await wait(() => !dialog(), 'Continue closes the review');
    const resumed = await api(`/timers/${timer.id}`);
    assert(resumed.state === 'running' && !resumed.stop_review && resumed.segments[0].end_time === paused.segments[0].end_time &&
        resumed.running_start > paused.stop_review.cutoff, 'Continue is explicit and excludes review time');
    await click('Pause');
    await wait(() => document.querySelector('.timer-current').textContent.includes('Paused'), 'Ordinary Pause settled');
    await open();
    assert(button('Continue timing', dialog()).disabled && dialog().textContent.includes('already paused'), 'Cannot Continue an already-paused timer');
    await click('Cancel — leave paused', dialog());
    return {stalePlan:plan.id, cancelled:timer.id, resumedAt:resumed.running_start};
}

async function beginReactStopLostAck(recovery = 'reload') {
    const {api, fetchReal, assert, wait, dialog, button, click, start, select, open} = await reactStopFixture();
    const timer = await start(`Synthetic lost Stop ACK ${crypto.randomUUID().slice(0, 8)}`);
    const other = await start('Synthetic independent through reload');
    await select(timer);
    const review = await open();
    const paused = await api(`/timers/${timer.id}`);
    const [part] = paused.segments;
    const previousNotice = document.querySelector('p.work-notice')?.textContent;
    let dispatched;
    let dropResponse;
    const requests = [];
    window.fetch = async request => {
        const url = new URL(request.url);
        const response = await fetchReal(request);
        if (url.pathname === `/timers/${timer.id}/stop-commit`) {
            requests.push(url.pathname);
            assert(response.ok, 'Real commit must succeed before checking acknowledgement');
            dispatched = await response.clone().json();
            if (recovery === 'confirmed') return response;
            await new Promise(resolve => {dropResponse = resolve;});
            throw Error('Synthetic lost response after real Stop commit');
        }
        return response;
    };
    try {
        await click('Save actual time', review);
        if (recovery === 'confirmed') {
            await wait(() => !dialog() && document.querySelector('p.work-notice')?.textContent.includes('Stop confirmed.'), 'Direct acknowledgement before reload');
        } else {
            await wait(() => dropResponse, 'Real Stop save reached the daemon');
            assert(button('Cancel — leave paused', review).disabled, 'Cancel cannot dismiss a dispatched save');
            assert(!review.dispatchEvent(new Event('cancel', {cancelable:true})) && dialog() === review, 'Escape cannot dismiss a dispatched save');
            dropResponse();
            await wait(() => review.textContent.includes('recovery is read-only'), 'Visible unknown outcome distinguishes it from a save');
            assert(document.querySelector('p.work-notice')?.textContent === previousNotice, 'An unreceived receipt cannot publish a new confirmation');
            if (recovery === 'check') {
                await click('Check operation (read only)', review);
                await wait(() => review.textContent.includes('Stop confirmed. Saved 1 recorded interval.'), 'Receipt confirms save in the review dialog');
            }
            await click('Close — inspect operation', review);
        }
        await select(other);
        await wait(() => document.querySelector('.timer-current').textContent.includes(other.task_title), 'Explicit newer selection');
        assert(!button('Retry same operation') && Boolean(button('Check saved operation')) === (recovery === 'reload'), 'Only unknown Stop offers read-only recovery');
        assert(requests.length === 1 && dispatched.recorded_work_ids.length === 1, 'Exactly one Stop POST before reload');
        return {operation:dispatched.operation_id, saved:dispatched.recorded_work_ids[0], title:timer.task_title,
            timer:timer.id, task:timer.task_id, start:part.start_time, end:part.end_time,
            other:{id:other.id, task_title:other.task_title, revision:other.revision}, recovery};
    } finally {
        dropResponse?.();
        window.fetch = fetchReal;
    }
}

async function finishReactStopLostAck(fixture) {
    const {api, assert, wait, button} = await reactStopFixture();
    if (fixture.recovery === 'reload') {
        await wait(() => document.querySelector('p.work-notice')?.textContent.includes('Stop confirmed. Saved 1 recorded interval.'), 'Recovered Stop acknowledgement after reload');
    }
    await wait(() => !button('Check saved operation') && button('Pause') && !button('Pause').disabled, 'Fresh list after the receipt settled');
    assert(document.querySelector('.timer-current').textContent.includes(fixture.other.task_title), 'Receipt did not change restored selection');
    const receipt = await api(`/operations/${fixture.operation}`);
    assert(receipt.status === 'finalized' && receipt.result.recorded_work_ids.length === 1 && receipt.result.recorded_work_ids[0] === fixture.saved,
        'Receipt preserved the original operation and interval');
    const day = new Date(fixture.start);
    day.setHours(0, 0, 0, 0);
    const next = new Date(day);
    next.setDate(next.getDate() + 1);
    const entries = (await api(`/agenda?start=${day.toISOString()}&end=${next.toISOString()}`)).items;
    const rows = entries.filter(row => row.kind === 'recorded_work' && row.task_id === fixture.task);
    const utc = value => value.replace(/\+00:00$/, 'Z');
    assert(rows.length === 1 && rows[0].id === fixture.saved && utc(rows[0].start_time) === utc(fixture.start) &&
        utc(rows[0].end_time) === utc(fixture.end), 'Same saved interval exactly once after reload, including subsecond precision');
    await wait(() => [...document.querySelectorAll('.ledger button')].filter(b => b.textContent.includes(fixture.title)).length === 1, 'Recovered interval appears once in the real ledger');
    const other = await api(`/timers/${fixture.other.id}`);
    assert(other.state === 'running' && other.revision === fixture.other.revision, 'Recovery did not move the independent timer');
    return {receipt:receipt.status, saved:rows[0].id, start:rows[0].start_time, end:rows[0].end_time, other:other.id};
}

async function probeReactStopOpening() {
    const {api, fetchReal, assert, wait, dialog, button, click, start, select, open} = await reactStopFixture();
    const timer = await start('Synthetic Stop opening freshness');
    const other = await start('Synthetic Stop newer selection');
    await select(timer);
    let rejectList = false;
    let release;
    let prepared = 0;
    let previews = 0;
    window.fetch = async request => {
        const {pathname} = new URL(request.url);
        if (pathname === '/timers' && request.method === 'GET' && rejectList) return new Response(null, {status:503});
        if (pathname.endsWith('/stop-preview')) previews++;
        const response = await fetchReal(request);
        if (pathname === `/timers/${timer.id}/stop-review`) {
            assert(response.ok, 'Backend prepared a real Stop');
            prepared++;
            rejectList = true;
            await new Promise(resolve => {release = resolve;});
        }
        return response;
    };
    try {
        await click('Stop & record');
        await wait(() => release, 'Hold real preparation acknowledgement');
        await click(`Select ${other.task_title} · ${other.id.slice(-8)}`);
        release();
        await wait(() => document.querySelector('.timer-panel').textContent.includes('Timer status unavailable'), 'Failed post-ACK status disclosed');
        assert(button('Stop & record').disabled && !dialog() && previews === 0, 'ACK does not make stale actions current or open an old review');
        assert(document.querySelector('.timer-current').textContent.includes(other.task_title), 'Preparation cannot steal a newer selection');
        rejectList = false;
        await select(timer);
        await open();
        assert(prepared === 1 && previews === 1, 'After fresh status reopening inspects the existing paused review without another mutation');
        await click('Cancel — leave paused', dialog());
        const server = await api(`/timers/${other.id}`);
        assert(server.state === 'running' && server.revision === other.revision, 'Independent running timer survives preparation');
        return {prepared, previews, target:timer.id, other:other.id};
    } finally {
        release?.();
        window.fetch = fetchReal;
    }
}

async function openReactStopLayout() {
    const {assert, button, start, select, open} = await reactStopFixture();
    const timer = await start('Synthetic reviewed Stop layout');
    await select(timer);
    // Leave at least one full second of actual work before preparing Stop.
    await new Promise(resolve => setTimeout(resolve, 1100));
    const review = await open();
    const size = item => item.getBoundingClientRect();
    assert(document.documentElement.scrollWidth <= innerWidth && review.scrollWidth === review.clientWidth && size(review).right <= innerWidth, 'No horizontal overflow');
    const action = button('Save actual time', review);
    const cancel = button('Cancel — leave paused', review);
    assert([action, cancel, ...review.querySelectorAll('summary')].every(target=>size(target).height >= 44), 'Controls at least 44 CSS pixels high');
    assert(document.activeElement === cancel, 'Initial keyboard focus goes to Cancel rather than a save');
    const panel = review.querySelector('.stop-review-content');
    const footer = review.querySelector('.stop-review-footer');
    const sheet = innerWidth <= 704;
    assert(sheet ? Math.abs(size(review).bottom - innerHeight) <= 1 : size(review).width <= 576,
        'Mobile uses a bottom sheet; desktop uses a compact dialog');
    const y = size(footer).y;
    const entries = review.querySelector('.stop-review-actual ul');
    // Duplicate the read-only evidence to exercise a long review without creating more sessions.
    for (let i = 0; i < 40; i++) entries.append(entries.firstElementChild.cloneNode(true));
    const fixedFooter = size(footer).y;
    panel.scrollTop = panel.scrollHeight;
    assert(panel.scrollTop > 0 && size(footer).y === fixedFooter, 'Only evidence scrolls; actions stay in view');
    for (let i = 0; i < 40; i++) entries.lastElementChild.remove();
    panel.scrollTop = 0;
    assert(Math.abs(size(footer).y - y) <= 1, 'Evidence height resets');
    return {width:innerWidth, height:innerHeight, dialogWidth:size(review).width, actionHeight:size(action).height, fixedFooter: true};
}
