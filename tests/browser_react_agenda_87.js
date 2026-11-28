/* Evaluate in the Orca preview tab backed by the seeded disposable daemon. */
async function probeReactAgenda(day, projectionDay) {
    const assert = (ok, detail) => { if (!ok) throw new Error(detail); };
    assert(location.hostname === '127.0.0.1' && location.port !== '8002' && location.pathname === '/agenda-preview',
        'Use only the preview on unused loopback');
    const originalFetch = window.fetch;
    const health = await (await originalFetch('/health')).json();
    assert(health.db_file.startsWith('/tmp/timetrace-react-agenda-'), 'Disposable fixture required');
    const dateInput = document.querySelector('input[type=date]');
    const search = document.querySelector('input[type=search]');
    assert(dateInput && search, 'Expected the local date and task search fields');
    const setInput = (input, value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const button = (label) => [...document.querySelectorAll('button')]
        .find((element) => (element.getAttribute('aria-label') ?? element.textContent) === label);
    const text = (selector) => document.querySelector(selector)?.textContent ?? '';
    const wait = async (condition, detail) => {
        const deadline = performance.now() + 5000;
        while (!condition()) {
            assert(performance.now() < deadline, detail);
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
    };
    let holdDay = true;
    let holdSearch = true;
    let failDay = false;
    let failSearch = false;
    let failTimers = false;
    let releaseDay, releaseSearch, dayWindow;
    let writes = 0;
    window.fetch = async (request) => {
        const url = new URL(request.url);
        if (request.method !== 'GET') {
            writes++;
            throw new Error('The preview attempted a write');
        }
        if (url.pathname === '/agenda' && holdDay) {
            holdDay = false;
            dayWindow = [url.searchParams.get('start'), url.searchParams.get('end')];
            const result = await originalFetch(new Request(request, { signal: new AbortController().signal }));
            return new Promise((resolve) => { releaseDay = () => resolve(result); });
        }
        if (url.pathname === '/api/tasks/launcher' && url.searchParams.get('q') === 'Reading' && holdSearch) {
            holdSearch = false;
            const result = await originalFetch(new Request(request, { signal: new AbortController().signal }));
            return new Promise((resolve) => { releaseSearch = () => resolve(result); });
        }
        if (
            (failDay && url.pathname === '/agenda') || (failSearch && url.pathname === '/api/tasks/launcher') ||
            (failTimers && url.pathname === '/timers')
        ) return new Response(null, { status: 503 });
        return originalFetch(request);
    };
    try {
        const timerSection = 'section[aria-labelledby="timers-title"]';
        const discovery = 'section[aria-labelledby="discovery-title"]';
        const today = dateInput.value;
        assert(today !== day, 'Use a fixture day distinct from the current date');
        setInput(dateInput, day);
        await wait(() => releaseDay, 'Fixture day request did not reach the daemon');
        assert(text('.history').includes('Loading day'), 'Slow day read is not mistaken for an empty day');
        button('Next day').click();
        await wait(() => text('.history').includes('No history or plans'), 'Adjacent day should be empty');
        releaseDay();
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert(text('.history').includes('No history or plans'), 'Late day did not replace the newer day');

        failDay = true;
        button('Previous day').click();
        await wait(() => button('Retry this day'), 'Day error should expose Retry');
        failDay = false;
        const started = performance.now();
        button('Retry this day').click();
        await wait(() => text('.ledger').includes('Carry-in'), 'Day Retry should recover real rows');
        const loadedInMs = Math.round(performance.now() - started);
        const rows = document.querySelectorAll('.ledger button').length;
        for (const label of ['Carry-in', 'Scheduled plan', 'Recorded work', 'Uncertain legacy']) {
            assert(text('.ledger').includes(label), `Missing ledger label: ${label}`);
        }
        const plan = [...document.querySelectorAll('.ledger button')]
            .find((item) => item.textContent.includes('Planning the field visit'));
        plan.click();
        await wait(() => document.activeElement.id === 'details-title', 'Inspector heading gets focus');
        await wait(() => text('#entry-details').includes('Original schedule'), 'Inspector preserves original schedule');
        button('Back to selected entry').click();
        assert(document.activeElement === plan, 'Return restores selected entry focus');

        setInput(dateInput, projectionDay);
        await wait(() => text('.ledger').includes('Projected occurrence'), 'Future day includes a virtual occurrence');
        assert(text('.ledger').includes('Morning review'), 'Projection retains its task title');
        button('Today').click();
        await wait(() => dateInput.value === today, 'Today returns to the browser local date');
        setInput(dateInput, day);
        await wait(() => text('.ledger').includes('Carry-in'), 'Historical day can be reselected');

        setInput(search, 'Reading');
        await wait(() => releaseSearch, 'First search request reached the daemon');
        assert(text(discovery).includes('Loading tasks'), 'Slow search shows loading');
        setInput(search, 'Writing');
        await wait(() => text('.tasks').includes('Writing the field notes'), 'Newer search returned the real task');
        releaseSearch();
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert(!text('.tasks').includes('Reading references'), 'Late search did not replace the new task');
        failSearch = true;
        setInput(search, 'Not a matching task');
        await wait(() => button('Retry tasks'), 'Search error should expose Retry');
        failSearch = false;
        button('Retry tasks').click();
        await wait(() => text(discovery).includes('No matching tasks'), 'Search Retry preserves query');
        assert(search.value === 'Not a matching task', 'Retry does not change search text');

        failTimers = true;
        button('Refresh timers').click();
        await wait(() => button('Retry active timers'), 'Timer error should expose Retry');
        failTimers = false;
        button('Retry active timers').click();
        await wait(() => text(timerSection).includes('Writing the field notes'), 'Timer Retry recovered both timers');
        assert(text(timerSection).includes('Reading references') && text(timerSection).includes('Running') &&
            text(timerSection).includes('Paused'), 'Real independent states are not inferred from day rows');
        assert(writes === 0, 'No preview controls perform mutations');
        const horizontalOverflow = document.documentElement.scrollWidth > window.innerWidth;
        assert(!horizontalOverflow, 'Preview fits the viewport without horizontal page scrolling');
        return {
            dayWindow, rows, loadedInMs, writes, horizontalOverflow,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        };
    } finally {
        window.fetch = originalFetch;
        releaseDay?.();
        releaseSearch?.();
    }
}
