// Run verifyFocus119("desktop" | "narrow") via Orca eval on an isolated, built
// daemon with two task-backed running timers and no goals. Open exact scope=timer
// for the selected timer on desktop; navigate to the same URL on the 390px page.
async function verifyFocus119(phase) {
    const assert = (condition, message) => { if (!condition) throw Error(message); };
    const pause = () => new Promise(resolve => setTimeout(resolve, 75));
    async function wait(read, label) {
        for (let attempts = 0; attempts < 135; attempts++) {
            const value = await read();
            if (value) return value;
            await pause();
        }
        throw Error(`Timed out: ${label}`);
    }
    const visible = node => node.getClientRects().length > 0;
    const button = name => [...document.querySelectorAll('button')].find(node => node.textContent.trim() === name && visible(node) && !node.disabled);
    const field = name => [...document.querySelectorAll('label')].find(node => visible(node) &&
        [...node.childNodes].filter(child => child.nodeType === Node.TEXT_NODE).map(child => child.textContent).join('').trim() === name)?.querySelector('input, select');
    const click = async name => (await wait(() => button(name), name)).click();
    const change = async (label, value) => {
        const element = await wait(() => { const node = field(label); return node && !node.disabled && node; }, label);
        if (element.type === 'checkbox') { if (element.checked !== value) element.click(); return; }
        if (element instanceof HTMLSelectElement) {
            element.value = value;
            assert(element.value === value, `No option ${value} for ${label}`);
            element.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, value);
            element.dispatchEvent(new Event('input', { bubbles: true }));
        }
    };
    const real = window.fetch.bind(window);
    const get = async path => {
        const response = await real(path, { cache: 'no-store' });
        assert(response.ok, `GET ${path}: ${response.status}`);
        return response.json();
    };
    const target = new URL(location.href).searchParams.get('timer');
    const cohort = (await get('/timers')).timers;
    const bystander = cohort.find(timer => timer.id !== target);
    const selected = cohort.find(timer => timer.id === target);
    assert(cohort.length === 2 && selected && bystander, 'Need exact selected and one bystander timer');
    const settingsPath = `/timers/${target}/focus-settings`;
    const stableState = value => JSON.stringify([value.id, value.state, value.revision, value.focus.settings, value.pause_when_idle]);
    const sends = [];
    let lose = phase === 'desktop' ? settingsPath : '/goals';
    window.fetch = async (input, init) => {
        const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
        const method = init?.method || (input instanceof Request ? input.method : 'GET');
        if (method === 'POST' || method === 'PUT') {
            const body = input instanceof Request ? await input.clone().json() : JSON.parse(init.body);
            sends.push({ path, body });
        }
        const response = await real(input, init);
        if (response.ok && method === 'POST' && path === lose) {
            lose = '';
            throw Error('Probe: drop acknowledgement after real commit');
        }
        return response;
    };
    const results = [];
    try {
        const fallback = document.querySelector('.masthead a');
        assert(new URL(fallback.href).searchParams.get('timer') === target, 'Exact current fallback');
        if (phase === 'desktop') {
            await wait(() => field('Timer')?.value === target, 'exact timer in Focus editor');
            await click('Edit routine');
            assert(field('Play a sound (global preference)').disabled, 'Selected scope cannot set sound');
            await change('Enable focus routine', true);
            await change('Work period (minutes)', '31');
            await click('Save routine');
            await click('Check saved operation');
            const written = sends.find(send => send.path === settingsPath);
            const receipt = await get(`/operations/${written.body.operation_id}`);
            assert(receipt.status === 'finalized' && receipt.result.timer.id === target, 'Read-only recovery of exact receipt');
            assert(sends.filter(send => send.path === settingsPath).length === 1, 'Never replay after lookup');
            const current = await get(`/timers/${target}`);
            assert(current.focus.settings.work_minutes === 31 && current.state === selected.state, 'Selected settings only');
            results.push('exact timer deep link, selected-only save, lost ACK lookup, no retry write');
            await change('Apply to', 'defaults');
            if (!field('Work period (minutes)')) await click('Edit routine');
            await change('Enable focus routine', true);
            await change('Work period (minutes)', '42');
            await change('Break (minutes)', '7');
            await click('Save routine');
            await wait(async () => (await get('/timer-focus/defaults')).work_minutes === 42, 'default write');
            assert(stableState(await get(`/timers/${target}`)) === stableState(current), 'Defaults did not rewrite selected timer');
            results.push('future defaults persisted; existing selected and bystander timers untouched');
        } else {
            assert(innerWidth === 390, `Expected 390 px, got ${innerWidth}`);
            await click('Goals');
            await click('Add goal');
            await change('Activity or task group', 'global');
            await change('Target hours', '2');
            await change('Repeat', 'week');
            await click('Save goal');
            await wait(() => button('Confirm earlier goal save'), 'uncertain goal save');
            await change('Target hours', '3');
            await click('Confirm earlier goal save');
            await wait(() => button('Save goal') && field('Target hours').value === '3', 'later goal typing retained');
            const fixed = sends.filter(send => send.path === '/goals');
            assert(fixed.length === 2 && JSON.stringify(fixed[0].body) === JSON.stringify(fixed[1].body), 'Goal replay kept exact intent');
            const exact = (await get('/goals?include_disabled=true')).goals;
            assert(exact.length === 1 && exact[0].target_seconds === 7200 && exact[0].revision === 1, 'Only earlier goal intent persisted');
            await click('Cancel goal edit');
            const context = await get('/goal-reporting-context');
            [...document.querySelectorAll('summary')].find(node => node.textContent === 'Reporting preferences').click();
            await click('Edit reporting preferences');
            const nextDay = (context.first_day_of_week + 1) % 7;
            await change('Start the week on', String(nextDay));
            await click('Save reporting preferences');
            const updated = await wait(async () => {
                const latest = await get('/goal-reporting-context');
                return latest.first_day_of_week === nextDay && latest;
            }, 'reporting preferences readback');
            assert(updated.revision === context.revision + 1 && updated.timezone === context.timezone, 'Reporting revision and timezone');
            assert(stableState(await get(`/timers/${target}`)) === stableState(selected), 'Goal and reporting writes did not touch selected timer');
            const [beforeEdit] = (await get('/goals?include_disabled=true')).goals;
            await click('Edit');
            assert(field('Activity or task group').disabled && field('Repeat').disabled, 'Existing goal owner and cadence fixed');
            await change('Goal enabled', false);
            await click('Save goal');
            const edited = await wait(async () => {
                const { goals } = await get('/goals?include_disabled=true');
                return goals.length === 1 && !goals[0].enabled && goals[0];
            }, 'exact paused goal readback');
            assert(edited.id === beforeEdit.id && edited.revision === beforeEdit.revision + 1 && edited.target_seconds === 7200 && edited.cadence === 'week', 'Exact goal edit');
            const otherIdle = selected.pause_when_idle ? 'keep' : 'pause';
            await change('Idle preference', otherIdle);
            const idleUpdated = await wait(async () => {
                const read = await get(`/timers/${target}`);
                return read.pause_when_idle !== selected.pause_when_idle && read;
            }, 'selected idle preference readback');
            assert(idleUpdated.state === selected.state && idleUpdated.revision === selected.revision + 1 &&
                JSON.stringify(idleUpdated.focus.settings) === JSON.stringify(selected.focus.settings), 'Only selected idle preference changed');
            assert(document.documentElement.scrollWidth <= innerWidth, 'No horizontal page overflow at 390px');
            results.push('390px controls, exact goal ACK retry retaining newer draft, cancel, exact goal edit, reporting context, selected idle preference');
        }
        assert(stableState(await get(`/timers/${bystander.id}`)) === stableState(bystander), 'Bystander timer unchanged');
        return { phase, results, bystanderUnchanged: true, sends: sends.map(send => send.path) };
    } finally { window.fetch = real; }
}
