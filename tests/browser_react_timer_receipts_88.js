/* Orca eval on /agenda-preview with a fresh synthetic task on the isolated #88 review daemon. */
async function probeReactTimerReceipts(task) {
    const assert = (ok, detail) => { if (!ok) throw Error(detail); };
    const original = window.fetch;
    assert(location.origin === 'http://127.0.0.1:18188' && location.pathname === '/agenda-preview', 'Isolated preview required');
    const health = await (await original('/health')).json();
    assert(/\/react-design-review\/slice-88-review-[^/]+\/scratch.db$/.test(health.db_file), 'Disposable review fixture required');
    const wait = async (condition, detail) => {
        const deadline = performance.now() + 9000;
        while (!condition()) {
            assert(performance.now() < deadline, detail);
            await new Promise(resolve => setTimeout(resolve, 30));
        }
    };
    const button = label => [...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent) === label);
    const panel = () => document.querySelector('.timer-panel').innerText;
    const summary = () => document.querySelector('.timer-summary')?.innerText;
    const search = document.querySelector('#task-search');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, task);
    search.dispatchEvent(new Event('input', {bubbles:true}));
    const launch = `Start timer for ${task}`;
    await wait(() => button(launch) && !button(launch).disabled, 'Task discovery did not reach ready state');
    let hold = true, fail = false, release, startAck, pauseAck, losePause = false;
    let operationReads = 0;
    window.fetch = async request => {
        const path = new URL(request.url).pathname;
        if (path === '/timers' && request.method === 'GET' && fail) return new Response(null, {status:503});
        if (path === '/timers' && request.method === 'GET' && hold && startAck) {
            hold = false;
            return new Promise(resolve => { release = () => resolve(new Response(null, {status:503})); });
        }
        if (path.startsWith('/operations/')) operationReads++;
        const actual = await original(request);
        if (path === '/timers' && request.method === 'POST') startAck = {status:actual.status, data:await actual.clone().json()};
        if (path.endsWith('/pause') && request.method === 'POST' && losePause) {
            pauseAck = await actual.json();
            throw Error('Synthetic loss of a real Pause acknowledgement');
        }
        return actual;
    };
    try {
        button(launch).click();
        await wait(() => release && summary()?.includes(task) && search.value === '', 'Owned Start ACK should clear query and show real identity before display GET');
        const held = panel();
        const canPauseWhileHeld = Boolean(button('Pause') && !button('Pause').disabled);
        fail = true;
        release();
        await wait(() => button('Retry active timers'), 'Failed post-ACK read must offer Retry');
        const failed = panel();
        const startReport = {status:startAck.status, rawElapsed:Object.hasOwn(startAck.data.timer, 'elapsed_seconds'), held, failed, canPauseWhileHeld};
        assert(startAck.status === 200 && !startReport.rawElapsed, 'Real Start ACK should lack display-only elapsed_seconds');
        fail = false;
        button('Retry active timers').click();
        await wait(() => button('Pause') && !button('Pause').disabled && /\d+:\d\d elapsed/.test(summary()), 'Read Retry should display the actual measured elapsed');
        const restored = summary();

        losePause = true;
        button('Pause').click();
        await wait(() => pauseAck && button('Check saved operation') && !button('Check saved operation').disabled && panel().includes('Outcome uncertain'), 'Pause should have unknown browser outcome');
        const path = `/timers/${pauseAck.timer.id}/resume`;
        const resume = await original(path, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
            operation_id:crypto.randomUUID(),expected_revision:pauseAck.timer.revision,
        })});
        assert(resume.ok, 'Independent real Resume should advance timer revision');
        const newer = (await resume.json()).timer;
        const oldTimestamp = document.querySelector('.timer-panel time')?.dateTime;
        button('Refresh timers').click();
        await wait(() => document.querySelector('.timer-panel time')?.dateTime > oldTimestamp && summary()?.includes('Running'), 'Observed the newer authoritative Running snapshot');
        fail = true;
        button('Check saved operation').click();
        await wait(() => button('Retry active timers') && !button('Check saved operation'), 'Old Pause receipt settles; its display GET fails');
        const recovered = summary();
        const wronglyOffersResume = Boolean(button('Resume') && !button('Resume').disabled);
        const canPause = Boolean(button('Pause') && !button('Pause').disabled);
        const report = {startReport, restored, oldRevision:pauseAck.timer.revision, newerRevision:newer.revision, recovered,
            wronglyOffersResume, canPause, operationReads};
        assert(!/NaN/.test(held + failed) && held.includes('Elapsed unavailable') && failed.includes('Elapsed unavailable') && !canPauseWhileHeld &&
            recovered.includes('Running') && recovered.includes('last known') && !wronglyOffersResume && !canPause && operationReads === 1,
            `Clock/freshness regressions: ${JSON.stringify(report)}`);

        fail = false;
        button('Retry active timers').click();
        await wait(() => button('Pause') && !button('Pause').disabled, 'Newer status can be refreshed after settling the historical receipt');
        pauseAck = undefined;
        button('Pause').click();
        await wait(() => pauseAck && button('Check saved operation') && panel().includes('Outcome uncertain'), 'Second real Pause should also need recovery');
        fail = true;
        button('Check saved operation').click();
        await wait(() => button('Retry active timers') && !button('Check saved operation'), 'Ordinary receipt settles without a successful display read');
        assert(summary()?.includes('Paused') && summary().includes('Elapsed unavailable') && button('Resume').disabled,
            'Ordinary recovery adopts the new paused identity/state without inventing a clock or granting freshness');
        const ordinaryRecovered = summary();
        fail = false;
        button('Retry active timers').click();
        await wait(() => button('Resume') && !button('Resume').disabled, 'A fresh GET re-enables Resume');
        assert(operationReads === 2, 'Both recoveries used only one receipt GET each');
        return {...report, ordinaryRecovered, ordinaryRefreshed:summary(), totalOperationReads:operationReads};
    } finally {
        window.fetch = original;
        release?.();
    }
}
