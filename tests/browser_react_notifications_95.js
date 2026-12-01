// Orca browser probe on an isolated daemon at port 18395. Part 1 needs two
// timers with returned inactivity gaps and one active notice of each alert kind.
// Seed synthetic notice rows, not real desktop alerts. Run part 2 on another
// React page in the same tab, then part 3 (which fakes the Google read boundary).
async function probeReactNotifications95(part) {
    const assert = (value, message) => { if (!value) throw new Error(message); };
    const json = async (path, init) => {
        const response = await fetch(path, init);
        assert(response.ok, `${path}: ${response.status}`);
        return response.json();
    };
    assert(location.origin === 'http://127.0.0.1:18395' && /^\/tmp\/timetrace-95\.[^/]+\/test\.db$/.test((await json('/health')).db_file),
        'Use the isolated Notifications daemon');
    const until = async (read, reason) => {
        for (let i = 0; i < 120; i++) {
            const value = await read();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error(`Not observed: ${reason}`);
    };
    const launcher = () => document.querySelector('.notifications-launcher');
    const dialog = () => document.querySelector('dialog[open]');
    const count = () => Number(launcher()?.querySelector('.notifications-count')?.textContent ?? 0);
    const button = (text, root = dialog()) => [...(root?.querySelectorAll('button') ?? [])].find(x => x.textContent.trim() === text && !x.disabled);
    const click = async (text, root) => (await until(() => button(text, root), text)).click();
    const timers = async () => (await json('/timers', {cache: 'no-store'})).timers;
    const original = window.fetch;
    const requests = [];
    let rejectResolve = false;
    let googleDismissals = 0;
    window.fetch = async (input, init) => {
        const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
        const method = input instanceof Request ? input.method : init?.method ?? 'GET';
        if (/^\/(timers\/|timer-notifications\/|operations\/)/.test(path)) requests.push({ path, method });
        if (rejectResolve && method === 'POST' && path.endsWith('/resolve')) throw new TypeError('Synthetic send failure');
        if (part === 'google' && path === '/google-calendar/status') {
            return Response.json({ connected: true, paused: false, account: { id: 'synthetic', email: 'test@example.test' }, calendars: [] });
        }
        if (part === 'google' && path === '/google-calendar/actions/a/dismiss' && method === 'POST') {
            const payload = input instanceof Request ? await input.clone().json() : JSON.parse(init.body);
            assert(payload.expected_revision === 'fixture-revision', 'Google dismissal keeps its revision guard');
            googleDismissals++;
            return Response.json({ ok: true });
        }
        if (part === 'google' && path === '/google-calendar/actions') {
            return Response.json({ groups: [{ items: [
                { id: 'a', target_id: 'a', kind: 'source', summary: 'Synthetic sync failure', state: 'failure', item_count: 1,
                    revision: 'fixture-revision', dismissed: googleDismissals > 0 },
                { id: 'b', target_id: 'b', kind: 'source', summary: 'Synthetic pending notice', state: 'pending', item_count: 1 },
            ] }] });
        }
        return original(input, init);
    };
    try {
        if (part === 'notices') {
            const before = await timers();
            const [first, second] = before;
            assert(before.length === 2 && before.every(timer => timer.idle_gaps.length === 1 && timer.idle_gaps[0].return_at), 'Expected two returned gaps');
            await until(() => count() === 5, 'five timer notices');
            assert(!dialog(), 'A notice must not open a dialog');
            launcher().click();
            const panel = await until(dialog, 'Notifications dialog');
            for (const title of ['Two-hour timer warning', 'Focus period complete', 'Break complete']) {
                assert(panel.textContent.includes(title), `Missing ${title}`);
            }
            assert(!panel.querySelector('[aria-label="Google Calendar"]'), 'Google section is hidden while disconnected');
            const warning = [...panel.querySelectorAll('li')].find(row => row.textContent.includes('Two-hour timer warning'));
            await click('Dismiss notice', warning);
            await until(() => count() === 4, 'dismissed warning no longer counted');
            assert((await timers()).every((timer, i) => timer.revision === before[i].revision), 'Dismissing an alert must not change a timer');
            await click('Close Notifications', panel);
            await until(() => document.activeElement === launcher(), 'focus returns to Notifications');
            launcher().click();

            async function choose(timer) {
                const id = timer.idle_gaps[0].id.slice(-8);
                await click(`Review gap ${id}`);
                const select = await until(() => dialog()?.querySelector(`select[aria-label="Decision for gap ${id}"]:enabled`), 'targeted gap review');
                assert(dialog().querySelectorAll('select').length === 1, 'Only the requested gap can be reviewed');
                select.value = 'discard';
                select.dispatchEvent(new Event('change', {bubbles: true}));
            }
            await choose(first);
            assert(count() === 4, 'Opening a gap does not clear it');
            await click('Apply selected decisions');
            await until(() => count() === 3, 'successful gap decision clears just that notice');
            const after = await timers();
            assert(after[0].idle_gaps[0].decision === 'discard' && after[0].state === 'paused' && !after[1].idle_gaps[0].decision,
                'Only the selected gap is resolved; no timer resumes');
            await click('Back to notices');
            assert(!dialog().textContent.includes('Save not confirmed'), 'Normal saves do not create a notice');
            await choose(second);
            rejectResolve = true;
            await click('Apply selected decisions');
            await until(() => count() === 4, 'failed send adds one recovery notice');
            await click('Back to notices');
            assert(dialog().textContent.includes('Save not confirmed'), 'Unconfirmed result is not described as failed');
            assert(requests.filter(request => request.method === 'POST' && request.path.endsWith('/resolve')).length === 2,
                'No automatic write retry');
            return { part, count: count(), alertCount: 2, unresolvedGapCount: 1, unconfirmedSaveCount: 1 };
        }
        if (part === 'recovery') {
            assert(location.pathname !== '/agenda-preview', 'Navigate to a different React page in the same tab first');
            await until(() => count() === 4, 'retained recovery notice after navigation');
            launcher().click();
            await click('Check saved operation');
            await until(() => dialog()?.textContent.includes('The save is still not confirmed'), 'honest unconfirmed status');
            assert(requests.some(r => r.method === 'GET' && r.path.startsWith('/operations/')) && requests.every(r => r.method !== 'POST'),
                'Recovery status check is read-only');
            // Supply the previously unconfirmed result through the real daemon. This
            // is fixture completion, not a write caused by the Notifications UI.
            const originalReceipt = JSON.parse(sessionStorage.getItem('timetrace_timer_v2_operation'));
            assert(originalReceipt.url.endsWith('/resolve'), 'Expected the original targeted operation');
            const response = await original(originalReceipt.url, { method: 'POST', headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(originalReceipt.payload) });
            assert(response.ok, `Could not complete the original fixture operation (${response.status})`);
            await click('Check saved operation');
            await until(() => count() === 2, 'confirmed recovery removes the save and its resolved gap');
            assert(!dialog().textContent.includes('Save not confirmed') && requests.every(r => r.method !== 'POST'), 'No UI write during confirmation');
            await click('Close Notifications');
            return { part, count: count(), statusReads: requests.filter(r => r.path.startsWith('/operations/')).length, uiWrites: 0 };
        }
        window.dispatchEvent(new Event('focus'));
        await until(() => count() === 3, 'two timer notices plus one actionable Google notice');
        launcher().click();
        await click('Synthetic sync failure');
        await until(() => button('Back to notices'), 'existing Google details');
        await click('Dismiss notice', dialog().querySelector('[aria-label="Google Calendar"]'));
        await until(() => count() === 2, 'Google dismissal clears only the Google count');
        await click('Back to notices');
        assert(dialog().textContent.includes('Synthetic pending notice') && !dialog().textContent.includes('Synthetic sync failure'),
            'Pending Google notice remains visible; dismissed Google notice is hidden');
        await click('Close Notifications');
        return { part, count: count(), googleRequestsFaked: true, googleDismissals };
    } finally { window.fetch = original; }
}
