// Supply a Playwright browser and a fresh disposable daemon at 18411, built from this worktree.
// Real synthetic task writes/readbacks; only the declared held/rejected/uncertain writes are intercepted.
import assert from "node:assert/strict";

export async function checkTaskEditorPhone(browser, baseURL) {
  const origin = new URL(baseURL).origin;
  assert.equal(origin, "http://127.0.0.1:18411", "Never run against personal storage");
  const checks = [], layouts = [];
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: "UTC" });
  await context.addInitScript(expected => {
    if (location.origin === expected) localStorage.setItem("timetrace_user_settings", JSON.stringify({ idleDetectorEnabled: false }));
  }, origin);
  const page = await context.newPage();
  const errors = [], writes = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (!['GET', 'HEAD'].includes(request.method())) writes.push({ method: request.method(), path: new URL(request.url()).pathname, body: request.postDataJSON() });
  });
  const dialog = title => page.getByRole("dialog", { name: title, exact: true });
  const button = (root, name) => root.getByRole("button", { name, exact: true });
  const field = (root, name) => ['Description', 'Plan notes'].includes(name)
    ? root.getByRole('textbox', { name, exact: true }) : root.getByLabel(name, { exact: true });
  const readTask = async id => {
    const response = await context.request.get(`${origin}/api/tasks/${id}`);
    assert.equal(response.status(), 200);
    return response.json();
  };
  const openCreate = async () => {
    await button(page, "Create task").click();
    const editor = dialog("Create task");
    await field(editor, "Task title").waitFor();
    assert.equal(await field(editor, "Task title").evaluate(node => node === document.activeElement), true, "Initial title focus");
    return editor;
  };
  const expand = async (editor, name) => {
    const summary = editor.locator("summary", { hasText: name });
    if (!await summary.evaluate(node => node.parentElement.open)) await summary.click();
  };
  const geometry = async (editor, width, height) => {
    const result = await editor.evaluate(root => {
      const rect = node => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, bottom: r.bottom, right: r.right }; };
      const scroll = root.querySelector(".task-editor-scroll"), footer = root.querySelector(".task-editor-footer");
      const save = footer.querySelector('[type=submit]'), cancel = footer.querySelector('.tasks-actions > [type=button]');
      return { dialog: rect(root), footer: rect(footer), save: rect(save), cancel: rect(cancel),
        dialogOverflow: root.scrollHeight - root.clientHeight, horizontalOverflow: scroll.scrollWidth - scroll.clientWidth,
        scrollable: scroll.scrollHeight > scroll.clientHeight, footerDisplay: getComputedStyle(footer.querySelector('.tasks-actions')).display,
        pairs: [...root.querySelectorAll('.task-editor-pair')].map(node => getComputedStyle(node).gridTemplateColumns.split(' ').filter(track => parseFloat(track) > 0).length),
        dates: [...root.querySelectorAll('.task-editor-date')].map(rect),
        dateInputs: [...root.querySelectorAll('.task-editor-date > label:first-child input')].map(rect),
        saveFill: getComputedStyle(save).backgroundColor, cancelFill: getComputedStyle(cancel).backgroundColor,
        controls: [...scroll.querySelectorAll('input:not([type=checkbox]), select, textarea')].filter(node => node.getClientRects().length).map(rect) };
    });
    assert.ok(result.dialog.x >= 0 && result.dialog.right <= width && result.dialog.y >= 0 && result.dialog.bottom <= height, "Dialog contained by viewport");
    assert.ok(result.dialogOverflow <= 1 && result.horizontalOverflow <= 1, "Only the form body scrolls; no horizontal scrollbar");
    assert.ok(result.footer.bottom <= result.dialog.bottom + 1 && result.save.height >= 44 && result.cancel.height >= 44,
      `Visible touch-sized footer: ${JSON.stringify({ footer: result.footer, save: result.save, cancel: result.cancel })}`);
    for (const control of result.controls) assert.ok(control.x >= result.dialog.x && control.right <= result.dialog.right, "No clipped control width");
    if (width <= 512) {
      assert.deepEqual(result.pairs, [1, 1, 1], "Phone form is single-column");
      assert.ok(result.dates[1].y >= result.dates[0].bottom, "Dates stack instead of squeezing side by side");
      assert.ok(result.dates.every(date => date.width > width - 100), "Full-width date controls");
      assert.ok(result.dateInputs.every(input => input.width > width - 150), "Usable typed-date width");
      assert.equal(result.footerDisplay, 'grid');
      assert.notEqual(result.saveFill, result.cancelFill, "Save is the sole filled primary action");
      assert.ok(result.save.width > result.cancel.width, "Save has priority");
    } else {
      assert.deepEqual(result.pairs, [2, 2, 2], "Desktop paired fields unchanged");
      assert.equal(result.footerDisplay, 'flex', "Desktop footer unchanged");
    }
    layouts.push({ width, height, ...result });
  };
  try {
    await page.goto(`${origin}/tasks-preview?view=grouped`);
    const editor = await openCreate();
    await field(editor, "Task title").fill(`Phone editor ${Date.now()}`);
    await field(editor, "Default tags").fill('#synthetic');
    await expand(editor, 'More task details');
    await field(editor, "Target day").fill('2099-12-01 09:30');
    await field(editor, "Due day (local time)").fill('2099-12-02 18:45');
    await field(editor, "Pick target day from calendar").fill('2099-12-03');
    assert.equal(await field(editor, "Target day").inputValue(), '2099-12-03 09:30', 'Native picker retains typed time');
    await expand(editor, 'Recurrence, review');
    await expand(editor, 'Subtasks');
    await field(editor, 'Subtask title').fill('Synthetic queued child');
    await button(editor, 'Add subtask').click();
    await field(editor, 'Default tags').evaluate(node => { window.phoneTaskOwner = node; });
    for (const [width, height] of [[320, 568], [390, 844], [512, 844], [768, 900], [1440, 1000], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await geometry(editor, width, height);
      assert.equal(await field(editor, 'Default tags').evaluate(node => node === window.phoneTaskOwner), true, 'Resize retains the same form owner');
      assert.equal(await field(editor, 'Due day (local time)').inputValue(), '2099-12-02 18:45');
      assert.equal(await editor.locator('li').filter({ hasText: 'Synthetic queued child' }).count(), 1);
    }
    assert.equal(writes.length, 0, 'Editing, expanding and resizing do not write');
    const scroll = editor.locator('.task-editor-scroll');
    await scroll.evaluate(node => { node.scrollTop = node.scrollHeight; });
    await geometry(editor, 390, 844);
    await field(editor, 'Subtask title').focus();
    assert.equal(await field(editor, 'Subtask title').evaluate(node => node === document.activeElement), true);
    checks.push('320/390/512px phone and 768/1440px unchanged desktop geometry; single owner, picker time, queued child and focus retained across resize/scroll');

    // Hold the real parent POST, then reject one child write. Retry must not repeat the acknowledged parent.
    let release, childRejected = false;
    const held = new Promise(resolve => { release = resolve; });
    const parentStarted = page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/tasks');
    const intercept = async route => {
      const request = route.request();
      if (request.method() !== 'POST') return route.continue();
      if (!request.postDataJSON().parent_id) { await held; return route.continue(); }
      if (!childRejected) { childRejected = true; return route.fulfill({ status: 400, json: { detail: 'Synthetic child rejection' } }); }
      return route.continue();
    };
    await page.route(`${origin}/api/tasks`, intercept);
    await button(editor, 'Save task').click();
    await parentStarted;
    assert.equal(await button(editor, 'Saving…').isDisabled(), true);
    assert.equal(await button(editor, 'Cancel').isDisabled(), true);
    await page.keyboard.press('Escape');
    assert.equal(await editor.isVisible(), true, 'Pending Escape cannot close form');
    release();
    await editor.getByRole('alert').filter({ hasText: 'Parent saved.' }).waitFor();
    assert.equal(await field(editor, 'Task title').isDisabled(), true, 'Acknowledged parent is not editable/repeated');
    await button(editor, 'Retry unsaved subtasks').click();
    await editor.waitFor({ state: 'hidden' });
    await page.unroute(`${origin}/api/tasks`, intercept);
    const parentWrites = writes.filter(row => row.method === 'POST' && row.path === '/api/tasks' && !row.body.parent_id);
    assert.equal(parentWrites.length, 1);
    const list = await (await context.request.get(`${origin}/api/tasks?status=all`)).json();
    const parent = list.find(task => task.title === parentWrites[0].body.title);
    assert.ok(parent);
    assert.equal(Date.parse((await readTask(parent.id)).due_date), Date.parse('2099-12-02T18:45:00Z'));
    assert.equal(list.filter(task => task.parent_id === parent.id).length, 1);
    checks.push('Pending lock and Escape preserved; rejected child retry writes only the unsaved child; real parent/due/child readbacks');

    const row = page.locator('.tasks-card').filter({ has: page.getByRole('link', { name: parent.title, exact: true }) });
    await row.getByRole('button', { name: /^More about/ }).click();
    await row.getByRole('button', { name: /^Edit/ }).click();
    const edit = dialog('Edit task');
    await field(edit, 'Task title').waitFor();
    assert.equal(await field(edit, 'Task title').inputValue(), parent.title);
    await field(edit, 'Description').fill('Retained edit draft');
    for (const [width, height] of [[1440, 1000], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await geometry(edit, width, height);
      assert.equal(await field(edit, 'Description').evaluate(node => node === document.activeElement), true, 'Resize preserves editor focus');
      const remove = button(edit, 'Delete task');
      assert.equal(await remove.count(), 1);
      assert.equal(await remove.evaluate(node => Boolean(node.closest('.task-editor-footer'))), width > 512, 'Desktop Delete stays in its original footer');
    }
    const visibleDelete = edit.getByRole('button', { name: 'Delete task', exact: true });
    assert.equal(await visibleDelete.count(), 1, 'Only one accessible Delete per layout');
    assert.equal(await visibleDelete.evaluate(node => Boolean(node.closest('.task-editor-scroll'))), true, 'Phone Delete separated into scrolling body');
    await visibleDelete.click();
    await dialog('Delete task?').waitFor();
    await page.keyboard.press('Escape');
    await field(edit, 'Description').waitFor();
    assert.equal(await field(edit, 'Description').inputValue(), 'Retained edit draft', 'Delete Cancel retains fields');
    await button(edit, 'Cancel').click();
    await edit.waitFor({ state: 'hidden' });
    assert.equal((await readTask(parent.id)).description, '', 'Cancel does not persist edits');
    assert.equal(await row.getByRole('button', { name: /^Edit/ }).evaluate(node => node === document.activeElement), true, 'Cancel returns focus to opener');
    checks.push('Exact Edit, unchanged desktop Delete, separated single phone Delete, resize focus, delete-confirm Escape and canceled draft retained without writes');
    await row.getByRole('button', { name: /^Edit/ }).click();
    await field(edit, 'Description').fill('Explicitly saved edit');
    await field(edit, 'Description').press('Control+Enter');
    await edit.waitFor({ state: 'hidden' });
    assert.equal((await readTask(parent.id)).description, 'Explicitly saved edit');
    assert.equal(writes.filter(row => row.method === 'PUT' && row.path === `/api/tasks/${parent.id}`).length, 1, 'One explicit edit writer');
    checks.push('Edit Ctrl+Enter uses the original form writer exactly once with real saved readback');

    await button(row, 'Schedule session').click();
    const plan = dialog('Schedule session');
    await field(plan, 'Plan notes').fill('Retained nested plan draft');
    await button(plan, 'Create and attach task').click();
    const nested = dialog('Create task');
    await field(nested, 'Task title').waitFor();
    await field(nested, 'Task title').fill('Canceled nested task');
    await button(nested, 'Cancel').click();
    await nested.waitFor({ state: 'hidden' });
    assert.equal(await field(plan, 'Plan notes').inputValue(), 'Retained nested plan draft');
    assert.ok(await plan.getByText(`Task: ${parent.title}`, { exact: false }).isVisible());
    await button(plan, 'Cancel').click();
    await button(plan, 'Discard changes').click();
    checks.push('Nested Create Cancel resumes the original plan attachment and notes');

    // An uncertain POST is explicitly not forwarded; the UI must block replay and retain the draft.
    const uncertainEditor = await openCreate();
    await field(uncertainEditor, 'Task title').fill('Synthetic uncertain task');
    await page.route(`${origin}/api/tasks`, async route => route.request().method() === 'POST'
      ? route.fulfill({ status: 503, json: { detail: 'Synthetic unavailable write' } }) : route.continue(), { times: 1 });
    await button(uncertainEditor, 'Save task').click();
    await uncertainEditor.getByRole('alert').filter({ hasText: 'write was not confirmed' }).waitFor();
    assert.equal(await button(uncertainEditor, 'Save task').isDisabled(), true);
    assert.equal(await field(uncertainEditor, 'Task title').inputValue(), 'Synthetic uncertain task');
    await button(uncertainEditor, 'Close').click();
    checks.push('Uncertain write retains fields, blocks replay and offers Close');
    assert.equal(writes.filter(row => row.method === 'DELETE' || row.path.includes('scheduled-sessions')).length, 0, 'No unintended delete or plan writes');
    assert.deepEqual(errors, []);
    return { passed: true, checks, layouts, writes, errors };
  } finally { await context.close(); }
}
