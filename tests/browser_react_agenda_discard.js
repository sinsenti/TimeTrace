// Run in Orca against the isolated #92 daemon. The only injected failure is a lost discard reply.
async function probeReactDiscardTimer(dropReply = true) {
    const expect = (v, why) => { if (!v) throw Error(why); };
    const real = window.fetch;
    const api = async (path, body) => {
        const r = await real(path, body ? {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)} : {cache:'no-store'});
        expect(r.ok, `${path} returned ${r.status}`);
        return r.json();
    };
    expect(['http://127.0.0.1:18192', 'http://127.0.0.1:18209'].includes(location.origin) && location.pathname === '/agenda-preview' &&
        /\/react-design-review\/slice-92[.-][^/]+\/daemon\/scratch.db$/.test((await api('/health')).db_file), 'Use the isolated #92 Agenda preview');
    const start = async prefix => {
        const task = await api('/api/tasks', {title:`${prefix} ${crypto.randomUUID().slice(0, 6)}`});
        return (await api('/timers', {operation_id:crypto.randomUUID(), task_id:task.id, pause_when_idle:false})).timer;
    };
    const target = await start('Discard target'), other = await start('Discard bystander');
    async function wait(get, label) {
        for (let i = 0; i < 150; i++) {
            const result = await get();
            if (result) return result;
            await new Promise(resolve => setTimeout(resolve, 40));
        }
        throw Error(`Missing ${label}`);
    }
    const dialog = () => document.querySelector('dialog[open]');
    function button(label, root) {
        return [...(root || document).querySelectorAll('button')].find(b => !b.disabled && (b.getAttribute('aria-label') || b.textContent.trim()) === label);
    }
    async function click(label, root) {
        const b = await wait(() => button(label, root), label);
        b.focus(); b.click();
    }
    await click('Refresh timers');
    await click(`Select ${target.task_title} · ${target.id.slice(-8)}`);
    await click('Discard timer');
    await wait(dialog, 'discard confirmation');
    await click('Cancel', dialog());
    expect(!dialog(), 'Cancel closes confirmation');
    expect((await api(`/timers/${target.id}`)).revision === target.revision, 'Cancel sent no write');
    const requests = [];
    window.fetch = async (input, init) => {
        const pathname = new URL(input instanceof Request ? input.url : input, location.href).pathname;
        const method = input instanceof Request ? input.method : init?.method;
        if (method === 'POST' && pathname.endsWith('/discard')) {
            requests.push({pathname, payload: input instanceof Request ? await input.clone().json() : JSON.parse(init.body)});
            const r = await real(input, init);
            if (dropReply && r.ok) throw new TypeError('Probe dropped real discard ACK');
            return r;
        }
        return real(input, init);
    };
    try {
        await click('Discard timer');
        await wait(dialog, 'second discard confirmation');
        await click('Discard timer', dialog());
        const activity = () => document.querySelector('.work-notice')?.textContent ?? '';
        if (dropReply) {
            await wait(() => button('Check saved operation'), 'uncertain discard recovery');
            expect(!button('Retry same operation'), 'Uncertain discard offers no write replay');
            expect(!activity().includes('confirmed'), 'Unknown discard must not announce a confirmed write');
            await click('Check saved operation');
            await wait(() => !button('Check saved operation'), 'confirmed discard');
        }
        await wait(() => activity().includes('Timer discarded'), 'authoritative discard in Activity');
        expect(!activity().includes('Stop confirmed'), 'Activity must not announce a saved Stop for discard');
        expect(!(await api('/timers')).timers.some(t => t.id === target.id), 'Exactly the target stopped');
        expect((await api(`/timers/${other.id}`)).revision === other.revision, 'Independent timer unchanged');
        expect(requests.length === 1 && requests[0].pathname === `/timers/${target.id}/discard` &&
            requests[0].payload.expected_revision === target.revision, 'One reviewed targeted write');
        const operation = await api(`/operations/${requests[0].payload.operation_id}`);
        expect(operation.status === 'finalized' && operation.result.timer.discarded && !operation.result.recorded_work_ids.length,
            'Discard does not save unrecorded intervals');
        return {id:target.id, other:other.id, viewport:innerWidth};
    } finally { window.fetch = real; }
}
