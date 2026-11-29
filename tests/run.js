// --- TESTS/RUN.JS ---
// Browser tests against the mocked Firebase (no live data is touched).
//   node tests/run.js                 run every scenario
//   node tests/run.js reset history   run scenarios whose name contains a word
//   node tests/run.js --shots         also save screenshots to tests/shots/
// Exit code 1 if any scenario fails.

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { chromium } = require('playwright');
const { startServer, openApp } = require('./harness');
const { PNG } = require('pngjs');
const jsQR = require('jsqr');

const SHOTS = process.argv.includes('--shots');
const filters = process.argv.slice(2).filter(a => !a.startsWith('--'));
const SHOT_DIR = path.join(__dirname, 'shots');
const DL_DIR = path.join(__dirname, 'downloads');

let base = '';
let browser = null;
const open = (opts) => openApp(browser, base, opts);
const shot = async (page, name, full = false) => {
    if (!SHOTS) return;
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, name + '.png'), fullPage: full });
};
const toast = (page) => page.textContent('#toast-message');
const isAdminOn = (page) => page.evaluate(() => !document.getElementById('admin-logout-btn').classList.contains('hidden'));
const noWrites = async (page) => {
    const w = await page.evaluate(() => ({ tx: window.__tx.length, batch: window.__writes.length, audit: window.__audit.length }));
    assert.deepEqual(w, { tx: 0, batch: 0, audit: 0 }, 'expected no writes');
};

// ---- Tab Aset helpers ----
const FARHIAH = { admin: true, adminEmail: 'farhiah@upsi.edu.my', aset: true };
const FAHMAN = { admin: true, adminEmail: 'fahman@upsi.edu.my', aset: true };
const asetOps = (page) => page.evaluate(() => window.__aset);
const openAsetTab = async (page, mobile = false) => {
    await page.click(`${mobile ? '#bottom-nav' : '#main-nav'} [data-view=aset]`);
    await page.waitForTimeout(700);
};
const asetScreen = async (page, screen) => {
    await page.click(`#view-aset .asv-tabs [data-screen=${screen}]`);
    await page.waitForTimeout(500);
};
// Reads the QR on screen the way a phone camera would: screenshot, decode
const readQr = async (page, sel = '#aset-qr .asq-qr') => {
    const png = PNG.sync.read(await page.locator(sel).screenshot());
    const code = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    return code ? code.data : null;
};
const ASET_CSV_HEADER = 'kod_aset,keterangan,id_owner,owner,cost_centre,cc_keterangan,bangunan,bilik,nama_bilik,muka_surat';

