'use strict';
// Browser tests. Run with `npm run test:ui` (needs `npx playwright install chromium`
// once, or BLSR_BROWSER_PATH pointing at a Chromium/Chrome binary).
const assert = require('assert');
const { test, run, selectInInput, clickInInput } = require('./harness');

const wait = (page, ms) => page.waitForTimeout(ms);

// ---------- Loading, demos, security ----------
test('loads with three demo workspaces and no external requests', async (page, url) => {
  const names = await page.locator('#workspace-list li .ws-list-name').allTextContents();
  assert.deepStrictEqual(names, ['Demo 1 – Basics', 'Demo 2 – Wildcards (JSON)', 'Demo 3 – Log file']);
  assert.ok(await page.isVisible('#demo-note'));
  assert.strictEqual(await page.textContent('#btn-delete-workspace'), 'Hide demo');
  assert.ok((await page.inputValue('#io-out')).startsWith('Hi PERSON_1_FIRSTNAME,'));
  const external = page.requests.filter((u) => !u.startsWith(url));
  assert.deepStrictEqual(external, []);
  assert.ok(await page.evaluate(() => document.querySelectorAll('.btn-icon .icon use').length > 0), 'icons rendered');
  const colors = await page.evaluate(() => ['#btn-privacy', '.legal-links a:nth-child(1)', '.legal-links a:nth-child(2)'].map((s) => getComputedStyle(document.querySelector(s)).color + '/' + getComputedStyle(document.querySelector(s)).textDecorationLine));
  assert.deepStrictEqual(colors, ['rgb(147, 197, 253)/underline', 'rgb(147, 197, 253)/underline', 'rgb(147, 197, 253)/underline'], 'all footer links share one style');
  const legal = await page.locator('.sidebar-footer .legal-links a').evaluateAll((as) => as.map((a) => a.textContent + '=' + a.href + '|' + a.target + '|' + a.rel));
  assert.deepStrictEqual(legal, [
    'Source Code=https://github.com/OlivierBerlinAI/BrowserLocalSearchReplacer|_blank|noopener',
    'Imprint=https://olivier.berlin/imprint/|_blank|noopener',
    'Privacy Policy=https://olivier.berlin/privacy-policy/|_blank|noopener',
  ]);
});

test('security headers and CSP block every outgoing channel', async (page, url) => {
  const res = await page.request.get(url);
  const csp = res.headers()['content-security-policy'];
  assert.ok(csp.includes("connect-src 'none'") && csp.includes("form-action 'none'"), csp);
  assert.strictEqual(res.headers()['x-content-type-options'], 'nosniff');
  const notFound = await page.request.get(url + 'does-not-exist');
  assert.strictEqual(notFound.status(), 404);
  assert.ok(notFound.headers()['content-security-policy']);
  // Typing must not trigger any request.
  const before = page.requests.length;
  await page.fill('#io-in', 'password: "secret" id: "1234454"');
  await wait(page, 1800);
  assert.strictEqual(page.requests.length, before);
  // Attempts to send data are refused by the browser and reported as violations.
  const violations = await page.evaluate(async () => {
    const v = [];
    document.addEventListener('securitypolicyviolation', (e) => v.push(e.violatedDirective));
    try { await fetch(location.origin + '/app.js'); } catch {}
    try { await fetch('https://example.com/'); } catch {}
    try { const x = new XMLHttpRequest(); x.open('POST', location.origin + '/'); x.send('d'); } catch {}
    try { navigator.sendBeacon(location.origin + '/', 'x'); } catch {}
    const s = document.createElement('script'); s.textContent = 'window.__inline = 1'; document.body.appendChild(s);
    await new Promise((r) => setTimeout(r, 300));
    return { v, inline: !!window.__inline };
  });
  assert.ok(violations.v.filter((d) => d === 'connect-src').length >= 4, JSON.stringify(violations));
  assert.strictEqual(violations.inline, false);
  page.errors.length = 0; // the CSP reports are the expected console errors here
});

test('hiding and restoring demo workspaces', async (page) => {
  const confirms = [];
  page.on('dialog', (d) => confirms.push(d.message())); // harness listener accepts
  await page.click('#btn-delete-workspace');
  await wait(page, 200);
  assert.ok(confirms[0].includes('can be restored'), 'first hide shows the restore hint');
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('blsr.demoRestoreHintShown.v1')), '1');
  let names = await page.locator('#workspace-list li .ws-list-name').allTextContents();
  assert.deepStrictEqual(names, ['Demo 2 – Wildcards (JSON)', 'Demo 3 – Log file']);
  assert.ok(await page.isVisible('#btn-restore-demos'));
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('blsr.state.v1')).workspaces.map((w) => w.id + ':' + !!w.hidden));
  assert.deepStrictEqual(stored, ['demo-1-basics:true', 'demo-2-wildcards:false', 'demo-3-logfile:false']);
  await page.reload();
  await wait(page, 200);
  names = await page.locator('#workspace-list li .ws-list-name').allTextContents();
  assert.strictEqual(names.length, 2, 'hidden state survives reload');
  assert.deepStrictEqual(await page.evaluate(() => visibleWorkspaces().map((w) => w.id)), ['demo-2-wildcards', 'demo-3-logfile'], 'export excludes hidden');
  await page.click('#btn-add-workspace');
  assert.strictEqual(await page.inputValue('#ws-name'), 'Workspace 1', 'numbering ignores demos');
  await page.click('#btn-restore-demos');
  await wait(page, 200);
  names = await page.locator('#workspace-list li .ws-list-name').allTextContents();
  assert.strictEqual(names.length, 4);
  assert.ok(await page.isHidden('#btn-restore-demos'));
  // Restoring keeps the flag, so a second hide asks without the restore hint.
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('blsr.demoRestoreHintShown.v1')), '1', 'flag survives restore');
  await page.click('#workspace-list li:nth-child(1)'); // Demo 1
  await wait(page, 100);
  confirms.length = 0;
  await page.click('#btn-delete-workspace');
  await wait(page, 200);
  assert.strictEqual(confirms.length, 1);
  assert.ok(!confirms[0].includes('can be restored'), 'second hide omits the restore hint');
});

test('reset all brings the demo workspaces back', async (page) => {
  await page.click('#btn-delete-workspace'); // hide demo 1
  await page.click('#btn-add-workspace');
  await wait(page, 200);
  await page.click('#btn-reset'); // confirm dialog is auto-accepted
  await wait(page, 200);
  const names = await page.locator('#workspace-list li .ws-list-name').allTextContents();
  assert.deepStrictEqual(names, ['Demo 1 – Basics', 'Demo 2 – Wildcards (JSON)', 'Demo 3 – Log file']);
  assert.strictEqual(await page.inputValue('#ws-name'), 'Demo 1 – Basics');
  assert.ok((await page.inputValue('#io-out')).startsWith('Hi PERSON_1_FIRSTNAME,'), 'demo text and result are shown again');
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('blsr.demoRestoreHintShown.v1')), null, 'reset all also clears the hint flag');
  await page.reload();
  await wait(page, 200);
  assert.strictEqual((await page.locator('#workspace-list li').count()), 3);
});

test('existing state without demos gets them appended, active workspace kept', async (page) => {
  await wait(page, 500); // let the demo's delayed text persistence finish before replacing the state
  await page.evaluate(() => localStorage.setItem('blsr.state.v1', JSON.stringify({ version: 1, workspaces: [{ id: 'mine', name: 'Mine', rules: [] }], activeWorkspaceId: 'mine' })));
  await page.reload();
  await wait(page, 200);
  const names = await page.locator('#workspace-list li .ws-list-name').allTextContents();
  assert.deepStrictEqual(names, ['Mine', 'Demo 1 – Basics', 'Demo 2 – Wildcards (JSON)', 'Demo 3 – Log file']);
  assert.strictEqual(await page.inputValue('#ws-name'), 'Mine');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('blsr.state.v1')));
  assert.strictEqual(stored.version, 3, 'old state is re-saved with the current schema version');
  // Data from a newer version loads with a warning toast.
  await page.evaluate(() => localStorage.setItem('blsr.state.v1', JSON.stringify({ version: 99, workspaces: [{ id: 'n', name: 'Newer', rules: [] }] })));
  await page.reload();
  await wait(page, 200);
  assert.ok((await page.textContent('#toast')).includes('newer version'));
  assert.strictEqual(await page.inputValue('#ws-name'), 'Newer');
});

