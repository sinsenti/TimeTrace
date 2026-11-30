// Manual Orca eval probe. Start an isolated legacy UI daemon on port 18333 with its database in
// /tmp/timetrace-130-browser.XXXXXX, and create one daily At most goal on "Synthetic Wasted Time".
// Run prepare, reload the same legacy /timer-settings tab, then run save.
async function verifyGoalCapRestore(mode) {
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    check(location.origin === 'http://127.0.0.1:18333' && location.pathname === '/timer-settings',
        'Open the isolated legacy goal settings page');
    const health = await (await fetch('/health')).json();
    check(/^\/tmp\/timetrace-130-browser\.[^/]+\/[^/]+$/.test(health.db_file), 'Use a disposable daemon database');
    async function readCap() {
        const {goals} = await (await fetch('/goals', {cache: 'no-store'})).json();
        return goals.find(goal => goal.task_title === 'Synthetic Wasted Time' && goal.cadence === 'day');
    }
    const cap = await readCap();
    check(cap?.direction === 'at_most', 'Seed an enabled daily cap before running the probe');
    if (mode === 'prepare') {
        // Identity was not included in the edit draft; restore it from the goal read after reload.
        const draft = {id: cap.id, expected_revision: cap.revision, target_seconds: 1800, direction: cap.direction,
            enabled: cap.enabled, include_descendants: cap.include_descendants, start_date: cap.start_date};
        sessionStorage.setItem('timetrace_goal_settings_v1', JSON.stringify({draft}));
        return 'Reload the same tab, then run save.';
    }
    check(mode === 'save', 'Run prepare or save');
    const until = async (condition, message) => {
        const deadline = performance.now() + 5000;
        while (performance.now() < deadline) {
            if (await condition()) return;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error(message);
    };
    const form = document.querySelector('[data-goal-form]');
    const direction = form.querySelector('[data-goal-direction]');
    await until(() => !form.hidden && !direction.hidden, 'Restored draft did not recover its owner and direction');
    check(form.elements.owner.value === cap.task_id && form.elements.owner.disabled, 'Restored task identity is wrong');
    check(form.elements.direction.value === 'at_most' && form.elements.hours.value === '0.5', 'Lost draft cap or target');
    form.elements.hours.value = '0.25';
    form.elements.hours.dispatchEvent(new Event('input', {bubbles: true}));
    form.querySelector('button[type="submit"]').click();
    await until(async () => (await readCap()).revision === cap.revision + 1, 'Edited cap did not save');
    const saved = await readCap();
    check(saved.direction === 'at_most' && saved.target_seconds === 900, 'Saving restored draft changed its direction');
    check(document.querySelector('[data-goal-request]').textContent.includes('direction: At most'),
        'Recovery does not acknowledge the submitted direction');
    return 'Restored and saved the cap without changing its direction.';
}
