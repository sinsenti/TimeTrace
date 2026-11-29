// Manual Orca eval probe for an isolated root FastAPI daemon on port 18236.
// Desktop expects exactly one fixture, "Orca 116 Checkmark", created in the UI.
// Run desktop, optionally historical, then mobile in a separate 390px browser tab.
// Reload the mobile tab, reapply 390px emulation, then run mobileReload. Mutates synthetic data only.
async function verifyHabitPreview116(mode) {
    if (location.origin !== 'http://127.0.0.1:18236' || location.pathname !== '/habits-preview') {
        throw new Error('Use only the isolated Habits preview on port 18236');
    }
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const until = async (condition, message) => {
        const deadline = performance.now() + 15000;
        while (performance.now() < deadline) {
            if (condition()) return;
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        throw new Error(message);
    };
    const text = (node, content) => node?.innerText.includes(content);
    const button = (node, label) => [...node.querySelectorAll('button')].find(item => (item.getAttribute('aria-label')
        || [...item.childNodes].filter(child => !(child instanceof Element && child.getAttribute('aria-hidden') === 'true'))
            .map(child => child.textContent).join('').trim()) === label);
    const selectedResult = (card, value) => text(card.querySelector('.habit-selected-result strong'), value);
    const click = (node, label) => {
        const item = button(node, label);
        check(item && !item.disabled, `Missing or disabled control: ${label}`);
        item.click();
    };
    const sync = () => new Promise(resolve => setTimeout(resolve, 0));
    const card = name => document.querySelector(`article[aria-label="${name}"]`);
    const dialog = () => document.querySelector('dialog[open]');
    const selectDay = (node, index) => node.querySelectorAll('[aria-label^="Choose a day"] button').item(index).click();
    const activeDay = node => node.querySelector('time').dateTime;
    const checkbox = 'Orca 116 Checkmark';
    const numeric = 'Orca 116 Numeric';
    const fetchReal = window.fetch;
    async function json(path) {
        const response = await fetchReal(path, { cache: 'no-store' });
        check(response.ok, `${path}: HTTP ${response.status}`);
        return response.json();
    }
    const getHabit = async name => (await json('/habits')).find(row => row.name === name);
    const formValue = async (node, selector, value) => {
        const control = node.querySelector(selector);
        check(control, `Missing field: ${selector}`);
        const select = control instanceof HTMLSelectElement;
        Object.getOwnPropertyDescriptor(select ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value')
            .set.call(control, value);
        control.dispatchEvent(new Event(select ? 'change' : 'input', { bubbles: true }));
        await sync();
    };
    const traffic = [];
    let hold, release, failNextList, failNextSave, failNextStats;
    window.fetch = async request => {
        const url = new URL(request.url);
        if (url.origin === location.origin && url.pathname.startsWith('/habits')) {
            const method = request.method;
            const body = ['POST', 'PUT'].includes(method) ? await request.clone().json() : null;
            traffic.push({ path: url.pathname, method, body });
            if (method === 'GET' && url.pathname === '/habits' && failNextList) {
                failNextList = false;
                return new Response(null, { status: 503 });
            }
            if (method === 'GET' && url.pathname.endsWith('/stats') && failNextStats) {
                failNextStats = false;
                return new Response(null, { status: 503 });
            }
            if (method === 'POST' && url.pathname.endsWith('/log')) {
                if (failNextSave) {
                    failNextSave = false;
                    return new Response(null, { status: 503 });
                }
                if (hold) await hold;
            }
        }
        return fetchReal(request);
    };
    const writes = () => traffic.filter(row => row.method !== 'GET');
    try {
        await until(() => text(document.querySelector('main'), 'Recent 365 days loaded.'), 'Habits did not load');
        const habit = await getHabit(checkbox);
        check(habit && card(checkbox), 'Missing Checkmark fixture');
        const checkCard = card(checkbox);
        const today = activeDay(checkCard);
        if (mode === 'layout') {
            const week = checkCard.querySelector('[aria-label^="Choose a day"]');
            const columns = getComputedStyle(week).gridTemplateColumns.split(' ').length;
            const narrow = innerWidth === 390;
            check(week.children.length === 7 && columns === (narrow ? 4 : 7), 'Week buttons did not reflow as expected');
            const previous = button(checkCard, 'Previous week');
            check(previous.getBoundingClientRect().width >= (narrow ? 44 : 32), 'Week action too small');
            const result = checkCard.querySelector('.habit-result-segment');
            const actions = checkCard.querySelector('.habit-entry-actions');
            check(narrow === (actions.getBoundingClientRect().top > result.getBoundingClientRect().bottom), 'Result/action footer did not reflow');
            check(document.documentElement.scrollWidth === document.documentElement.clientWidth, 'Page overflows horizontally');
            previous.focus();
            check(document.activeElement === previous, 'Week action cannot take focus');
            click(checkCard, 'Previous week'); await sync();
            check(activeDay(checkCard) !== today && document.activeElement === previous, 'Week navigation lost focus or the selected day');
            click(checkCard, 'Next week'); await sync();
            check(activeDay(checkCard) === today && writes().length === 0, 'Week navigation changed persisted data or date');
            return { width: innerWidth, columns, today };
        }
        if (mode === 'desktop') {
            check(!Object.keys(habit.logs).length, 'Expected an empty Checkmark log');
            click(checkCard, 'Done');
            await until(() => text(checkCard, 'Unsaved'), 'Choose should stage only');
            selectDay(checkCard, 5);
            await sync();
            const otherDay = activeDay(checkCard);
            click(checkCard, 'Skipped');
            await sync();
            click(checkCard, 'Cancel');
            await sync();
            check(!text(checkCard, 'Unsaved'), 'Cancel did not clear only this date draft');
            click(document, 'Reminders');
            await sync();
            click(document, 'Habit cards');
            await sync();
            click(checkCard, 'Today');
            await until(() => text(checkCard, 'Unsaved'), 'Selected date draft was lost across navigation');
            check(writes().length === 0, 'Navigation, staging or Cancel wrote a log');
            check(new URL(document.querySelector('nav a').href).searchParams.get('date') === today, 'Link lost selected date');

            hold = new Promise(resolve => { release = resolve; });
            failNextList = true;
            click(checkCard, 'Save');
            await until(() => text(checkCard, 'Saving…'), 'Missing pending state');
            click(checkCard, 'Saving…');
            selectDay(checkCard, 5);
            await sync();
            check(activeDay(checkCard) === otherDay && text(checkCard, 'No record'), 'Changed day during a pending save');
            release();
            hold = undefined;
            await until(() => text(document.querySelector('main'), 'Could not refresh habits.'), 'Missing failed readback warning');
            click(checkCard, 'Today');
            await until(() => text(checkCard, 'Day saved.') && selectedResult(checkCard, 'Done'), 'Saved receipt not visible');
            check(writes().length === 1 && writes()[0].body.date_str === today && writes()[0].body.status === 'completed', 'Duplicate or wrong-day write');
            click(document, 'Retry refresh');
            await until(() => text(document.querySelector('main'), 'Recent 365 days loaded.'), 'Retry did not recover');
            check(writes().length === 1, 'Read retry replayed the save');
            const first = (await getHabit(checkbox)).logs[today];
            check(first.status === 'completed', 'Server did not retain Done');

            failNextSave = true;
            click(checkCard, 'Failed');
            await sync();
            click(checkCard, 'Save');
            await until(() => text(checkCard, 'Save was not acknowledged'), 'Missing rejected-write message');
            check(text(checkCard, 'Unsaved') && (await getHabit(checkbox)).logs[today].status === 'completed', 'Rejected save lost draft or wrote data');
            click(checkCard, 'Save');
            await until(() => selectedResult(checkCard, 'Failed'), 'Correction not shown');
            const corrected = (await getHabit(checkbox)).logs[today];
            check(corrected.status === 'failed' && corrected.id === first.id, 'Correction changed record identity');

            selectDay(checkCard, 5);
            await sync();
            click(checkCard, 'Skipped');
            await sync();
            click(checkCard, 'Save');
            await until(() => selectedResult(checkCard, 'Skipped'), 'Skipped not saved');
            click(checkCard, 'Today');
            await sync();
            button(checkCard, 'Clear day').focus();
            click(checkCard, 'Clear day');
            await until(() => dialog() && document.activeElement === button(dialog(), 'Cancel'), 'Clear did not focus safe action');
            click(dialog(), 'Cancel');
            await until(() => !dialog() && document.activeElement === button(checkCard, 'Clear day'), 'Cancel did not return focus');
            check((await getHabit(checkbox)).logs[today].status === 'failed', 'Cancel erased a log');
            click(checkCard, 'Clear day');
            await sync();
            click(dialog(), 'Clear record');
            await until(() => text(checkCard, 'Day cleared.'), 'Clear was not acknowledged');
            const remaining = (await getHabit(checkbox)).logs;
            check(!remaining[today] && remaining[otherDay].status === 'skipped', 'Clear affected the wrong day');
            check(writes().length === 5, 'Unexpected number of attempted checkmark log writes');
            return { today, otherDay, remaining, traffic };
        }
        if (mode === 'historical') {
            for (let i = 0; i < 53; i++) { click(checkCard, 'Previous week'); await sync(); }
            const oldDay = activeDay(checkCard);
            check(selectedResult(checkCard, 'Unknown') && text(checkCard, 'Outside loaded history'), 'Older absence was not distinguished');
            click(checkCard, 'Done');
            await sync();
            click(checkCard, 'Save');
            await until(() => text(checkCard, 'Day saved.') && selectedResult(checkCard, 'Done'), 'Old-day receipt was not shown');
            await until(() => text(document.querySelector('main'), 'Recent 365 days loaded.'), 'Old-day refresh did not settle');
            const persisted = await getHabit(checkbox);
            const stats = () => json(`/habits/${persisted.id}/stats`);
            check(!persisted.logs[oldDay] && (await stats()).history.some(log => log.date === oldDay && log.status === 'completed'), 'Historical write did not respect list/stats coverage');
            click(checkCard, 'Clear day');
            await sync();
            click(dialog(), 'Clear record');
            await until(() => text(checkCard, 'Day cleared.'), 'Historical clear did not acknowledge');
            check(!(await stats()).history.some(log => log.date === oldDay), 'Historical record still persisted');
            check(writes().length === 2 && writes().every(write => write.body.date_str === oldDay), 'Historical operation changed scope');
            return { today, oldDay, traffic };
        }
        const layout = { width: innerWidth, content: document.documentElement.scrollWidth, coarse: matchMedia('(pointer:coarse)').matches };
        check(layout.width === 390 && layout.content === 390 && layout.coarse, `Expected 390px touch layout: ${JSON.stringify(layout)}`);
        if (mode === 'mobile') {
            check(!(await getHabit(numeric)), 'Expected no Numeric fixture');
            click(document, 'New Habit');
            await until(dialog, 'Definition dialog not opened');
            await formValue(dialog(), 'input[required]', numeric);
            await formValue(dialog(), 'select', 'numeric');
            await formValue(dialog(), 'input[type=number]', '5');
            await formValue(dialog(), 'input[type=color]', '#2468ac');
            await formValue(dialog(), 'label:has(input[value=""]) input:not([required])', 'pages');
            await formValue(dialog(), 'select:not(:has(option[value="numeric"]))', 'Weekends');
            await formValue(dialog(), 'input[value="09:00"]', '18:35');
            click(dialog(), 'Save Habit');
            await until(() => card(numeric) && !dialog(), 'Numeric creation did not acknowledge');
            const row = await getHabit(numeric);
            check(row.habit_type === 'numeric' && row.target_value === 5 && row.unit === 'pages' && row.frequency === 'Weekends' && row.reminder_time === '18:35' && row.color === '#2468ac', 'Numeric definition readback differed');
            const numericCard = card(numeric);
            click(numericCard, 'Previous week');
            await sync();
            const loggedDate = activeDay(numericCard);
            check(activeDay(checkCard) === today && loggedDate !== today, 'Card date was not independent');
            await formValue(numericCard, 'input', '-3');
            check(numericCard.querySelector('input').value === '0', 'Negative amount did not clamp');
            click(numericCard, 'Save');
            await until(() => text(numericCard, 'Pending (0 pages)'), 'Zero did not save as Pending');
            await formValue(numericCard, 'input', '2.5');
            click(numericCard, 'Save');
            await until(() => text(numericCard, 'In progress (2.5 pages)'), 'Partial did not save as In progress');
            click(document, 'Reminders');
            await sync();
            const reminder = card(`${numeric} reminder`);
            check(text(reminder, 'Weekends · Time: 18:35'), 'Reminders did not show saved metadata');
            click(reminder, 'Edit');
            await until(dialog, 'Reminders Edit not available');
            await formValue(dialog(), 'input[type=number]', '2');
            click(dialog(), 'Save Habit');
            await until(() => !dialog(), 'Target update not acknowledged');
            const updated = await getHabit(numeric);
            check(updated.id === row.id && updated.target_value === 2 && updated.logs[loggedDate].status === 'in_progress', 'Goal update changed old actual status or identity');
            failNextStats = true;
            click(document, 'Charts & Inspector');
            await sync();
            click(document, 'Deselect All');
            await until(() => text(document.querySelector('main'), 'No habits selected.'), 'Deselect All did not clear selection');
            click(document, numeric);
            await until(() => button(document, 'Retry goal progression'), 'Missing goal-read error');
            click(document, 'Retry goal progression');
            await until(() => document.querySelector('svg.habit-preview-trend'), 'Goal progression did not recover');
            const completeness = card(`${numeric} completeness`);
            const metrics = Object.fromEntries([...completeness.querySelectorAll('dt')].map(dt => [dt.textContent, dt.nextElementSibling.textContent]));
            check(metrics['Total logs'] === '1' && metrics.Compliance.startsWith('0%'), 'Completeness excluded a recorded partial result');
            click(document, 'Select All');
            await until(() => !document.querySelector('.habit-preview-trend'), 'Multi-selection retained a single-habit goal chart');
            return { today, loggedDate, layout, updated, traffic };
        }
        if (mode !== 'mobileReload') throw new Error(`Unknown mode: ${mode}`);
        const persisted = await getHabit(numeric);
        const selected = Object.keys(persisted.logs)[0];
        const numericCard = card(numeric);
        click(numericCard, 'Previous week');
        await until(() => activeDay(numericCard) === selected && text(numericCard, 'In progress (2.5 pages)'), 'Reload did not show saved amount/outcome');
        click(numericCard, 'Edit');
        await until(dialog, 'Edit not available');
        check(dialog().querySelector('input[type=number]').value === '2', 'Reloaded definition did not show saved target');
        click(dialog(), 'Delete');
        await until(() => text(dialog(), 'all its history?'), 'Missing definition delete confirmation');
        click(dialog(), 'Cancel');
        await until(() => text(dialog(), 'Edit Habit'), 'Cancel did not return to editor');
        check((await getHabit(numeric)).id === persisted.id && writes().length === 0, 'Delete cancel wrote data');
        click(dialog(), 'Delete');
        await until(() => button(dialog(), 'Delete habit and history'), 'Delete confirmation did not reopen');
        click(dialog(), 'Delete habit and history');
        await until(() => !dialog() && !card(numeric), 'Delete was not acknowledged');
        check(!(await getHabit(numeric)) && (await fetchReal(`/habits/${persisted.id}/stats`)).status === 404, 'Deleted habit still available');
        return { today, selected, layout, removedId: persisted.id, traffic };
    } finally {
        if (release) release();
        window.fetch = fetchReal;
    }
}