// ---------- Rules: table and compact views ----------
test('wildcard rules in the table: mirroring, hits, mappings, round trip, new seed', async (page) => {
  await page.click('#btn-add-workspace');
  await page.click('#view-table');
  await page.click('#btn-add-rule');
  const rows = page.locator('#rules-body tr');
  await rows.nth(0).locator('.pt').check();
  await rows.nth(0).locator('.kw').fill('"price": %d');
  assert.strictEqual(await rows.nth(0).locator('.rp').inputValue(), '"price": %d', 'replacement mirrors keyword');
  await page.click('#btn-add-rule');
  await rows.nth(1).locator('.kw').fill('BB%i');
  await rows.nth(1).locator('.pt').check();
  await rows.nth(1).locator('.sc').check();
  await page.click('#btn-add-rule');
  await rows.nth(2).locator('.kw').fill('Olivier');
  await rows.nth(2).locator('.rp').fill('PERSON_1');

  const input = 'Olivier bought {"price": 21.0} and {"price": 21.0}, id BB12345678, other BB00099';
  await page.fill('#io-in', input);
  await wait(page, 200);
  const out = await page.inputValue('#io-out');
  assert.ok(/^PERSON_1 bought \{"price": (\d\d\.\d)\} and \{"price": \1\}, id BB\d{8}, other BB\d{5}$/.test(out), out);
  assert.strictEqual(await page.textContent('#io-count'), '5 replacements');
  assert.deepStrictEqual(await rows.evaluateAll((trs) => trs.map((t) => t.querySelector('.hits').textContent)), ['2', '2', '1']);
  assert.strictEqual(await page.textContent('#mappings-count'), '(0)', 'mappings are written only once the text settled');
  await wait(page, 1800);
  assert.strictEqual(await page.textContent('#mappings-count'), '(3)');

  // Deterministic, and de-anonymize restores the original via mappings.
  await page.fill('#io-in', '');
  await page.fill('#io-in', input);
  await wait(page, 200);
  assert.strictEqual(await page.inputValue('#io-out'), out);
  await page.click('#mode-deanon');
  await page.fill('#io-in', out);
  await wait(page, 200);
  assert.strictEqual(await page.inputValue('#io-out'), input);

  // New seed changes future values; old text still restores.
  const seed = await page.inputValue('#ws-seed');
  await page.click('#mode-anon');
  await page.click('#btn-new-seed');
  await wait(page, 200);
  assert.notStrictEqual(await page.inputValue('#ws-seed'), seed);
  assert.notStrictEqual(await page.inputValue('#io-out'), out);
  await page.click('#mode-deanon');
  await page.fill('#io-in', out);
  await wait(page, 200);
  assert.strictEqual(await page.inputValue('#io-out'), input);

  // State survives a reload; the run with the new seed added three more mappings.
  await page.reload();
  await wait(page, 200);
  assert.strictEqual(await page.textContent('#mappings-count'), '(6)');
  const rule0 = await page.evaluate(() => activeWorkspace().rules[0]);
  assert.strictEqual(rule0.pattern, true);
});

test('example -> template rule and non-fitting example warning', async (page) => {
  await page.click('#btn-add-workspace');
  await page.click('#view-table');
  const text = '{\n  password: "MySecretPassword",\n  anImportantId: "1234454"\n}';
  await page.fill('#io-in', text);
  await page.click('#btn-add-rule');
  const row = page.locator('#rules-body tr').first();
  await row.locator('.kw').fill('anImportantId: "1234454"');
  await row.locator('.rp').fill('anImportantId: "%i"');
  await row.locator('.pt').check();
  await wait(page, 200);
  assert.ok(/anImportantId: "\d{7}"/.test(await page.inputValue('#io-out')));
  assert.ok((await row.getAttribute('class')).includes('derived'));
  assert.ok((await row.locator('.kw').getAttribute('title')).includes('anImportantId: "%i"'));
  await page.click('#btn-add-rule');
  const row2 = page.locator('#rules-body tr').nth(1);
  await row2.locator('.kw').fill('password: "MySecretPassword"');
  await row2.locator('.rp').fill('password: "%i"');
  await row2.locator('.pt').check();
  await wait(page, 100);
  assert.ok((await row2.getAttribute('class')).includes('warn'));
});

test('compact view: entry row, pills show only active options, toggling off', async (page) => {
  await page.click('#btn-add-workspace');
  await page.click('#view-compact');
  const add = async (kw, rp, opts) => {
    await page.fill('#ce-kw', kw);
    await page.fill('#ce-rp', rp);
    for (const id of ['ce-ci', 'ce-ww', 'ce-pt', 'ce-sc']) await page.setChecked('#' + id, !!opts[id]);
    await page.press('#ce-kw', 'Enter');
  };
  await add('BB%i', '', { 'ce-pt': true, 'ce-sc': true });
  await add('Olivier', 'PERSON_1', {});
  await add('acme', 'COMPANY', { 'ce-ci': true, 'ce-ww': true });
  assert.strictEqual(await page.evaluate(() => activeWorkspace().rules[0].replacement), 'BB%i', 'empty replacement pre-filled for wildcard rules');
  const icons = await page.locator('#rules-pills .pill').evaluateAll((ps) => ps.map((p) => Array.from(p.querySelectorAll('use')).map((u) => u.getAttribute('href')).join(' ')));
  assert.deepStrictEqual(icons, [
    '#mdi-regex #mdi-seed #mdi-close',
    '#mdi-close',
    '#mdi-format-letter-case #mdi-format-letter-matches #mdi-close',
  ]);
  await page.locator('#rules-pills .pill').nth(2).locator('.ci').click();
  await wait(page, 100);
  assert.strictEqual(await page.evaluate(() => activeWorkspace().rules[2].caseInsensitive), false);
  // Editing via the pill text loads the entry row.
  await page.locator('#rules-pills .pill').nth(1).locator('.pill-main').click();
  assert.strictEqual(await page.inputValue('#ce-kw'), 'Olivier');
  assert.strictEqual(await page.textContent('#ce-add'), 'Save');
  await page.keyboard.press('Escape');
  assert.strictEqual(await page.textContent('#ce-add'), 'Add');
});

test('collapsed sections hide their actions and rotate the chevron', async (page) => {
  await page.click('#workspace-list li:nth-child(2)');
  await wait(page, 1800);
  await page.click('#btn-toggle-rules');
  await page.click('#btn-toggle-mappings');
  await wait(page, 100);
  for (const sel of ['#view-table', '#btn-add-rule', '#btn-help', '#ws-seed', '#btn-new-seed', '#btn-clear-mappings']) {
    assert.ok(await page.isHidden(sel), sel + ' hidden');
  }
  const rot = await page.evaluate(() => [getComputedStyle(document.querySelector('#btn-toggle-rules .chevron')).transform, getComputedStyle(document.querySelector('#btn-toggle-mappings .chevron')).transform]);
  assert.ok(rot[0] !== 'none' && rot[0] === rot[1]);
  await page.reload();
  await wait(page, 200);
  assert.ok(await page.isHidden('#btn-add-rule'), 'collapsed state persisted');
  // View state is per workspace: another workspace keeps its own.
  await page.click('#workspace-list li:nth-child(3)');
  await wait(page, 100);
  assert.ok(await page.isVisible('#btn-add-rule'), 'other workspace not collapsed');
  await page.click('#view-compact');
  await page.click('#workspace-list li:nth-child(2)');
  await wait(page, 100);
  assert.ok(await page.isHidden('#btn-add-rule') && await page.isHidden('#compact-entry'), 'first workspace still collapsed, table view');
  await page.click('#workspace-list li:nth-child(3)');
  await wait(page, 100);
  assert.ok(await page.isVisible('#compact-entry'), 'third workspace remembers compact view');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('blsr.state.v1')));
  assert.strictEqual(stored.workspaces[1].rulesCollapsed, true);
  assert.strictEqual(stored.workspaces[2].rulesView, 'compact');
  assert.ok(!('rulesView' in stored), 'no global view state any more');
});

