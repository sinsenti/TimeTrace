/* Computed control roles on the built preview; see docs/react-web-preview.md. */
const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { chromium } = require(process.env.PW || 'playwright');

const origin = 'http://127.0.0.1:18260';
const db = process.env.TIMETRACE_DB_FILE;
const day = '2026-11-24';
const button = (root, name) => root.getByRole('button', { name, exact: true });
const cases = [
    ['dark', 'midnight', '#9333ea', '#456b55'],
    ['light', 'midnight', '#456b55', '#456b55'], // Refined Archive
    ['dark', 'nord', '#88c0d0', '#88c0d0'], // preserve the existing non-Midnight roles
];
let browser, dashboard;

before(async () => {
    assert(/^\/.*\/visual-parity\/final-contrast-18260\.[^/]+\/demo\.sqlite$/.test(db), 'Use the disposable 18260 database');
    const read = async path => {
        const response = await fetch(origin + path);
        assert(response.ok, path);
        return response.json();
    };
    assert.equal((await read('/health')).db_file, db, 'Wrong scratch daemon');
    dashboard = (await read('/api/dashboards')).find(row => row.name === 'Overview');
    assert(dashboard, 'Missing seeded Overview');
    browser = await chromium.launch({ executablePath: process.env.CHROME });
});
after(async () => { await browser?.close(); });

async function paint(control) {
    return control.evaluate(element => {
        const style = getComputedStyle(element);
        const hex = rgb => '#' + rgb.match(/\d+/g).slice(0, 3).map(n => Number(n).toString(16).padStart(2, '0')).join('');
        return {
            fill: hex(style.backgroundColor), ink: hex(style.color), filter: style.filter,
            opacity: style.opacity, focus: element === document.activeElement && element.matches(':focus-visible'),
            outline: style.outlineStyle, outlineWidth: style.outlineWidth,
        };
    });
}

function contrast({ fill, ink, filter }) {
    const brightness = Number(/^brightness\(([^)]+)\)$/.exec(filter)?.[1] ?? 1);
    const luminance = color => color.slice(1).match(/../g).reduce((sum, component, i) => {
        const v = Math.min(1, parseInt(component, 16) / 255 * brightness);
        return sum + [0.2126, 0.7152, 0.0722][i] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    }, 0);
    return (luminance(ink) + 0.05) / (luminance(fill) + 0.05);
}

for (const [appearance, theme, violetRole, habitRole] of cases) for (const width of [1440, 390]) {
    test(`${appearance}/${theme} control roles at ${width}px`, async () => {
        const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 1000 },
            isMobile: width === 390, hasTouch: width === 390, timezoneId: 'UTC' });
        try {
            await context.addInitScript(settings => localStorage.setItem('timetrace_user_settings', JSON.stringify(settings)),
                { appearance, theme, lightTheme: 'refined', firstDayOfWeek: 1, idleDetectionEnabled: false });
            await context.route('**/*', route => new URL(route.request().url()).origin === origin
                && route.request().method() === 'GET' ? route.continue() : route.abort());
            const page = await context.newPage();
            page.setDefaultTimeout(8000);
            const midnight = appearance === 'dark' && theme === 'midnight';
            const measured = {}, expected = {}, readings = {};
            async function measure(label, control, fill, { inactive = false, verifyContrast = midnight } = {}) {
                await control.waitFor();
                await page.mouse.move(0, 0);
                const base = await paint(control);
                measured[label] = [base.fill, base.ink];
                expected[label] = [fill, '#ffffff'];
                if (verifyContrast) {
                    const values = readings[label] = { rest: contrast(base).toFixed(2) };
                    if (!inactive) {
                        await page.keyboard.press('Tab'); // keyboard modality even after opening a dialog with a pointer
                        await control.focus();
                        const focused = await paint(control);
                        assert(focused.focus && focused.outline === 'solid' && focused.outlineWidth === '2px', label);
                        values.focus = contrast(focused).toFixed(2);
                        if (width === 1440) {
                            await control.hover();
                            values.hover = contrast(await paint(control)).toFixed(2);
                        }
                    }
                }
                return base;
            }

            await page.goto(`${origin}/stats-preview?dashboard=${dashboard.id}`);
            assert.equal(await page.evaluate(() => innerWidth), width);
            await button(page, 'Add widget').waitFor();
            await measure('Statistics Refresh', button(page, 'Refresh'), violetRole);
            await button(page, 'Add widget').click();
            const dialog = page.getByRole('dialog');
            await measure('Statistics widget submit', button(dialog, 'Add widget'), violetRole);
            await page.keyboard.press('Escape');
            await button(page, 'New dashboard').click();
            const create = button(dialog, 'Create dashboard');
            const disabled = await measure('Statistics disabled dashboard submit', create, violetRole, { inactive: true });
            assert(await create.isDisabled());
            assert.equal(disabled.opacity, '0.55');

            await page.goto(`${origin}/habits-preview`);
            const saves = page.locator('.habit-preview-card').getByRole('button', { name: 'Save', exact: true });
            await saves.nth(1).waitFor();
            assert.equal(await saves.count(), 2, 'Seed exactly one checkbox habit and one numeric habit');
            for (let i = 0; i < 2; i++) {
                const save = saves.nth(i);
                await measure(`Habit Save ${i + 1}`, save, habitRole);
                // Exercise the existing pending paint without attempting a fixture write.
                await save.evaluate(element => element.setAttribute('aria-disabled', 'true'));
                assert.equal((await paint(save)).opacity, '0.65');
            }
            await measure('New Habit (unchanged)', button(page, 'New Habit'), '#066145', { verifyContrast: false });

            await page.goto(`${origin}/revision-preview?date=${day}&tab=day`);
            await measure('Revision selected Day workspace', page.getByRole('link', { name: 'Day workspace', current: 'page' }), violetRole);
            await measure('Save day review (unchanged)', button(page, 'Save day review'), '#7c3aed', { verifyContrast: false });

            console.log(JSON.stringify({ appearance, theme, width, measured, readings }));
            assert.deepEqual(measured, expected);
            for (const [name, states] of Object.entries(readings)) {
                for (const [state, ratio] of Object.entries(states)) assert(Number(ratio) >= 4.5, `${name} ${state}: ${ratio}:1`);
            }
        } finally { await context.close(); }
    });
}
