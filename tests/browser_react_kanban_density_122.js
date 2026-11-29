// Orca eval probe: use the isolated #122 dense fixture at 18261, Kanban, 1440×1000 or 390×844.
// The fixture has 114 To Do tasks (including 080) and one task in each peer status.
async function probeKanbanDensity() {
  if (location.origin !== 'http://127.0.0.1:18261' || location.pathname !== '/tasks-preview') throw Error('Wrong scratch page');
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const wait = async (read, label) => {
    for (let i = 0; i < 100; i++) {
      const found = read();
      if (found) return found;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw Error(`Not ready: ${label}`);
  };
  const board = await wait(() => document.querySelector('[aria-label="Kanban board"] .tasks-columns'), 'board');
  const well = name => [...board.children].find(el => el.getAttribute('aria-label') === name);
  const rect = el => {
    const { top, bottom, height, left, right } = el.getBoundingClientRect();
    return { top, bottom, height, left, right };
  };
  const inside = (child, parent) => child.top >= parent.top - 1 && child.bottom <= parent.bottom + 1;
  const viewport = { top: 0, bottom: innerHeight };
  const width = innerWidth;
  const narrow = width === 390;
  check(narrow || width === 1440, `Unexpected viewport ${width}`);
  const url = location.href;
  const y = scrollY;
  const own = well('To Do');
  const peer = well('Ongoing');
  const peerCard = peer.querySelector('article');
  const task = await wait(() => own.querySelector('article[aria-label="Synthetic busy sample 080"]'), 'task 080');
  const list = own.querySelector('ul');
  const count = () => own.querySelectorAll('article').length;
  const sizes = () => ({ width, horizontal: document.documentElement.scrollWidth, doc: document.documentElement.scrollHeight,
    view: document.documentElement.clientHeight, y: scrollY, peer: rect(peerCard), heading: rect(own.querySelector('h2')),
    list: { ...rect(list), scroll: list.scrollTop, height: list.scrollHeight }, cards: count() });
  check(count() === 114 && peer.querySelectorAll('article').length === 1, 'Wrong dense task fixture or filter');
  const before = sizes();
  if (narrow) {
    check(before.horizontal === width && rect(peer).top >= rect(own).bottom && list.scrollHeight <= list.clientHeight + 1,
      'Narrow statuses still stack and do not require horizontal or nested scrolling');
    const nav = document.querySelector('nav[aria-label="Kanban statuses"]');
    check(nav && rect(nav).bottom < rect(own).top, 'Direct status navigation must precede all cards');
    const select = nav.querySelector('select');
    const names = [...select.options].map(option => option.textContent);
    check(names.join() === 'To Do,Ongoing,Scheduled,Backlog', `Navigation must list available statuses only: ${names}`);
    select.selectedIndex = 1;
    nav.querySelector('button').click();
    const heading = peer.querySelector('h2');
    check(document.activeElement === heading && rect(heading).top >= 4 && inside(rect(peerCard), viewport),
      'Jump must focus the exact heading with room for its focus ring and reveal its peer card');
    check(location.href === url && count() === 114, 'Jump must not change URL or truncate results');
    const landed = sizes();
    const back = [...peer.querySelectorAll('button')].find(el => el.textContent.trim() === 'Back to status navigation');
    back?.click();
    check(document.activeElement === select && inside(rect(select), viewport), 'Each status offers a focusable return to navigation');
    return { before, landed, returned: sizes(), url };
  }
  const title = task.querySelector('h3 a');
  title.focus(); // Native focus scrolling through the document: target is not in the opening frame.
  const landed = sizes();
  check(document.activeElement === title, 'Task 080 must remain in the document and focusable');
  check(list.scrollTop > 1000 && scrollY === y && inside(rect(title), rect(list)), 'Focusing task 080 must scroll only its list');
  check(Math.abs(before.peer.top - landed.peer.top) < 1 && inside(rect(peerCard), viewport), 'The peer status and its card must stay visible');
  check(inside(landed.heading, viewport) && landed.doc <= landed.view + 1 && landed.horizontal === width, 'No viewport overflow from the dense desktop list');
  check(list.tabIndex === 0 && list.getAttribute('aria-label'), 'Desktop list has a named keyboard scroll target');
  check(location.href === url && count() === 114, 'Focusing a task must not alter context or results');
  return { before, landed, url };
}