// ---------- Selection popup ----------
test('selection popup keeps dotted names literal, so each gets its own rule', async (page) => {
  await page.click('#btn-add-workspace');
  await page.fill('#io-in', 'Ask open.ai or anth.ropic, not some.thing else.');
  for (const [needle, repl] of [['open.ai', 'ANON_1'], ['anth.ropic', 'ANON_2']]) {
    await selectInInput(page, needle);
    assert.strictEqual(await page.inputValue('#sel-popup-kw'), needle);
    assert.strictEqual(await page.inputValue('#sel-popup-rp'), repl, needle);
    assert.ok(await page.isHidden('#sel-popup-pt'), 'no wildcard suggestion for ' + needle);
    assert.strictEqual(await page.textContent('#sel-popup-add'), 'Anonymize');
    await page.click('#sel-popup-add');
    await wait(page, 150);
  }
  const rules = await page.evaluate(() => activeWorkspace().rules.map((r) => (r.pattern ? '%' : '') + r.keyword + '->' + r.replacement));
  assert.deepStrictEqual(rules, ['open.ai->ANON_1', 'anth.ropic->ANON_2']);
  assert.strictEqual(await page.inputValue('#io-out'), 'Ask ANON_1 or ANON_2, not some.thing else.');
});

test('selection popup: a fixed replacement typed over the wildcard suggestion makes a plain keyword', async (page) => {
  await page.click('#btn-add-workspace');
  await page.fill('#io-in', 'hosts 192.168.178.42 and 10.0.0.7, mail a@open.ai and b@anth.ropic');
  const cases = [['192.168.178.42', 'HOST_A'], ['10.0.0.7', 'HOST_B'], ['a@open.ai', 'MAIL_A'], ['b@anth.ropic', 'MAIL_B']];
  for (const [needle, repl] of cases) {
    await selectInInput(page, needle);
    assert.strictEqual(await page.textContent('#sel-popup-add'), 'Anonymize', needle);
    assert.ok((await page.inputValue('#sel-popup-rp')).includes('%'), 'wildcard suggested for ' + needle);
    await page.fill('#sel-popup-rp', repl); // overwrite the suggestion, wildcard button left on
    await page.press('#sel-popup-rp', 'Enter');
    await wait(page, 150);
  }
  const rules = await page.evaluate(() => activeWorkspace().rules.map((r) => (r.pattern ? '%' : '') + r.keyword + '->' + r.replacement));
  assert.deepStrictEqual(rules, cases.map(([k, v]) => k + '->' + v));
  assert.strictEqual(await page.inputValue('#io-out'), 'hosts HOST_A and HOST_B, mail MAIL_A and MAIL_B');
});

// ---------- The same rule in several variations ----------
const ruleList = (page) => page.evaluate(() => activeWorkspace().rules.map((r) => (r.pattern ? '%' : '') + r.keyword + '->' + r.replacement));

async function assertRoundTrip(page, input, out) {
  await page.click('#mode-deanon');
  await page.fill('#io-in', out);
  await wait(page, 200);
  assert.strictEqual(await page.inputValue('#io-out'), input, 'de-anonymize restores the original');
  await page.click('#mode-anon');
}

test('variations: one wildcard shape covers further values, another prefix gets its own rule', async (page) => {
  await page.click('#btn-add-workspace');
  const input = 'sku BB12345678, sku CC12345678, sku BB00001111, ip 192.168.178.42, ip 10.0.0.7';
  await page.fill('#io-in', input);

  await selectInInput(page, 'BB12345678');
  assert.strictEqual(await page.inputValue('#sel-popup-rp'), 'BB%i');
  await page.click('#sel-popup-add');
  await wait(page, 150);

  // Same digits, other prefix: not covered by BB%i, so it is a new rule.
  await selectInInput(page, 'CC12345678');
  assert.strictEqual(await page.textContent('#sel-popup-add'), 'Anonymize');
  assert.strictEqual(await page.inputValue('#sel-popup-rp'), 'CC%i');
  await page.click('#sel-popup-add');
  await wait(page, 150);

  // Another value of the BB shape is already matched: the popup edits the existing rule.
  await selectInInput(page, 'BB00001111');
  assert.strictEqual(await page.textContent('#sel-popup-add'), 'Save');
  assert.strictEqual(await page.inputValue('#sel-popup-kw'), 'BB12345678');
  assert.strictEqual(await page.inputValue('#sel-popup-rp'), 'BB%i');
  await page.keyboard.press('Escape');

  await selectInInput(page, '192.168.178.42');
  assert.strictEqual(await page.inputValue('#sel-popup-rp'), '%i.%i.%i.%i');
  await page.click('#sel-popup-add');
  await wait(page, 150);
  await selectInInput(page, '10.0.0.7');
  assert.strictEqual(await page.textContent('#sel-popup-add'), 'Save', 'second IP belongs to the first IP rule');
  assert.strictEqual(await page.inputValue('#sel-popup-kw'), '192.168.178.42');
  await page.keyboard.press('Escape');

  assert.deepStrictEqual(await ruleList(page), ['%BB12345678->BB%i', '%CC12345678->CC%i', '%192.168.178.42->%i.%i.%i.%i']);
  const out = await page.inputValue('#io-out');
  const m = /^sku BB(\d{8}), sku CC(\d{8}), sku BB(\d{8}), ip (\d{3}\.\d{3}\.\d{3}\.\d{2}), ip (\d{2}\.\d\.\d\.\d)$/.exec(out);
  assert.ok(m, out);
  assert.strictEqual(m[1], m[2], 'same digits get the same random digits under both prefixes');
  assert.ok(m[1] !== '12345678' && m[3] !== '00001111' && m[3] !== m[1] && m[4] !== '192.168.178.42' && m[5] !== '10.0.0.7', out);
  assert.strictEqual(await page.textContent('#io-count'), '5 replacements');
  await assertRoundTrip(page, input, out);
});

test('variations: the same keyword or the same wildcard shape cannot be added twice', async (page) => {
  await page.click('#btn-add-workspace');
  await page.fill('#io-in', 'Anna and Bob, order 4711, sku BB12345678');
  await selectInInput(page, 'Anna');
  await page.click('#sel-popup-add');
  await wait(page, 150);
  await selectInInput(page, 'BB12345678');
  await page.click('#sel-popup-add');
  await wait(page, 150);
  const before = ['Anna->ANON_1', '%BB12345678->BB%i'];
  assert.deepStrictEqual(await ruleList(page), before);

  // [selection, keyword typed into the popup, replacement, expected toast]
  const rejected = [
    ['Bob', 'Anna', 'ANON_9', '"Anna" is already a keyword.'],
    ['4711', 'BB%i', 'XX%i', 'A wildcard rule for this shape already exists.'], // same template, other replacement
    ['4711', 'BB99', 'BB%i', 'A wildcard rule for this shape already exists.'], // example -> template of the same shape
    ['4711', 'BB12345678', 'BB%i', 'A wildcard rule for this shape already exists.'], // identical rule
  ];
  for (const [needle, kw, rp, msg] of rejected) {
    await selectInInput(page, needle);
    assert.strictEqual(await page.textContent('#sel-popup-add'), 'Anonymize', needle);
    await page.fill('#sel-popup-kw', kw);
    await page.fill('#sel-popup-rp', rp);
    await page.press('#sel-popup-rp', 'Enter');
    assert.strictEqual(await page.textContent('#toast'), msg, kw + ' -> ' + rp);
    assert.ok(await page.isHidden('#sel-popup'));
    assert.deepStrictEqual(await ruleList(page), before, kw + ' -> ' + rp);
  }

  // Variations that are not duplicates: another prefix, another shape, and a fixed
  // replacement for a value of an existing shape (a plain keyword, it wins over BB%i).
  const accepted = [['4711', 'XX%i', 'XX%i'], ['4711', '4711', '%i'], ['Bob', 'BB00000001', 'SKU_ONE']];
  for (const [needle, kw, rp] of accepted) {
    await selectInInput(page, needle);
    await page.fill('#sel-popup-kw', kw);
    await page.fill('#sel-popup-rp', rp);
    await page.press('#sel-popup-rp', 'Enter');
    await wait(page, 150);
  }
  assert.deepStrictEqual(await ruleList(page), before.concat(['%XX%i->XX%i', '%4711->%i', 'BB00000001->SKU_ONE']));
  await page.fill('#io-in', 'BB00000001 BB00000002 XX5 77');
  await wait(page, 200);
  assert.ok(/^SKU_ONE BB\d{8} XX\d \d\d$/.test(await page.inputValue('#io-out')), await page.inputValue('#io-out'));
});

