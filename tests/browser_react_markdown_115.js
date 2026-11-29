// Manual Orca eval probe. Run on /calendar-preview and /dashboard at 18244
// using the same synthetic daemon. Capture exact bytes at the API and Blob boundaries.
(async () => {
    const legacy = location.pathname === '/dashboard';
    if (location.origin !== 'http://127.0.0.1:18244' || (!legacy && location.pathname !== '/calendar-preview')) throw Error('Wrong fixture page');
    const until = async (read) => {
        for (let i = 0; i < 115; i++) {
            const value = read();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 40));
        }
        throw Error('Timed out waiting for public UI');
    };
    const assert = (ok, label) => { if (!ok) throw Error(label); };
    const launch = await until(() => legacy ? document.querySelector('[onclick="openExportModal()"]') :
        [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Export Markdown'));
    if (legacy) {
        await until(() => document.querySelector('.fc-timegrid-slot, .fc-daygrid-day'));
        const menu = launch.closest('details');
        if (menu && !menu.open) menu.querySelector('summary').click();
    }
    const sourceUrl = location.href;
    const realFetch = window.fetch;
    const realUrl = URL.createObjectURL;
    const realLink = HTMLAnchorElement.prototype.click;
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const requests = [], downloads = [], copies = [];
    let captureBlob, modeFault, releaseHeld, enteredHold, clipboardFails = false;
    const delay = () => new Promise(resolve => { releaseHeld = resolve; });
    window.fetch = async (request, init) => {
        const url = new URL(typeof request === 'string' ? request : request.url, location.href);
        if (url.pathname !== '/api/agenda/export') return realFetch(request, init);
        const entry = { method: init?.method ?? request.method ?? 'GET', query: Object.fromEntries(url.searchParams) };
        requests.push(entry);
        if (modeFault === 'fail') { modeFault = ''; return new Response(null, { status: 503 }); }
        const result = await realFetch(request, init);
        const hold = modeFault === 'hold';
        if (hold) modeFault = '';
        // Reserve a snapshot of the actual response before the app consumes it.
        entry.ready = result.clone().arrayBuffer().then(bytes => { entry.text = new TextDecoder().decode(bytes); entry.bytes = [...new Uint8Array(bytes)]; });
        if (hold) { enteredHold = true; await delay(); }
        return result;
    };
    URL.createObjectURL = blob => { captureBlob = blob; return realUrl(blob); };
    HTMLAnchorElement.prototype.click = function () {
        if (!this.download?.startsWith('timetrace_export_')) return realLink.call(this);
        downloads.push({ filename: this.download, blob: captureBlob });
    };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => {
        copies.push(text);
        if (clipboardFails) throw new Error('Synthetic clipboard rejection');
    } } });
    const modal = () => legacy ? document.querySelector('#export_modal:not(.hidden)') : document.querySelector('dialog[open]');
    const select = () => modal()?.querySelector('select');
    const output = () => modal()?.querySelector('textarea');
    const buttons = () => [...modal().querySelectorAll('button')];
    const copy = () => buttons().find(b => b.textContent.trim() === 'Copy');
    const download = () => buttons().find(b => b.textContent.trim().startsWith('Download'));
    const generate = () => buttons().find(b => b.textContent.includes('Generate preview'));
    const cancel = () => buttons().find(b => b.textContent.includes('Cancel'));
    const ready = () => until(() => output()?.value && !download().disabled && output().value);
    const edit = (target, value) => {
        const proto = Object.getPrototypeOf(target);
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(target, value);
        if (target.tagName !== 'SELECT') target.dispatchEvent(new Event('input', { bubbles: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const content = {};
    try {
        launch.focus(); launch.click();
        await ready();
        assert(document.activeElement === select(), 'Initial focus is not on Scope');
        const selectedModes = [...select().options].map(option => option.value);
        assert(selectedModes.join(',') === 'sessions,tasks_short,tasks_full,habits,all,all_date_range', 'Missing modes');
        for (const mode of selectedModes) {
            if (select().value !== mode) edit(select(), mode);
            await ready();
            if (mode === 'all_date_range') {
                const dates = [...modal().querySelectorAll('input[type=date]')];
                edit(dates[0], '2026-11-24');
                await until(() => requests.at(-1).query.start_date === '2026-11-24');
                await ready();
                edit(dates[1], '2026-11-24');
                await until(() => requests.at(-1).query.end_date === '2026-11-24');
                const range = await ready();
                assert(range.includes('Synthetic scoped primary') && range.includes('Synthetic final microsecond'), 'Inclusive UTC boundaries lost');
                assert(!range.includes('Synthetic excluded overlap') && !range.includes('Synthetic next midnight'), 'Wrong date cohort');
                assert(range.includes('Unfiltered task — café') && range.includes('Synthetic complete habit'), 'Task or habit definitions narrowed');
            }
            const text = await ready();
            const request = requests.at(-1);
            await request.ready;
            assert(text === request.text, `Preview changed server text for ${mode}`);
            download().click();
            const file = downloads.at(-1);
            assert(file.filename === `timetrace_export_${mode}.md`, 'Wrong filename');
            const bytes = [...new Uint8Array(await file.blob.arrayBuffer())];
            assert(bytes.length === request.bytes.length && bytes.every((byte, i) => byte === request.bytes[i]), `Changed download bytes for ${mode}`);
            content[mode] = { filename: file.filename, byteLength: bytes.length, text, query: request.query };
        }
        // Scope switch supersedes a held real response. The newer scope must stay current.
        modeFault = 'hold';
        generate().click();
        await until(() => enteredHold && releaseHeld);
        assert(copy().disabled && download().disabled, 'Held response left export controls ready');
        edit(select(), 'tasks_short');
        const latest = await ready();
        releaseHeld();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        assert(output().value === latest && latest.includes('# TimeTrace Task Agenda Summary'), 'Late obsolete result replaced the current preview');
        modeFault = 'fail';
        generate().click();
        await until(() => /Could not generate preview/.test(modal().innerText));
        assert(copy().disabled && download().disabled, 'Failed fetch can export stale bytes');
        generate().click();
        const restored = await ready();
        clipboardFails = true; copy().click();
        await until(() => /Could not copy|Copy failed/.test(modal().innerText));
        assert(output().value === restored, 'Copy failure erased preview');
        clipboardFails = false; copy().click();
        await until(() => modal().innerText.includes('Copied current Markdown preview'));
        assert(copies.at(-1) === restored, 'Clipboard received different text');
        cancel().focus(); cancel().click();
        await until(() => !modal());
        assert(location.href === sourceUrl && document.activeElement === launch, 'Calendar context or launcher focus not restored');
        assert(requests.every(request => request.method === 'GET'), 'Export unexpectedly wrote a domain row');
        return { legacy, content, requests: requests.map(({ method, query }) => ({ method, query })),
            width: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth, coarse: matchMedia('(pointer: coarse)').matches };
    } finally {
        releaseHeld?.();
        window.fetch = realFetch;
        URL.createObjectURL = realUrl;
        HTMLAnchorElement.prototype.click = realLink;
        if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
        else delete navigator.clipboard;
    }
})()
