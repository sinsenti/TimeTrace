// Manual Orca eval probe. Run on /stats-preview against port 18244 with the #115
// synthetic fixture and enabled SQL. The only fault injection drops one real mutation
// acknowledgement and fails one read; every persisted result comes from the actual daemon.
(async () => {
    if (location.origin !== 'http://127.0.0.1:18244' || location.pathname !== '/stats-preview' || location.search) throw Error('Wrong fixture page');
    const until = async (read) => {
        for (let i = 0; i < 110; i++) {
            const value = read();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 40));
        }
        throw Error('Timed out waiting for public UI');
    };
    function assert(value, label) { if (!value) throw Error(label); }
    const button = (name, within = document) => {
        const title = within.matches?.('article.statistics-widget') && within.querySelector('h3')?.textContent;
        const widgetNames = title ? { Edit: `Edit ${title}`, Remove: `Remove ${title}`, 'Move earlier': `Move ${title} earlier` } : {};
        return [...within.querySelectorAll('button')].find(b => b.getClientRects().length &&
            (b.getAttribute('aria-label') || b.textContent.trim()) === (widgetNames[name] ?? name));
    };
    const widgetAction = (name, within) => {
        const actions = within.querySelector('.statistics-widget-menu');
        if (!actions.open) actions.querySelector('summary').click();
        return button(name, within);
    };
    const activeDialog = () => document.querySelector('dialog[open]');
    const open = async (name) => {
        (await until(() => { const control = button(name); return control && !control.disabled && control; })).click();
        return until(activeDialog);
    };
    const field = (name, within) => [...within.querySelectorAll('label')].find(label =>
        [...label.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join('').trim() === name)?.control;
    const edit = (input, value) => {
        assert(input, `Missing field to edit: ${value}`);
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value);
        input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
    };
    const press = (control, key, ctrlKey = false) => control.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true }));
    const api = async (path, init = {}) => {
        const response = await fetch(path, { cache: 'no-store', ...init });
        if (!response.ok) throw Error(`${path}: ${response.status}`);
        return response.json();
    };
    const makeBoard = async (name) => {
        const previous = new URL(location.href).searchParams.get('dashboard');
        const dialog = await open('New dashboard');
        edit(field('Dashboard name', dialog), name);
        button('Create dashboard', dialog).click();
        return until(() => {
            const id = new URL(location.href).searchParams.get('dashboard');
            return id && id !== previous && !activeDialog() && id;
        });
    };
    const old = await api('/api/dashboards');
    const seed = old.find(row => row.is_seeded);
    const seedBefore = await api(`/api/dashboards/${seed.id}`);
    const newName = `Synthetic report ${Date.now()}`;
    const id = await makeBoard(newName);
    const path = `/api/dashboards/${id}`;
    const initial = await api(path);
    assert(initial.name === newName && initial.widgets.length === 0 && !old.some(row => row.id === id), 'New dashboard not persisted');
    let dialog = await open('Rename dashboard');
    edit(field('Dashboard name', dialog), `${newName} renamed`);
    button('Rename dashboard', dialog).click();
    await until(() => !activeDialog());
    assert((await api(path)).name === `${newName} renamed`, 'Rename not persisted');

    dialog = await open('Performed time preset');
    edit(await until(() => field('Title', dialog)), 'Synthetic performed baseline');
    button('Run query preview', dialog).click();
    await until(() => dialog.textContent.includes('Previous period') && dialog.querySelector('table'));
    button('Add widget', dialog).click();
    await until(() => !activeDialog());
    const [preset] = (await api(path)).widgets;
    assert(preset.title === 'Synthetic performed baseline' && preset.spec.query.comparison.mode === 'previous_period' &&
        preset.spec.query.filters[0].values[0] === 'past', 'Wrong saved preset');

    const card = (name) => [...document.querySelectorAll('article')].find(article => article.querySelector('h3')?.textContent === name);
    widgetAction('Edit', await until(() => card(preset.title))).click();
    dialog = await until(activeDialog);
    edit(await until(() => field('Title', dialog)), 'Synthetic custom baseline');
    edit(field('Card width', dialog), 'full');
    edit(field('Chart', dialog), 'table');
    edit(field('Tag attribution', dialog), 'fan_out');
    edit(field('Date range', dialog), 'custom');
    await until(() => field('Range start (local date)', dialog));
    edit(field('Range start (local date)', dialog), '2026-11-24');
    edit(field('Range end (inclusive)', dialog), '2026-11-24');
    edit(field('Compare against', dialog), 'custom');
    await until(() => field('Baseline start (local date)', dialog));
    edit(field('Baseline start (local date)', dialog), '2026-11-22');
    edit(field('Baseline end (inclusive)', dialog), '2026-11-22');
    button('Add filter', dialog).click();
    edit(await until(() => field('Field 2', dialog)), 'has_task');
    edit(field('Values 2', dialog), '[true]');
    button('Run query preview', dialog).click();
    const previewCells = await until(() => {
        const cells = [...dialog.querySelectorAll('tbody td')].map(td => td.textContent);
        return cells.length && cells;
    });
    assert(JSON.stringify(previewCells) === JSON.stringify(['Nov 24', '1', '0.5', '0.5']), `Wrong preview cells: ${previewCells}`);
    press(field('Title', dialog), 'Enter', true);
    await until(() => !activeDialog());
    const [edited] = (await api(path)).widgets;
    assert(edited.id === preset.id && edited.width === 'full' && edited.spec.query.filters[1].values[0] === true, 'Edit persisted wrong spec/ID');
    const query = async spec => api('/analytics/query', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            first_day_of_week: getUserSettings().firstDayOfWeek, query: spec }) });
    const result = await query(edited.spec.query);
    const scalar = await query({ ...edited.spec.query, group_by: [], chart: 'tile', fill_gaps: false });
    assert(result.total === null && result.comparison_total === null && result.rows[0].delta_pct === 100 &&
        scalar.total === 1 && scalar.comparison_total === 0.5, 'Wrong independent comparator');
    const showing = await until(() => card(edited.title)?.querySelector('tbody'));
    const savedCells = [...showing.querySelectorAll('td')].map(td => td.textContent);
    assert(savedCells.join('|') === 'Nov 24|1|0.5|+0.5|+100%|1', `Wrong saved cells (including contributing count): ${savedCells}`);

    const launcher = widgetAction('Edit', card(edited.title));
    launcher.click();
    dialog = await until(activeDialog);
    edit(await until(() => field('Title', dialog)), 'Draft not saved');
    edit(field('Date range', dialog), 'all_time');
    button('Save widget', dialog).click();
    await until(() => dialog.textContent.includes('Change rejected:'));
    assert(field('Title', dialog).value === 'Draft not saved', 'Rejected draft lost');
    field('Title', dialog).focus();
    press(field('Title', dialog), 'Escape');
    (await until(() => button('Keep editing', dialog))).click();
    const retainedTitle = field('Title', dialog);
    assert(retainedTitle.value === 'Draft not saved', 'Cancelled departure lost draft');
    await until(() => document.activeElement === retainedTitle);
    (await until(() => button('Cancel', dialog))).click();
    (await until(() => button('Discard changes', dialog))).click();
    await until(() => !activeDialog() && document.activeElement === launcher);
    assert((await api(path)).widgets[0].title === edited.title, 'Rejected/cancelled draft wrote something');

    dialog = await open('Add widget');
    edit(await until(() => field('Title', dialog)), 'Synthetic read-only SQL');
    button('SQL', dialog).click();
    const sql = await until(() => field('SQL query', dialog));
    dialog.querySelector('summary').click();
    await until(() => dialog.textContent.includes('task ('));
    edit(sql, "SELECT 'Scoped fixture' AS label,\n42 AS value");
    edit(field('SQL chart', dialog), 'bar');
    press(sql, 'Enter', true);
    await until(() => dialog.querySelector('tbody')?.textContent === 'Scoped fixture42');
    assert((await api(path)).widgets.length === 1, 'SQL preview persisted a widget');
    edit(field('Label column', dialog), 'label');
    edit(field('Value column', dialog), 'value');
    const realFetch = window.fetch;
    let writes = 0, failedReads = 0, acknowledgedId;
    try {
        window.fetch = async (request, init) => {
            const url = new URL(typeof request === 'string' ? request : request.url, location.href);
            const method = request.method || init?.method || 'GET';
            if (url.pathname === `${path}/widgets` && method === 'POST') {
                writes++;
                const response = await realFetch(request, init);
                acknowledgedId = (await response.json()).id;
                throw new TypeError('Synthetic lost acknowledgement');
            }
            if (url.pathname === path && method === 'GET' && failedReads === 0) {
                failedReads++;
                return new Response(null, { status: 503 });
            }
            return realFetch(request, init);
        };
        const save = button('Add widget', dialog);
        save.click(); save.click();
        await until(() => dialog.textContent.includes('Change not acknowledged'));
        assert(save.disabled && field('SQL query', dialog).value === sql.value, 'Uncertain save lost draft or permits replay');
        button('Refresh saved reports', dialog).click();
        await until(() => dialog.textContent.includes('Could not check saved state'));
        assert(save.disabled, 'Failed recovery released write');
        button('Refresh saved reports', dialog).click();
        await until(() => dialog.textContent.includes('Nothing was replayed.'));
        assert(save.disabled && writes === 1, 'Read recovery replayed write');
        button('Cancel', dialog).click();
        (await until(() => button('Discard changes', dialog))).click();
        await until(() => !activeDialog());
    } finally { window.fetch = realFetch; }
    const after = await api(path);
    assert(after.widgets.length === 2 && after.widgets[1].id === acknowledgedId && after.widgets[1].spec.sql.value_column === 'value', 'Wrong SQL readback');
    const reorder = widgetAction('Move earlier', await until(() => card(after.widgets[1].title)));
    reorder.focus(); reorder.click();
    await until(() => document.querySelector('.statistics-grid article')?.id === `widget_${acknowledgedId}`);
    const reordered = (await api(path)).widgets.map(row => row.id);
    assert(reordered.join('|') === [acknowledgedId, edited.id].join('|'), 'Wrong persisted order');

    // Confirm/cancel widget remove and dashboard delete on a separate disposable board.
    const temporary = await makeBoard(`Temporary #115 ${Date.now()}`);
    dialog = await open('Add widget');
    await until(() => field('Title', dialog));
    button('Add widget', dialog).click();
    await until(() => !activeDialog());
    const tempPath = `/api/dashboards/${temporary}`;
    const [tempWidget] = (await api(tempPath)).widgets;
    widgetAction('Remove', await until(() => card(tempWidget.title))).click();
    dialog = await until(activeDialog);
    button('Cancel', dialog).click();
    await until(() => !activeDialog());
    assert((await api(tempPath)).widgets[0].id === tempWidget.id, 'Cancel removed the widget');
    widgetAction('Remove', card(tempWidget.title)).click();
    dialog = await until(activeDialog);
    button('Remove widget', dialog).click();
    await until(() => !activeDialog());
    assert((await api(tempPath)).widgets.length === 0, 'Widget removed only visually');
    dialog = await open('Delete dashboard');
    button('Delete dashboard', dialog).click();
    await until(() => !activeDialog());
    await until(() => new URL(location.href).searchParams.get('dashboard') !== temporary);
    assert((await fetch(tempPath)).status === 404, 'Dashboard delete did not persist');

    const seedTab = await until(() => [...document.querySelectorAll('nav[aria-label="Saved dashboards"] a')].find(a => new URL(a.href).searchParams.get('dashboard') === seed.id));
    seedTab.click();
    dialog = await open('Reset Overview');
    button('Cancel', dialog).click();
    await until(() => !activeDialog());
    assert(JSON.stringify((await api(`/api/dashboards/${seed.id}`)).widgets) === JSON.stringify(seedBefore.widgets), 'Cancelled reset changed widgets');
    dialog = await open('Reset Overview');
    button('Reset widgets', dialog).click();
    await until(() => !activeDialog());
    const reset = (await api(`/api/dashboards/${seed.id}`)).widgets;
    assert(reset.length === seedBefore.widgets.length && reset.every((row, i) => row.seed_key === seedBefore.widgets[i].seed_key && row.id !== seedBefore.widgets[i].id), 'Wrong reset definitions');
    const panelWidth = document.documentElement.clientWidth;
    return { id, edited, previewCells, savedCells, result, scalar, writes, failedReads, reordered, sql: after.widgets[1],
        reset: reset.map(row => row.seed_key), width: panelWidth, scrollWidth: document.documentElement.scrollWidth, coarse: matchMedia('(pointer: coarse)').matches };
})()