test('variations: one value as plain keyword, its siblings through a wildcard rule', async (page) => {
  await page.click('#btn-add-workspace');
  const input = 'order 4711, order 4712, order 4711, order 99';
  await page.fill('#io-in', input);

  await selectInInput(page, '4711');
  assert.strictEqual(await page.inputValue('#sel-popup-rp'), '%i');
  await page.click('#sel-popup-pt'); // plain keyword instead of the suggested wildcard
  assert.strictEqual(await page.inputValue('#sel-popup-rp'), 'ANON_1');
  await page.click('#sel-popup-add');
  await wait(page, 150);

  // 4712 is not matched by the plain keyword, so the wildcard is still on offer.
  await selectInInput(page, '4712');
  assert.strictEqual(await page.textContent('#sel-popup-add'), 'Anonymize');
  assert.strictEqual(await page.inputValue('#sel-popup-rp'), '%i');
  await page.click('#sel-popup-add');
  await wait(page, 150);

  assert.deepStrictEqual(await ruleList(page), ['4711->ANON_1', '%4712->%i']);
  const out = await page.inputValue('#io-out');
  const m = /^order ANON_1, order (\d{4}), order ANON_1, order (\d\d)$/.exec(out);
  assert.ok(m && m[1] !== '4712' && m[2] !== '99', out);
  assert.strictEqual(await page.textContent('#io-count'), '4 replacements');

  // Each match leads back to the rule that made it.
  await clickInInput(page, '4711');
  assert.strictEqual(await page.inputValue('#sel-popup-kw'), '4711');
  assert.strictEqual(await page.inputValue('#sel-popup-rp'), 'ANON_1');
  assert.ok(!(await page.evaluate(() => document.getElementById('sel-popup-pt').classList.contains('on'))));
  await page.keyboard.press('Escape');
  for (const needle of ['4712', '99']) {
    await clickInInput(page, needle);
    assert.strictEqual(await page.inputValue('#sel-popup-kw'), '4712', needle);
    assert.strictEqual(await page.inputValue('#sel-popup-rp'), '%i', needle);
    assert.ok(await page.evaluate(() => document.getElementById('sel-popup-pt').classList.contains('on')), needle);
    await page.keyboard.press('Escape');
  }
  await assertRoundTrip(page, input, out);

  // Removing the plain keyword hands 4711 over to the wildcard rule.
  await clickInInput(page, '4711');
  await page.click('#sel-popup-del');
  await wait(page, 200);
  assert.deepStrictEqual(await ruleList(page), ['%4712->%i']);
  assert.ok(/^order (\d{4}), order \d{4}, order \1, order \d\d$/.test(await page.inputValue('#io-out')), await page.inputValue('#io-out'));
});

test('variations: the compact entry row rejects duplicates, when adding and when editing', async (page) => {
  await page.click('#btn-add-workspace');
  await page.click('#view-compact');
  const submit = async (kw, rp, opts = {}) => {
    await page.fill('#ce-kw', kw);
    await page.fill('#ce-rp', rp);
    for (const id of ['ce-ci', 'ce-ww', 'ce-pt', 'ce-sc']) await page.setChecked('#' + id, !!opts[id]);
    await page.press('#ce-kw', 'Enter');
  };
  const pt = { 'ce-pt': true };
  await submit('Anna', 'PERSON_1');
  await submit('acme', 'COMPANY', { 'ce-ci': true });
  await submit('BB%i', '', pt);
  await submit('4711', '%i', pt); // example -> template, shape %i
  const before = ['Anna->PERSON_1', 'acme->COMPANY', '%BB%i->BB%i', '%4711->%i'];
  assert.deepStrictEqual(await ruleList(page), before);

  const KW = (k) => '"' + k + '" is already a keyword.';
  const SHAPE = 'A wildcard rule for this shape already exists.';
  const rejected = [
    ['Anna', 'PERSON_2', {}, KW('Anna')],
    ['Anna', 'PERSON_2', pt, KW('Anna')], // wildcards on but none used: still the plain keyword
    ['ACME', 'OTHER', { 'ce-ci': true }, KW('ACME')], // same keyword once case is ignored
    ['BB%i', 'XX%i', pt, SHAPE],
    ['BB99', 'BB%i', pt, SHAPE],
    ['%i', '%i', pt, SHAPE],
    ['12', '%i', pt, SHAPE],
  ];
  for (const [kw, rp, opts, msg] of rejected) {
    await submit(kw, rp, opts);
    assert.strictEqual(await page.textContent('#toast'), msg, kw + ' -> ' + rp);
    assert.strictEqual(await page.inputValue('#ce-kw'), kw, 'entry stays for correction');
    assert.strictEqual(await page.inputValue('#ce-rp'), rp);
    assert.deepStrictEqual(await ruleList(page), before, kw + ' -> ' + rp);
  }

  // Real variations are still accepted: other options, other spelling, plain text beside a wildcard.
  await submit('Anna', 'PERSON_WORD', { 'ce-ww': true });
  await submit('ACME', 'COMPANY_UPPER');
  await submit('BB%i', 'LITERAL'); // wildcards off: the text "BB%i" itself
  await submit('4711', 'ORDER_1'); // plain keyword for one value of the %i shape
  await submit('CC%i', '', pt);
  const all = before.concat(['Anna->PERSON_WORD', 'ACME->COMPANY_UPPER', 'BB%i->LITERAL', '4711->ORDER_1', '%CC%i->CC%i']);
  assert.deepStrictEqual(await ruleList(page), all);
  assert.strictEqual(await page.inputValue('#ce-kw'), '', 'entry cleared after a successful add');

  // Editing: saving a rule unchanged is fine, turning it into another rule is not.
  const lastPill = () => page.locator('#rules-pills .pill').last().locator('.pill-main');
  await lastPill().click();
  assert.strictEqual(await page.textContent('#ce-add'), 'Save');
  await page.press('#ce-kw', 'Enter');
  assert.strictEqual(await page.textContent('#ce-add'), 'Add', 'unchanged rule saved');
  assert.deepStrictEqual(await ruleList(page), all);
  await lastPill().click();
  await page.fill('#ce-kw', 'BB%i');
  await page.fill('#ce-rp', 'BB%i');
  await page.press('#ce-kw', 'Enter');
  assert.strictEqual(await page.textContent('#toast'), SHAPE);
  assert.strictEqual(await page.textContent('#ce-add'), 'Save', 'still editing');
  assert.deepStrictEqual(await ruleList(page), all);
  await page.fill('#ce-kw', 'DD%i');
  await page.fill('#ce-rp', 'DD%i');
  await page.press('#ce-kw', 'Enter');
  assert.deepStrictEqual(await ruleList(page), all.slice(0, -1).concat(['%DD%i->DD%i']));
});

