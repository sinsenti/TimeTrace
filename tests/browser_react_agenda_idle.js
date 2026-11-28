// Orca browser probe. Supply IDs from an isolated real daemon with one returned idle gap
// and another running timer that keeps recording while idle. No timer response is fabricated.
async function probeReactIdle(timerId, otherId, decision = 'claim', loseReply = false) {
    const until = async (read, label) => {
        for (let i = 0; i < 100; i++) {
            const value = await read();
            if (value) return value;
            await new Promise(resolve => setTimeout(resolve, 80));
        }
        throw Error(`Missing ${label}`);
    };
    const expect = (value, label) => { if (!value) throw Error(label); };
    const health = await (await fetch('/health', {cache:'no-store'})).json();
    expect(location.origin === 'http://127.0.0.1:18192' && location.pathname === '/agenda-preview' &&
        /\/react-design-review\/slice-92[.-][^/]+\/daemon\/scratch.db$/.test(health.db_file), 'Use the isolated #92 Agenda preview');
    const buttons = () => [...document.querySelectorAll('button')];
    const button = (label) => buttons().find(node => node.textContent.trim() === label && !node.disabled);
    const live = async id => (await (await fetch('/timers', {cache:'no-store'})).json()).timers.find(t => t.id === id);
    const before = await live(timerId), other = await live(otherId);
    const gap = before.idle_gaps.find(g => !g.decision && g.return_at);
    expect(before.state === 'frozen' && gap && other.state === 'running', 'Expected a frozen timer with proven return and an independent running timer');
    const selectTimer = await until(() => buttons().find(b => b.getAttribute('aria-label')?.endsWith(timerId.slice(-8))), 'timer selection');
    selectTimer.click();
    const select = await until(() => [...document.querySelectorAll('select')].find(s => s.getAttribute('aria-label') === `Decision for gap ${gap.id.slice(-8)}` && !s.disabled), 'idle decision');
    expect(!button('Resume') && !button('Stop & record'), 'Pending gap must block Resume and Stop');
    const originalFetch = window.fetch;
    const writes = [];
    window.fetch = async (input, init) => {
        const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
        const method = input instanceof Request ? input.method : init?.method;
        if (method === 'POST' && path.startsWith('/timers/')) {
            const payload = input instanceof Request ? await input.clone().json() : JSON.parse(init.body);
            writes.push({path,payload});
            const response = await originalFetch(input, init);
            if (loseReply && path.endsWith('/resolve') && response.ok) throw new TypeError('Probe dropped real resolve reply');
            return response;
        }
        return originalFetch(input, init);
    };
    try {
        select.value = decision;
        select.dispatchEvent(new Event('change', {bubbles:true}));
        (await until(() => button('Apply selected decisions'), 'Apply')).click();
        if (loseReply) (await until(() => button('Check saved operation'), 'receipt recovery')).click();
        const resume = await until(() => button('Resume'), 'explicit Resume after resolution');
        const paused = await live(timerId);
        const claimed = paused.segments.filter(s => s.start_time === gap.onset && s.end_time === gap.return_at);
        expect(paused.state === 'paused' && !paused.running_start, 'Resolution never resumes');
        expect(claimed.length === (decision === 'claim' ? 1 : 0), 'Claim must add only the observed absence; discard adds none');
        const beforeResume = Date.now();
        resume.click();
        const running = await until(async () => {const t = await live(timerId); return t.state === 'running' && t;}, 'resumed timer');
        const unaffected = await live(otherId);
        expect(Date.parse(running.running_start) >= beforeResume && Date.parse(running.running_start) <= Date.now(),
            'Resume must start at the explicit action, not at gap return or review');
        expect(unaffected.revision === other.revision && unaffected.running_start === other.running_start, 'Other timer must not change');
        expect(writes.length === 2 && writes[0].path.endsWith('/resolve') && writes[1].path.endsWith('/resume'), 'Only one targeted resolution and one explicit Resume');
        expect(writes[0].payload.gap_id === gap.id && writes[0].payload.expected_revision === before.revision && writes[0].payload.decision === decision,
            'Resolution submits the reviewed gap and revision');
        const receipt = await (await fetch(`/operations/${writes[1].payload.operation_id}`, {cache:'no-store'})).json();
        expect(receipt.status === 'finalized' && receipt.result.timer.running_start === running.running_start,
            'The exact finalized Resume cutoff survives the display read');
        return {decision, lostReplyRecovered:loseReply, onset:gap.onset, returnAt:gap.return_at, resumeAt:running.running_start, writes, viewport:innerWidth, overflow:document.documentElement.scrollWidth > innerWidth};
    } finally {window.fetch = originalFetch;}
}
