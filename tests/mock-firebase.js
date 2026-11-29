// --- TESTS/MOCK-FIREBASE.JS ---
// Stands in for the Firebase SDK (firebase-app.js) during browser tests, so
// the app runs against sample data and NOTHING reaches the live Firestore.
// Every write is recorded on window for the tests to inspect:
//   window.__writes   batch.set paths (clone / reset); __batchData their data
//   window.__tx       transaction writes [{ k: 'kpi-2026/q1', d: {...} }]
//   window.__audit    audit-log entries added
//   window.__persist  auth.setPersistence() calls
// Flags read at load (set with page.addInitScript):
//   window.__ADMIN    sign in as the admin instead of an anonymous guest
//   window.__ADMIN_EMAIL  that signed-in account's email (default alumni@)
//   window.__WITH2025 also seed kpi-2025 (default: only 2026 has data)
//   window.__TODOS    data that raises every "Perlu tindakan" reminder: a
//                     finished Kembara with no attendance, no Penjanaan record
//                     in Q4, and no upcoming Takwim activity
//   window.__TUGASAN  seed tugasan dokumen: two staff and Kembara Johor's
//                     tasks (one late: Laporan, due 05/07/2026), with the
//                     Apps Script robot's state (folders) and last run, and
//                     Johor's Maklum balas published (dokumen-awam/2026)
//   window.__RULES_OPEN  the guest probe of `tugasan` is NOT refused, i.e.
//                     the new firestore.rules are not deployed yet
//   window.__ASET     seed the asset check (tab Aset): 8 assets in 3 rooms
//                     (one inactive), cycle k-1 "Semakan 2/2026" active with
//                     two checks, closed cycle k-0 "Semakan 1/2026"
//   window.__ASET_RULES_OPEN  the guest probe of the aset rules is NOT refused
//   window.__ASET_DENIED  every read of the aset collections is refused, as
//                     for a signed-in account outside isAset()
// The aset collections are a small live store: set / update / delete (also
// in batches) change it and fire every onSnapshot listener again, and each
// is recorded in window.__aset [{ op, k, d, merge }]. window.__mockAset(op,
// k, d) writes like the other verifier would, for realtime tests.
// Writes to tugasan/* inside a transaction also update the seed, so the app
// reads back what it saved (the KPI documents stay fixed).
// signOut() leaves a sessionStorage marker so the reload after a logout comes
// back as a guest even when __ADMIN is set.
(function () {
    const mk = (id, name, icon, target, value, extra = {}) => Object.assign(
        { id, name, icon, target, value, description: 'Penerangan ringkas KPI ' + name, updatedAt: '2026-10-15T09:00:00Z' },
        extra);

    // Cumulative values per quarter, like the real data
    function kpis(q) {
        const f = q / 4;
        return [
            mk('pendaftaran', 'Pendaftaran Alumni Baharu', 'fa-users', 5000, Math.round(4600 * f + 300)),
            mk('program', 'Program Libat Sama Alumni', 'fa-handshake', 24, Math.round(20 * f)),
            mk('pendanaan', 'Penjanaan Dana Alumni (RM)', 'fa-money', 150000, undefined, {
                isCurrency: true,
                details: { type: 'breakdownList', items: [
                    { name: 'Sumbangan Majlis Makan Malam Alumni', value: 42000, bulan: 2 },
                    { name: 'Tajaan Syarikat XYZ Sdn Bhd', value: 15000, bulan: 5 },
                    { name: 'Jualan Cenderamata Konvokesyen', value: 8800, bulan: 10 },
                    { name: 'Kutipan Dana Endowmen', value: 12500, bulan: 7 }
                ].slice(0, q).filter(it => !(window.__TODOS && it.bulan === 10)) }
            }),
            mk('kepuasan', 'Indeks Kepuasan Alumni', 'fa-star', 100, 82 * Math.min(1, f + 0.3), { isPercentage: true }),
            mk('kembara', 'Kembara Alumni', 'fa-globe', 8, undefined, {
                details: { type: 'breakdownList', items: [
                    { name: 'Kembara Alumni Sabah', value: 1, tarikh: '2026-03-14', hadir: 120 },
                    { name: 'Kembara Alumni Johor', value: 1, tarikh: '2026-06-20', tarikhTamat: '2026-06-21', hadir: 85 }
                ].slice(0, Math.min(q, 2)).concat(window.__TODOS && q === 4
                    ? [{ name: 'Kembara Alumni Perak', value: 1, tarikh: '2026-10-10' }] : []) }
            }),
            mk('hebahan', 'Hebahan Media Sosial', 'fa-megaphone', 200, Math.round(210 * f)),
        ];
    }

    const TS = (iso) => ({ toDate: () => new Date(iso) });
    const SEED_AUDIT = [
        { id: 'a1', timestamp: TS('2026-10-29T09:15:00'), user: 'alumni@upsi.edu.my', action: 'UPDATE_VALUE', year: '2026', details: { kpiId: 'pendaftaran', quarterKey: 'q4', oldValue: 4600, newValue: 4900, bulan: 10 } },
        { id: 'a2', timestamp: TS('2026-10-29T09:10:00'), user: 'alumni@upsi.edu.my', action: 'UPDATE_BREAKDOWN_ITEM', year: '2026', details: { kpiId: 'pendanaan', quarterKey: 'q3', action: 'delete', deleted: { name: 'Tajaan Syarikat ABC', value: 5000, bulan: 8 } } },
        { id: 'a3', timestamp: TS('2026-10-29T09:05:00'), user: 'alumni@upsi.edu.my', action: 'DELETE_TAKWIM', year: '2026', details: { year: '2026', eventId: 'e9', deleted: { id: 'e9', title: 'Bengkel Alumni', date: '2026-11-02', location: 'Bilik Mesyuarat', status: '', notes: '' } } },
        { id: 'a4', timestamp: TS('2026-10-29T09:00:00'), user: 'alumni@upsi.edu.my', action: 'UPDATE_BREAKDOWN_ITEM', year: '2026', details: { kpiId: 'pendanaan', quarterKey: 'q2', action: 'edit', before: { name: 'Tajaan XYZ', value: 15000, bulan: 5 }, after: { name: 'Tajaan Syarikat XYZ Sdn Bhd', value: 15000, bulan: 5 } } },
        // Restore cases ("Pulihkan"): a whole KPI with its copies, a delete from
        // another year, and a record that is still there (duplicate)
        { id: 'r1', timestamp: TS('2026-10-25T11:00:00'), user: 'alumni@upsi.edu.my', action: 'DELETE_KPI', year: '2026', details: { kpiId: 'kpi-lama', deleted: {
            q1: mk('kpi-lama', 'Penerbitan Alumni', 'fa-book', 10, 2), q2: mk('kpi-lama', 'Penerbitan Alumni', 'fa-book', 10, 4),
            q3: mk('kpi-lama', 'Penerbitan Alumni', 'fa-book', 10, 6), q4: mk('kpi-lama', 'Penerbitan Alumni', 'fa-book', 10, 6) } } },
        { id: 'r2', timestamp: TS('2026-10-24T11:00:00'), user: 'alumni@upsi.edu.my', action: 'UPDATE_BREAKDOWN_ITEM', year: '2025', details: { kpiId: 'pendanaan', quarterKey: 'q1', action: 'delete', deleted: { name: 'Sumbangan 2025', value: 1000, bulan: 1 } } },
        { id: 'r3', timestamp: TS('2026-10-23T11:00:00'), user: 'alumni@upsi.edu.my', action: 'UPDATE_BREAKDOWN_ITEM', year: '2026', details: { kpiId: 'pendanaan', quarterKey: 'q1', action: 'delete', deleted: { name: 'Sumbangan Majlis Makan Malam Alumni', value: 42000, bulan: 2 } } },
        { id: 'a5', timestamp: TS('2026-10-20T14:00:00'), user: 'alumni@upsi.edu.my', action: 'DELETE_KPI', year: '2026', details: { kpiId: 'kpi-171' } },
        { id: 'a6', timestamp: TS('2026-01-03T10:00:00'), user: 'alumni@upsi.edu.my', action: 'CLONE_YEAR', year: '2026', details: { sourceYear: '2025' } },
    ];
    for (let i = 0; i < 30; i++) {
        SEED_AUDIT.push({ id: 'b' + i, timestamp: TS('2026-09-01T10:00:00'), user: 'alumni@upsi.edu.my', action: 'ADD_TAKWIM', year: '2026', details: { year: '2026', title: 'Aktiviti lama ' + (i + 1) } });
    }

    const DATA = {};
    // Title / subtitle as the live documents carry them (the app bar must fit them)
    const Q_TEXT = { 1: ['Suku Pertama', '(Januari - Mac 2026)'], 2: ['Suku Kedua', '(April - Jun 2026)'],
        3: ['Suku Ketiga', '(Julai - September 2026)'], 4: ['Suku Keempat', '(Oktober - Disember 2026)'] };
    for (const q of [1, 2, 3, 4]) DATA['kpi-2026/q' + q] = { title: Q_TEXT[q][0], subtitle: Q_TEXT[q][1], kpis: kpis(q), footerDate: '15 Oktober 2026' };
    if (window.__WITH2025) {
        for (const q of [1, 2, 3, 4]) DATA['kpi-2025/q' + q] = { kpis: kpis(q).slice(0, 3), footerDate: '20 Disember 2025' };
    }
    // Takwim mixes legacy events (status word inside notes) and new ones
    DATA['takwim-2026/main'] = { events: [
        { id: 'e1', title: 'Majlis Konvokesyen ke-27 UPSI', date: '2026-11-08', dateTo: '2026-11-11', location: 'Dewan Tuanku Canselor', notes: '' },
        { id: 'e2', title: 'Hari Alumni UPSI 2026', date: '2026-10-29', location: 'Kampus Sultan Azlan Shah', notes: '' },
        { id: 'e3', title: 'Kembara Alumni Sarawak (lama)', date: '2026-12-05', location: 'Kuching', notes: 'Ditangguhkan' },
        { id: 'e4', title: 'Mesyuarat Agung (lama, catatan bebas)', date: '2026-09-12', location: 'Bilik Senat', notes: 'Selesai, minit diedarkan' },
        { id: 'p1', title: 'Program Lalu 1', date: '2026-02-10', location: 'UPSI', notes: '' },
        { id: 'p2', title: 'Program Lalu 2', date: '2026-03-10', location: 'UPSI', notes: '' },
        { id: 'p3', title: 'Program Lalu 3', date: '2026-05-10', location: 'UPSI', notes: '' },
        { id: 'p4', title: 'Program Lalu 4', date: '2026-07-10', location: 'UPSI', notes: '' },
        { id: 'e5', title: 'Karnival Alumni (baru)', date: '2026-12-20', location: 'Padang UPSI', status: 'Dibatalkan', notes: 'Amaran banjir JPS' },
    ] };
    if (window.__TODOS) {
        DATA['takwim-2026/main'].events = DATA['takwim-2026/main'].events.filter(e => e.date < '2026-10-29');
    }
    DATA['meta/2026'] = { label: '15 Oktober 2026, 10:30 PG' };
    if (window.__TUGASAN) {
        DATA['tugasan/staf'] = { staf: [
            { id: 'st-1', nama: 'Aminah Yusof', emel: 'aminah@upsi.edu.my' },
            { id: 'st-2', nama: 'Hafiz Rahman', emel: 'hafiz@upsi.edu.my' }
        ] };
        DATA['tugasan/2026'] = { programs: [{
            key: 'n:Kembara Alumni Johor|2026-06-20', kpiId: 'kembara', name: 'Kembara Alumni Johor',
            tarikh: '2026-06-20', tarikhTamat: '2026-06-21',
            robot: { folderId: 'F2', folderUrl: 'https://drive.google.com/drive/folders/F2' }, tasks: [
                { id: 'tg-1', jenis: 'Kertas kerja', pic: 'st-1', tarikhAkhir: '2026-06-06', link: 'https://drive.google.com/file/d/kk-johor', selesai: true,
                  robot: { folderId: 'F3', folderUrl: 'https://drive.google.com/drive/folders/F3', selesaiAuto: true, emelTugasan: { emel: 'aminah@upsi.edu.my', pada: '2026-05-20' } } },
                { id: 'tg-2', jenis: 'Laporan', pic: 'st-2', tarikhAkhir: '2026-07-05', link: '', selesai: false },
                { id: 'tg-3', jenis: 'Maklum balas', pic: 'st-1', tarikhAkhir: '2026-06-28', link: 'https://forms.gle/johor', selesai: true, awam: true }
            ] }] };
        // Last year: one late task left (a December programme's report)
        DATA['tugasan/2025'] = { programs: [{ key: 'n:Kembara Alumni Disember|2025-12-10', kpiId: 'kembara',
            name: 'Kembara Alumni Disember', tarikh: '2025-12-10', tasks: [
                { id: 'tg-9', jenis: 'Laporan', pic: 'st-2', tarikhAkhir: '2025-12-24', link: '', selesai: false }] }] };
        // Public copy of the documents the admin published (dokumen awam)
        DATA['dokumen-awam/2026'] = { programs: [{ key: 'n:Kembara Alumni Johor|2026-06-20', kpiId: 'kembara',
            name: 'Kembara Alumni Johor', tarikh: '2026-06-20', tarikhTamat: '2026-06-21',
            docs: [{ id: 'tg-3', jenis: 'Maklum balas', link: 'https://forms.gle/johor' }] }] };
        // Last run of the Apps Script robot (apps-script/Robot.gs)
        DATA['tugasan/robot'] = { lastRun: '2026-10-29T04:05:00Z', ok: true, mesej: '' };
    }

    // ---- Asset check seed (tab Aset). Names are made up. ----
    const tsAt = (iso) => { const d = new Date(iso); return { toDate: () => new Date(d), seconds: Math.floor(d / 1000) }; };
    if (window.__ASET) {
        const A = (kod, keterangan, id_owner, owner, bilik, extra = {}) => {
            DATA['aset/' + encodeURIComponent(kod)] = Object.assign({ kod_aset: kod, keterangan, id_owner, owner,
                cost_centre: 'ALU0001000', cc_keterangan: 'Pusat Alumni', bangunan: 'PP', bilik, aktif: true, nota_tetap: '' }, extra);
        };
        A('003-PO110900225-I00003', 'KABINET FAIL (ALMARI)', 'K90001', 'Aminah Yusof', 'PP-AB-02-03');
        A('003-PO110900225-I00007', 'KERUSI PENGARAH', 'K90001', 'Aminah Yusof', 'PP-AB-02-03');
        A('030-PO160200151-A00001', 'NOTEBOOK ACER TRAVELMATE P6', 'K90002', 'Hafiz Rahman', 'PP-AB-02-04');
        A('030-PO210700064-A00001', 'KOMPUTER ACER NITRO N50-610-10400W10D', 'K90003', 'Siti Nurhaliza Kamal', 'PP-AB-02-04');
        A('KK/15/03/6940/107011', 'RAK CD', 'K90002', 'Hafiz Rahman', 'PP-AB-02-04');
        A('003-PO191000312-I00001', 'RAK PAYUNG', '', '', 'PP-AS-02-14', { cost_centre: 'HEP0101000', cc_keterangan: 'HEP - Aktiviti Pelajar' });
        A('003-PO191000312-I00002', 'RAK PAYUNG', '', '', 'PP-AS-02-14', { cost_centre: 'HEP0101000', cc_keterangan: 'HEP - Aktiviti Pelajar' });
        A('051-JL140600757-I00099', 'TROLI LAMA', 'ASET_ADMIN', 'Asset Administrator', 'PP-AB-02-04', { aktif: false });
        DATA['aset-bilik/PP-AB-02-03'] = { kod_bilik: 'PP-AB-02-03', nama: 'BILIK PENGARAH PUSAT ALUMNI' };
        DATA['aset-bilik/PP-AB-02-04'] = { kod_bilik: 'PP-AB-02-04', nama: 'PEJABAT AM PUSAT ALUMNI' };
        DATA['aset-bilik/PP-AS-02-14'] = { kod_bilik: 'PP-AS-02-14', nama: '' };
        DATA['aset-kitaran/k-1'] = { nama: 'Semakan 2/2026', status: 'aktif', dibuka_pada: tsAt('2026-10-20T09:00:00'),
            ditutup_pada: null, dibuka_oleh: 'fahman@upsi.edu.my' };
        DATA['aset-kitaran/k-0'] = { nama: 'Semakan 1/2026', status: 'ditutup', dibuka_pada: tsAt('2026-04-01T09:00:00'),
            ditutup_pada: tsAt('2026-05-15T17:00:00'), dibuka_oleh: 'fahman@upsi.edu.my' };
        DATA['aset-tetapan/umum'] = { kitaran_aktif: 'k-1' };
        const sem = (kid, kod, status, catatan, oleh, iso) => {
            DATA[`aset-kitaran/${kid}/semakan/${encodeURIComponent(kod)}`] = { kod_aset: kod, bilik: DATA['aset/' + encodeURIComponent(kod)].bilik,
                discan: true, status, catatan, discan_pada: tsAt(iso), discan_oleh: oleh, dikemaskini_pada: tsAt(iso), dikemaskini_oleh: oleh };
        };
        sem('k-1', '003-PO110900225-I00003', 'ASET DALAM KEADAAN BAIK', '', 'farhiah@upsi.edu.my', '2026-10-28T14:05:00');
        sem('k-1', '030-PO210700064-A00001', 'ASET ROSAK', 'Skrin retak', 'fahman@upsi.edu.my', '2026-10-28T15:30:00');
        sem('k-0', '003-PO110900225-I00003', 'ASET DALAM KEADAAN BAIK', '', 'fahman@upsi.edu.my', '2026-04-10T10:00:00');
        sem('k-0', '003-PO191000312-I00001', 'STICKER PUDAR', '', 'fahman@upsi.edu.my', '2026-04-10T10:20:00');
    }

    window.__writes = [];
    window.__batchData = [];
    window.__tx = [];
    window.__audit = [];
    window.__persist = [];
    window.__aset = [];

    // ---- Live store for the aset collections ----
    const isAsetKey = (k) => /^aset(-[a-z]+)?\//.test(k);
    const asetListeners = new Set();
    // serverTimestamp(): a sentinel that becomes "now" in the aset store and
    // null in every JSON copy (as before for the other recorded writes)
    const SERVER_TS = { __serverTs: true, toJSON: () => null };
    const materialize = (d) => {
        const o = {};
        Object.keys(d || {}).forEach(f => { o[f] = d[f] === SERVER_TS ? tsAt(new Date().toISOString()) : d[f]; });
        return o;
    };
    function asetWrite(op, k, d, opts) {
        const merge = !!(opts && opts.merge);
        window.__aset.push({ op, k, d: d ? JSON.parse(JSON.stringify(d)) : null, merge });
        if (op === 'delete') delete DATA[k];
        else if (op === 'update') {
            if (!DATA[k]) { const e = new Error('No document to update'); e.code = 'not-found'; throw e; }
            DATA[k] = Object.assign({}, DATA[k], materialize(d));
        } else DATA[k] = merge ? Object.assign({}, DATA[k], materialize(d)) : materialize(d);
        setTimeout(() => asetListeners.forEach(fn => fn()), 0);
    }
    window.__mockAset = (op, k, d) => asetWrite(op, k, d, { merge: op === 'set' });
    const listen = (fire) => { asetListeners.add(fire); setTimeout(fire, 100); return () => asetListeners.delete(fire); };
    const denied = () => {
        const err = new Error('Missing or insufficient permissions.');
        err.code = 'permission-denied';
        return err;
    };
    const asetDocRef = (k) => ({
        _k: k,
        get: async () => { if (window.__ASET_DENIED) throw denied(); return snap(k); },
        onSnapshot: (cb) => listen(() => cb(snap(k))),
        set: async (d, o) => asetWrite('set', k, d, o),
        update: async (d) => asetWrite('update', k, d),
        delete: async () => asetWrite('delete', k)
    });
    const colSnap = (ck) => {
        const docs = Object.keys(DATA)
            .filter(k => k.startsWith(ck + '/') && !k.slice(ck.length + 1).includes('/'))
            .sort()
            .map(k => ({ id: k.slice(ck.length + 1), data: () => DATA[k], metadata: { hasPendingWrites: false } }));
        return { docs, size: docs.length, empty: !docs.length };
    };

    const key = (path, id) => path.replace(/^artifacts\/[^/]+\/public\/data\//, '') + '/' + id;
    const snap = (k) => ({ exists: !!DATA[k], data: () => DATA[k], id: k });
    const docRef = (k) => ({
        _k: k,
        get: async () => snap(k),
        onSnapshot: (cb) => { setTimeout(() => cb(snap(k)), 300); return () => {}; },
        set: async () => {}, update: async () => {}
    });

    const firestore = () => ({
        collection: (p) => {
            const ck = key(p, '').slice(0, -1);
            if (isAsetKey(ck + '/')) {
                return {
                    doc: (id) => asetDocRef(ck + '/' + id),
                    get: async () => { if (window.__ASET_DENIED) throw denied(); return colSnap(ck); },
                    onSnapshot: (cb) => listen(() => cb(colSnap(ck)))
                };
            }
            const base = {
                doc: (id) => docRef(key(p, id)),
                add: async (d) => { window.__audit.push(JSON.parse(JSON.stringify(d))); }
            };
            if (!p.endsWith('audit-logs')) return base;
            // orderBy / limit / startAfter / get over the seeded log, newest first
            const query = (lim, after) => ({
                orderBy: () => query(lim, after),
                limit: (n) => query(n, after),
                startAfter: (d) => query(lim, d),
                get: async () => {
                    const start = after ? SEED_AUDIT.findIndex(x => x.id === after.id) + 1 : 0;
                    const page = SEED_AUDIT.slice(start, start + lim);
                    return { docs: page.map(e => ({ id: e.id, data: () => { const { id, ...rest } = e; return rest; } })) };
                }
            });
            return Object.assign(base, query(30, null));
        },
        enablePersistence: async () => {},
        runTransaction: async (fn) => fn({
            get: async (ref) => ref.get(),
            set: (ref, d) => {
                const copy = JSON.parse(JSON.stringify(d));
                window.__tx.push({ k: ref._k, d: copy });
                if (/^(tugasan|dokumen-awam)\//.test(ref._k)) DATA[ref._k] = Object.assign({}, DATA[ref._k], copy);
            },
            update: (ref, d) => { window.__tx.push({ k: ref._k, d: JSON.parse(JSON.stringify(d)) }); }
        }),
        batch: () => {
            const pending = [];
            const data = [];
            const aset = [];
            return {
                set(ref, d, o) {
                    if (isAsetKey(ref._k)) { aset.push(['set', ref._k, d, o]); return; }
                    pending.push(ref._k); data.push({ k: ref._k, d: JSON.parse(JSON.stringify(d)) });
                },
                update(ref, d) { if (isAsetKey(ref._k)) aset.push(['update', ref._k, d]); },
                delete(ref) { if (isAsetKey(ref._k)) aset.push(['delete', ref._k]); },
                commit: async () => {
                    window.__writes.push(...pending); window.__batchData.push(...data);
                    aset.forEach(([op, k, d, o]) => asetWrite(op, k, d, o));
                }
            };
        }
    });
    firestore.FieldValue = { delete: () => null, serverTimestamp: () => SERVER_TS };

    const signedOut = (() => { try { return !!sessionStorage.getItem('mockSignedOut'); } catch (_) { return false; } })();
    const user = (window.__ADMIN && !signedOut)
        ? { isAnonymous: false, uid: 'adm', email: window.__ADMIN_EMAIL || 'alumni@upsi.edu.my' }
        : { isAnonymous: true, uid: 'anon' };

    const auth = () => ({
        onAuthStateChanged: (cb) => { setTimeout(() => cb(user), 50); return () => {}; },
        signInAnonymously: async () => ({ user }),
        signOut: async () => { try { sessionStorage.setItem('mockSignedOut', '1'); } catch (_) {} },
        // Every password is wrong: lets the login form's error and lockout paths run
        signInWithEmailAndPassword: async () => {
            await new Promise(r => setTimeout(r, 300));
            const err = new Error('bad credentials');
            err.code = 'auth/invalid-credential';
            throw err;
        },
        currentUser: user,
        setPersistence: async (mode) => { window.__persist.push(mode); }
    });
    auth.Auth = { Persistence: { LOCAL: 'local', SESSION: 'session' } };

    // A second, never-signed-in app: api.js checkTugasanRules() reads
    // tugasan/staf through it as a guest. Deployed rules refuse that read.
    const apps = {};
    const probeFirestore = () => ({
        collection: (p) => ({ doc: () => ({ get: async () => {
            const open = /\/aset/.test(p) ? window.__ASET_RULES_OPEN : window.__RULES_OPEN;
            if (open) return snap('tugasan/staf');
            const err = new Error('Missing or insufficient permissions.');
            err.code = 'permission-denied';
            throw err;
        } }) })
    });
    window.firebase = {
        initializeApp(config, name) {
            if (!name) return {};
            apps[name] = { name, firestore: probeFirestore };
            return apps[name];
        },
        app(name) {
            if (name && !apps[name]) throw new Error(`No Firebase App '${name}'`);
            return apps[name];
        },
        auth, firestore
    };
})();