test('variations: the table marks duplicate rows while they are edited in place', async (page) => {
  await page.click('#btn-add-workspace');
  await page.click('#view-table');
  const rows = page.locator('#rules-body tr');
  const dupRows = () => rows.evaluateAll((trs) => trs.map((t) => (t.classList.contains('dup') ? 'D' : '-')).join(''));
  const SHAPE = 'A wildcard rule for this shape already exists. Only the first one is used.';
  for (let i = 0; i < 4; i++) await page.click('#btn-add-rule');
  assert.strictEqual(await dupRows(), '----', 'rows without a keyword are not duplicates of each other');

  await rows.nth(0).locator('.kw').fill('Anna');
  await rows.nth(0).locator('.rp').fill('PERSON_1');
  await rows.nth(1).locator('.kw').fill('Ann');
  assert.strictEqual(await dupRows(), '----');
  await rows.nth(1).locator('.kw').fill('Anna'); // typed on to the same keyword
  assert.strictEqual(await dupRows(), 'DD--', 'both rows of the pair are marked');
  assert.ok((await rows.nth(1).locator('.kw').getAttribute('title')).startsWith('Duplicate:'));
  await rows.nth(1).locator('.rp').fill('PERSON_2');
  await rows.nth(1).locator('.rp').blur();
  assert.strictEqual(await page.textContent('#toast'), '"Anna" is already a keyword. Only the first one is used.');

  // Only the first of the pair is used.
  await page.fill('#io-in', 'Anna 4711 BB12');
  await wait(page, 200);
  assert.strictEqual(await page.inputValue('#io-out'), 'PERSON_1 4711 BB12');
  assert.deepStrictEqual(await rows.evaluateAll((trs) => trs.map((t) => t.querySelector('.hits').textContent)), ['1', '0', '0', '0']);

  // Options make it a real variation; the same options make it a duplicate again.
  await rows.nth(1).locator('.ww').check();
  assert.strictEqual(await dupRows(), '----');
  await rows.nth(0).locator('.ww').check();
  assert.strictEqual(await dupRows(), 'DD--');
  assert.strictEqual(await page.textContent('#toast'), '"Anna" is already a keyword. Only the first one is used.');
  await rows.nth(0).locator('.ww').uncheck();
  await rows.nth(1).locator('.kw').fill('ANNA');
  assert.strictEqual(await dupRows(), '----');
  await rows.nth(0).locator('.ci').check();
  await rows.nth(1).locator('.ww').uncheck();
  await rows.nth(1).locator('.ci').check(); // "Anna" and "ANNA", both ignoring case
  assert.strictEqual(await dupRows(), 'DD--');
  await rows.nth(1).locator('.ci').uncheck();
  assert.strictEqual(await dupRows(), '----');

  // Wildcard shapes: template, example -> template, and a changed row frees its twin.
  await rows.nth(2).locator('.pt').check();
  await rows.nth(2).locator('.kw').fill('BB%i');
  await rows.nth(3).locator('.kw').fill('BB99');
  await rows.nth(3).locator('.rp').fill('BB%i');
  assert.strictEqual(await dupRows(), '----', 'wildcards still off: plain text "BB99"');
  await rows.nth(3).locator('.pt').check();
  assert.strictEqual(await dupRows(), '--DD');
  assert.strictEqual(await page.textContent('#toast'), SHAPE);
  await rows.nth(2).locator('.kw').fill('CC%i'); // editing the first row clears the mark on the other
  assert.strictEqual(await dupRows(), '----');
  await rows.nth(2).locator('.kw').fill('BB%i');
  assert.strictEqual(await dupRows(), '--DD');

  // The compact view shows the same marks; a reload keeps them; deleting one clears them.
  await page.click('#view-compact');
  assert.deepStrictEqual(await page.locator('#rules-pills .pill').evaluateAll((ps) => ps.map((p) => (p.classList.contains('dup') ? 'D' : '-')).join('')), '--DD');
  await page.click('#view-table');
  await page.reload();
  await wait(page, 200);
  assert.strictEqual(await dupRows(), '--DD');
  await rows.nth(3).locator('.del').click();
  assert.strictEqual(await dupRows(), '---');
});

test('variations: the rule a duplicate collides with lights up briefly', async (page) => {
  await page.click('#btn-add-workspace');
  // [keyword, flashing] per rule, read from the table rows or the pills.
  const flashing = (sel) => page.locator(sel).evaluateAll((els) => els.map((el) => (el.classList.contains('flash') ? 'F' : '-')).join(''));
  const animated = (sel) => page.locator(sel).evaluateAll((els) => els.map((el) => getComputedStyle(el).animationName));

  // Popup, table view visible.
  await page.click('#view-table');
  await page.fill('#io-in', 'Anna and Bob, order 4711, sku BB12345678');
  for (const needle of ['Anna', 'BB12345678']) {
    await selectInInput(page, needle);
    await page.click('#sel-popup-add');
    await wait(page, 150);
  }
  assert.strictEqual(await flashing('#rules-body tr'), '--', 'a new rule does not flash');
  await selectInInput(page, 'Bob');
  await page.fill('#sel-popup-kw', 'Anna');
  await page.press('#sel-popup-rp', 'Enter');
  assert.strictEqual(await flashing('#rules-body tr'), 'F-');
  assert.deepStrictEqual(await animated('#rules-body tr .kw'), ['rule-flash', 'none']);
  await selectInInput(page, '4711');
  await page.fill('#sel-popup-kw', 'BB7');
  await page.fill('#sel-popup-rp', 'BB%i');
  await page.press('#sel-popup-rp', 'Enter');
  assert.strictEqual(await flashing('#rules-body tr'), 'FF', 'the first one is still fading');
  await wait(page, 1700);
  assert.strictEqual(await flashing('#rules-body tr'), '--', 'the flash ends by itself');

  // Table: typing a duplicate lights up the other row, not the one being edited.
  await page.click('#btn-add-rule');
  const rows = page.locator('#rules-body tr');
  await rows.nth(2).locator('.kw').fill('Anna');
  assert.strictEqual(await flashing('#rules-body tr'), '---', 'not while typing');
  await rows.nth(2).locator('.rp').fill('X');
  await rows.nth(2).locator('.rp').press('Enter'); // Enter adds the next row and reports the duplicate
  assert.strictEqual(await flashing('#rules-body tr'), 'F---');
  await rows.nth(2).locator('.del').click();
  await rows.nth(2).locator('.del').click();
  await wait(page, 1700);

  // Compact view: entry row and popup light up the pill.
  await page.click('#view-compact');
  await page.fill('#ce-kw', 'BB%i');
  await page.fill('#ce-rp', 'XX%i');
  await page.setChecked('#ce-pt', true);
  await page.press('#ce-kw', 'Enter');
  assert.strictEqual(await flashing('#rules-pills .pill'), '-F');
  assert.deepStrictEqual(await animated('#rules-pills .pill'), ['none', 'rule-flash']);
  await selectInInput(page, 'Bob');
  await page.fill('#sel-popup-kw', 'Anna');
  await page.press('#sel-popup-rp', 'Enter');
  assert.strictEqual(await flashing('#rules-pills .pill'), 'FF');

  // A long list is scrolled (inside the list only) so the colliding rule is visible.
  await page.click('#view-table');
  await page.evaluate(() => {
    const ws = activeWorkspace();
    for (let i = 0; i < 40; i++) ws.rules.push(normalizeRule({ keyword: 'word' + i, replacement: 'W' + i }));
    ws.rules.push(normalizeRule({ keyword: 'Zed', replacement: 'LAST' }));
    renderRules(); applyRulesHeight();
  });
  const pageScroll = await page.evaluate(() => window.scrollY);
  await selectInInput(page, 'Bob');
  await page.fill('#sel-popup-kw', 'Zed');
  await page.press('#sel-popup-rp', 'Enter');
  const seen = await page.evaluate(() => {
    const box = document.getElementById('rules-scroll').getBoundingClientRect();
    const tr = document.querySelector('#rules-body tr.flash').getBoundingClientRect();
    return { visible: tr.top >= box.top && tr.bottom <= box.bottom + 1, scrolled: document.getElementById('rules-scroll').scrollTop > 0, pageY: window.scrollY };
  });
  assert.deepStrictEqual(seen, { visible: true, scrolled: true, pageY: pageScroll });
});

