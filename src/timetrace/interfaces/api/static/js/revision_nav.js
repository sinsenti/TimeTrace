/**
 * Revision Engine Navigation & Hash Router
 */

let currentActiveRevTab = 'day';
let dayReviewHasExisting = false;
let currentDayHistoryFilter = 'all';
let currentSessionReviewFilter = 'all';

const TAB_HASH_MAP = {
    'day': '#day',
    'overview': '#overview',
    'sessions': '#sessions',
    'task_inspector': '#tasks',
    'ratings_config': '#ratings'
};

const HASH_TAB_MAP = {
    '#day': 'day',
    '#overview': 'day',
    '#sessions': 'sessions',
    '#tasks': 'task_inspector',
    '#ratings': 'ratings_config'
};

function revisionEntryDate(search, today) {
    const value = new URLSearchParams(search).get('date');
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return today;
    const date = new Date(`${value}T12:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1) return today;
    const canonical = `${String(date.getUTCFullYear()).padStart(4,'0')}-${String(date.getUTCMonth()+1).padStart(2,'0')}-${String(date.getUTCDate()).padStart(2,'0')}`;
    return canonical === value ? value : today;
}
if (typeof module !== 'undefined') module.exports = {revisionEntryDate};

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => {
    setupRevisionKeyboardShortcuts();
    setupTaskInspectorSearchListeners();

    window.addEventListener('hashchange', handleHashChange);
    
    const dateInput = document.getElementById('day_review_date_input');
    if (dateInput && !dateInput.value) {
        dateInput.value = revisionEntryDate(window.location.search || '', localDayToday());
    }

    const query = new URLSearchParams(window.location.search);
    const initialHash = window.location.hash || `#${query.get('tab') || 'day'}`;
    const initialTab = HASH_TAB_MAP[initialHash] || 'day';
    switchRevisionTab(initialTab, false);
    if (initialHash === '#overview') toggleDayHistory(true);
    const task = query.get('task');
    if (initialTab === 'task_inspector' && task) selectTaskInspectorById(task);
    const session = query.get('session');
    if (session) openRevisionHandoff(session);
    const preview = document.getElementById('revision_preview_link');
    preview?.addEventListener('click', () => {
        const params = new URLSearchParams({date:dateInput?.value || localDayToday(),
            tab:dayHistoryVisible && currentActiveRevTab === 'day' ? 'overview' : TAB_HASH_MAP[currentActiveRevTab].slice(1)});
        if (currentActiveRevTab === 'task_inspector' && selectedInspectedTaskId) params.set('task', selectedInspectedTaskId);
        if (sessionReviewEditor?.id) params.set('session', sessionReviewEditor.id);
        preview.href = `/revision-preview?${params}`;
    });
});

// Opt-in exact handoff only. The legacy editor cannot mutate typed work; keep its
// fallback read-only and use the same typed lineage rather than opening a fragment's ratings.
async function openRevisionHandoff(sessionId) {
    const encode = encodeURIComponent;
    const dialog = document.createElement('dialog');
    dialog.className = 'app-dialog';
    dialog.setAttribute('aria-label', 'Exact session review');
    const title = document.createElement('h2'); title.textContent = 'Exact session review';
    const status = document.createElement('p'); status.setAttribute('role', 'status');
    const close = document.createElement('button'); close.textContent = 'Close'; close.type = 'button';
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    dialog.append(title, close, status); document.body.append(dialog); dialog.showModal();
    status.textContent = 'Checking exact session…';
    function append(tag, text, href) {
        const element = document.createElement(tag); element.textContent = text;
        if (href) element.href = href;
        dialog.append(element);
    }
    try {
        let work;
        try { work = await api.get(`/recorded-work/${encode(sessionId)}`); }
        catch (error) { if (error.status !== 404) throw error; }
        if (!dialog.open) return;
        if (!work) {
            const row = await api.get(`/sessions/${encode(sessionId)}`);
            if (!dialog.open) return;
            if (row.id !== sessionId || row.is_virtual) throw Error('The exact saved interval is unavailable.');
            dialog.close(); await openSessionReviewModal(sessionId); return;
        }
        if (work.id !== sessionId) throw Error('The exact saved interval is unavailable.');
        const original = work.correction_lineage?.rating_source_work_id || work.id;
        const ratings = await api.get(`/rating-entries?target_type=session&target_id=${encode(original)}`);
        if (!dialog.open) return;
        status.textContent = `Selected interval: ${work.id}`;
        append('p', `${new Date(work.start_time).toLocaleString()} – ${new Date(work.end_time).toLocaleString()}`);
        append('p', `Entry note: ${work.notes || 'None'}`);
        append('p', `Tags: ${work.tags || '#general'}`);
        if (work.task_id) append('a', 'Current task details', `/tasks-detail/${encode(work.task_id)}`);
        if (work.scheduled_session_id) append('p', `Linked plan: ${work.scheduled_session_id}`);
        append('p', `${original === work.id ? 'Rating identity' : 'Corrected fragment; original rating identity'}: ${original}`);
        for (const entry of ratings) append('p', `${entry.definition?.name || 'Rating'}: ${entry.dismissed ? 'Dismissed' : entry.score}`);
        if (!ratings.length) append('p', 'No saved ratings on this identity.');
        append('p', 'Recorded-work review is read only on the current Revision page.');
    } catch (error) {
        if (dialog.open) status.textContent = `Could not load exact session: ${error.message}`;
    }
}

