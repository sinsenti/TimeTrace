// Orca eval on the isolated seeded Overview. Seed mixed sessions and a typed plan first.
async ({ expectedHours, expectedSessions }) => {
  const deadline = Date.now() + 6000;
  while (document.querySelectorAll('article.statistics-widget [aria-busy=true], article.statistics-widget[aria-busy=true]').length ||
    !document.querySelector('article.statistics-widget .statistics-value')) {
    if (Date.now() > deadline) throw Error('Overview did not render');
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  const card = title => [...document.querySelectorAll('article.statistics-widget')].find(el => el.querySelector('h3')?.textContent === title);
  const time = card('Stored session duration');
  const sessions = card('Stored sessions');
  if (!time || !sessions) throw Error('Overview still labels the mixed cohort as Recorded sessions');
  if (time.querySelector('.statistics-value').textContent !== expectedHours || sessions.querySelector('.statistics-value').textContent !== expectedSessions) {
    throw Error(`Wrong mixed cohort: ${time.querySelector('.statistics-value').textContent}, ${sessions.querySelector('.statistics-value').textContent}`);
  }
  if (!time.textContent.includes('future legacy rows') || !sessions.textContent.includes('future legacy rows')) throw Error('Missing future legacy evidence label');
  const tileLabel = widget => widget.querySelector('.statistics-tile-label')?.textContent;
  if (tileLabel(time) !== 'Stored' || tileLabel(sessions) !== 'Sessions') throw Error('Mixed-cohort tile badges must not imply recorded work');
  const performed = card('Typed work fixture');
  if (!performed?.textContent.includes('Elapsed recorded time (clock coverage)') || performed.querySelector('.statistics-value')?.textContent !== '0.5h') {
    throw Error('Typed work label or cohort changed');
  }
  return { mixed: expectedHours, count: expectedSessions, mixedBadge: tileLabel(time), typedBasis: 'Elapsed recorded time (clock coverage)' };
}
