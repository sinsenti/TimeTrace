const assert = require('node:assert/strict');
const test = require('node:test');
const {createTimerController} = require('../src/timetrace/interfaces/api/static/js/multiple_timers.js');

const target = {id:'reviewed', state:'paused', revision:2, stop_review:{id:'review-id', timer_revision:2}};
const other = {id:'independent', state:'running', revision:1, elapsed_seconds:23};
const approval = {review_id:'review-id', expected_revision:2, scheduled_session_id:'plan-id',
    expected_plan_revision:5, consent_token:'server-consent', policy:'scheduled'};

function workspace({storageBlocked = false, preparing = false} = {}) {
    const journalKey = 'timetrace_timer_v2_operation';
    const store = new Map();
    const requests = [];
    const result = {operation_id:'fixed-stop', timer:preparing ? target : {...target, state:'stopped', revision:3},
        recorded_work_ids:preparing ? [] : ['saved-interval']};
    let display = preparing ? [{...target, state:'running', revision:1, stop_review:null}, other] : [target, other];
    let outcome = 'pending_reconciliation';
    const open = () => createTimerController({
        onState() {}, operationId:() => result.operation_id, preserveRecoverySelection:true,
        storage:{getItem:key=>store.get(key), removeItem:key=>store.delete(key), setItem:(key, value)=>{
            if (storageBlocked && key === journalKey) throw Error('storage blocked');
            store.set(key, value);
        }},
        api:{get:async path=>{
            requests.push(['GET', path]);
            if (path === '/timers') {
                if (!display) throw Error('status unavailable');
                return {timers:display, revision:3};
            }
            assert.equal(path, '/operations/fixed-stop');
            return {status:outcome, result:outcome === 'finalized' ? result : null};
        }, post:async (path, body)=>{
            requests.push(['POST', path, body]);
            assert.deepEqual(JSON.parse(store.get(journalKey)), {url:path, payload:body, outcome:'uncertain'});
            throw Error('lost Stop response');
        }},
    });
    return {open, result, requests, journal:()=>store.get(journalKey), timers:value=>{display=value;}, finalize:()=>{outcome='finalized';}};
}

test('lost reviewed save after reload checks the fixed receipt only until finalized', async () => {
    const fixture = workspace();
    const writer = fixture.open();
    await writer.refresh();
    assert.equal(await writer.commitStop(target.id, approval), false);
    writer.select(other.id);
    fixture.timers([other]);
    const reloaded = fixture.open();
    await reloaded.refresh();
    await reloaded.recover();
    assert.equal(reloaded.snapshot().receipt.outcome, 'uncertain');
    assert.match(reloaded.snapshot().message, /no write will be replayed/);
    fixture.finalize();
    await reloaded.retry(); // Even the generic Retry boundary must read, not replay, Stop.
    assert.equal(reloaded.snapshot().selectedTimerId, other.id);
    assert.deepEqual(reloaded.snapshot().timers, [other]);
    assert.deepEqual(reloaded.snapshot().lastResult.recorded_work_ids, ['saved-interval']);
    assert.equal(fixture.journal(), undefined);
    assert.deepEqual(fixture.requests.filter(([method])=>method==='POST'), [
        ['POST', '/timers/reviewed/stop-commit', {...approval, operation_id:'fixed-stop'}],
    ]);
    assert.equal(fixture.requests.filter(([method, path])=>method==='GET' && path==='/operations/fixed-stop').length, 2);
});

test('a lost Stop preparation receipt cannot authorize preview or replace newer state', async () => {
    const fixture = workspace({preparing:true});
    const controller = fixture.open();
    await controller.refresh();
    assert.equal(await controller.act(target.id, 'stop', {expected_revision:1}), false);
    controller.select(other.id);
    const running = {id:target.id, state:'running', revision:3, elapsed_seconds:60};
    fixture.timers([running, other]);
    await controller.refresh();
    fixture.timers(null);
    fixture.finalize();
    await controller.recover();
    assert.equal(controller.snapshot().fresh, false);
    assert.equal(controller.snapshot().selectedTimerId, other.id);
    assert.deepEqual(controller.snapshot().timers, [running, other]);
    await assert.rejects(controller.previewStop(target.id, {review_id:'review-id', expected_revision:2}), /Refresh timer status/);
    assert.deepEqual(fixture.requests.filter(([method])=>method==='POST'), [
        ['POST', '/timers/reviewed/stop-review', {expected_revision:1, operation_id:'fixed-stop'}],
    ]);
});

for (const preparing of [true, false]) {
    test(`blocked journal prevents ${preparing ? 'Stop preparation' : 'Stop commit'} from dispatching`, async () => {
        const fixture = workspace({preparing, storageBlocked:true});
        const controller = fixture.open();
        await controller.refresh();
        const result = preparing ? controller.act(target.id, 'stop', {expected_revision:1}) : controller.commitStop(target.id, approval);
        assert.equal(await result, false);
        assert.match(controller.snapshot().message, /storage unavailable; no write sent/i);
        assert(!fixture.requests.some(([method])=>method==='POST'));
    });
}