function updateSessionReviewTabVisibility() {
    const enabled = getUserSettings().enableSessionReview !== false;
    const button = document.getElementById('rev_tab_btn_sessions');
    if (button) {
        if (enabled) button.classList.remove('hidden');
        else button.classList.add('hidden');
    }
    // Settings changes must not reload the active editor's text or ratings.
    if (!enabled && currentActiveRevTab === 'sessions') switchRevisionTab('day', false);
}

function handleHashChange() {
    const currentHash = window.location.hash || '#day';
    let targetTab = HASH_TAB_MAP[currentHash] || 'day';
    if (currentHash === '#overview') toggleDayHistory(true);
    
    const s = typeof getUserSettings === 'function' ? getUserSettings() : { enableSessionReview: true };
    if (targetTab === 'sessions' && s.enableSessionReview === false) {
        targetTab = 'day';
    }

    if (targetTab !== currentActiveRevTab) {
        switchRevisionTab(targetTab, false);
    }
}

function setupRevisionKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
        const sessionRevModal = document.getElementById('session_review_modal');
        if (sessionRevModal && !sessionRevModal.classList.contains('hidden')) {
            if (e.ctrlKey && e.key === 'Enter') {
                e.preventDefault();
                saveSessionReviewModal();
                return;
            } else if (e.key === 'Escape') {
                e.preventDefault();
                closeSessionReviewModal();
                return;
            }
        }

        const ratingDefModal = document.getElementById('rating_def_modal');
        if (ratingDefModal && !ratingDefModal.classList.contains('hidden')) {
            if (e.ctrlKey && e.key === 'Enter') {
                e.preventDefault();
                saveRatingDefinition();
                return;
            } else if (e.key === 'Escape') {
                e.preventDefault();
                closeRatingDefModal();
                return;
            }
        }
    });
}

function switchRevisionTab(tabName, updateHash = true) {
    if (tabName === 'overview') { tabName = 'day'; toggleDayHistory(true); }
    const s = typeof getUserSettings === 'function' ? getUserSettings() : { enableSessionReview: true };
    const isSessionReviewEnabled = s.enableSessionReview !== false;

    if (tabName === 'sessions' && !isSessionReviewEnabled) {
        tabName = 'day';
    }

    currentActiveRevTab = tabName;

    if (updateHash && TAB_HASH_MAP[tabName]) {
        window.history.pushState(null, '', TAB_HASH_MAP[tabName]);
    }

    ['day', 'overview', 'sessions', 'task_inspector', 'ratings_config'].forEach(t => {
        const el = document.getElementById(`rev_tab_${t}`);
        const btn = document.getElementById(`rev_tab_btn_${t}`);
        if (el) el.classList.add('hidden');

        if (btn) {
            const isCurrent = (t === tabName);
            const shouldHideBtn = (t === 'sessions' && !isSessionReviewEnabled);

            btn.className = `h-6 px-3 rounded font-bold text-[11px] ${
                isCurrent 
                    ? "bg-purple-600 text-white" 
                    : "text-slate-400 hover:text-white"
            } ${shouldHideBtn ? "hidden" : ""}`.trim();
        }
    });

    const activeEl = document.getElementById(`rev_tab_${tabName}`);
    if (activeEl) activeEl.classList.remove('hidden');

    loadCurrentRevisionView();
}

function loadCurrentRevisionView() {
    if (currentActiveRevTab === 'day') {
        loadDayReviewData();
        if (dayHistoryVisible) loadDayHistoryOverview();
    } else if (currentActiveRevTab === 'overview') {
        loadDayHistoryOverview();
    } else if (currentActiveRevTab === 'sessions') {
        loadAllSessionsReview();
    } else if (currentActiveRevTab === 'task_inspector') {
        loadTaskInspectorRegistry();
    } else {
        loadRatingDefinitionsList();
    }
}