test('variations: two keywords with the same replacement ask for confirmation', async (page) => {
  await page.click('#btn-add-workspace');
  await page.click('#view-table');
  const input = 'Anna, Bob and Cleo, order 4711 and 4712';
  await page.fill('#io-in', input);
  const dialogOpen = () => page.evaluate(() => document.getElementById('same-rp-dialog').open);
  const dialogText = async () => (await page.textContent('#same-rp-what')) + ' | ' + (await page.textContent('#same-rp-why'));
  const popupAdd = async (needle, rp) => {
    await selectInInput(page, needle);
    await page.fill('#sel-popup-rp', rp);
    await page.press('#sel-popup-rp', 'Enter');
    await wait(page, 150);
  };
  await popupAdd('Anna', 'PERSON_1');
  assert.ok(!(await dialogOpen()), 'a first use of a replacement needs no warning');
  await wait(page, 600);
  assert.ok(await page.isHidden('#sel-popup'), 'the popup stays away after adding');

  // Popup: warning names both keywords and what comes back; the other rule lights up.
  await popupAdd('Bob', 'PERSON_1');
  assert.ok(await dialogOpen());
  assert.strictEqual(await dialogText(), 'Bob and Anna would both be replaced by PERSON_1. | Anonymizing works as usual. De-anonymizing, however, can no longer tell the two apart: every PERSON_1 is turned back into Anna, the keyword that comes first in the list.');
  assert.strictEqual(await page.textContent('#same-rp-confirm'), 'Add anyway');
  assert.ok(await page.evaluate(() => document.querySelector('#rules-body tr').classList.contains('flash')));
  assert.deepStrictEqual(await ruleList(page), ['Anna->PERSON_1'], 'nothing added yet');

  // "Change replacement" (also Enter, the default) goes back into the popup.
  await page.keyboard.press('Enter');
  assert.ok(!(await dialogOpen()));
  assert.ok(await page.isVisible('#sel-popup'));
  assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'sel-popup-rp');
  assert.deepStrictEqual(await ruleList(page), ['Anna->PERSON_1']);
  // Esc closes only the dialog, not the popup behind it.
  await page.press('#sel-popup-rp', 'Enter');
  assert.ok(await dialogOpen());
  await page.keyboard.press('Escape');
  assert.ok(!(await dialogOpen()) && await page.isVisible('#sel-popup'));
  assert.deepStrictEqual(await ruleList(page), ['Anna->PERSON_1']);
  // The same by mouse: the popup is still there, ready for another replacement.
  await page.click('#sel-popup-add');
  await page.click('#same-rp-cancel');
  await wait(page, 600);
  assert.ok(!(await dialogOpen()) && await page.isVisible('#sel-popup'), 'popup survives a click on "Change replacement"');
  assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'sel-popup-rp');
  assert.strictEqual(await page.inputValue('#sel-popup-kw'), 'Bob');
  assert.strictEqual(await page.textContent('#sel-popup-add'), 'Anonymize');
  // "Add anyway" adds it, and the popup is gone for good.
  await page.click('#sel-popup-add');
  await page.click('#same-rp-confirm');
  await wait(page, 600);
  assert.ok(!(await dialogOpen()) && await page.isHidden('#sel-popup'), 'popup closed after "Add anyway"');
  assert.deepStrictEqual(await ruleList(page), ['Anna->PERSON_1', 'Bob->PERSON_1']);
  const out = await page.inputValue('#io-out');
  assert.strictEqual(out, 'PERSON_1, PERSON_1 and Cleo, order 4711 and 4712');
  // ... and the way back is exactly as lossy as announced.
  await page.click('#mode-deanon');
  await page.fill('#io-in', out);
  await wait(page, 200);
  assert.strictEqual(await page.inputValue('#io-out'), 'Anna, Anna and Cleo, order 4711 and 4712');
  await page.click('#mode-anon');
  await page.fill('#io-in', input);
  await wait(page, 200);

  // Popup, editing a rule: "Save anyway".
  await popupAdd('Cleo', 'PERSON_3');
  await clickInInput(page, 'Cleo');
  await page.fill('#sel-popup-rp', 'PERSON_1');
  await page.press('#sel-popup-rp', 'Enter');
  assert.ok(await dialogOpen());
  assert.strictEqual(await page.textContent('#same-rp-confirm'), 'Save anyway');
  await page.click('#same-rp-cancel');
  assert.deepStrictEqual(await ruleList(page), ['Anna->PERSON_1', 'Bob->PERSON_1', 'Cleo->PERSON_3']);
  await page.keyboard.press('Escape');

  // No warning: wildcard rules (restored through mappings), an empty replacement,
  // and the same keyword with other options (comes back the same either way).
  await popupAdd('4711', '%i');
  assert.ok(!(await dialogOpen()));
  await page.click('#view-compact');
  const entry = async (kw, rp, opts = {}) => {
    await page.fill('#ce-kw', kw);
    await page.fill('#ce-rp', rp);
    for (const id of ['ce-ci', 'ce-ww', 'ce-pt', 'ce-sc']) await page.setChecked('#' + id, !!opts[id]);
    await page.press('#ce-kw', 'Enter');
  };
  await entry('BB%i', '%i', { 'ce-pt': true });
  await entry('gone', '');
  await entry('also gone', '');
  await entry('Cleo', 'PERSON_3', { 'ce-ww': true });
  assert.ok(!(await dialogOpen()));
  const base = ['Anna->PERSON_1', 'Bob->PERSON_1', 'Cleo->PERSON_3', '%4711->%i', '%BB%i->%i', 'gone->', 'also gone->', 'Cleo->PERSON_3'];
  assert.deepStrictEqual(await ruleList(page), base);

  // Compact entry row: cancel keeps the entry, confirm adds it.
  await entry('Dora', 'PERSON_3');
  assert.ok(await dialogOpen());
  assert.ok((await dialogText()).startsWith('Dora and Cleo would both be replaced by PERSON_3.'));
  assert.ok(await page.evaluate(() => document.querySelectorAll('#rules-pills .pill')[2].classList.contains('flash')));
  await page.click('#same-rp-cancel');
  assert.strictEqual(await page.inputValue('#ce-kw'), 'Dora');
  assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'ce-rp');
  assert.deepStrictEqual(await ruleList(page), base);
  await page.press('#ce-kw', 'Enter');
  await page.click('#same-rp-confirm');
  assert.deepStrictEqual(await ruleList(page), base.concat(['Dora->PERSON_3']));
  assert.strictEqual(await page.inputValue('#ce-kw'), '');

  // Editing the earlier rule of a pair: now that one is what comes back.
  await page.locator('#rules-pills .pill').nth(2).locator('.pill-main').click();
  await page.fill('#ce-kw', 'Cleopatra');
  await page.press('#ce-kw', 'Enter');
  assert.ok((await dialogText()).endsWith('every PERSON_3 is turned back into Cleopatra, the keyword that comes first in the list.'));
  await page.click('#same-rp-confirm');
  assert.strictEqual((await ruleList(page))[2], 'Cleopatra->PERSON_3');

  // Table: edited in place, so a toast instead of a question.
  await page.click('#view-table');
  await page.click('#btn-add-rule');
  const row = page.locator('#rules-body tr').last();
  await row.locator('.kw').fill('Emil');
  await row.locator('.rp').fill('PERSON_3');
  await row.locator('.rp').blur();
  assert.ok(!(await dialogOpen()));
  assert.strictEqual(await page.textContent('#toast'), '"Emil" and "Cleopatra" both become "PERSON_3". De-anonymizing turns it back into "Cleopatra" only.');
  assert.ok(await page.evaluate(() => document.querySelectorAll('#rules-body tr')[2].classList.contains('flash')));
});

test('variations: one keyword in several spellings and option combinations', async (page) => {
  await page.click('#btn-add-workspace');
  await page.click('#view-compact');
  const add = async (kw, rp, opts = {}) => {
    await page.fill('#ce-kw', kw);
    await page.fill('#ce-rp', rp);
    for (const id of ['ce-ci', 'ce-ww', 'ce-pt', 'ce-sc']) await page.setChecked('#' + id, !!opts[id]);
    await page.press('#ce-kw', 'Enter');
  };
  await add('acme', 'CO_LOWER');
  await add('ACME', 'CO_UPPER');
  await add('Acme', 'CO_ANY', { 'ce-ci': true }); // every other spelling
  await add('Ann', 'ANN_WORD', { 'ce-ww': true });
  await add('Ann', 'ANN_PART'); // same keyword again, without whole word
  await add('Ann %s', 'Ann %s', { 'ce-pt': true }); // and as a wildcard rule: literals win
  assert.deepStrictEqual(await ruleList(page), ['acme->CO_LOWER', 'ACME->CO_UPPER', 'Acme->CO_ANY', 'Ann->ANN_WORD', 'Ann->ANN_PART', '%Ann %s->Ann %s']);

  const input = 'acme ACME Acme aCmE | Ann Anna Ann Berger';
  await page.fill('#io-in', input);
  await wait(page, 200);
  const out = await page.inputValue('#io-out');
  assert.strictEqual(out, 'CO_LOWER CO_UPPER CO_ANY CO_ANY | ANN_WORD ANN_PARTa ANN_WORD Berger');
  assert.strictEqual(await page.textContent('#io-count'), '7 replacements');

  // Backwards, the catch-all spelling comes out as written in the rule.
  await page.click('#mode-deanon');
  await page.fill('#io-in', out);
  await wait(page, 200);
  assert.strictEqual(await page.inputValue('#io-out'), 'acme ACME Acme Acme | Ann Anna Ann Berger');
  await page.click('#mode-anon');

  // The variations survive a reload unchanged.
  await wait(page, 1800);
  await page.reload();
  await wait(page, 200);
  assert.deepStrictEqual(await page.evaluate(() => activeWorkspace().rules.map((r) => r.keyword + ':' + [r.caseInsensitive, r.wholeWord, r.pattern].map(Number).join(''))),
    ['acme:000', 'ACME:000', 'Acme:100', 'Ann:010', 'Ann:000', 'Ann %s:001']);
});