const scenarios = {
    // Status judged against the year-to-date pace (Q1 on 29/10/2026 = 25%)
    async 'dashboard pace and table'() {
        let { ctx, page } = await open({});
        assert.equal(await page.textContent('#stat-good'), '4');
        assert.equal(await page.textContent('#stat-ok'), '2');
        assert.equal(await page.textContent('#stat-bad'), '0');
        assert.match(await page.textContent('#pace-note-text'), /25% daripada sasaran tahunan/);
        await page.click('#view-toggle-btn'); await page.waitForTimeout(500);
        assert.equal(await page.$$eval('#kpi-table-body tr', r => r.length), 6);
        await shot(page, 'dashboard-table');
        await ctx.close();
        ({ ctx, page } = await open({ mobile: true }));
        await page.click('#actions-menu-btn'); await page.waitForTimeout(300);
        await page.click('#sheet-view-toggle-btn'); await page.waitForTimeout(500);
        const [vw, tw] = await page.evaluate(() => [innerWidth, document.querySelector('#kpi-table-container table').scrollWidth]);
        assert.ok(tw <= vw, `table ${tw}px wider than viewport ${vw}px`);
        await shot(page, 'mobile-table', true);
        await ctx.close();
    },

    // Phase 4 desktop: page heading, hero, status cards, new KPI cards, header fit
    async 'desktop dashboard'() {
        const { ctx, page } = await open({});
        assert.equal(await page.textContent('#page-title'), 'Prestasi KPI Pusat Alumni 2026');
        assert.equal(await page.textContent('#page-eyebrow'), 'Suku Pertama · Januari - Mac 2026');
        assert.equal(await page.textContent('#hero-caption'), 'Purata 6 KPI berbanding sasaran tahunan');
        const card = (id) => `.kpi-card[data-kpi-id="${id}"]`;
        assert.equal(await page.textContent(card('pendaftaran') + ' .kpi-status-chip'), 'Cemerlang');
        assert.equal(await page.textContent(card('pendaftaran') + ' .kpi-target-display'), '/ 5,000');
        assert.equal(await page.textContent(card('pendanaan') + ' .kpi-target-display'), '/ RM 150,000');
        assert.equal(await page.textContent(card('kepuasan') + ' .kpi-target-display'), '/ 100%');
        // A card with Butiran shows the history button as an icon only
        assert.equal(await page.isVisible(card('pendanaan') + ' .kpi-v2-chart-label'), false);
        assert.equal(await page.isVisible(card('pendaftaran') + ' .kpi-v2-chart-label'), true);
        // Status cards filter the grid and toggle off again
        const visible = () => page.$$eval('#kpi-grid-container > .kpi-card', c => c.filter(x => x.offsetParent !== null).length);
        await page.click('.stat-card[data-filter="ok"]'); await page.waitForTimeout(200);
        assert.equal(await visible(), 2);
        await page.click('.stat-card[data-filter="ok"]'); await page.waitForTimeout(200);
        assert.equal(await visible(), 6);
        await shot(page, 'desktop-dashboard', true);
        // Tablet width: the header row fits without overlap or page scroll
        for (const width of [1366, 900, 768]) {
            await page.setViewportSize({ width, height: 900 }); await page.waitForTimeout(300);
            const fit = await page.evaluate(() => ({
                overflow: document.documentElement.scrollWidth - innerWidth,
                gap: document.getElementById('header-controls').getBoundingClientRect().left
                    - document.getElementById('main-nav').getBoundingClientRect().right,
                navSpill: document.getElementById('main-nav').scrollWidth - document.getElementById('main-nav').clientWidth
            }));
            assert.ok(fit.navSpill <= 0, `navigation tabs spill out at ${width}px`);
            assert.equal(fit.overflow, 0, `page wider than ${width}px`);
            assert.ok(fit.gap >= 0, `navigation overlaps the controls at ${width}px`);
        }
        assert.deepEqual(page.__errors, []);
        await ctx.close();
    },

    // Phase 4c: admin desktop gets the management table; its buttons use the hidden cards
    async 'admin desktop table'() {
        const { ctx, page } = await open({ admin: true, todos: true });
        assert.equal(await page.evaluate(() => document.body.classList.contains('admin-desk-on')), true);
        const rows = await page.$$eval('.admin-row', r => r.map(x => [x.dataset.kpiId, x.querySelector('.admin-kpi-kind').textContent, (x.querySelector('.admin-primary-btn') || {}).textContent]));
        assert.deepEqual(rows, [
            ['pendaftaran', 'Nilai terus', 'Kemas kini nilai'],
            ['program', 'Nilai terus', 'Kemas kini nilai'],
            ['pendanaan', 'Rekod RM · 1', 'Urus rekod'],
            ['kepuasan', 'Skor peratus', 'Kemas kini skor'],
            ['kembara', 'Program bertarikh · 1', 'Urus butiran'],
            ['hebahan', 'Nilai terus', 'Kemas kini nilai']
        ]);
        assert.equal(await page.isVisible('.kpi-card[data-kpi-id=pendaftaran]'), false, 'cards hidden behind the table');
        assert.equal(await page.evaluate(() => document.getElementById('admin-todo').parentElement.id), 'admin-aside');
        assert.match(await page.textContent('#admin-save-status'), /Disambungkan ke pelayan/);
        await shot(page, 'admin-desktop', true);
        // Each table button opens the same dialog as the card button
        await page.click('.admin-row[data-kpi-id=kepuasan] .admin-primary-btn'); await page.waitForTimeout(300);
        assert.equal(await page.textContent('#input-modal-title'), 'Indeks Kepuasan Alumni');
        await page.click('#input-modal-cancel-btn');
        await page.click('.admin-row[data-kpi-id=kembara] .admin-primary-btn'); await page.waitForTimeout(600);
        assert.equal(await page.isVisible('#details-modal'), true);
        await page.keyboard.press('Escape'); await page.waitForTimeout(300);
        await page.click('.admin-row[data-kpi-id=program] .admin-icon-btn[data-click=".show-chart-btn"]'); await page.waitForTimeout(800);
        assert.equal(await page.isVisible('#chart-modal'), true);
        await page.keyboard.press('Escape'); await page.waitForTimeout(300);
        // Status filter applies to the table rows
        await page.click('.stat-card[data-filter="ok"]'); await page.waitForTimeout(200);
        assert.equal(await page.$$eval('.admin-row', r => r.filter(x => !x.classList.contains('hidden')).length), 2);
        await page.click('.stat-card[data-filter="ok"]'); await page.waitForTimeout(200);
        // Narrower than 1024px: back to cards, "Perlu tindakan" back above
        await page.setViewportSize({ width: 900, height: 900 }); await page.waitForTimeout(300);
        assert.equal(await page.evaluate(() => document.body.classList.contains('admin-desk-on')), false);
        assert.equal(await page.isVisible('.kpi-card[data-kpi-id=pendaftaran]'), true);
        assert.notEqual(await page.evaluate(() => document.getElementById('admin-todo').parentElement.id), 'admin-aside');
        await noWrites(page);
        assert.deepEqual(page.__errors, []);
        await ctx.close();
    },

    // Phones (360px, guest and admin): no heading or label cut off with an ellipsis
    async 'phone text not cut off'() {
        for (const admin of [false, true]) {
            const { ctx, page } = await open({ admin, mobile: true, todos: true });
            await page.setViewportSize({ width: 360, height: 800 });
            const cutText = () => page.evaluate(() => [...document.querySelectorAll('body *')].filter(el => {
                if (!el.offsetParent || el.children.length > 2 || !el.innerText.trim()) return false;
                const cs = getComputedStyle(el);
                const clipped = cs.textOverflow === 'ellipsis' || cs.webkitLineClamp !== 'none';
                return clipped && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
            }).map(el => el.innerText.trim().slice(0, 60)));
            for (const v of admin ? ['dashboard', 'takwim', 'penjanaan', 'tugasan', 'aset'] : ['dashboard', 'takwim', 'penjanaan']) {
                await page.click(`#bottom-nav [data-view=${v}]`); await page.waitForTimeout(1300);
                assert.deepEqual(await cutText(), [], `${admin ? 'admin' : 'guest'} ${v}: text cut off`);
            }
            // Every quarter: the app bar line changes with it
            await page.click('#bottom-nav [data-view=dashboard]'); await page.waitForTimeout(800);
            for (const q of [1, 2, 3, 4]) {
                await page.click(`#pagination [data-quarter="${q}"]`); await page.waitForTimeout(1200);
                assert.deepEqual(await cutText(), [], `${admin ? 'admin' : 'guest'} Suku ${q}: text cut off`);
            }
            assert.equal(await page.textContent('#sub-title'), 'Suku 4 · Okt - Dis 2026');
            assert.equal(await page.$eval('#main-title', h => h.innerText.trim()), 'Dashboard KPI');
            if (admin) {
                await page.click('#bottom-nav [data-view=penjanaan]'); await page.waitForTimeout(1300);
                // Phones show the short label; the full one stays for screen readers
                assert.equal(await page.$eval('#penjanaan-add-btn', b => b.innerText.trim()), 'Tambah');
                assert.equal(await page.getAttribute('#penjanaan-add-btn', 'aria-label'), 'Tambah Rekod');
            }
            await ctx.close();
        }
    },

    // KPIs whose stored icon is unknown or the generic bar chart get one from
    // their name (no data written), so the list no longer repeats one icon
    async 'kpi icons'() {
        const { ctx, page } = await open({});
        const icons = await page.$$eval('#kpi-grid-container .kpi-card .kpi-icon', els =>
            els.map(i => [...i.classList].find(c => c.startsWith('ph-') && c !== 'ph-duotone')));
        assert.equal(new Set(icons).size, icons.length, `repeated icons: ${icons.join(', ')}`);
        // The real KPI names, stored with an icon the app does not know
        const picked = await page.evaluate(async () => {
            const { kpiIcon } = await import('/js/ui.js');
            return ['Data Alumni', 'Kembara Santuni dan Program Alumni', 'Bicara Alumni', 'Kolaborasi',
                'Pendanaan dan Penjanaan', 'Program Ziarah Kasih', 'Penerbitan',
                'Ikon Anak Kandung Suluh Budiman', 'Chapter Antarabangsa']
                .map(name => kpiIcon({ id: 'kpi-x', name, icon: 'fa-unknown' }));
        });
        assert.deepEqual(picked, ['ph-users', 'ph-path', 'ph-microphone-stage', 'ph-link', 'ph-money',
            'ph-heart', 'ph-book-open', 'ph-star', 'ph-globe-hemisphere-east']);
        // A known stored icon is kept as it is
        assert.equal(await page.evaluate(async () => (await import('/js/ui.js')).kpiIcon({ name: 'Bicara Alumni', icon: 'fa-trophy' })), 'ph-trophy');
        await noWrites(page);
        await ctx.close();
    },

    // Phone: compact rows instead of cards, hero counts filter, row opens the KPI sheet
    async 'phone dashboard'() {
        let { ctx, page } = await open({ mobile: true });
        const visibleRows = () => page.$$eval('.kpi-row', r => r.filter(x => x.offsetParent !== null).length);
        assert.equal(await visibleRows(), 6);
        assert.equal(await page.$$eval('#kpi-grid-container > .kpi-card', c => c.filter(x => x.offsetParent !== null).length), 0);
        assert.deepEqual(await page.$$eval('.hero-count-num', n => n.map(x => x.textContent)), ['4', '2', '0']);
        assert.equal(await page.textContent('#hero-expected'), '25%');
        await shot(page, 'phone-dashboard', true);
        await page.click('.hero-count[data-filter="ok"]'); await page.waitForTimeout(200);
        assert.equal(await visibleRows(), 2);
        assert.equal(await page.textContent('#kpi-list-heading'), '2 daripada 6 petunjuk prestasi');
        assert.equal(await page.getAttribute('.hero-count[data-filter="ok"]', 'aria-pressed'), 'true');
        await page.click('.hero-count[data-filter="ok"]'); await page.waitForTimeout(200);
        assert.equal(await visibleRows(), 6);
        await page.locator('.kpi-row').nth(2).click(); await page.waitForTimeout(500);
        const actions = await page.$$eval('#focus-actions .focus-action', b => b.map(x => x.textContent.trim()));
        assert.deepEqual(actions, ['Butiran (1)', 'Sejarah prestasi']);
        await shot(page, 'phone-kpi-sheet');
        await page.click('#focus-actions .focus-action'); await page.waitForTimeout(600);
        assert.equal(await page.isVisible('#details-modal'), true, 'Butiran action opens the details modal');
        await ctx.close();

        ({ ctx, page } = await open({ mobile: true, admin: true }));
        await page.locator('.kpi-row').first().click(); await page.waitForTimeout(500);
        const adminActions = await page.$$eval('#focus-actions .focus-action', b => b.map(x => x.textContent.trim()));
        assert.ok(adminActions.includes('Kemas kini nilai') && adminActions.includes('Tetapan KPI'), adminActions.join(', '));
        await page.locator('#focus-actions .focus-action', { hasText: 'Kemas kini nilai' }).click(); await page.waitForTimeout(500);
        assert.equal(await page.isVisible('#input-modal'), true, 'Kemas kini nilai opens the value editor');
        await ctx.close();

        ({ ctx, page } = await open({}));
        assert.equal(await visibleRows(), 0, 'desktop keeps the cards');
        await ctx.close();
    },

    // Takwim filter chips and the "Hari ini" section
    async 'takwim filters'() {
        const { ctx, page } = await open({ mobile: true });
        await page.click('#bottom-nav [data-view=takwim]'); await page.waitForTimeout(1200);
        const chips = await page.$$eval('.takwim-chip', c => c.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
        assert.deepEqual(chips, ['Semua 9', 'Akan datang 2', 'Selesai 5', 'Ditangguhkan 1', 'Dibatalkan 1']);
        const headings = await page.$$eval('#view-takwim h3', h => h.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
        assert.match(headings[0], /^Hari Ini 1/);
        await shot(page, 'takwim-chips');
        const cards = () => page.$$eval('#view-takwim .takwim-card', c => c.length);
        await page.click('.takwim-chip[data-filter="berlangsung"]'); await page.waitForTimeout(200);
        assert.equal(await cards(), 5, 'the chip shows every past event, no collapse');
        assert.equal(await page.$('#takwim-past-toggle'), null);
        await page.click('.takwim-chip[data-filter="dibatalkan"]'); await page.waitForTimeout(200);
        assert.equal(await cards(), 1);
        await ctx.close();
    },

    // Penjanaan: balance to target and collection per quarter
    async 'penjanaan summary'() {
        const { ctx, page } = await open({ mobile: true });
        await page.click('#bottom-nav [data-view=penjanaan]'); await page.waitForTimeout(1500);
        const text = await page.textContent('#view-penjanaan');
        assert.match(text, /Baki untuk capai sasaran\s*RM 71,700\.00/);
        assert.match(text, /4 rekod bagi 2026/);
        const rows = await page.$$eval('.penjanaan-quarters .flex.justify-between', r => r.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
        assert.deepEqual(rows, ['Suku 1 · Jan - Mac RM 42,000.00', 'Suku 2 · Apr - Jun RM 15,000.00', 'Suku 3 · Jul - Sep RM 12,500.00', 'Suku 4 · Okt - Dis RM 8,800.00']);
        await shot(page, 'penjanaan-summary', true);
        await ctx.close();
    },

    // Admin redesign stage 1: "Perlu tindakan", value editor, delete preview.
    // Only dialogs are opened and cancelled: nothing may be written.
    async 'admin tools'() {
        let { ctx, page } = await open({ admin: true });
        assert.equal(await page.isVisible('#admin-todo'), false, 'nothing due with the default data');
        await ctx.close();

        ({ ctx, page } = await open({ admin: true, todos: true }));
        const rows = await page.$$eval('.admin-todo-row', r => r.map(x => [x.querySelector('.admin-todo-title').textContent, x.querySelector('.admin-todo-detail').textContent]));
        assert.deepEqual(rows, [
            ['Kehadiran belum direkod', 'Kembara Alumni Perak, 10/10/2026'],
            ['Tiada rekod penjanaan Suku 4', 'Rekod terakhir pada Julai 2026.'],
            ['Tugasan dokumen belum diagih', 'Kembara Alumni Perak, 10/10/2026.'],
            ['Tiada aktiviti akan datang', 'Aktiviti terakhir dalam takwim bertarikh 12/09/2026.']
        ]);
        assert.equal(await page.textContent('#admin-todo-count'), '4');
        await shot(page, 'admin-todo');
        // Opens Butiran Kembara on a quarter that holds the programme
        await page.click('.admin-todo-row[data-todo=kehadiran] .admin-todo-action'); await page.waitForTimeout(2000);
        assert.equal(await page.isVisible('#details-modal'), true);
        assert.equal(await page.$eval('#pagination .active', e => e.dataset.quarter), '4');
        await page.click('#details-list .delete-breakdown-item-btn');
        assert.equal(await page.textContent('#confirm-modal-preview-title'), 'Kembara Alumni Sabah');
        assert.equal(await page.textContent('#confirm-modal-preview-meta'), '14/03/2026 · 120 hadir');
        assert.equal(await page.textContent('#confirm-modal-impact'), 'Jumlah terkumpul Suku 4 akan berubah daripada 3 kepada 2.');
        await page.click('#confirm-modal-cancel-btn');
        await noWrites(page);
        await ctx.close();

        ({ ctx, page } = await open({ admin: true, todos: true, mobile: true }));
        await page.click('.admin-todo-row[data-todo=takwim] .admin-todo-action'); await page.waitForTimeout(2000);
        assert.equal(await page.isVisible('#takwim-modal'), true, 'Tambah aktiviti opens the Takwim form');
        await ctx.close();

        // Value editor: running-total note, live preview, stepper
        ({ ctx, page } = await open({ admin: true }));
        await page.click('.admin-row[data-kpi-id=pendaftaran] .admin-primary-btn'); await page.waitForTimeout(300);
        assert.equal(await page.textContent('#input-modal-title'), 'Pendaftaran Alumni Baharu');
        assert.equal(await page.textContent('#input-modal-eyebrow'), 'Kemas kini nilai · Suku 1 2026');
        assert.match(await page.textContent('#input-modal-note-text'), /jumlah terkumpul sejak Januari/);
        assert.equal(await page.inputValue('#input-modal-field'), '1450');
        await page.click('#input-modal-plus');
        assert.equal(await page.inputValue('#input-modal-field'), '1451');
        await page.fill('#input-modal-field', '2500');
        assert.equal(await page.textContent('#input-modal-preview'), 'Sasaran tahunan 5,000 · pencapaian selepas simpan 50.0%');
        await shot(page, 'value-editor');
        await page.click('#input-modal-close');
        assert.equal(await page.isVisible('#input-modal'), false);

        // Penjanaan delete shows the record and the new year total
        await page.click('#main-nav [data-view=penjanaan]'); await page.waitForTimeout(1500);
        await page.locator('.penjanaan-delete-btn').first().click();
        assert.equal(await page.textContent('#confirm-modal-preview-title'), 'Sumbangan Majlis Makan Malam Alumni');
        assert.equal(await page.textContent('#confirm-modal-preview-meta'), 'RM 42,000.00 · Februari 2026 · Suku 1');
        assert.equal(await page.textContent('#confirm-modal-impact'), 'Jumlah terkumpul akan berubah daripada RM 78,300.00 kepada RM 36,300.00.');
        assert.equal(await page.textContent('#confirm-modal-ok-btn'), 'Padam rekod');
        await shot(page, 'delete-preview');
        await page.click('#confirm-modal-cancel-btn');

        // Takwim delete names the activity, date and place
        await page.click('#main-nav [data-view=takwim]'); await page.waitForTimeout(1200);
        await page.locator('.takwim-delete-btn').first().click();
        assert.match(await page.textContent('#confirm-modal-preview-meta'), /\d{1,2} \w+ 2026.* · /);
        await page.click('#confirm-modal-cancel-btn');
        await noWrites(page);
        assert.deepEqual(page.__errors, []);
        await ctx.close();
    },

    // Admin redesign stage 2: full-screen add forms. Saves go to the mock only.
    async 'admin forms'() {
        const { ctx, page } = await open({ admin: true, mobile: true });
        const lastItems = (kpiId) => page.evaluate((id) => {
            const t = window.__tx[window.__tx.length - 1];
            return t.d.kpis.find(k => k.id === id).details.items;
        }, kpiId);

        // Penjanaan: frequent-source chip, quarter hint, total after saving
        await page.click('#bottom-nav [data-view=penjanaan]'); await page.waitForTimeout(1500);
        await page.click('#penjanaan-add-btn'); await page.waitForTimeout(400);
        assert.equal(await page.textContent('#penjanaan-modal-subtitle'), 'Penjanaan dana 2026');
        assert.equal(await page.inputValue('#penjanaan-bulan'), '10', 'a new record starts on this month');
        assert.equal(await page.textContent('#penjanaan-quarter-hint'), 'Rekod ini masuk ke Suku 4.');
        const chips = await page.$$eval('#penjanaan-source-chips .fs-chip', c => c.map(x => x.textContent));
        assert.equal(chips.length, 4);
        await page.click('#penjanaan-source-chips .fs-chip >> nth=1');
        assert.equal(await page.inputValue('#penjanaan-sumber'), chips[1]);
        await page.fill('#penjanaan-jumlah', '1500');
        assert.match(await page.textContent('#penjanaan-summary'), /Selepas disimpan: RM 79,800\.00 \(53\.2%\)\. Baki RM 70,200\.00/);
        await page.selectOption('#penjanaan-bulan', '8');
        assert.equal(await page.textContent('#penjanaan-quarter-hint'), 'Rekod ini masuk ke Suku 3.');
        await shot(page, 'form-penjanaan');
        // Back closes the full-page form without saving
        await page.goBack(); await page.waitForTimeout(400);
        assert.equal(await page.evaluate(() => document.getElementById('penjanaan-modal').classList.contains('is-open')), false);
        assert.equal(await page.evaluate(() => window.__tx.length), 0);
        await page.click('#penjanaan-add-btn'); await page.waitForTimeout(400);
        await page.fill('#penjanaan-sumber', 'Tabung Alumni Care');
        await page.fill('#penjanaan-jumlah', '250');
        await page.click('#penjanaan-modal .form-sheet-save'); await page.waitForTimeout(1200);
        const pItems = await lastItems('pendanaan');
        const added = pItems.find(i => i.name === 'Tabung Alumni Care');
        assert.equal(added.value, 250);
        assert.equal(added.bulan, 10);

        // Takwim: status chosen from cards
        await page.click('#bottom-nav [data-view=takwim]'); await page.waitForTimeout(1200);
        await page.click('#takwim-add-btn'); await page.waitForTimeout(400);
        assert.equal(await page.$eval('input[name="takwim-status"]:checked', r => r.value), '', 'default follows the date');
        await page.fill('#takwim-title', 'Bengkel Kerjaya Alumni');
        await page.fill('#takwim-date', '2026-12-12');
        await page.click('.fs-radio:has(input[value="Ditangguhkan"])');
        await shot(page, 'form-takwim');
        await page.click('#takwim-modal .form-sheet-save'); await page.waitForTimeout(1200);
        const ev = await page.evaluate(() => window.__tx[window.__tx.length - 1].d.events.find(e => e.title === 'Bengkel Kerjaya Alumni'));
        assert.equal(ev.status, 'Ditangguhkan');
        assert.equal(ev.date, '2026-12-12');

        // Kembara: "Tambah program" opens the full form over Butiran
        await page.click('#bottom-nav [data-view=dashboard]'); await page.waitForTimeout(800);
        await page.locator('.kpi-row', { hasText: 'Kembara' }).click(); await page.waitForTimeout(500);
        await page.locator('#focus-actions .focus-action').first().click(); await page.waitForTimeout(800);
        await page.click('#add-program-btn'); await page.waitForTimeout(400);
        await page.fill('#program-name', 'Kembara Alumni Kuantan');
        await page.fill('#program-tarikh', '2026-08-15');
        await page.dispatchEvent('#program-tarikh', 'change');
        assert.match(await page.textContent('#program-info'), /masuk ke Suku 3 dan dikira sebanyak 1 program\. Sasaran tahunan: 8 program\./);
        await page.fill('#program-hadir', '64');
        await shot(page, 'form-program');
        await page.click('#program-modal .form-sheet-save'); await page.waitForTimeout(1200);
        const kItem = (await lastItems('kembara')).find(i => i.name === 'Kembara Alumni Kuantan');
        assert.deepEqual({ ...kItem, id: undefined }, { name: 'Kembara Alumni Kuantan', value: 1, bulan: 8, tarikh: '2026-08-15', hadir: 64, id: undefined });
        assert.equal(await page.evaluate(() => document.getElementById('details-modal').classList.contains('is-open')), true, 'Butiran stays open after saving');
        assert.deepEqual(page.__errors, []);
        await ctx.close();
    },

    // Butiran: full page on phones, overview on top, Back closes it
    async 'butiran page'() {
        const { ctx, page } = await open({ mobile: true });
        const openKembara = async () => {
            await page.locator('.kpi-row[data-kpi-id="kembara"]').click(); await page.waitForTimeout(400);
            await page.locator('#focus-actions .focus-action').first().click(); await page.waitForTimeout(600);
        };
        await openKembara();
        assert.equal(await page.isVisible('#details-modal'), true);
        const h = await page.$eval('#details-modal .modal-content', el => el.getBoundingClientRect().height);
        assert.ok(h >= 840, `full page expected, got ${h}px`);
        assert.equal(await page.textContent('#details-topbar-title'), 'Butiran KPI · Suku 1');
        const overview = await page.textContent('#details-overview');
        assert.match(overview, /Jumlah kehadiran\s*120 alumni/);
        assert.match(overview, /Rekod ikut suku/);
        await shot(page, 'butiran-page');
        await page.click('#details-back-btn'); await page.waitForTimeout(500);
        assert.equal(await page.evaluate(() => document.getElementById('details-modal').classList.contains('is-open')), false);
        await openKembara();
        await page.goBack(); await page.waitForTimeout(500);   // Android back gesture
        assert.equal(await page.evaluate(() => document.getElementById('details-modal').classList.contains('is-open')), false);
        assert.equal(await page.isVisible('#view-dashboard'), true, 'Back must stay in the app');
        await ctx.close();
    },

    // Reset / copy write only to the selected year, from the year before it
    async 'reset safety'() {
        let { ctx, page } = await open({ admin: true, with2025: true });
        await page.click('#re-clone-btn'); await page.waitForTimeout(300);
        assert.equal(await page.isDisabled('#confirm-modal-ok-btn'), true);
        await page.fill('#confirm-modal-input', '2025');
        assert.equal(await page.isDisabled('#confirm-modal-ok-btn'), true, 'wrong year must not unlock reset');
        await page.fill('#confirm-modal-input', '2026');
        assert.equal(await page.isDisabled('#confirm-modal-ok-btn'), false);
        const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.click('#confirm-modal-ok-btn')]);
        assert.match(dl.suggestedFilename(), /^Sandaran_KPI_2026_/);
        await page.waitForTimeout(600);
        assert.deepEqual(await page.evaluate(() => window.__writes), ['kpi-2026/q1', 'kpi-2026/q2', 'kpi-2026/q3', 'kpi-2026/q4']);
        await ctx.close();

        // Viewing 2025: its source 2024 is empty, so nothing may be written
        ({ ctx, page } = await open({ admin: true, with2025: true }));
        await page.selectOption('#year-selector', '2025'); await page.waitForTimeout(1500);
        await page.click('#re-clone-btn'); await page.fill('#confirm-modal-input', '2025');
        await page.click('#confirm-modal-ok-btn'); await page.waitForTimeout(800);
        assert.deepEqual(await page.evaluate(() => window.__writes), []);
        assert.match(await toast(page), /Tiada data KPI 2024/);
        await ctx.close();

        // Empty 2027: "Salin Struktur" copies from 2026 into 2027 only
        ({ ctx, page } = await open({ admin: true }));
        await page.selectOption('#year-selector', '2027'); await page.waitForTimeout(1500);
        assert.equal(await page.textContent('#clone-btn-label'), 'Salin Struktur 2026');
        assert.match(await page.textContent('#empty-state-desc'), /senarai program dan rekod penjanaan bermula kosong/);
        await page.click('#clone-prev-year-btn'); await page.waitForTimeout(800);
        assert.deepEqual(await page.evaluate(() => window.__writes), ['kpi-2027/q1', 'kpi-2027/q2', 'kpi-2027/q3', 'kpi-2027/q4']);
        // 2026's programmes and Penjanaan entries are records of 2026: not copied
        const q4 = await page.evaluate(() => window.__batchData.find(w => w.k === 'kpi-2027/q4').d.kpis);
        const items = (id) => q4.find(k => k.id === id).details.items;
        assert.deepEqual(items('kembara'), []);
        assert.deepEqual(items('pendanaan'), []);
        assert.deepEqual(q4.map(k => k.id), ['pendaftaran', 'program', 'pendanaan', 'kepuasan', 'kembara', 'hebahan'], 'every KPI kept');
        assert.ok(q4.every(k => k.value === 0), 'values start at 0');
        await ctx.close();
    },

    // An empty year clears the table and footer and shows guest wording
    async 'year switch'() {
        const { ctx, page } = await open({ mobile: true });
        await page.click('#actions-menu-btn'); await page.waitForTimeout(300);
        await page.click('#sheet-view-toggle-btn'); await page.waitForTimeout(500);
        await page.selectOption('#year-selector', '2027'); await page.waitForTimeout(1800);
        assert.equal(await page.evaluate(() => document.getElementById('kpi-table-container').classList.contains('hidden')), true);
        assert.equal((await page.textContent('#footer-note')).trim(), '');
        assert.equal(await page.textContent('#empty-state-title'), 'Data KPI 2027 Belum Tersedia');
        await page.selectOption('#year-selector', '2026'); await page.waitForTimeout(1800);
        assert.equal(await page.$$eval('#kpi-table-body tr', r => r.length), 6);
        await ctx.close();
    },

    // Breakdown is a horizontal bar chart; quarters not begun stay empty
    async 'charts'() {
        let { ctx, page } = await open({});
        await page.click('#show-overall-chart-btn'); await page.waitForTimeout(800);
        assert.equal(await page.textContent('#chart-modal-title'), 'Pecahan Pencapaian Suku Pertama');
        const cfg = await page.evaluate(() => { const c = Chart.getChart(document.getElementById('kpi-history-chart')); return { type: c.config.type, axis: c.options.indexAxis }; });
        assert.deepEqual(cfg, { type: 'bar', axis: 'y' });
        await shot(page, 'pecahan');
        await ctx.close();
        ({ ctx, page } = await open({ time: '2026-03-15T10:00:00' }));
        const future = await page.$$eval('.quarter-btn', bs => bs.map(b => b.classList.contains('quarter-future')));
        assert.deepEqual(future, [false, true, true, true]);
        await page.locator('.show-chart-btn').first().click(); await page.waitForTimeout(1200);
        const bars = await page.evaluate(() => Chart.getChart(document.getElementById('kpi-history-chart')).data.datasets.find(d => d.label === 'Pencapaian').data);
        assert.deepEqual(bars, [1450, null, null, null]);
        await ctx.close();
    },

    // "Simpan ke kalendar" on upcoming activities: Google link + .ics (read only)
    async 'takwim calendar'() {
        const { ctx, page } = await open({ mobile: true });
        await page.click('#bottom-nav [data-view=takwim]'); await page.waitForTimeout(1200);
        const openEvent = async (id) => {
            await page.click(`.takwim-card[data-id="${id}"]`); await page.waitForTimeout(400);
        };
        const closeEvent = async () => { await page.click('#takwim-detail-close'); await page.waitForTimeout(300); };

        // Upcoming, several days: Google Calendar link with an exclusive end date
        await openEvent('e1');
        const href = await page.getAttribute('#takwim-cal-google', 'href');
        const q = new URL(href).searchParams;
        assert.equal(q.get('action'), 'TEMPLATE');
        assert.equal(q.get('text'), 'Majlis Konvokesyen ke-27 UPSI');
        assert.equal(q.get('dates'), '20261108/20261112');
        assert.equal(q.get('location'), 'Dewan Tuanku Canselor');
        assert.match(q.get('details'), /\?tab=takwim/);
        await shot(page, 'takwim-calendar');
        const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#takwim-cal-ics')]);
        assert.match(dl.suggestedFilename(), /^majlis-konvokesyen-ke-27-upsi\.ics$/);
        const file = path.join(DL_DIR, dl.suggestedFilename());
        await dl.saveAs(file);
        const ics = fs.readFileSync(file, 'utf8');
        for (const line of ['BEGIN:VCALENDAR', 'UID:e1@kpi-pusat-alumni-upsi', 'DTSTART;VALUE=DATE:20261108',
            'DTEND;VALUE=DATE:20261112', 'SUMMARY:Majlis Konvokesyen ke-27 UPSI', 'LOCATION:Dewan Tuanku Canselor', 'END:VCALENDAR']) {
            assert.ok(ics.split('\r\n').includes(line), `missing ${line}`);
        }
        assert.ok(ics.split('\r\n').every(l => new TextEncoder().encode(l).length <= 75), 'ics lines folded at 75 octets');
        await closeEvent();

        // Today counts; past and cancelled activities offer nothing
        await openEvent('e2');
        assert.equal(await page.isVisible('#takwim-cal-google'), true, 'an activity today can still be saved');
        await closeEvent();
        await page.click('.takwim-chip[data-filter="berlangsung"]'); await page.waitForTimeout(400);
        await openEvent('p1');
        assert.equal(await page.isVisible('#takwim-cal-google'), false, 'past activity');
        await closeEvent();
        await page.click('.takwim-chip[data-filter="dibatalkan"]'); await page.waitForTimeout(400);
        await openEvent('e5');
        assert.equal(await page.isVisible('#takwim-cal-google'), false, 'cancelled activity');
        await noWrites(page);
        assert.deepEqual(page.__errors, []);
        await ctx.close();
    },

    // Legacy events keep their look; editing one moves its status to the new field
    async 'takwim status'() {
        const { ctx, page } = await open({ admin: true });
        await page.click('#main-nav [data-view=takwim]'); await page.waitForTimeout(1200);
        await page.click('.takwim-edit-btn[data-id="e3"]'); await page.waitForTimeout(400);
        assert.equal(await page.$eval('input[name="takwim-status"]:checked', r => r.value), 'Ditangguhkan');
        assert.equal(await page.inputValue('#takwim-notes'), '');
        await page.fill('#takwim-notes', 'Ke Januari 2027');
        await page.click('#takwim-modal .form-sheet-save'); await page.waitForTimeout(800);
        const events = await page.evaluate(() => window.__tx[window.__tx.length - 1].d.events);
        const e3 = events.find(e => e.id === 'e3');
        assert.equal(e3.status, 'Ditangguhkan');
        assert.equal(e3.notes, 'Ke Januari 2027');
        const e4 = events.find(e => e.id === 'e4');
        assert.equal(e4.status, undefined, 'untouched legacy events must stay as they were');
        assert.equal(e4.notes, 'Selesai, minit diedarkan');
        await ctx.close();
    },

    // "Telah Berlangsung" shows the latest 3 until expanded
    async 'takwim collapse'() {
        const { ctx, page } = await open({ mobile: true });
        await page.click('#bottom-nav [data-view=takwim]'); await page.waitForTimeout(1200);
        const count = () => page.$$eval('#view-takwim .takwim-card', c => c.length);
        assert.equal(await count(), 7);
        assert.match(await page.textContent('#takwim-past-toggle'), /Tunjuk semua \(5\)/);
        await shot(page, 'takwim', true);
        await page.click('#takwim-past-toggle'); await page.waitForTimeout(300);
        assert.equal(await count(), 9);
        await ctx.close();
    },

    // Tugasan dokumen: Dokumen button per programme in Butiran, the task
    // sheet (shared editor), the Senarai staf sheet, "Perlu tindakan" and the
    // rules guard
    async 'tugasan dokumen'() {
        const M = '#tugasan-modal';
        const R = `${M} .tg-rows .tg-row`;
        // Guests see no task buttons
        let { ctx, page } = await open({ tugasan: true });
        await page.click('.kpi-card[data-kpi-id=kembara] .show-details-btn'); await page.waitForTimeout(800);
        assert.equal(await page.$$eval('#details-list .tugasan-chip', b => b.length), 0);
        await ctx.close();

        // Admin: "Perlu tindakan" names the late task and opens the Tugasan tab filtered
        ({ ctx, page } = await open({ admin: true, tugasan: true }));
        const rows = await page.$$eval('.admin-todo-row', r => r.map(x => [x.dataset.todo, x.querySelector('.admin-todo-title').textContent, x.querySelector('.admin-todo-detail').textContent]));
        assert.deepEqual(rows, [['tugasan-lewat', '1 tugasan dokumen lewat', 'Laporan, Kembara Alumni Johor (Hafiz Rahman). Tarikh akhir 05/07/2026.']]);
        await page.click('.admin-todo-row[data-todo=tugasan-lewat] .admin-todo-action'); await page.waitForTimeout(1500);
        assert.equal(await page.isVisible('#view-tugasan'), true);
        assert.equal(await page.getAttribute('.tgv-filter[data-filter=lewat]', 'aria-pressed'), 'true');
        assert.deepEqual(await page.$$eval('.tgv-prog-name', n => n.map(x => x.textContent)), ['Kembara Alumni Johor']);
        await ctx.close();

        // Butiran, Q2: Johor has 2/3 done and its Laporan is late
        ({ ctx, page } = await open({ admin: true, tugasan: true }));
        await page.click('#pagination [data-quarter="2"]'); await page.waitForTimeout(1500);
        await page.click('.admin-row[data-kpi-id=kembara] .admin-primary-btn'); await page.waitForTimeout(1500);
        const chips = () => page.$$eval('#details-list .tugasan-chip', b => b.map(x => [x.dataset.tone, x.textContent.trim()]));
        assert.deepEqual(await chips(), [['none', 'Agih tugasan'], ['late', 'Dokumen 2/3 · 1 lewat']]);
        await shot(page, 'tugasan-butiran');

        // Open Johor's tasks: saved rows, states, links
        await page.click('#details-list li:nth-child(2) .tugasan-chip'); await page.waitForTimeout(500);
        assert.equal(await page.isVisible(M), true);
        assert.equal(await page.textContent('#tugasan-modal-title'), 'Agih tugasan');
        assert.equal(await page.textContent('#tugasan-modal-subtitle'), 'Kembara Alumni Johor');
        assert.match(await page.textContent(`${M} .tg-info`), /20\/06\/2026 hingga 21\/06\/2026/);
        assert.deepEqual(await page.$$eval(`${R} .tg-state`, s => s.map(x => x.textContent)), ['Selesai', 'Lewat 116 hari', 'Selesai']);
        assert.equal(await page.isVisible(`${M} .tg-rules-warn`), false, 'rules are live');
        assert.equal(await page.getAttribute(`${R}:nth-child(1) .tg-open`, 'href'), 'https://drive.google.com/file/d/kk-johor');
        assert.equal(await page.getAttribute(`${R}:nth-child(1) .tg-open`, 'rel'), 'noopener noreferrer');
        // What the robot did: programme folder, PIC folder, auto tick, last run
        assert.equal(await page.getAttribute(`${M} .tg-info .tg-folder`, 'href'), 'https://drive.google.com/drive/folders/F2');
        assert.match(await page.textContent(`${R}:nth-child(1) .tg-robot`), /Folder PIC dalam Google Drive\. Ditanda selesai oleh bot/);
        assert.equal(await page.$$eval(`${R} .tg-robot`, r => r.length), 1);
        assert.match(await page.textContent(`${M} .tg-robot-status`), /^Bot terakhir berjalan pada 29\/10\/2026, \d{2}:\d{2}\./);
        // Pasting the Laporan link ticks Selesai
        const laporan = `${R}:nth-child(2)`;
        await page.fill(`${laporan} .tg-link`, 'https://drive.google.com/file/d/laporan-johor');
        assert.equal(await page.isChecked(`${laporan} .tg-done`), true);
        assert.equal(await page.textContent(`${laporan} .tg-state`), 'Selesai');
        // A link that is not http(s) is refused, nothing written
        await page.fill(`${laporan} .tg-link`, 'javascript:alert(1)');
        await page.click(`${M} .form-sheet-save`); await page.waitForTimeout(400);
        assert.match(await toast(page), /mesti bermula dengan https/);
        await noWrites(page);
        await page.fill(`${laporan} .tg-link`, 'https://drive.google.com/file/d/laporan-johor');
        await shot(page, 'tugasan-sheet');
        await page.click(`${M} .form-sheet-save`); await page.waitForTimeout(800);
        assert.match(await toast(page), /Tugasan disimpan/);
        const saved = await page.evaluate(() => window.__tx.filter(t => t.k === 'tugasan/2026'));
        assert.equal(saved.length, 1);
        const johor = saved[0].d.programs.find(p => p.key === 'n:Kembara Alumni Johor|2026-06-20');
        // The robot's state, never shown in the form, survives the save
        assert.equal(johor.robot.folderId, 'F2');
        assert.equal(johor.tasks[0].robot.emelTugasan.emel, 'aminah@upsi.edu.my');
        assert.equal(johor.tasks[1].robot, undefined);
        assert.deepEqual(johor.tasks.map(t => [t.jenis, t.pic, t.selesai, t.link]), [
            ['Kertas kerja', 'st-1', true, 'https://drive.google.com/file/d/kk-johor'],
            ['Laporan', 'st-2', true, 'https://drive.google.com/file/d/laporan-johor'],
            ['Maklum balas', 'st-1', true, 'https://forms.gle/johor']
        ]);
        assert.equal(await page.evaluate(() => window.__tx.some(t => t.k.startsWith('kpi-'))), false, 'KPI documents untouched');
        const audit = await page.evaluate(() => window.__audit.map(a => [a.action, a.details.name, a.details.before && a.details.before.tasks[1].selesai]));
        assert.deepEqual(audit, [['UPDATE_TUGASAN', 'Kembara Alumni Johor', false]]);
        assert.equal(await page.$eval(M, m => m.classList.contains('is-open')), false);
        assert.deepEqual(await chips(), [['none', 'Agih tugasan'], ['done', 'Dokumen 3/3']]);
        await page.waitForTimeout(600);
        assert.equal(await page.isVisible('#admin-todo'), false, 'late task gone from Perlu tindakan');
        assert.equal(await page.isVisible('#main-nav .tugasan-nav-badge'), false, 'badge cleared');

        // Sabah has no tasks: the usual three are suggested with dates
        await page.click('#details-list li:nth-child(1) .tugasan-chip'); await page.waitForTimeout(500);
        assert.deepEqual(await page.$$eval(R, r => r.map(x => [x.querySelector('.tg-jenis').value, x.querySelector('.tg-due').value])),
            [['Kertas kerja', '2026-02-28'], ['Laporan', '2026-03-28'], ['Maklum balas', '2026-03-21']]);
        // Changing a kind moves its suggested date; adding picks an unused kind
        await page.selectOption(`${R}:nth-child(3) .tg-jenis`, 'Gambar');
        assert.equal(await page.inputValue(`${R}:nth-child(3) .tg-due`), '2026-03-17');
        await page.click(`${M} .tg-add`);
        assert.equal(await page.inputValue(`${R}:nth-child(4) .tg-jenis`), 'Maklum balas');
        await page.click(`${R}:nth-child(4) .tg-remove`);
        assert.equal(await page.$$eval(R, r => r.length), 3);
        // Senarai staf opens over the form from "Urus senarai staf"
        await page.selectOption(`${R}:nth-child(1) .tg-pic`, 'st-1');
        await page.click(`${R}:nth-child(2) .tg-staf-link`); await page.waitForTimeout(500);
        assert.equal(await page.isVisible('#staf-modal'), true);
        assert.equal(await page.textContent('#staf-modal-subtitle'), '2 staf boleh diberi tugasan');
        assert.deepEqual(await page.$$eval('#staf-rows .tg-staf-badge', b => b.map(x => x.textContent)), ['Tiada tugasan aktif', 'Tiada tugasan aktif']);
        await page.click('#staf-add');
        await page.fill('#staf-rows .tg-staf-row:nth-child(3) .tg-staf-nama', 'Siti Nur');
        assert.equal(await page.isVisible('#staf-rows .tg-staf-row:nth-child(3) .tg-staf-nota'), true, 'no email yet: warned');
        await page.fill('#staf-rows .tg-staf-row:nth-child(3) .tg-staf-emel', 'bukan-emel');
        await page.click('#staf-modal .form-sheet-save'); await page.waitForTimeout(400);
        assert.match(await toast(page), /tidak sah/);
        await page.fill('#staf-rows .tg-staf-row:nth-child(3) .tg-staf-emel', 'Siti@UPSI.edu.my');
        await shot(page, 'tugasan-staf');
        await page.click('#staf-modal .form-sheet-save'); await page.waitForTimeout(800);
        assert.match(await toast(page), /Senarai staf disimpan/);
        assert.equal(await page.$eval('#staf-modal', m => m.classList.contains('is-open')), false);
        const staf = await page.evaluate(() => window.__tx.filter(t => t.k === 'tugasan/staf').pop().d.staf);
        assert.deepEqual(staf.map(s => [s.nama, s.emel]), [['Aminah Yusof', 'aminah@upsi.edu.my'], ['Hafiz Rahman', 'hafiz@upsi.edu.my'], ['Siti Nur', 'siti@upsi.edu.my']]);
        assert.equal(await page.inputValue(`${R}:nth-child(1) .tg-pic`), 'st-1', 'choice kept after the staff save');
        assert.equal(await page.$$eval(`${R}:nth-child(2) .tg-pic option`, o => o.length), 4);
        await page.keyboard.press('Escape'); await page.waitForTimeout(300);
        assert.deepEqual(page.__errors, []);
        await ctx.close();

        // No staff yet: note at the top; its button opens Senarai staf with an empty row ready
        ({ ctx, page } = await open({ admin: true }));
        await page.click('.admin-row[data-kpi-id=kembara] .admin-primary-btn'); await page.waitForTimeout(1200);
        await page.click('#details-list li:nth-child(1) .tugasan-chip'); await page.waitForTimeout(600);
        assert.equal(await page.isVisible(`${M} .tg-staf-empty`), true);
        assert.match(await page.textContent(`${M} .tg-staf-empty`), /Senarai staf masih kosong/);
        await shot(page, 'tugasan-staf-kosong');
        await page.click(`${M} .tg-staf-go`); await page.waitForTimeout(700);
        assert.equal(await page.textContent('#staf-modal-subtitle'), 'Belum ada staf');
        assert.equal(await page.$$eval('#staf-rows .tg-staf-row', r => r.length), 1);
        assert.equal(await page.evaluate(() => document.activeElement.classList.contains('tg-staf-nama')), true);
        await page.click('#staf-add'); await page.waitForTimeout(200);
        assert.equal(await page.$$eval('#staf-rows .tg-staf-row', r => r.length), 1, 'no second blank row');
        await page.fill('#staf-rows .tg-staf-nama', 'Siti Nur');
        await page.fill('#staf-rows .tg-staf-emel', 'siti@upsi.edu.my');
        await page.click('#staf-modal .form-sheet-save'); await page.waitForTimeout(800);
        assert.equal(await page.isVisible(`${M} .tg-staf-empty`), false, 'note gone once staff exist');
        assert.equal(await page.$$eval(`${R}:nth-child(1) .tg-pic option`, o => o.map(x => x.textContent)).then(x => x.join('|')), 'Belum ditetapkan|Siti Nur');
        assert.deepEqual(page.__errors, []);
        await ctx.close();

        // Rules not deployed yet: warning in the sheet and nothing is saved
        ({ ctx, page } = await open({ admin: true, tugasan: true, rulesOpen: true }));
        await page.click('.admin-row[data-kpi-id=kembara] .admin-primary-btn'); await page.waitForTimeout(1200);
        await page.click('#details-list li:nth-child(1) .tugasan-chip'); await page.waitForTimeout(600);
        assert.equal(await page.isVisible(`${M} .tg-rules-warn`), true);
        assert.match(await page.textContent(`${M} .tg-rules-warn`), /Firebase Console/);
        await page.click(`${M} .form-sheet-save`); await page.waitForTimeout(500);
        assert.match(await toast(page), /peraturan keselamatan tugasan belum diterbitkan/);
        await noWrites(page);
        await ctx.close();

        // Phone: the sheet is a full page and its text is not cut off
        ({ ctx, page } = await open({ admin: true, tugasan: true, mobile: true }));
        await page.setViewportSize({ width: 360, height: 800 });
        await page.locator('.kpi-row').nth(4).click(); await page.waitForTimeout(500);
        await page.click('#focus-actions .focus-action'); await page.waitForTimeout(1200);
        assert.equal(await page.isVisible('#details-modal'), true);
        await page.click('#details-list li:nth-child(1) .tugasan-chip'); await page.waitForTimeout(600);
        const fit = await page.evaluate(() => {
            const m = document.getElementById('tugasan-modal');
            const cut = [...m.querySelectorAll('*')].filter(el => el.offsetParent && el.scrollWidth > el.clientWidth + 1
                && getComputedStyle(el).textOverflow === 'ellipsis');
            // Selects and date fields clip their value silently: each must be wide enough
            const narrow = [...m.querySelectorAll('.tg-pic, .tg-due, .tg-jenis')]
                .filter(el => el.getBoundingClientRect().width < 230).length;
            return { panel: m.querySelector('.form-sheet-panel').getBoundingClientRect().width, cut: cut.length, narrow, scroll: document.documentElement.scrollWidth - innerWidth };
        });
        assert.deepEqual(fit, { panel: 360, cut: 0, narrow: 0, scroll: 0 });
        await shot(page, 'tugasan-phone');
        await ctx.close();
    },

    // Dokumen awam: the admin publishes finished Laporan / Maklum balas /
    // Gambar; everyone sees them on the programme in Butiran
    async 'dokumen awam'() {
        const M = '#tugasan-modal';
        const R = `${M} .tg-rows .tg-row`;
        const pubLinks = (page) => page.$$eval('#details-list li', li => li.map(x => [...x.querySelectorAll('.dok-awam')].map(a => [a.textContent.trim(), a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel')])));
        // Guests see the published document, nothing private
        let { ctx, page } = await open({ tugasan: true });
        await page.click('#pagination [data-quarter="2"]'); await page.waitForTimeout(1500);
        await page.click('.kpi-card[data-kpi-id=kembara] .show-details-btn'); await page.waitForTimeout(1200);
        assert.deepEqual(await pubLinks(page), [[], [['Maklum balas', 'https://forms.gle/johor', '_blank', 'noopener noreferrer']]]);
        assert.equal(await page.$$eval('#details-list .tugasan-chip', b => b.length), 0);
        await shot(page, 'dokumen-awam-tetamu');
        await ctx.close();

        // Admin
        ({ ctx, page } = await open({ admin: true, tugasan: true }));
        await page.click('#pagination [data-quarter="2"]'); await page.waitForTimeout(1500);
        await page.click('.admin-row[data-kpi-id=kembara] .admin-primary-btn'); await page.waitForTimeout(1500);
        assert.deepEqual(await pubLinks(page), [[], [['Maklum balas', 'https://forms.gle/johor', '_blank', 'noopener noreferrer']]]);
        await page.click('#details-list li:nth-child(2) .tugasan-chip'); await page.waitForTimeout(500);
        const awamState = () => page.$$eval(R, r => r.map(x => {
            const l = x.querySelector('.tg-awam-label'), c = x.querySelector('.tg-awam');
            return [x.querySelector('.tg-jenis').value, !l.classList.contains('hidden'), !c.disabled, c.checked];
        }));
        // Kertas kerja can never be published; Laporan only once finished with a link
        assert.deepEqual(await awamState(), [['Kertas kerja', false, false, false], ['Laporan', true, false, false], ['Maklum balas', true, true, true]]);
        assert.match(await page.textContent(`${R}:nth-child(3) .tg-awam-note`), /Bot akan membuka perkongsian fail ini/);
        await page.fill(`${R}:nth-child(2) .tg-link`, 'https://drive.google.com/file/d/laporan-johor/view');
        assert.deepEqual((await awamState())[1], ['Laporan', true, true, false]);
        await page.check(`${R}:nth-child(2) .tg-awam`);
        assert.equal(await page.isVisible(`${R}:nth-child(2) .tg-awam-note`), true);
        await shot(page, 'dokumen-awam-admin');
        await page.click(`${M} .form-sheet-save`); await page.waitForTimeout(900);
        const pub = () => page.evaluate(() => { const w = window.__tx.filter(t => t.k === 'dokumen-awam/2026').pop(); return w && w.d.programs; });
        assert.deepEqual((await pub()).map(p => [p.name, p.docs.map(d => [d.jenis, d.link])]), [['Kembara Alumni Johor', [
            ['Laporan', 'https://drive.google.com/file/d/laporan-johor/view'], ['Maklum balas', 'https://forms.gle/johor']]]]);
        assert.ok((await pub())[0].docs.every(d => Object.keys(d).sort().join() === 'id,jenis,link'), 'public copy: kind and link only');
        await page.waitForTimeout(600);
        assert.deepEqual((await pubLinks(page))[1].map(x => x[0]), ['Laporan', 'Maklum balas'], 'Butiran shows it straight away');
        // Turning the Laporan into an attendance list drops it; unticking drops the rest
        await page.click('#details-list li:nth-child(2) .tugasan-chip'); await page.waitForTimeout(500);
        await page.selectOption(`${R}:nth-child(2) .tg-jenis`, 'Senarai kehadiran');
        assert.deepEqual((await awamState())[1], ['Senarai kehadiran', false, false, false]);
        await page.uncheck(`${R}:nth-child(3) .tg-awam`);
        await page.click(`${M} .form-sheet-save`); await page.waitForTimeout(900);
        assert.deepEqual(await pub(), []);
        const saved = await page.evaluate(() => window.__tx.filter(t => t.k === 'tugasan/2026').pop().d.programs[0].tasks.map(t => [t.jenis, !!t.awam]));
        assert.deepEqual(saved, [['Kertas kerja', false], ['Senarai kehadiran', false], ['Maklum balas', false]]);
        await page.waitForTimeout(600);
        assert.deepEqual(await pubLinks(page), [[], []]);
        assert.equal(await page.evaluate(() => window.__tx.some(t => t.k.startsWith('kpi-'))), false);
        assert.deepEqual(page.__errors, []);
        await ctx.close();
    },

    // The admin-only Tugasan tab (canvas Tugasan-*): cards, robot line,
    // Ikut program with the desktop panel, Ikut PIC, and on phones the sheet
    async 'tugasan tab'() {
        const M = '#tugasan-modal';
        const R = `${M} .tg-rows .tg-row`;
        // Guests: no tab, and the view cannot be opened
        let { ctx, page } = await open({ tugasan: true });
        assert.equal(await page.$$eval('.tugasan-nav', n => n.filter(x => !x.classList.contains('hidden')).length), 0);
        await page.evaluate(() => window.switchView('tugasan')); await page.waitForTimeout(300);
        assert.equal(await page.isVisible('#view-tugasan'), false);
        assert.equal(await page.isVisible('#view-dashboard'), true);
        await ctx.close();

        // Admin desktop
        ({ ctx, page } = await open({ admin: true, tugasan: true }));
        assert.equal(await page.textContent('#main-nav .tugasan-nav-badge'), '1');
        await page.click('#main-nav [data-view=tugasan]'); await page.waitForTimeout(1200);
        assert.equal(await page.isVisible('#view-tugasan'), true);
        const cards = () => page.$$eval('.tgv-card', c => c.map(x => [x.dataset.card, x.querySelector('.tgv-card-num').textContent]));
        assert.deepEqual(await cards(), [['lewat', '1'], ['belum', '0'], ['selesai', '2'], ['agih', '0']]);
        assert.match(await page.textContent('.tgv-robot'), /^Bot aktif\. Terakhir berjalan 29\/10\/2026, \d{2}:\d{2}\. Ia mencipta folder/);
        // Last year's late tasks are mentioned, with a way there
        assert.match(await page.textContent('.tgv-prev-note'), /Tahun 2025 masih ada 1 tugasan lewat\./);
        const progs = () => page.$$eval('.tgv-prog', p => p.map(x => [x.querySelector('.tgv-prog-name').textContent, x.querySelector('.tgv-chip').textContent]));
        assert.deepEqual(await progs(), [['Kembara Alumni Johor', '1 lewat'], ['Kembara Alumni Sabah', 'Tiada tugasan']]);
        assert.match(await page.textContent('.tgv-prog:nth-child(1) .tgv-prog-meta, .tgv-list li:nth-child(1) .tgv-prog-meta'), /^Kembara Alumni · 20\/06\/2026 hingga 21\/06\/2026 · Dokumen 2\/3$/);
        // The first programme is open in the panel, as a table
        assert.equal(await page.textContent('#tgv-panel-title'), 'Kembara Alumni Johor');
        assert.equal(await page.getAttribute('.tgv-folder-btn', 'href'), 'https://drive.google.com/drive/folders/F2');
        assert.equal(await page.isVisible('.tgv-panel .tg-thead'), true);
        assert.equal(await page.$$eval('.tgv-panel .tg-row', r => r.length), 3);
        const rowTops = await page.$$eval('.tgv-panel .tg-row:nth-child(1) :is(.tg-jenis, .tg-pic, .tg-due, .tg-link)', els => els.map(e => Math.round(e.getBoundingClientRect().top)));
        assert.equal(new Set(rowTops).size, 1, 'a task is one table row');
        await shot(page, 'tugasan-tab-desktop', true);
        // Cards filter the list, and toggle off again
        await page.click('.tgv-card[data-card=selesai]'); await page.waitForTimeout(200);
        assert.deepEqual(await progs(), []);
        assert.match(await page.textContent('.tgv-list-col .tgv-empty'), /Tiada program dalam tapisan ini/);
        await page.click('.tgv-card[data-card=selesai]'); await page.waitForTimeout(200);
        assert.equal((await progs()).length, 2);
        // Leaving an edited panel asks first
        await page.click('.tgv-list li:nth-child(2) .tgv-prog'); await page.waitForTimeout(400);
        assert.equal(await page.textContent('#tgv-panel-title'), 'Kembara Alumni Sabah');
        await page.selectOption('.tgv-panel .tg-row:nth-child(1) .tg-pic', 'st-2');
        await page.click('.tgv-list li:nth-child(1) .tgv-prog'); await page.waitForTimeout(300);
        assert.equal(await page.isVisible('#confirm-modal'), true);
        await page.click('#confirm-modal-cancel-btn'); await page.waitForTimeout(200);
        assert.equal(await page.textContent('#tgv-panel-title'), 'Kembara Alumni Sabah');
        assert.equal(await page.inputValue('.tgv-panel .tg-row:nth-child(1) .tg-pic'), 'st-2', 'edit kept');
        await page.click('.tgv-list li:nth-child(1) .tgv-prog'); await page.waitForTimeout(300);
        await page.click('#confirm-modal-ok-btn'); await page.waitForTimeout(400);
        assert.equal(await page.textContent('#tgv-panel-title'), 'Kembara Alumni Johor');
        await noWrites(page);

        // Ikut PIC
        await page.click('.tgv-seg [data-mode=pic]'); await page.waitForTimeout(300);
        const pics = () => page.$$eval('.tgv-pic', c => c.map(x => [x.querySelector('h3').textContent, x.querySelector('.tgv-pic-head .tgv-chip').textContent]));
        assert.deepEqual(await pics(), [['Hafiz Rahman', '1 lewat'], ['Aminah Yusof', 'Semua selesai']]);
        assert.deepEqual(await page.$$eval('.tgv-pic:nth-child(1) .tgv-task', t => t.map(x => x.innerText.replace(/\s+/g, ' ').trim())),
            ['Laporan Kembara Alumni Johor Lewat 116 hari 05/07/2026']);
        assert.equal(await page.$$eval('.tgv-pic:nth-child(2) .tgv-task', t => t.length), 0, 'done tasks hidden');
        await page.click('.tgv-pic:nth-child(2) [data-toggle]'); await page.waitForTimeout(200);
        assert.equal(await page.$$eval('.tgv-pic:nth-child(2) .tgv-task', t => t.length), 2);
        // Filters sit apart from the cards; "Lewat" is the label (owner's wording)
        assert.deepEqual(await page.$$eval('.tgv-filter[data-pic-filter]', b => b.map(x => x.firstChild.textContent.trim())), ['Semua staf', 'Lewat', 'Tanpa tugasan']);
        const gapPx = await page.evaluate(() => document.querySelector('.tgv-pics').getBoundingClientRect().top - document.querySelector('.tgv-body > .tgv-filters').getBoundingClientRect().bottom);
        assert.ok(gapPx >= 12, `filters ${gapPx}px from the cards`);
        await page.click('.tgv-filter[data-pic-filter=lewat]'); await page.waitForTimeout(200);
        assert.deepEqual((await pics()).map(p => p[0]), ['Hafiz Rahman']);
        await shot(page, 'tugasan-tab-pic', true);
        // A task opens its programme in the panel
        await page.click('.tgv-pic:nth-child(1) .tgv-task'); await page.waitForTimeout(400);
        assert.equal(await page.getAttribute('.tgv-seg [data-mode=program]', 'aria-pressed'), 'true');
        assert.equal(await page.textContent('#tgv-panel-title'), 'Kembara Alumni Johor');

        // Saving from the panel: one write, counts and badge follow
        await page.fill('.tgv-panel .tg-row:nth-child(2) .tg-link', 'https://drive.google.com/file/d/laporan-johor');
        await page.click('.tgv-panel .tg-save'); await page.waitForTimeout(800);
        assert.match(await toast(page), /Tugasan disimpan/);
        assert.equal(await page.evaluate(() => window.__tx.filter(t => t.k === 'tugasan/2026').length), 1);
        assert.deepEqual(await cards(), [['lewat', '0'], ['belum', '0'], ['selesai', '3'], ['agih', '0']]);
        assert.equal(await page.isVisible('#main-nav .tugasan-nav-badge'), false);
        assert.deepEqual(page.__errors, []);
        await ctx.close();

        // "Lihat 2025" switches the year and stays on the tab
        ({ ctx, page } = await open({ admin: true, tugasan: true }));
        await page.click('#main-nav [data-view=tugasan]'); await page.waitForTimeout(1200);
        await page.click('.tgv-prev-note [data-goto-year]'); await page.waitForTimeout(1800);
        assert.equal(await page.inputValue('#year-selector'), '2025');
        assert.equal(await page.isVisible('#view-tugasan'), true);
        assert.equal(await page.textContent('.tgv .page-eyebrow'), 'Admin · Program 2025');
        assert.equal(await page.$$eval('.tgv-prev-note', n => n.length), 0, 'no note for a past year');
        await noWrites(page);
        await ctx.close();

        // Programmes near today with no tasks are "Belum diagih"; Perlu tindakan opens that filter
        ({ ctx, page } = await open({ admin: true, tugasan: true, todos: true }));
        await page.click('.admin-todo-row[data-todo=tugasan-agih] .admin-todo-action'); await page.waitForTimeout(1500);
        assert.equal(await page.getAttribute('.tgv-filter[data-filter=agih]', 'aria-pressed'), 'true');
        assert.deepEqual(await progs(), [['Kembara Alumni Perak', 'Belum diagih']]);
        assert.equal(await page.textContent('.tgv-card[data-card=agih] .tgv-card-num'), '1');
        await ctx.close();

        // Phone: bottom tab, list only, a row opens the full-page sheet;
        // Senarai staf stacks on top and Back closes one sheet at a time
        ({ ctx, page } = await open({ admin: true, tugasan: true, mobile: true }));
        await page.setViewportSize({ width: 360, height: 800 });
        assert.equal(await page.textContent('#bottom-nav .tugasan-nav-badge'), '1');
        await page.click('#bottom-nav [data-view=tugasan]'); await page.waitForTimeout(1200);
        assert.equal(await page.isVisible('.tgv-panel'), false);
        const fit = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert.equal(fit, 0, 'no sideways scroll');
        await shot(page, 'tugasan-tab-phone', true);
        await page.click('.tgv-list li:nth-child(1) .tgv-prog'); await page.waitForTimeout(600);
        assert.equal(await page.isVisible(M), true);
        assert.equal(await page.textContent('#tugasan-modal-subtitle'), 'Kembara Alumni Johor');
        await page.click(`${R}:nth-child(1) .tg-staf-link`); await page.waitForTimeout(500);
        assert.equal(await page.isVisible('#staf-modal'), true);
        await page.goBack(); await page.waitForTimeout(500);
        assert.equal(await page.isVisible('#staf-modal'), false, 'Back closes Senarai staf');
        assert.equal(await page.isVisible(M), true, 'the task form stays');
        await page.goBack(); await page.waitForTimeout(500);
        assert.equal(await page.isVisible(M), false);
        assert.equal(await page.isVisible('#view-tugasan'), true, 'still in the app');
        await page.click('.tgv-seg [data-mode=pic]'); await page.waitForTimeout(300);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
        await shot(page, 'tugasan-tab-phone-pic', true);
        await noWrites(page);
        assert.deepEqual(page.__errors, []);
        await ctx.close();
    },


    // Backup only reads; deletes and edits leave a copy in the audit log
    async 'backup and audit'() {
        const { ctx, page } = await open({ admin: true });
        const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click('#backup-download-btn')]);
        fs.mkdirSync(DL_DIR, { recursive: true });
        const file = path.join(DL_DIR, dl.suggestedFilename());
        await dl.saveAs(file);
        const json = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.deepEqual(Object.keys(json.years), ['2026']);
        assert.deepEqual(Object.keys(json.years['2026'].kpi), ['q1', 'q2', 'q3', 'q4']);
        await noWrites(page);

        // Admin desktop: the table's "Urus rekod" opens Butiran (admin-table.js)
        await page.click('.admin-row[data-kpi-id=pendanaan] .admin-primary-btn'); await page.waitForTimeout(500);
        await page.locator('.delete-breakdown-item-btn').first().click(); await page.waitForTimeout(300);
        await page.click('#confirm-modal-ok-btn'); await page.waitForTimeout(800);
        let last = await page.evaluate(() => window.__audit[window.__audit.length - 1]);
        assert.equal(last.details.deleted.name, 'Sumbangan Majlis Makan Malam Alumni');
        await page.keyboard.press('Escape'); await page.waitForTimeout(300);

        await page.click('.admin-row[data-kpi-id=pendaftaran] .admin-primary-btn'); await page.waitForTimeout(400);
        await page.fill('#input-modal-field', '1500'); await page.click('#input-modal-ok-btn'); await page.waitForTimeout(800);
        last = await page.evaluate(() => window.__audit[window.__audit.length - 1]);
        assert.equal(last.details.oldValue, 1450);
        assert.equal(last.details.newValue, 1500);

        await page.click('.admin-row[data-kpi-id=program] .admin-icon-btn[data-click=".settings-btn"]'); await page.waitForTimeout(400);
        await page.click('#delete-kpi-btn'); await page.waitForTimeout(300);
        await page.click('#confirm-modal-ok-btn'); await page.waitForTimeout(800);
        last = await page.evaluate(() => window.__audit[window.__audit.length - 1]);
        assert.equal(last.action, 'DELETE_KPI');
        assert.deepEqual(Object.keys(last.details.deleted), ['q1', 'q2', 'q3', 'q4']);
        await ctx.close();
    },

    // The full backup also carries Tugasan dokumen (+ its public copy), the
    // staff list and the whole asset check. Reads only. A private part this
    // account cannot read is named in the file and the toast; the rest saves.
    async 'full backup private data'() {
        const save = async (page) => {
            const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), page.click('#backup-download-btn')]);
            fs.mkdirSync(DL_DIR, { recursive: true });
            const file = path.join(DL_DIR, 'penuh-' + dl.suggestedFilename());
            await dl.saveAs(file);
            await page.waitForTimeout(200);
            return JSON.parse(fs.readFileSync(file, 'utf8'));
        };
        let { ctx, page } = await open({ admin: true, tugasan: true, aset: true });
        let json = await save(page);
        assert.deepEqual(Object.keys(json.years), ['2025', '2026']);
        assert.deepEqual(Object.keys(json.years['2025']), ['tugasan']);
        assert.deepEqual(Object.keys(json.years['2026']), ['kpi', 'takwim', 'meta', 'tugasan', 'dokumenAwam']);
        assert.equal(json.years['2026'].tugasan.programs[0].name, 'Kembara Alumni Johor');
        assert.equal(json.years['2026'].tugasan.programs[0].tasks.length, 3);
        assert.equal(json.years['2026'].dokumenAwam.programs[0].docs[0].link, 'https://forms.gle/johor');
        assert.deepEqual(json.tugasanStaf.staf.map(s => s.nama), ['Aminah Yusof', 'Hafiz Rahman']);
        assert.equal(Object.keys(json.aset.aset).length, 8);
        assert.equal(json.aset.aset[encodeURIComponent('KK/15/03/6940/107011')].keterangan, 'RAK CD');
        assert.deepEqual(Object.keys(json.aset.bilik), ['PP-AB-02-03', 'PP-AB-02-04', 'PP-AS-02-14']);
        assert.equal(json.aset.tetapan.umum.kitaran_aktif, 'k-1');
        assert.deepEqual(Object.keys(json.aset.kitaran), ['k-0', 'k-1']);
        assert.equal(json.aset.semakan['k-1'][encodeURIComponent('030-PO210700064-A00001')].catatan, 'Skrin retak');
        assert.equal(Object.keys(json.aset.semakan['k-0']).length, 2);
        assert.deepEqual(json.tidakDisertakan, []);
        // 6 KPI/Takwim/meta + 2 tugasan + 1 dokumen awam + 1 staf + 8 aset
        // + 3 bilik + 1 tetapan + 2 kitaran + 4 semakan
        assert.equal(await toast(page), 'Sandaran dimuat turun (2 tahun, 28 dokumen).');
        await noWrites(page);
        assert.deepEqual(await asetOps(page), []);
        assert.deepEqual(page.__errors, []);
        await ctx.close();

        ({ ctx, page } = await open({ admin: true, tugasan: true, aset: true, asetDenied: true }));
        json = await save(page);
        assert.equal(json.aset, null);
        assert.deepEqual(json.tidakDisertakan, ['data aset']);
        assert.equal(json.years['2026'].tugasan.programs.length, 1);
        assert.equal(await toast(page), 'Sandaran dimuat turun (2 tahun, 10 dokumen), tetapi data aset tidak dapat dibaca dan tiada dalam fail.');
        await noWrites(page);
        assert.deepEqual(page.__errors, []);
        await ctx.close();
    },

    // SESSION persistence on login, idle logout after 30 minutes
    async 'admin session'() {
        let { ctx, page } = await open({});
        await page.click('#admin-login-btn');
        await page.fill('#email-input', 'a@upsi.edu.my'); await page.fill('#password-input', 'x');
        await page.press('#password-input', 'Enter'); await page.waitForTimeout(800);
        assert.deepEqual(await page.evaluate(() => window.__persist), ['session']);
        await ctx.close();

        ({ ctx, page } = await open({ admin: true, clock: 'install' }));
        assert.deepEqual(await page.evaluate(() => window.__persist), ['session']);
        await page.clock.runFor(27 * 60 * 1000);
        await page.mouse.click(700, 600);                       // activity resets the timer
        await page.clock.runFor(10 * 60 * 1000);
        assert.equal(await isAdminOn(page), true);
        await page.clock.runFor(18 * 60 * 1000 + 5000);
        assert.match(await toast(page), /dilog keluar dalam 2 minit/);
        const nav = page.waitForEvent('framenavigated', { timeout: 15000 }).catch(() => null);
        await page.clock.runFor(2 * 60 * 1000 + 5000);
        await nav; await page.clock.runFor(5000); await page.waitForTimeout(500);
        assert.equal(await isAdminOn(page), false);
        assert.match(await toast(page), /dilog keluar secara automatik/);
        await ctx.close();
    },

    // Wrong password message, then lockout after three tries
    // Two admin accounts (js/auth.js ADMIN_EMAILS); any other signed-in email is not admin
    async 'admin accounts'() {
        for (const [email, admin] of [['fahman@upsi.edu.my', true], ['alumni@upsi.edu.my', true], ['orang.lain@upsi.edu.my', false]]) {
            const { ctx, page } = await open({ admin: true, adminEmail: email });
            assert.equal(await isAdminOn(page), admin, email);
            assert.equal(await page.evaluate(() => document.body.classList.contains('admin-desk-on')), admin, email);
            await noWrites(page);
            await ctx.close();
        }
    },

    async 'login form'() {
        const { ctx, page } = await open({ mobile: true });
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await page.click('#admin-login-btn'); await page.waitForTimeout(500);
        assert.equal(await page.evaluate(() => document.activeElement.id), 'email-input');
        await page.press('#email-input', 'Enter'); await page.waitForTimeout(200);
        assert.equal(await page.textContent('#login-feedback'), 'Sila isi emel dan kata laluan.');
        await page.fill('#email-input', 'a@upsi.edu.my');
        for (let i = 0; i < 3; i++) {
            await page.fill('#password-input', 'x');
            await page.press('#password-input', 'Enter'); await page.waitForTimeout(700);
        }
        assert.match(await page.textContent('#login-feedback'), /Terlalu banyak cubaan gagal/);
        assert.equal(await page.isDisabled('#password-input'), true);
        await ctx.close();
    },

    // Audit log viewer pages and never writes
    async 'history viewer'() {
        const { ctx, page } = await open({ admin: true });
        await page.click('#history-open-btn'); await page.waitForTimeout(800);
        assert.equal(await page.$$eval('#history-list li', l => l.length), 30);
        const first = await page.$eval('#history-list li', l => l.innerText);
        assert.match(first, /Kemas kini nilai/);
        assert.match(first, /4,600 → 4,900/);
        const second = await page.$$eval('#history-list li', l => l[1].innerText);
        assert.match(second, /RM 5,000/);
        await shot(page, 'history');
        await page.click('#history-more-btn'); await page.waitForTimeout(600);
        assert.equal(await page.$$eval('#history-list li', l => l.length), 39);
        await noWrites(page);
        await ctx.close();
    },

    // "Pulihkan" in Sejarah Perubahan puts a deleted record back (writes go to
    // the mock only). Duplicates, other years and old id-only entries refused.
    async 'history restore'() {
        const { ctx, page } = await open({ admin: true });
        await page.click('#history-open-btn'); await page.waitForTimeout(800);
        const row = (id) => `#history-list li[data-entry-id="${id}"]`;
        const tx = () => page.evaluate(() => window.__tx.length);
        // Only deletes with a copy offer it; another year explains instead
        assert.equal(await page.isVisible(row('a5') + ' .history-restore-btn'), false, 'id-only delete has no copy');
        assert.match(await page.textContent(row('r2')), /Tukar tahun kepada 2025 untuk memulihkan/);
        assert.equal(await page.isVisible(row('r2') + ' .history-restore-btn'), false);

        // Cancel writes nothing
        await page.click(row('a2') + ' .history-restore-btn'); await page.waitForTimeout(300);
        assert.equal(await page.textContent('#confirm-modal-title'), 'Pulihkan rekod ini?');
        assert.equal(await page.textContent('#confirm-modal-preview-title'), 'Tajaan Syarikat ABC');
        assert.match(await page.textContent('#confirm-modal-preview-meta'), /RM 5,000 · .* · Suku 3 2026/);
        assert.equal(await page.evaluate(() => document.getElementById('confirm-modal').classList.contains('confirm-safe')), true);
        await shot(page, 'history-restore-confirm');
        await page.click('#confirm-modal-cancel-btn');
        await noWrites(page);

        // Breakdown record: back into Q3 and Q4 through the normal add path
        await page.click(row('a2') + ' .history-restore-btn'); await page.waitForTimeout(300);
        await page.click('#confirm-modal-ok-btn'); await page.waitForTimeout(1200);
        let writes = await page.evaluate(() => window.__tx.map(t => t.k));
        assert.deepEqual(writes, ['kpi-2026/q3', 'kpi-2026/q4']);
        const q4Items = await page.evaluate(() => window.__tx[1].d.kpis.find(k => k.id === 'pendanaan').details.items.map(i => i.name));
        assert.ok(q4Items.includes('Tajaan Syarikat ABC'));
        let audit = await page.evaluate(() => window.__audit[window.__audit.length - 1]);
        assert.equal(audit.details.action, 'add');
        assert.equal(audit.details.restoredFrom, 'a2');
        assert.equal(await toast(page), 'Rekod dipulihkan.');
        assert.match(await page.textContent(row('a2')), /Sudah dipulihkan/);

        // Takwim activity: same id comes back
        await page.click(row('a3') + ' .history-restore-btn'); await page.waitForTimeout(300);
        await page.click('#confirm-modal-ok-btn'); await page.waitForTimeout(1200);
        const ev = await page.evaluate(() => window.__tx[window.__tx.length - 1]);
        assert.equal(ev.k, 'takwim-2026/main');
        assert.ok(ev.d.events.some(e => e.id === 'e9' && e.title === 'Bengkel Alumni'));
        audit = await page.evaluate(() => window.__audit[window.__audit.length - 1]);
        assert.deepEqual([audit.action, audit.details.restoredFrom], ['RESTORE_TAKWIM', 'a3']);

        // Whole KPI: each quarter gets its own copy back
        const before = await tx();
        await page.click(row('r1') + ' .history-restore-btn'); await page.waitForTimeout(300);
        assert.match(await page.textContent('#confirm-modal-preview-meta'), /KPI penuh bersama butirannya · Suku 1, Suku 2, Suku 3, Suku 4 2026/);
        await page.click('#confirm-modal-ok-btn'); await page.waitForTimeout(1200);
        const kpiWrites = await page.evaluate((n) => window.__tx.slice(n).map(t => [t.k, t.d.kpis.find(k => k.id === 'kpi-lama').value]), before);
        assert.deepEqual(kpiWrites, [['kpi-2026/q1', 2], ['kpi-2026/q2', 4], ['kpi-2026/q3', 6], ['kpi-2026/q4', 6]]);
        audit = await page.evaluate(() => window.__audit[window.__audit.length - 1]);
        assert.deepEqual([audit.action, audit.details.restoredFrom], ['RESTORE_KPI', 'r1']);

        // A record that is still there: refused, nothing written
        const beforeDup = await tx();
        await page.click(row('r3') + ' .history-restore-btn'); await page.waitForTimeout(300);
        await page.click('#confirm-modal-ok-btn'); await page.waitForTimeout(1200);
        assert.equal(await tx(), beforeDup);
        assert.equal(await toast(page), 'Rekod ini sudah ada. Tiada apa yang ditambah.');
        assert.deepEqual(page.__errors, []);
        await ctx.close();
    },

    // Firebase SDK unreachable: explain and offer a reload
    async 'boot error'() {
        const { ctx, page } = await open({ blockFirebase: true, mobile: true });
        assert.equal(await page.isVisible('#boot-error'), true);
        assert.equal(await page.isVisible('#admin-login-btn'), false);
        await ctx.close();
    },

    // Offline: the notice says when the data on screen was last fetched
    async 'offline notice'() {
        const { ctx, page } = await open({ mobile: true });
        assert.equal(await page.isVisible('#offline-banner'), false);
        await ctx.setOffline(true); await page.waitForTimeout(300);
        assert.equal(await page.isVisible('#offline-banner'), true);
        assert.match(await page.textContent('#offline-sync-text'), /29\/10\/2026, 10:00 PG/);
        await shot(page, 'offline');
        await ctx.setOffline(false); await page.waitForTimeout(300);
        assert.equal(await page.isVisible('#offline-banner'), false);
        await ctx.close();
    },

    // Poster sambutan. No poster is set in the app now (welcome.js WELCOME =
    // null): nothing shows, even on the old audit day or with ?sambutan=1.
    // The layout checks run on a test poster for 12-13/11/2026: welcome.js
    // served with a test entry, and an SVG of the poster's size as the image.
    async 'welcome poster'() {
        const POSTER = 'poster-ujian.svg';
        const track = (page) => { const reqs = []; page.on('request', r => { if (r.url().includes(POSTER)) reqs.push(r.url()); }); return reqs; };
        const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'welcome.js'), 'utf8');
        if (/const WELCOME = null;/.test(src)) {
            for (const opts of [{ time: '2026-11-13T08:30:00' }, { path: '/index.html?sambutan=1' }]) {
                const { ctx, page } = await open(opts);
                const images = [];
                page.on('request', r => { if (r.url().includes('/images/sambutan')) images.push(r.url()); });
                await page.reload(); await page.waitForTimeout(1500);
                assert.equal(await page.isVisible('#welcome-overlay'), false, `poster shown with ${JSON.stringify(opts)}`);
                assert.equal(await page.getAttribute('#welcome-poster', 'src'), null);
                assert.deepEqual(images, []);
                assert.equal(await page.evaluate(() => document.body.classList.contains('modal-open')), false);
                assert.deepEqual(page.__errors, []);
                await ctx.close();
            }
        }
        const TEST_POSTER = {
            key: 'ujian-2026', from: '2026-11-12', until: '2026-11-13', image: 'images/' + POSTER,
            kicker: 'Lawatan ujian · Jumaat, 13/11/2026', title: 'Selamat datang ke Pusat Alumni UPSI',
            text: 'Terima kasih atas kunjungan sempena lawatan ujian ISO 9001:2015.',
            note: 'Prestasi KPI Pusat Alumni 2026', alt: 'Poster ujian lawatan pada 13 November 2026'
        };
        const testSrc = src.replace(/const WELCOME = (?:null|\{[\s\S]*?\n\});/, `const WELCOME = ${JSON.stringify(TEST_POSTER)};`);
        assert.notEqual(testSrc, src, 'welcome.js has no WELCOME entry to swap for the test poster');
        const routes = [
            ['**/js/welcome.js*', (route) => route.fulfill({ body: testSrc, contentType: 'application/javascript' })],
            ['**/images/' + POSTER, (route) => route.fulfill({ contentType: 'image/svg+xml',
                body: '<svg xmlns="http://www.w3.org/2000/svg" width="1414" height="2000"><rect width="1414" height="2000" fill="#1747A6"/></svg>' })]
        ];
        // Outside the dates: hidden, and the image is never downloaded
        for (const time of ['2026-10-29T10:00:00', '2026-11-11T23:59:00', '2026-11-14T00:00:30']) {
            const { ctx, page } = await open({ time, routes });
            assert.equal(await page.isVisible('#welcome-overlay'), false, `poster shown on ${time}`);
            assert.equal(await page.getAttribute('#welcome-poster', 'src'), null);
            await ctx.close();
        }
        // Audit day, desktop: shown with alt text, the dashboard loaded behind it
        let { ctx, page } = await open({ time: '2026-11-13T08:30:00', routes });
        assert.equal(await page.isVisible('#welcome-overlay'), true);
        assert.equal(await page.getAttribute('#welcome-poster', 'alt'), TEST_POSTER.alt);
        assert.equal(await page.evaluate(() => document.activeElement.id), 'welcome-enter-btn');
        assert.equal(await page.evaluate(() => document.body.classList.contains('modal-open')), true);
        const fit = await page.evaluate(() => {
            const r = document.getElementById('welcome-poster').getBoundingClientRect();
            const b = document.getElementById('welcome-enter-btn').getBoundingClientRect();
            return { ratio: r.width / r.height, bottom: b.bottom, loaded: document.getElementById('welcome-poster').naturalWidth };
        });
        assert.ok(Math.abs(fit.ratio - 1414 / 2000) < 0.01, 'poster keeps its ratio');
        assert.ok(fit.bottom <= 900, 'button visible without scrolling');
        assert.equal(fit.loaded, 1414);
        assert.equal(await page.textContent('#welcome-title'), 'Selamat datang ke Pusat Alumni UPSI');
        assert.equal(await page.textContent('#welcome-kicker'), TEST_POSTER.kicker);
        assert.equal(await page.textContent('#welcome-text'), TEST_POSTER.text);
        await shot(page, 'welcome-desktop');
        // Projector sizes: words beside the poster, whole poster and button on screen
        const layout = () => page.evaluate(() => {
            const r = (id) => document.getElementById(id).getBoundingClientRect();
            const p = r('welcome-poster'), t = r('welcome-title'), b = r('welcome-enter-btn');
            return { beside: t.left >= p.right && t.width > 200, top: p.top, bottom: p.bottom, btn: b.bottom,
                overflow: document.getElementById('welcome-overlay').scrollWidth - innerWidth };
        });
        for (const [width, height] of [[1366, 768], [1280, 720], [1024, 768]]) {
            await page.setViewportSize({ width, height }); await page.waitForTimeout(250);
            const l = await layout();
            assert.ok(l.beside, `words not beside the poster at ${width}x${height}`);
            assert.ok(l.top >= 0 && l.bottom <= height, `poster cut off at ${width}x${height}`);
            assert.ok(l.btn <= height, `button off screen at ${width}x${height}`);
            assert.ok(l.overflow <= 0, `overlay wider than ${width}px`);
            if (width === 1024) await shot(page, 'welcome-1024');
        }
        await page.setViewportSize({ width: 1366, height: 900 }); await page.waitForTimeout(250);
        await page.click('#welcome-enter-btn'); await page.waitForTimeout(200);
        assert.equal(await page.isVisible('#welcome-overlay'), false);
        assert.equal(await page.evaluate(() => document.body.classList.contains('modal-open')), false);
        assert.match(await page.textContent('#stat-good'), /^\d+$/, 'dashboard loaded behind the poster');
        // Same tab again: not shown a second time
        await page.reload(); await page.waitForTimeout(1500);
        assert.equal(await page.isVisible('#welcome-overlay'), false, 'shown twice in one session');
        await noWrites(page);
        assert.deepEqual(page.__errors, []);
        await ctx.close();
        // Phone, day before: full width, button on screen; Escape closes it
        ({ ctx, page } = await open({ mobile: true, time: '2026-11-12T09:00:00', routes }));
        const reqs = track(page);
        assert.equal(await page.isVisible('#welcome-overlay'), true);
        const phone = await page.evaluate(() => ({
            w: document.getElementById('welcome-poster').getBoundingClientRect().width,
            bottom: document.getElementById('welcome-enter-btn').getBoundingClientRect().bottom,
            overflow: document.documentElement.scrollWidth - innerWidth
        }));
        assert.ok(Math.abs(phone.w - (390 - 32)) < 1, `poster ${phone.w}px wide`);
        // Phone: date line and button only; the heading stays for screen readers
        assert.equal(await page.isVisible('#welcome-kicker'), true);
        assert.ok(await page.evaluate(() => document.getElementById('welcome-title').getBoundingClientRect().width <= 1), 'heading shown on the phone');
        assert.equal(await page.getAttribute('#welcome-overlay', 'aria-labelledby'), 'welcome-title');
        assert.ok(phone.bottom <= 844, 'button visible on the phone');
        assert.equal(phone.overflow, 0);
        await shot(page, 'welcome-phone');
        await page.keyboard.press('Escape'); await page.waitForTimeout(200);
        assert.equal(await page.isVisible('#welcome-overlay'), false);
        assert.equal(reqs.length, 0, 'no extra poster download after load');
        await ctx.close();
        // ?sambutan=1 shows it on any day; a click beside the poster closes it
        ({ ctx, page } = await open({ path: '/index.html?sambutan=1', routes }));
        assert.equal(await page.isVisible('#welcome-overlay'), true);
        await page.mouse.click(40, 450); await page.waitForTimeout(200);
        assert.equal(await page.isVisible('#welcome-overlay'), false);
        await ctx.close();
    },

    // Install sheet on beforeinstallprompt; "Bukan sekarang" holds for the session
    async 'install sheet'() {
        const { ctx, page } = await open({ mobile: true });
        const fire = () => page.evaluate(() => {
            const e = new Event('beforeinstallprompt');
            e.prompt = () => { window.__prompted = true; };
            e.userChoice = Promise.resolve({ outcome: 'accepted' });
            window.dispatchEvent(e);
        });
        await fire(); await page.waitForTimeout(400);
        assert.equal(await page.isVisible('#install-prompt'), true);
        await shot(page, 'install-sheet');
        await page.click('#install-app-btn'); await page.waitForTimeout(300);
        assert.equal(await page.evaluate(() => window.__prompted), true);
        assert.equal(await page.isVisible('#install-prompt'), false);
        await fire(); await page.waitForTimeout(300);
        await page.click('#install-close-btn'); await page.waitForTimeout(200);
        await fire(); await page.waitForTimeout(300);
        assert.equal(await page.isVisible('#install-prompt'), false, 'dismissed sheet must not come back this session');
        await ctx.close();
    },

    // iPhone Safari gets the three-step guide, arrow pointing at Share
    async 'ios install guide'() {
        const { ctx, page } = await open({
            mobile: true,
            userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'
        });
        await page.waitForTimeout(800);
        assert.equal(await page.isVisible('#ios-install-modal'), true);
        assert.equal(await page.isVisible('.ios-guide-arrow'), true);
        await shot(page, 'ios-guide');
        await page.click('#ios-guide-ok'); await page.waitForTimeout(200);
        assert.equal(await page.isVisible('#ios-install-modal'), false);
        await ctx.close();
    },

    // Manifest shortcut ?tab=takwim opens straight on Takwim
    async 'shortcut deep link'() {
        const { ctx, page } = await open({ mobile: true, path: '/index.html?tab=takwim' });
        assert.equal(await page.isVisible('#view-takwim'), true);
        assert.equal(await page.isVisible('#view-dashboard'), false);
        assert.equal(await page.getAttribute('#bottom-nav [data-view=takwim]', 'aria-selected'), 'true');
        await ctx.close();
    },

    // ===================== TAB ASET =====================
    // Who sees the tab: guests never; farhiah@ (aset only) sees it without
    // any admin tools; the admins see it beside Tugasan; anyone else is out
    async 'aset access by role'() {
        let { ctx, page } = await open({ aset: true });
        assert.equal(await page.isVisible('#main-nav [data-view=aset]'), false);
        await page.evaluate(() => window.switchView('aset')); await page.waitForTimeout(300);
        assert.equal(await page.isVisible('#view-aset'), false);
        assert.equal(await page.isVisible('#view-dashboard'), true);
        await ctx.close();

        ({ ctx, page } = await open(FARHIAH));
        assert.match(await toast(page), /Selamat datang \(farhiah@upsi\.edu\.my\)/);
        assert.equal(await page.isVisible('#main-nav [data-view=aset]'), true);
        assert.equal(await page.isVisible('#main-nav [data-view=tugasan]'), false);
        assert.equal(await isAdminOn(page), true, 'signed in: logout button shown');
        assert.match(await page.textContent('#mode-indicator'), /Mod Aset/);
        assert.equal(await page.evaluate(() => [...document.querySelectorAll('.edit-kpi-btn, .settings-btn')].filter(b => b.offsetParent).length), 0,
            'no admin KPI tools for the aset account');
        assert.ok((await page.evaluate(() => window.__persist)).includes('session'));
        await page.evaluate(() => window.switchView('tugasan')); await page.waitForTimeout(300);
        assert.equal(await page.isVisible('#view-tugasan'), false);
        await openAsetTab(page);
        assert.match(await page.textContent('#view-aset .asv-progress'), /2 \/ 7 diimbas/);
        assert.match(await page.textContent('#view-aset .asv-lead'), /Semakan 2\/2026/);
        await shot(page, 'aset-rooms', true);
        await noWrites(page);
        assert.deepEqual(await asetOps(page), []);
        await ctx.close();

        ({ ctx, page } = await open(FAHMAN));
        assert.equal(await page.isVisible('#main-nav [data-view=aset]'), true);
        assert.equal(await page.isVisible('#main-nav [data-view=tugasan]'), true);
        await ctx.close();

        ({ ctx, page } = await open({ admin: true, adminEmail: 'orang@upsi.edu.my' }));
        assert.match(await toast(page), /tiada kebenaran/);
        assert.equal(await page.isVisible('#main-nav [data-view=aset]'), false);
        await ctx.close();
    },

    // The core: opening a QR marks the asset (Batal undoes), status and
    // catatan save at once, LAIN-LAIN needs catatan, Seterusnya walks the
    // room, an already-checked asset keeps who / when. The QR must hold the
    // raw asset code only, including the odd KK/... code (doc id encoded).
    async 'aset qr mode'() {
        const { ctx, page } = await open(FARHIAH);
        await openAsetTab(page);
        await page.click('#view-aset [data-room="PP-AB-02-04"]'); await page.waitForTimeout(400);
        assert.match(await page.textContent('#view-aset'), /Belum diimbas \(2\)/);
        assert.match(await page.textContent('#view-aset'), /Sudah diimbas \(1\)/);
        assert.match(await page.textContent('#view-aset .asv-assets.is-done'), /ASET ROSAK · 28\/10\/2026 15:30 · Fahman/);
        await shot(page, 'aset-room', true);

        const semKey = (kod) => `aset-kitaran/k-1/semakan/${encodeURIComponent(kod)}`;
        await page.click('[data-open="030-PO160200151-A00001"]'); await page.waitForTimeout(600);
        assert.equal(await page.isVisible('#aset-qr'), true);
        assert.equal(await readQr(page), '030-PO160200151-A00001');
        assert.equal(await page.textContent('#asq-kod'), '030-PO160200151-A00001');
        const qrSize = await page.$eval('#aset-qr .asq-qr', el => el.getBoundingClientRect().width);
        assert.ok(qrSize >= 0.7 * 900 - 1, `QR ${qrSize}px is under 70% of the screen height`);
        let ops = await asetOps(page);
        assert.equal(ops.length, 1);
        assert.equal(ops[0].op, 'set'); assert.equal(ops[0].k, semKey('030-PO160200151-A00001'));
        assert.equal(ops[0].d.discan, true); assert.equal(ops[0].d.status, 'ASET DALAM KEADAAN BAIK');
        assert.equal(ops[0].d.discan_oleh, 'farhiah@upsi.edu.my'); assert.equal(ops[0].d.kod_aset, '030-PO160200151-A00001');
        assert.equal(await page.isVisible('#aset-qr .asq-toast'), true);
        await shot(page, 'aset-qr-desktop');

        // Batal: the record is deleted, back to not checked
        await page.click('#aset-qr [data-q=undo]'); await page.waitForTimeout(300);
        ops = await asetOps(page);
        assert.deepEqual([ops[1].op, ops[1].k], ['delete', semKey('030-PO160200151-A00001')]);
        assert.match(await page.textContent('#aset-qr .asq-banner'), /belum diimbas/);
        assert.equal(await page.isDisabled('#aset-qr [data-status="ASET ROSAK"]'), true);
        await page.click('#aset-qr [data-q=remark]'); await page.waitForTimeout(300);
        assert.equal((await asetOps(page)).length, 3);

        // Status saves at once; LAIN-LAIN waits for catatan and blocks Seterusnya
        await page.click('#aset-qr [data-status="ASET ROSAK"]'); await page.waitForTimeout(300);
        ops = await asetOps(page);
        assert.deepEqual([ops[3].op, ops[3].merge, ops[3].d.status], ['set', true, 'ASET ROSAK']);
        assert.equal(ops[3].d.discan_pada, undefined, 'a status change never rewrites discan_pada');
        await page.click('#aset-qr [data-status="LAIN-LAIN"]'); await page.waitForTimeout(300);
        assert.equal((await asetOps(page)).length, 4, 'LAIN-LAIN without catatan is not saved');
        assert.match(await page.textContent('#aset-qr .asq-err'), /Catatan wajib/);
        await page.click('#aset-qr [data-q=next]'); await page.waitForTimeout(300);
        assert.equal(await page.textContent('#asq-kod'), '030-PO160200151-A00001', 'blocked until catatan is filled');
        await page.fill('#asq-note', 'Dipinjam ke bilik mesyuarat'); await page.waitForTimeout(1000);
        ops = await asetOps(page);
        assert.deepEqual([ops[4].d.status, ops[4].d.catatan], ['LAIN-LAIN', 'Dipinjam ke bilik mesyuarat']);

        // Seterusnya: the next asset not yet checked, the KK/... code
        await page.click('#aset-qr [data-q=next]'); await page.waitForTimeout(600);
        assert.equal(await page.textContent('#asq-kod'), 'KK/15/03/6940/107011');
        assert.equal(await readQr(page), 'KK/15/03/6940/107011');
        ops = await asetOps(page);
        assert.equal(ops[5].k, 'aset-kitaran/k-1/semakan/KK%2F15%2F03%2F6940%2F107011');
        assert.equal(ops[5].d.kod_aset, 'KK/15/03/6940/107011');

        // Nothing left in the room: back to the room list
        await page.click('#aset-qr [data-q=next]'); await page.waitForTimeout(800);
        assert.equal(await page.isVisible('#aset-qr'), false);
        assert.equal(await toast(page), 'Bilik ini sudah selesai.');
        assert.match(await page.textContent('#view-aset [data-room="PP-AB-02-04"]'), /Selesai\s*3 \/ 3/);
        assert.match(await page.textContent('#view-aset .asv-progress'), /4 \/ 7 diimbas/);

        // Already checked: who and when stay, nothing is written, no toast
        await page.click('#view-aset [data-room="PP-AB-02-03"]'); await page.waitForTimeout(300);
        const before = (await asetOps(page)).length;
        await page.click('[data-open="003-PO110900225-I00003"]'); await page.waitForTimeout(500);
        assert.equal(await page.textContent('#aset-qr .asq-banner'), 'Sudah diimbas pada 28/10/2026 14:05 oleh Farhiah');
        assert.equal(await page.isVisible('#aset-qr .asq-toast'), false);
        assert.equal((await asetOps(page)).length, before);
        await page.keyboard.press('Escape'); await page.waitForTimeout(400);
        assert.equal(await page.isVisible('#aset-qr'), false);

        // Realtime: the other verifier ticks a Rak Payung; it shows here
        await page.click('#view-aset .asv-back'); await page.waitForTimeout(300);
        await page.evaluate(() => window.__mockAset('set', 'aset-kitaran/k-1/semakan/003-PO191000312-I00002', {
            kod_aset: '003-PO191000312-I00002', bilik: 'PP-AS-02-14', discan: true, status: 'STICKER HILANG/TIADA', catatan: '',
            discan_oleh: 'fahman@upsi.edu.my' }));
        await page.waitForTimeout(500);
        assert.match(await page.textContent('#view-aset [data-room="PP-AS-02-14"]'), /1 \/ 2/);
        assert.deepEqual(page.__errors, []);
        await noWrites(page);
        await ctx.close();
    },

    // Phone: QR fills 70% of the width, buttons stay reachable, no clipping
    async 'aset qr mode on phone'() {
        const { ctx, page } = await open(Object.assign({ mobile: true }, FARHIAH));
        await openAsetTab(page, true);
        await page.click('#view-aset [data-room="PP-AS-02-14"]'); await page.waitForTimeout(400);
        await page.click('[data-open="003-PO191000312-I00001"]'); await page.waitForTimeout(600);
        const box = await page.$eval('#aset-qr .asq-qr', el => el.getBoundingClientRect().width);
        assert.ok(box >= 0.7 * 390 - 1 && box <= 390, `QR ${box}px on a 390px phone`);
        assert.equal(await readQr(page), '003-PO191000312-I00001');
        assert.equal(await page.isVisible('#aset-qr [data-q=next]'), true);
        assert.match(await page.textContent('#aset-qr .asq-meta'), /\(tiada owner\) · PP-AS-02-14/);
        await shot(page, 'aset-qr-phone');
        // Android Back closes Mod QR, not the app
        await page.goBack(); await page.waitForTimeout(400);
        assert.equal(await page.isVisible('#aset-qr'), false);
        assert.equal(await page.isVisible('#view-aset'), true);
        await ctx.close();
    },

    // Global search, Ringkasan counts per cycle and the CSV export
    async 'aset search summary export'() {
        const { ctx, page } = await open(FARHIAH);
        await openAsetTab(page);
        await page.fill('#asv-search', 'payung'); await page.waitForTimeout(300);
        assert.equal(await page.$$eval('#view-aset .asv-dyn .asv-asset', b => b.length), 2);
        await page.fill('#asv-search', '107011'); await page.waitForTimeout(300);
        assert.equal(await page.$$eval('#view-aset .asv-dyn .asv-asset', b => b.length), 1);
        await page.fill('#asv-search', 'hafiz'); await page.waitForTimeout(300);
        assert.equal(await page.$$eval('#view-aset .asv-dyn .asv-asset', b => b.length), 2, 'search by owner');
        await page.fill('#asv-search', ''); await page.waitForTimeout(300);
        await page.click('#view-aset [data-filter=belum]'); await page.waitForTimeout(200);
        assert.equal(await page.$$eval('#view-aset .asv-room', b => b.length), 3);

        await asetScreen(page, 'ringkasan');
        const count = (status) => page.$eval(`#view-aset .asv-table`, (t, s) =>
            [...t.querySelectorAll('tr')].find(r => r.cells[0] && r.cells[0].textContent === s).cells[1].textContent, status);
        assert.equal(await count('ASET DALAM KEADAAN BAIK'), '1');
        assert.equal(await count('ASET ROSAK'), '1');
        assert.equal(await count('BELUM DIIMBAS'), '5');
        assert.match(await page.textContent('#view-aset .asv-problems'), /Skrin retak/);
        await shot(page, 'aset-summary', true);
        const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#view-aset [data-act=export]')]);
        fs.mkdirSync(DL_DIR, { recursive: true });
        const file = path.join(DL_DIR, dl.suggestedFilename());
        await dl.saveAs(file);
        assert.equal(dl.suggestedFilename(), 'semakan-aset-semakan-2-2026.csv');
        const csv = fs.readFileSync(file, 'utf8');
        assert.equal(csv.charCodeAt(0), 0xFEFF, 'BOM for Excel');
        const lines = csv.slice(1).trim().split('\r\n');
        assert.equal(lines[0], 'kod_aset,keterangan,owner,bilik,status,catatan,discan_pada,discan_oleh');
        assert.equal(lines.length, 8);
        assert.ok(lines.includes('030-PO210700064-A00001,KOMPUTER ACER NITRO N50-610-10400W10D,Siti Nurhaliza Kamal,PP-AB-02-04,ASET ROSAK,Skrin retak,28/10/2026 15:30,fahman@upsi.edu.my'));
        assert.ok(lines.includes('KK/15/03/6940/107011,RAK CD,Hafiz Rahman,PP-AB-02-04,BELUM DIIMBAS,,,'));

        // An older, closed cycle
        await page.selectOption('#asv-summary-kitaran', 'k-0'); await page.waitForTimeout(500);
        assert.equal(await count('STICKER PUDAR'), '1');
        assert.match(await page.textContent('#view-aset .asv-progress'), /2 \/ 7 diimbas/);
        assert.match(await page.textContent('#view-aset'), /ditutup pada 15\/05\/2026 17:00/);
        assert.deepEqual(await asetOps(page), []);
        await ctx.close();
    },

    // Import: diff preview first, upsert, missing assets marked inactive
    // (never deleted), new rooms created, the OCR junk room name dropped
    async 'aset import'() {
        const { ctx, page } = await open(FAHMAN);
        await openAsetTab(page);
        await asetScreen(page, 'pentadbiran');
        assert.match(await page.textContent('#view-aset .asv-note'), /Peraturan keselamatan aset aktif/);

        const bad = [ASET_CSV_HEADER.replace(',nama_bilik', ''), 'A-1,X,,,,,PP,PP-AB-02-03,1'].join('\n');
        await page.setInputFiles('#asv-file', { name: 'salah.csv', mimeType: 'text/csv', buffer: Buffer.from(bad) });
        await page.waitForTimeout(400);
        assert.match(await page.textContent('#view-aset'), /Lajur tiada dalam fail: nama_bilik/);

        const junk = 'NEW ASSETCODE _| OLD ASSET CODE DESCRIPTION ASSETOWNER| = = = OWNER  \u2014_| COST CENTRE DESCRIPTION';
        const csv = '\uFEFF' + [ASET_CSV_HEADER,
            '030-PO160200151-A00001,NOTEBOOK ACER TRAVELMATE P6,K90002,Hafiz Rahman,ALU0001000,Pusat Alumni,PP,PP-AB-02-04,PEJABAT AM PUSAT ALUMNI,5',
            '030-PO210700064-A00001,KOMPUTER ACER NITRO N50-610-10400W10D,K90003,Siti Nurhaliza Kamal,ALU0001000,Pusat Alumni,PP,PP-AB-02-03,BILIK PENGARAH PUSAT ALUMNI,5',
            'KK/15/03/6940/107011,RAK CD,K90002,Hafiz Rahman,ALU0001000,Pusat Alumni,PP,PP-AB-02-04,PEJABAT AM PUSAT ALUMNI,7',
            '051-JL140600757-I00099,TROLI LAMA,ASET_ADMIN,Asset Administrator,ALU0001000,Pusat Alumni,PP,PP-AB-02-04,PEJABAT AM PUSAT ALUMNI,7',
            `005-PO230300085-I00001,PENGHAWA DINGIN 1HP,,,ALU0001000,Pusat Alumni,PP,PP-AD-02-19,${junk},22`,
            '005-PO131100279-I00002,"PANASONIC 39"" LED TV, DINDING",ASET_ADMIN_P.ALUMNI,ASSET ADMINISTRATION FOR PUSAT ALUMNI,ALU0001000,Pusat Alumni,PP,PP-AD-02-19,,22'
        ].join('\r\n') + '\r\n';
        await page.setInputFiles('#asv-file', { name: 'kewpa7.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
        await page.waitForTimeout(400);
        assert.match(await page.textContent('#view-aset .asv-preview-sum'),
            /2 baharu, 2 berubah,\s+4 tiada dalam CSV, 1 bilik baharu, 2 tiada perubahan/);
        assert.match(await page.textContent('#view-aset .asv-preview'), /Bilik: PP-AB-02-04\s*PP-AB-02-03/);
        assert.match(await page.textContent('#view-aset .asv-preview'), /Diaktifkan semula/);
        await shot(page, 'aset-import-preview', true);
        assert.deepEqual(await asetOps(page), [], 'nothing written before confirming');

        await page.click('#view-aset [data-act=import-run]'); await page.waitForTimeout(300);
        await page.click('#confirm-modal-ok-btn'); await page.waitForTimeout(800);
        const ops = await asetOps(page);
        assert.equal(ops.length, 9);
        assert.equal(ops.filter(o => o.op === 'delete').length, 0, 'an import never deletes');
        const byKey = Object.fromEntries(ops.map(o => [o.k, o]));
        assert.equal(byKey['aset/005-PO131100279-I00002'].d.keterangan, 'PANASONIC 39" LED TV, DINDING');
        assert.equal(byKey['aset/005-PO131100279-I00002'].d.aktif, true);
        assert.equal(byKey['aset/030-PO210700064-A00001'].d.bilik, 'PP-AB-02-03');
        assert.equal(byKey['aset/030-PO210700064-A00001'].merge, true, 'merge keeps nota_tetap');
        assert.deepEqual([byKey['aset/051-JL140600757-I00099'].d.aktif], [true]);
        assert.deepEqual(['aset/003-PO110900225-I00003', 'aset/003-PO110900225-I00007', 'aset/003-PO191000312-I00001', 'aset/003-PO191000312-I00002']
            .map(k => [byKey[k].op, byKey[k].d.aktif]), Array(4).fill(['update', false]));
        assert.deepEqual(byKey['aset-bilik/PP-AD-02-19'].d, { kod_bilik: 'PP-AD-02-19', nama: '' });
        assert.match(await toast(page), /Import selesai: 9 rekod/);
        await asetScreen(page, 'bilik');
        assert.match(await page.textContent('#view-aset .asv-progress'), /1 \/ 6 diimbas/);
        assert.equal(await page.isVisible('#view-aset [data-room="PP-AD-02-19"]'), true);
        await noWrites(page);
        await ctx.close();
    },

    // Until the new firestore.rules are published, nothing goes in
    async 'aset rules not deployed'() {
        const { ctx, page } = await open(Object.assign({ asetRulesOpen: true }, FAHMAN));
        await openAsetTab(page);
        await asetScreen(page, 'pentadbiran');
        await page.waitForTimeout(300);
        assert.match(await page.textContent('#view-aset .asv-note'), /belum diterbitkan/);
        assert.equal(await page.isDisabled('#view-aset [data-act=open-kitaran]'), true);
        assert.equal(await page.isDisabled('#view-aset [data-act=close-kitaran]'), true);
        const csv = [ASET_CSV_HEADER, 'X-1,MEJA,,,ALU0001000,Pusat Alumni,PP,PP-AB-02-03,,1'].join('\n');
        await page.setInputFiles('#asv-file', { name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
        await page.waitForTimeout(400);
        assert.equal(await page.isDisabled('#view-aset [data-act=import-run]'), true);
        assert.deepEqual(await asetOps(page), []);
        await ctx.close();
    },

    // Opening a cycle closes the active one in the same batch; closing it
    // leaves Mod QR read-only
    async 'aset cycles'() {
        const { ctx, page } = await open(FAHMAN);
        await openAsetTab(page);
        await asetScreen(page, 'pentadbiran');
        assert.equal(await page.inputValue('#asv-kit-name'), '', 'the suggestion "Semakan 2/2026" is already used');
        await page.fill('#asv-kit-name', 'semakan 2/2026');
        await page.click('#view-aset [data-act=open-kitaran]'); await page.waitForTimeout(300);
        assert.equal(await toast(page), 'Nama kitaran ini sudah digunakan.');
        await page.fill('#asv-kit-name', 'Semakan Khas 2026');
        await page.click('#view-aset [data-act=open-kitaran]'); await page.waitForTimeout(300);
        assert.match(await page.textContent('#confirm-modal-message'), /Semakan 2\/2026 akan ditutup/);
        await page.click('#confirm-modal-ok-btn'); await page.waitForTimeout(800);
        let ops = await asetOps(page);
        assert.deepEqual(ops.map(o => [o.op, o.k]), [
            ['set', 'aset-kitaran/k-20261029-100000'], ['update', 'aset-kitaran/k-1'], ['set', 'aset-tetapan/umum']]);
        assert.deepEqual([ops[0].d.nama, ops[0].d.status, ops[0].d.dibuka_oleh], ['Semakan Khas 2026', 'aktif', 'fahman@upsi.edu.my']);
        assert.equal(ops[1].d.status, 'ditutup');
        assert.equal(ops[2].d.kitaran_aktif, 'k-20261029-100000');
        assert.match(await page.textContent('#view-aset .asv-lead'), /Semakan Khas 2026/);
        await asetScreen(page, 'bilik');
        assert.match(await page.textContent('#view-aset .asv-progress'), /0 \/ 7 diimbas/);

        await asetScreen(page, 'pentadbiran');
        await page.click('#view-aset [data-act=close-kitaran]'); await page.waitForTimeout(300);
        await page.click('#confirm-modal-ok-btn'); await page.waitForTimeout(800);
        ops = await asetOps(page);
        assert.deepEqual(ops.slice(3).map(o => [o.op, o.k, o.d.status || o.d.kitaran_aktif]), [
            ['update', 'aset-kitaran/k-20261029-100000', 'ditutup'], ['set', 'aset-tetapan/umum', null]]);
        await asetScreen(page, 'bilik');
        assert.match(await page.textContent('#view-aset .asv-nokit'), /Tiada kitaran semakan aktif/);
        await page.fill('#asv-search', 'rak cd'); await page.waitForTimeout(300);
        await page.click('#view-aset .asv-dyn [data-open]'); await page.waitForTimeout(500);
        assert.match(await page.textContent('#aset-qr .asq-banner'), /rujukan sahaja/);
        assert.equal(await readQr(page), 'KK/15/03/6940/107011');
        assert.equal((await asetOps(page)).length, 5, 'read-only: nothing marked');
        await ctx.close();
    },

    // Room names can be filled in (the report left three rooms unnamed)
    async 'aset room names and print'() {
        const { ctx, page } = await open(FARHIAH);
        await openAsetTab(page);
        await asetScreen(page, 'pentadbiran');
        await page.fill('[data-bilik-input="PP-AS-02-14"]', 'PEJABAT MAJLIS PERWAKILAN PELAJAR');
        await page.click('#view-aset [data-act=save-bilik][data-room="PP-AS-02-14"]'); await page.waitForTimeout(400);
        const ops = await asetOps(page);
        assert.deepEqual(ops.map(o => [o.op, o.k, o.d.nama, o.merge]),
            [['set', 'aset-bilik/PP-AS-02-14', 'PEJABAT MAJLIS PERWAKILAN PELAJAR', true]]);

        // Cetak: one section per room, QR per asset, print styles hide the app
        await asetScreen(page, 'cetak');
        await page.evaluate(() => { window.print = () => { window.__printed = true; }; });
        await page.click('#view-aset [data-act=print]'); await page.waitForTimeout(500);
        assert.equal(await page.evaluate(() => window.__printed), true);
        assert.equal(await page.$$eval('#aset-print-root .asp-room', s => s.length), 3);
        assert.equal(await page.$$eval('#aset-print-root .asp-qr svg', s => s.length), 7);
        assert.match(await page.textContent('#aset-print-root .asp-room:nth-child(3) h2'), /PP-AS-02-14 · PEJABAT MAJLIS PERWAKILAN PELAJAR/);
        await page.emulateMedia({ media: 'print' });
        assert.equal(await page.isVisible('#aset-print-root'), true);
        assert.equal(await page.isVisible('#app-header'), false);
        assert.equal(await page.isVisible('#view-aset'), false);
        assert.equal(await readQr(page, '#aset-print-root .asp-room:nth-child(2) tr:nth-child(3) .asp-qr'), 'KK/15/03/6940/107011');
        await shot(page, 'aset-print', true);
        await ctx.close();
    },

    // PDF report is produced
    async 'pdf report'() {
        const { ctx, page } = await open({});
        const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('#export-pdf-btn')]);
        fs.mkdirSync(DL_DIR, { recursive: true });
        const file = path.join(DL_DIR, dl.suggestedFilename());
        await dl.saveAs(file);
        assert.equal(fs.readFileSync(file).subarray(0, 4).toString(), '%PDF');
        await ctx.close();
    },
};

(async () => {
    const server = await startServer();
    base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch();
    const names = Object.keys(scenarios).filter(n => !filters.length || filters.some(f => n.includes(f)));
    let failed = 0;
    for (const name of names) {
        const t0 = Date.now();
        try {
            await scenarios[name]();
            console.log(`PASS  ${name}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
        } catch (e) {
            failed++;
            console.log(`FAIL  ${name}\n      ${String(e.message).split('\n').join('\n      ')}`);
        }
    }
    await browser.close();
    server.close();
    console.log(`\n${names.length - failed}/${names.length} passed`);
    process.exit(failed ? 1 : 0);
})();
