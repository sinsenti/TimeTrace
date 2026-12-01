// Orca browser probe for the mobile Agenda timer bar. Use the isolated daemon on
// port 18398 with distinct task-linked timers: one running and one paused.
async function probeMobileAgendaTimers(part) {
    const assert = (value, message) => { if (!value) throw new Error(message); };
    const until = async (read, label) => {
        for (let i = 0; i < 160; i++) {
            const value = await read();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error(`Not observed: ${label}`);
    };
    const get = async path => {
        const response = await fetch(path, { cache: 'no-store' });
        assert(response.ok, `${path}: ${response.status}`);
        return response.json();
    };
    assert(location.origin === 'http://127.0.0.1:18398' && location.pathname === '/agenda-preview' &&
        /^\/tmp\/timetrace-mobile-bar\.[^/]+\/test\.db$/.test((await get('/health')).db_file), 'Use the isolated mobile timer daemon');
    const dock = () => document.querySelector('.agenda-timer-dock');
    const find = (root, label) => [...(root?.querySelectorAll('button') ?? [])].find(button =>
        (button.getAttribute('aria-label') || button.textContent.trim()) === label && !button.disabled);
    const timers = async () => (await get('/timers')).timers;
    if (part === 'desktop') {
        assert(innerWidth > 900, 'Use the desktop viewport');
        await until(() => find(document.querySelector('.timer-current'), 'Stop & record'), 'desktop Stop');
        assert(!dock() && !document.querySelector('.agenda-other-timers') && document.querySelector('.timer-choices'),
            'Wide viewport keeps the original timer controls');
        return { part, dock: false };
    }
    assert(innerWidth <= 420, 'Use a phone viewport');
    const before = await timers();
    const running = before.find(timer => timer.state === 'running');
    const paused = before.find(timer => timer.state === 'paused');
    assert(running?.task_title && paused?.task_title, 'Expected one running and one paused task timer');
    const bar = await until(dock, 'selected timer bar');
    await until(() => bar.querySelector('strong')?.textContent === running.task_title, 'selected running timer');
    const barBox = bar.getBoundingClientRect();
    assert(getComputedStyle(bar).position === 'fixed' && barBox.bottom <= innerHeight && barBox.bottom > innerHeight - 36 &&
        barBox.left >= 0 && barBox.right <= innerWidth, 'Bar stays inside the bottom of the viewport');
    assert([...bar.querySelectorAll('button')].every(button => button.getBoundingClientRect().height >= 44), 'Dock controls have touch targets');
    const other = document.querySelector('.agenda-other-timers');
    assert(other?.textContent.includes('Paused') && other.textContent.includes(paused.task_title), 'Other timer row is compact and shows state');
    const more = find(document, 'More timer controls');
    const details = document.getElementById(more?.getAttribute('aria-controls'));
    assert(details?.hidden, 'Secondary controls are collapsed by default');
    more.click();
    await until(() => !details.hidden, 'advanced timer controls');
    assert(details.querySelector('.timer-entry-note') && find(details, 'Add 5 minutes'), 'Original Entry note and adjustments remain available');
    more.click();
    await until(() => details.hidden, 'secondary controls collapse');
    const original = window.fetch, writes = [];
    window.fetch = (input, init) => {
        const method = input instanceof Request ? input.method : init?.method ?? 'GET';
        const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
        if (method === 'POST' && path.startsWith('/timers/')) writes.push(path);
        return original(input, init);
    };
    try {
        const resume = await until(() => find(other, `Resume ${paused.task_title}`), 'other timer Resume');
        resume.click();
        await until(() => bar.querySelector('strong')?.textContent === paused.task_title && find(bar, 'Stop & record'), 'resumed timer moves into the bar');
        const active = await timers();
        assert(active.every(timer => timer.state === 'running') && active.find(timer => timer.id === running.id).revision === running.revision,
            'Resuming the other timer does not pause or change the first');
        find(bar, 'Stop & record').click();
        const dialog = await until(() => document.querySelector('.stop-review-dialog[open]'), 'existing Stop review');
        (await until(() => find(dialog, 'Cancel — leave paused'), 'cancel reviewed Stop')).click();
        await until(() => !document.querySelector('.stop-review-dialog[open]'), 'Stop review closes');
        const after = await timers();
        assert(after.find(timer => timer.id === paused.id)?.state === 'paused' && after.find(timer => timer.id === running.id)?.state === 'running',
            'Cancel follows existing Stop semantics');
        const target = `/timers/${paused.id}`;
        assert(writes.join(',') === [`${target}/resume`, `${target}/stop-review`, `${target}/stop-preview`].join(','),
            'Only targeted resume and existing review requests were sent; no Stop commit');
        return { part, dock: true, otherTimerResumed: true, reviewedStop: true, writes: writes.length };
    } finally { window.fetch = original; }
}