test('selection popup adds plain keywords and suggested wildcard rules', async (page) => {
  await page.click('#btn-add-workspace');
  await page.fill('#io-in', 'Order 4711 for Anna Berger: price 21.0, sku BB12345678, ip 192.168.178.42');
  await selectInInput(page, 'Anna Berger');
  assert.ok(await page.isVisible('#sel-popup'));
  assert.strictEqual(await page.inputValue('#sel-popup-kw'), 'Anna Berger');
  assert.strictEqual(await page.inputValue('#sel-popup-rp'), 'ANON_1');
  assert.ok(await page.isHidden('#sel-popup-pt'), 'no wildcard toggle for names');
  await page.fill('#sel-popup-rp', 'PERSON_1');
  await page.press('#sel-popup-rp', 'Enter');
  await wait(page, 200);
  assert.ok(await page.isHidden('#sel-popup'));
  assert.ok((await page.inputValue('#io-out')).includes('PERSON_1'));

  // Toggle between wildcard suggestion and plain keyword (before any rule matches the number).
  await selectInInput(page, '4711');
  assert.strictEqual(await page.inputValue('#sel-popup-rp'), '%i');
  await page.click('#sel-popup-pt');
  assert.strictEqual(await page.inputValue('#sel-popup-rp'), 'ANON_1', 'no ANON_ rule exists yet');
  await page.click('#sel-popup-pt');
  assert.strictEqual(await page.inputValue('#sel-popup-rp'), '%i');
  await page.keyboard.press('Escape');
  assert.ok(await page.isHidden('#sel-popup'));

  // 4711 first: once a %d rule exists it would match 4711 and open edit mode instead.
  const cases = [['4711', '%i'], ['21.0', '%d'], ['BB12345678', 'BB%i'], ['192.168.178.42', '%i.%i.%i.%i']];
  for (const [needle, tpl] of cases) {
    await selectInInput(page, needle);
    assert.strictEqual(await page.inputValue('#sel-popup-rp'), tpl, needle);
    assert.ok(await page.evaluate(() => document.getElementById('sel-popup-pt').classList.contains('on')));
    await page.click('#sel-popup-add');
    await wait(page, 150);
  }
  const rules = await page.evaluate(() => activeWorkspace().rules.map((r) => (r.pattern ? '%' : '') + r.keyword + '->' + r.replacement));
  assert.deepStrictEqual(rules, ['Anna Berger->PERSON_1', '%4711->%i', '%21.0->%d', '%BB12345678->BB%i', '%192.168.178.42->%i.%i.%i.%i']);
  assert.ok(/^Order \d{4} for PERSON_1: price \d\d\.\d, sku BB\d{8}, ip [\d.]+$/.test(await page.inputValue('#io-out')));

  // Selecting exactly a highlighted match opens edit mode for its rule.
  await selectInInput(page, '4711');
  assert.strictEqual(await page.textContent('#sel-popup-add'), 'Save');
  assert.strictEqual(await page.inputValue('#sel-popup-kw'), '4711');
  await page.keyboard.press('Escape');
  // Selecting an existing keyword edits it instead of adding a duplicate; no popup in de-anonymize mode.
  await selectInInput(page, 'Anna Berger');
  assert.strictEqual(await page.textContent('#sel-popup-add'), 'Save');
  await page.click('#sel-popup-add');
  await wait(page, 100);
  assert.ok((await page.textContent('#toast')).includes('updated'));
  assert.strictEqual(await page.evaluate(() => activeWorkspace().rules.length), 5);
  await page.click('#mode-deanon');
  await page.fill('#io-in', 'PERSON_1 hello');
  await selectInInput(page, 'PERSON_1');
  assert.ok(await page.isHidden('#sel-popup'));
});

test('clicking a highlighted match opens the popup in edit mode', async (page) => {
  // Demo 1 is active: "Anna Berger" -> PERSON_1, "Berlin" -> CITY_1 (whole word)
  await clickInInput(page, 'Anna Berger');
  assert.ok(await page.isVisible('#sel-popup'));
  assert.strictEqual(await page.textContent('#sel-popup-add'), 'Save');
  assert.strictEqual(await page.inputValue('#sel-popup-kw'), 'Anna Berger');
  assert.strictEqual(await page.inputValue('#sel-popup-rp'), 'PERSON_1');
  assert.ok(await page.isVisible('#sel-popup-del'));
  assert.ok(await page.isVisible('#sel-popup-pt'), 'wildcard toggle always available when editing');
  // Change the replacement and the keyword, save.
  await page.fill('#sel-popup-rp', 'CUSTOMER_1');
  await page.press('#sel-popup-rp', 'Enter');
  await wait(page, 200);
  assert.ok(await page.isHidden('#sel-popup'));
  assert.ok((await page.inputValue('#io-out')).includes('CUSTOMER_1'));
  const rule = await page.evaluate(() => activeWorkspace().rules.find((r) => r.keyword === 'Anna Berger'));
  assert.strictEqual(rule.replacement, 'CUSTOMER_1');
  // Turn a plain keyword into a wildcard rule and edit its pattern
  // ("Acme GmbH" -> COMPANY_1 becomes "Acme %s" -> "Acme %s", still case-insensitive).
  await clickInInput(page, 'Acme GmbH');
  assert.strictEqual(await page.inputValue('#sel-popup-kw'), 'Acme GmbH');
  await page.click('#sel-popup-pt');
  await page.fill('#sel-popup-kw', 'Acme %s');
  await page.fill('#sel-popup-rp', 'Acme %s');
  await page.click('#sel-popup-add');
  await wait(page, 200);
  const rule2 = await page.evaluate(() => activeWorkspace().rules.find((r) => r.keyword === 'Acme %s'));
  assert.strictEqual(rule2.pattern, true);
  assert.strictEqual(rule2.caseInsensitive, true, 'other options are kept');
  assert.ok(/at Acme [A-Z][a-z][a-z][A-Z] yesterday/.test(await page.inputValue('#io-out')), 'letter case kept per character: ' + await page.inputValue('#io-out'));
  // A click outside any match shows nothing; a plain selection still adds.
  await clickInInput(page, 'thanks');
  assert.ok(await page.isHidden('#sel-popup'));
  await selectInInput(page, 'thanks');
  assert.strictEqual(await page.textContent('#sel-popup-add'), 'Anonymize');
  await page.keyboard.press('Escape');
  // Remove via the popup.
  const before = await page.evaluate(() => activeWorkspace().rules.length);
  await clickInInput(page, 'Berlin office');
  assert.strictEqual(await page.inputValue('#sel-popup-kw'), 'Berlin');
  await page.click('#sel-popup-del');
  await wait(page, 200);
  assert.strictEqual(await page.evaluate(() => activeWorkspace().rules.length), before - 1);
  assert.ok(!(await page.inputValue('#io-out')).includes('CITY_1'));
});

// ---------- Dialogs, export/import ----------
test('help and how-it\'s-done dialogs open and close', async (page) => {
  assert.strictEqual(await page.textContent('#btn-privacy'), "How it's done");
  assert.strictEqual(await page.textContent('#privacy-dialog h2'), "How it's done");
  for (const [btn, dlg] of [['#btn-help', '#help-dialog'], ['#btn-privacy', '#privacy-dialog']]) {
    await page.click(btn);
    assert.ok(await page.evaluate((s) => document.querySelector(s).open, dlg));
    await page.keyboard.press('Escape');
    assert.ok(!(await page.evaluate((s) => document.querySelector(s).open, dlg)));
    await page.click(btn);
    await page.locator(dlg + ' .dialog-close').click();
    assert.ok(!(await page.evaluate((s) => document.querySelector(s).open, dlg)));
  }
});

test('export dialog: select all / subset; file has seed and mappings', async (page) => {
  await page.click('#workspace-list li:nth-child(2)');
  await wait(page, 1800);
  await page.click('#btn-export');
  assert.ok(await page.evaluate(() => document.getElementById('export-dialog').open));
  const boxes = page.locator('#export-list input[type="checkbox"]');
  assert.strictEqual(await boxes.count(), 3);
  assert.deepStrictEqual(await boxes.evaluateAll((bs) => bs.map((b) => b.checked)), [false, true, false], 'active workspace preselected');
  assert.strictEqual(await page.textContent('#export-confirm'), 'Export 1 workspace');
  await boxes.nth(1).uncheck();
  assert.deepStrictEqual(await boxes.evaluateAll((bs) => bs.map((b) => b.checked)), [false, false, false]);
  assert.ok(await page.isDisabled('#export-confirm'), 'nothing selected -> button disabled');
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.getElementById('export-confirm')).opacity), '0.45');
  await page.check('#export-all');
  assert.deepStrictEqual(await boxes.evaluateAll((bs) => bs.map((b) => b.checked)), [true, true, true]);
  assert.ok(await page.isEnabled('#export-confirm'));
  await boxes.nth(0).uncheck();
  assert.ok(await page.evaluate(() => document.getElementById('export-all').indeterminate));
  assert.strictEqual(await page.textContent('#export-confirm'), 'Export 2 workspaces');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export-confirm')]);
  const content = JSON.parse(require('fs').readFileSync(await download.path(), 'utf8'));
  assert.strictEqual(content.version, 3);
  assert.deepStrictEqual([content.workspaces[0].rulesView, content.workspaces[0].rulesCollapsed, content.workspaces[0].mappingsCollapsed], ['table', false, false], 'view state is exported');
  assert.deepStrictEqual(content.workspaces.map((w) => w.id), ['demo-2-wildcards', 'demo-3-logfile']);
  const demo2 = content.workspaces[0];
  assert.strictEqual(demo2.seed, 'demo2-wildcards-seed');
  assert.ok(demo2.mappings.length > 0);
  assert.ok(!(await page.evaluate(() => document.getElementById('export-dialog').open)), 'dialog closes after export');
});

