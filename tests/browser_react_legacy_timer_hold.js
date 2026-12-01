// Orca browser probe on a fresh isolated daemon (port 18396). Run "seed" on
// Agenda, reload the same tab, then run "check". Only the fixture starts a timer.
async function probeReactLegacyTimerHold(part) {
    const assert = (value, message) => { if (!value) throw new Error(message); };
    const json = async (path, init) => {
        const response = await fetch(path, init);
        assert(response.ok, `${path}: ${response.status}`);
        return response.json();
    };
    assert(location.origin === 'http://127.0.0.1:18396' && location.pathname === '/agenda-preview' &&
        /^\/tmp\/timetrace-legacy-hold\.[^/]+\/test\.db$/.test((await json('/health')).db_file), 'Use the isolated hold daemon');
    const key = 'timetrace_timer_receipt';
    const start = '2019-01-02T10:00:00.000Z', end = '2019-01-02T11:00:00.000Z';
    const hold = JSON.stringify({ operation: 'stop', outcome: 'uncertain', start, end });
    const timers = async () => (await json('/timers', { cache: 'no-store' })).timers;
    if (part === 'seed') {
        assert((await timers()).length === 0, 'Expected a fresh timer store');
        await json('/timers', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ operation_id: 'legacy-hold-probe-timer', pause_when_idle: false }) });
        sessionStorage.setItem(key, hold);
        return { part, held: true };
    }
    const until = async (read, reason) => {
        for (let i = 0; i < 160; i++) {
            const value = await read();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error(`Not observed: ${reason}`);
    };
    const timerPanel = () => document.querySelector('.timer-panel');
    const button = name => [...(timerPanel()?.querySelectorAll('button') ?? [])].find(item => item.textContent.trim() === name);
    const ready = name => until(() => { const candidate = button(name); return !candidate?.disabled && candidate; }, name);
    const original = window.fetch, writes = [];
    window.fetch = (input, init) => {
        const method = input instanceof Request ? input.method : init?.method ?? 'GET';
        if (method !== 'GET' && method !== 'HEAD') writes.push(method);
        return original(input, init);
    };
    try {
        assert(sessionStorage.getItem(key) === hold, 'Expected the original journal after reloading');
        const before = (await timers())[0];
        const review = await ready('Review old timer hold');
        assert(button('Pause')?.disabled, 'Unreviewed hold must block timer control');
        assert(!button('I checked Calendar — clear timer hold'), 'Clearing requires opening review first');
        review.click();
        const clear = await ready('I checked Calendar — clear timer hold');
        const section = clear.closest('section');
        assert(section.textContent.includes('Stop timer'), 'Show the captured action');
        assert([...section.querySelectorAll('time')].map(node => node.dateTime).join(',') === `${start},${end}`, 'Show the captured range');
        const calendar = section.querySelector('a');
        assert(new URL(calendar.href).pathname === '/calendar-preview' && calendar.target === '_blank', 'Link to React Calendar without leaving the review');
        (await ready('Cancel review')).click();
        await until(() => !button('I checked Calendar — clear timer hold'), 'review closes after cancel');
        assert(sessionStorage.getItem(key) === hold && button('Pause')?.disabled, 'Cancelling does not clear or unblock');
        (await ready('Review old timer hold')).click();
        (await ready('I checked Calendar — clear timer hold')).click();
        await ready('Pause');
        assert(sessionStorage.getItem(key) === null && !sessionStorage.getItem('timetrace_timer_v2_operation'), 'Only the reviewed old hold was removed');
        const after = (await timers())[0];
        assert(before.id === after.id && before.revision === after.revision && before.state === after.state && writes.length === 0,
            'Releasing a hold does not write or change the current timer');
        return { part, cleared: true, pauseEnabled: true, timerUnchanged: true, writes };
    } finally { window.fetch = original; }
}
