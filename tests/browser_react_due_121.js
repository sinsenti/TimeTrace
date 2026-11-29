// Orca eval probe on the exact task detail of a synthetic task. Use a non-UTC browser zone.
async ({ id }) => {
  const wait = async (test) => {
    for (let i = 0; i < 100; i++) {
      if (test()) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw Error('The task editor did not settle.');
  };
  const field = prefix => [...document.querySelectorAll('label')].find(el => el.textContent.startsWith(prefix))?.querySelector('input');
  const set = (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const save = () => [...document.querySelectorAll('button')].find(el => el.textContent === 'Save task changes');
  const read = () => fetch(`/api/tasks/${id}`).then(res => res.json());
  const submit = async () => {
    await wait(() => !save()?.disabled);
    save().click();
    await wait(() => save()?.disabled && document.querySelector('main').textContent.includes('Task saved.'));
  };
  await wait(() => field('Due day'));
  set(field('Due day'), '2026-07-01 10:01');
  await submit();
  const expected = new Date('2026-07-01T10:01').toISOString();
  const actual = (await read()).due_date;
  if (Date.parse(actual) !== Date.parse(expected)) throw Error(`Due instant ${actual} != ${expected}; timezone ${Intl.DateTimeFormat().resolvedOptions().timeZone}`);
  if (field('Due day').value !== '2026-07-01 10:01') throw Error(`Wrong local display: ${field('Due day').value}`);
  set(field('Tags'), '#due-probe');
  await submit();
  if ((await read()).due_date !== actual) throw Error('Unrelated edit changed the saved due instant.');
  return { actual, displayed: field('Due day').value, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone };
}
