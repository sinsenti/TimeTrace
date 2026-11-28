// Orca probe: run on the isolated #92 preview. Task-to-time text is independent of this launch.
async function probeReactUnassignedIdlePreference() {
    const assert = (v, m) => { if (!v) throw Error(m); };
    const read = async path => {
        const response = await fetch(path, {cache:'no-store'});
        assert(response.ok, `${path} returned ${response.status}`);
        return response.json();
    };
    assert(location.origin === 'http://127.0.0.1:18192' && location.pathname === '/agenda-preview' &&
        /\/react-design-review\/slice-92[.-][^/]+\/daemon\/scratch.db$/.test((await read('/health')).db_file), 'Use the isolated #92 Agenda preview');
    async function wait(check, message) {
        for (let i = 0; i < 120; i++) {
            const result = await check();
            if (result) return result;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw Error(message);
    }
    const search = document.querySelector('#task-search');
    const value = 'Independent search draft';
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search, value);
    search.dispatchEvent(new Event('input', {bubbles:true}));
    const preferenceAtStart = document.querySelector('.launch-idle input');
    if (preferenceAtStart.checked) preferenceAtStart.click();
    const before = await read('/timers');
    const start = await wait(() => [...document.querySelectorAll('button')].find(b => b.textContent === 'Start unassigned' && !b.disabled), 'Start unassigned is missing');
    start.click();
    const timer = await wait(async () => (await read('/timers')).timers.find(t => !before.timers.some(old => old.id === t.id)), 'Expected one new timer');
    assert(timer.task_id === null && timer.scheduled_session_id === null && timer.pause_when_idle === false, 'Unassigned launch respects idle choice without guessing context');
    const preference = await wait(() => {
        const select = document.querySelector('.timer-current select[aria-label="Idle preference for selected timer"]');
        return select && !select.disabled && select.value === 'keep' && select;
    }, 'Selected timer did not expose its saved idle preference');
    preference.value = 'pause';
    preference.dispatchEvent(new Event('change', {bubbles:true}));
    const saved = await wait(async () => { const t = await read(`/timers/${timer.id}`); return t.pause_when_idle && t; }, 'Idle preference did not save');
    assert(saved.state === 'running' && saved.running_start === timer.running_start && saved.revision === timer.revision + 1, 'Preference changes neither running boundary nor state');
    const after = await read('/timers');
    assert(after.timers.length === before.timers.length + 1 && before.timers.every(old => after.timers.find(t => t.id === old.id)?.revision === old.revision), 'No existing timer changed');
    assert(search.value === value, 'Independent start and preference preserve task search');
    return {id:timer.id, viewport:innerWidth};
}