test('import dialog: add, replace, skip and import as variant', async (page) => {
  const file = {
    version: 2,
    workspaces: [
      { id: 'fresh', name: 'Fresh', rules: [{ keyword: 'a', replacement: 'b' }] },
      { id: 'demo-1-basics', name: 'Demo 1 – Basics', rules: [{ keyword: 'replaced', replacement: 'R' }], seed: 'new-seed' },
      { id: 'other-id', name: 'Demo 2 – Wildcards (JSON)', rules: [] },
      { id: 'demo-3-logfile', name: 'Demo 3 – Log file', rules: [] },
    ],
  };
  const open = async () => {
    await page.evaluate((json) => importJson(new File([json], 'ws.json', { type: 'application/json' })), JSON.stringify(file));
    await wait(page, 300);
    assert.ok(await page.evaluate(() => document.getElementById('import-dialog').open));
  };
  await open();
  const rows = page.locator('#import-list tr');
  assert.deepStrictEqual(await rows.evaluateAll((trs) => trs.map((t) => t.children[2].textContent)), ['new', 'exists (same id)', 'exists (same name)', 'exists (same id)']);
  assert.ok(await page.isVisible('#import-conflicts-hint'));
  await rows.nth(1).locator('select').selectOption('replace');
  await rows.nth(2).locator('select').selectOption('variant');
  // row 3 stays on the default: skip
  await page.click('#import-confirm');
  await wait(page, 300);
  assert.ok((await page.textContent('#toast')).includes('1 added, 1 replaced, 1 imported as variant, 1 skipped'));
  const names = await page.locator('#workspace-list li').evaluateAll((ls) => ls.map((l) => l.querySelector('.ws-list-name').textContent + (l.querySelector('.demo-badge') ? ' [demo]' : '')));
  assert.deepStrictEqual(names, ['Demo 1 – Basics [demo]', 'Demo 2 – Wildcards (JSON) [demo]', 'Demo 3 – Log file [demo]', 'Fresh', 'Demo 2 – Wildcards (JSON) (2)']);
  const demo1 = await page.evaluate(() => state.workspaces.find((w) => w.id === 'demo-1-basics'));
  assert.strictEqual(demo1.rules[0].keyword, 'replaced', 'replace keeps the id, takes the content');
  assert.strictEqual(demo1.seed, 'new-seed');
  assert.strictEqual(demo1.demo, true, 'replace keeps the demo flag');
  const demo3 = await page.evaluate(() => state.workspaces.find((w) => w.id === 'demo-3-logfile'));
  assert.strictEqual(demo3.rules.length, 8, 'skipped workspace untouched');
  const ids = await page.evaluate(() => state.workspaces.map((w) => w.id));
  assert.strictEqual(new Set(ids).size, ids.length, 'ids stay unique');
  // "Set all: Skip" then Cancel changes nothing.
  await open();
  await page.click('.import-set-all[data-action="skip"]');
  assert.deepStrictEqual(await page.locator('#import-list select').evaluateAll((ss) => ss.map((x) => x.value)), ['skip', 'skip', 'skip', 'skip']);
  await page.locator('#import-dialog .dialog-actions .dialog-close').click();
  assert.strictEqual(await page.evaluate(() => state.workspaces.length), 5);
});

test('workspace can be renamed via the title field', async (page) => {
  await page.click('#btn-add-workspace');
  assert.strictEqual(await page.getAttribute('#ws-name', 'title'), 'Click to rename the workspace');
  await page.fill('#ws-name', 'My renamed workspace');
  await page.press('#ws-name', 'Enter');
  const names = await page.locator('#workspace-list li .ws-list-name').allTextContents();
  assert.ok(names.includes('My renamed workspace'));
  await page.reload();
  await wait(page, 200);
  assert.strictEqual(await page.inputValue('#ws-name'), 'My renamed workspace');
});

// ---------- Small screens ----------
// Nothing may stick out of the viewport sideways: not the page, no visible control.
async function assertFitsViewport(page, what) {
  const problems = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const out = [];
    if (document.documentElement.scrollWidth > vw + 1) out.push('page scrolls horizontally');
    const scope = document.querySelector('dialog[open]') || document.body;
    for (const el of scope.querySelectorAll('button, a, input, select, textarea')) {
      if (el.closest('[hidden]') || getComputedStyle(el).visibility === 'hidden') continue;
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      if (b.left < -1 || b.right > vw + 1) out.push((el.id || el.className || el.tagName) + ' ' + Math.round(b.left) + '..' + Math.round(b.right));
    }
    return out;
  });
  assert.deepStrictEqual(problems, [], what);
}

test('phone: drawer navigation, card table, stacked texts, nothing off-screen', async (page) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await wait(page, 400); // the drawer's hide transition
  assert.strictEqual(await page.textContent('#topbar-title'), 'Demo 1 – Basics');
  await assertFitsViewport(page, 'table view');

  // The sidebar is a drawer: closed at first, a workspace tap selects and closes it.
  assert.ok(!(await page.isVisible('#workspace-list li')));
  await page.click('#btn-nav');
  await wait(page, 300);
  assert.strictEqual(await page.getAttribute('#btn-nav', 'aria-expanded'), 'true');
  assert.ok(await page.isVisible('#btn-reset'), 'footer reachable in the drawer');
  await page.click('#workspace-list li:nth-child(2)');
  await wait(page, 300);
  assert.strictEqual(await page.textContent('#topbar-title'), 'Demo 2 – Wildcards (JSON)');
  assert.ok(!(await page.isVisible('#workspace-list li')), 'drawer closed after selecting');
  await assertFitsViewport(page, 'wildcard workspace with mappings');
  await page.click('#btn-nav');
  await wait(page, 300);
  await page.mouse.click(350, 320); // backdrop
  await wait(page, 300);
  assert.ok(!(await page.isVisible('#workspace-list li')), 'backdrop closes the drawer');

  // Keyword rows are cards: no table head, options labelled by their icon.
  assert.ok(!(await page.isVisible('#rules-table thead')));
  assert.ok(await page.isVisible('#rules-body tr:first-child .opt-cell .icon'));
  await page.click('#rules-body tr:first-child .opt-cell:has(.ci)');
  assert.ok(await page.isChecked('#rules-body tr:first-child .ci'));

  // Original and result are stacked and do not overlap.
  const [a, b] = await page.evaluate(() => ['#io-in', '#io-out'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }));
  assert.ok(b.top >= a.bottom, 'result textarea starts below the original');

  // Selection popup stays inside the field.
  await selectInInput(page, 'items');
  assert.ok(await page.isVisible('#sel-popup'));
  await assertFitsViewport(page, 'selection popup');
  await page.click('#sel-popup-close');

  await page.click('#view-compact');
  await assertFitsViewport(page, 'compact view');
  await page.click('#btn-help');
  await assertFitsViewport(page, 'help dialog');
  const help = await page.evaluate(() => { const b = document.querySelector('#help-dialog .help-body'); return b.scrollWidth - b.clientWidth; });
  assert.ok(help <= 1, 'help scrolls only vertically');
  await page.click('#help-dialog .help-head .dialog-close');
});

test('desktop: no drawer controls, keyword table keeps its head', async (page) => {
  assert.ok(!(await page.isVisible('#btn-nav')));
  assert.ok(!(await page.isVisible('#btn-nav-close')));
  assert.ok(await page.isVisible('#workspace-list li'));
  assert.ok(await page.isVisible('#rules-table thead'));
  assert.ok(!(await page.isVisible('#rules-body tr:first-child .opt-cell .icon')));
});

run();
