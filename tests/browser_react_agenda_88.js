/* Evaluate in Orca on /agenda-preview using isolated port 18188 and two unused tasks. */
async function probeReactTimers(first, second) {
    const assert = (ok, detail) => { if (!ok) throw new Error(detail); };
    assert(location.origin === 'http://127.0.0.1:18188' && location.pathname === '/agenda-preview', 'Use the isolated preview');
    const original = window.fetch;
    const health = await (await original('/health')).json();
    assert(/\/react-design-review\/slice-88-[^/]+\/scratch.db$/.test(health.db_file), 'Use a disposable fixture');
    const search = document.querySelector('#task-search');
    const button = label => [...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent) === label);
    const current = () => document.querySelector('.timer-current')?.textContent || '';
    const wait = async (predicate, detail) => {
        const deadline = performance.now() + 6000;
        while (!predicate()) {
            assert(performance.now() < deadline, detail);
            await new Promise(resolve => setTimeout(resolve, 25));
        }
    };
    const input = value => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, value);
        search.dispatchEvent(new Event('input', {bubbles:true}));
    };
    const click = async label => {
        await wait(() => button(label) && !button(label).disabled, `No enabled ${label}`);
        button(label).click();
    };
    const list = async () => (await (await original('/timers')).json()).timers;
    await wait(() => !(document.querySelector('#timers-title')?.parentElement.parentElement.textContent.includes('Loading active timers')), 'Initial timer list');
    input(first);
    await click(`Start timer for ${first}`);
    await wait(() => current().includes(first) && current().includes('Running') && search.value === '', 'Launch sets authoritative timer and clears owned query');
    assert((await list()).filter(t => t.task_title === first && t.state === 'running').length === 1, 'Exactly one real started timer');
    const measure = performance.now();
    await click('Pause');
    await wait(() => current().includes('Paused') && !button('Resume').disabled, 'Pause returns a current revision');
    const paused = (await list()).find(t => t.task_title === first);
    const choose = (timer) => click(`Select ${timer.task_title} · ${timer.id.slice(-8)}`);
    const idle = document.querySelector('.launch-idle input');
    if (idle.checked) idle.click();
    const requests = [];
    let failRead = false, dropResume = false, holdStart = true, releaseStart;
    window.fetch = async (request) => {
        const url = new URL(request.url);
        if (request.method === 'GET' && url.pathname === '/timers' && failRead) return new Response(null, {status:503});
        if (request.method === 'GET' && url.pathname.startsWith('/operations/')) requests.push({path:url.pathname});
        if (request.method !== 'POST') return original(request);
        const body = await request.clone().json();
        const requestLog = {path:url.pathname, body};
        requests.push(requestLog);
        const actual = await original(request);
        requestLog.status = actual.status;
        if (url.pathname === '/timers' && holdStart) {
            holdStart = false;
            return new Promise(resolve => { releaseStart = () => resolve(actual); });
        }
        if (url.pathname.endsWith('/resume') && dropResume) {
            dropResume = false;
            throw Error('Synthetic lost response after real commit');
        }
        return actual;
    };
    try {
        input(second);
        await click(`Start timer for ${second}`);
        await wait(() => releaseStart, 'Second task Start reached FastAPI');
        assert(button('Resume').disabled && document.querySelector('.discovery').textContent.includes('Starting selected task'), 'Pending operation blocks conflicting writes');
        const later = (await list()).find(t => t.task_title === second);
        assert(later?.state === 'running' && later.pause_when_idle === false, 'Captured preference reached daemon');
        const writes = () => requests.filter(r => r.body).length;
        const launched = requests.find(r => r.path === '/timers');
        assert(Object.keys(launched.body).sort().join(',') === 'operation_id,pause_when_idle,task_id', 'Start sends task and idle preference only');
        input('newer search');
        idle.click();
        const beforeSwitch = writes();
        await choose(paused);
        assert(writes() === beforeSwitch && search.value === 'newer search', 'Selection does not write or fill the search');
        releaseStart();
        await wait(() => button(`Select ${second} · ${later.id.slice(-8)}`) && !button('Resume').disabled, 'Delayed acknowledgement reconciles');
        assert(current().includes(first) && search.value === 'newer search', 'Late Start cannot steal newer selection or search');
        await choose(later);
        input(first);
        await click(`Start timer for ${first}`);
        await wait(() => current().includes(first) && current().includes('Paused') && search.value === '' && !button('Resume').disabled, 'Same-task Start selects but does not resume');
        let timers = await list();
        assert(timers.filter(t => t.id === paused.id && t.state === 'paused' && t.revision === paused.revision).length === 1, 'Same-task Start preserved authoritative paused identity and revision');
        assert(timers.find(t => t.id === later.id).state === 'running', 'The other timer stays running');

        await click('Remove 5 minutes');
        await click('Cancel');
        await wait(() => document.querySelector('.timer-panel').textContent.includes('Cancelled. No time changed.'), 'One-time consent can be cancelled');
        const consentBefore = requests.length;
        await click('Remove 5 minutes');
        await click('Enable and apply');
        await wait(() => requests.some(r => r.path.endsWith('/correction-preview') && r.status === 400), 'Removing five minutes from a new interval was refused');
        await wait(() => !button('Add 5 minutes').disabled, 'Invalid adjustment does not leave controls pending');
        timers = await list();
        const beforeTime = timers.find(t => t.id === paused.id);
        assert(beforeTime.segments[0].start_time === paused.segments[0].start_time, 'Invalid adjustment did not clamp or move elapsed work');
        assert(!requests.slice(consentBefore).some(r => r.path.endsWith('/correction')), 'Invalid preview never commits');
        await click('Add 5 minutes');
        await wait(() => document.querySelector('.timer-panel').textContent.includes('Added 5 minutes') && !button('Remove 5 minutes').disabled, 'Valid positive step acknowledged');
        const moved = (await list()).find(t => t.id === paused.id);
        assert(moved.state === 'paused' && Date.parse(beforeTime.segments[0].start_time) - Date.parse(moved.segments[0].start_time) === 300000, 'Plus five changes the captured paused segment only');
        await click('Remove 5 minutes');
        await wait(() => document.querySelector('.timer-panel').textContent.includes('Removed 5 minutes') && !button('Resume').disabled, 'Valid negative step acknowledged');
        const restored = (await list()).find(t => t.id === paused.id);
        assert(restored.state === 'paused' && restored.segments[0].start_time === beforeTime.segments[0].start_time, 'Minus five restores the original segment boundary');

        dropResume = true;
        await click('Resume');
        await wait(() => document.querySelector('.timer-panel').textContent.includes('Outcome uncertain'), 'A lost ACK is not reported as success');
        assert(button('Pause')?.disabled || button('Resume')?.disabled, 'Unknown write blocks new action');
        const recovering = requests.findLast(r => r.path.endsWith('/resume'));
        assert((await list()).find(t => t.id === paused.id).state === 'running', 'The underlying Resume actually committed');
        const resumeCount = writes();
        await click('Check saved operation');
        await wait(() => current().includes('Running') && !button('Pause').disabled, 'Receipt lookup adopts real Resume');
        assert(requests.some(r => r.path === `/operations/${recovering.body.operation_id}`) && writes() === resumeCount, 'Status recovery performs no mutation');

        failRead = true;
        await click('Refresh timers');
        await wait(() => button('Retry active timers'), 'Read failure offers Retry');
        assert(current().includes(first) && current().includes('Running') && button('Pause').disabled, 'Read failure keeps last-known values but blocks writes');
        failRead = false;
        await click('Retry active timers');
        await wait(() => !button('Pause').disabled, 'Read-only retry restores fresh actions');
        assert(writes() === resumeCount, 'Timer retry issued no new write');
        const fallback = document.querySelector('.timer-fallback');
        assert(fallback?.pathname === '/agenda-view' && new URL(fallback.href).searchParams.get('timer') === paused.id, 'Fallback carries the selected real ID to current Agenda');
        return {first, second, firstId:paused.id, secondId:later.id, wallMs:Math.round(performance.now() - measure), requests};
    } finally {
        window.fetch = original;
        releaseStart?.();
    }
}
