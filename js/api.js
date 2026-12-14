// --- JS/API.JS ---
import {
    isEditMode,
    showToastNotification,
    closeModal,
    showDetailsModal,
    showLoading,
    hideLoading,
    showConfirmModal
} from './ui.js';
import { readAsetBackup } from './aset-api.js';

// Cache Exported
export let kpiDataCache = {};

// Variable Global untuk Tahun (Default 2026)
export let selectedYear = "2026";

export function setApiYear(year) {
    selectedYear = year || "2026"; // Fallback to 2026 if empty
    kpiDataCache = {}; // Reset cache bila tukar tahun
    console.log("API Year Set To:", selectedYear);
}

// Variable untuk simpan listener aktif
let activeListener = null;
let listenerGeneration = 0;

// Helper to get APP ID safely
const getAppId = () => {
    // Check if firebase config exists globally
    if (typeof appId !== 'undefined') return appId;
    // Fallback based on config.js pattern if appId variable isn't visible yet
    return "dashboard-alumni-kpi";
};

// Timestamp string for the "Data dikemas kini pada ..." dashboard footer.
// Stamped on every KPI write so the footer reflects the latest change.
const nowFooterDate = () => new Date().toLocaleDateString('ms-MY', {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit'
});

// --- GLOBAL "LAST UPDATED" --------------------------------------------------
// One per-year marker bumped by EVERY write (KPI, Penjanaan, Takwim) so the
// footer always shows the most recent change, regardless of quarter or tab.
const lastUpdatedDocRef = (year) =>
    db.collection(`artifacts/${getAppId()}/public/data/meta`).doc(String(year));

async function touchLastUpdated(year = selectedYear) {
    try {
        await lastUpdatedDocRef(year).set({
            label: nowFooterDate(),
            by: firebase.firestore.FieldValue.delete(),
            ts: firebase.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
    } catch (e) {
        console.error("touchLastUpdated error:", e);
    }
}

export function subscribeLastUpdated(year, callback) {
    try {
        return lastUpdatedDocRef(year).onSnapshot(
            (snap) => callback(snap.exists ? (snap.data().label || null) : null),
            (err) => console.error("Ralat sync lastUpdated:", err)
        );
    } catch (e) {
        console.error("subscribeLastUpdated error:", e);
        return () => {};
    }
}

// --- LAST SERVER SYNC ---
// When data last arrived from the server (not the offline cache), so the
// offline notice can say how old the figures on screen are. Per device.
const LAST_SYNC_KEY = 'kpi_last_server_sync';
function markServerSync() {
    try { localStorage.setItem(LAST_SYNC_KEY, new Date().toISOString()); } catch (_) {}
}
export function getLastServerSync() {
    let iso = null;
    try { iso = localStorage.getItem(LAST_SYNC_KEY); } catch (_) {}
    const d = iso ? new Date(iso) : null;
    return d && !isNaN(d) ? d : null;
}

// --- AUDIT LOG ---
// Deletes and edits now record WHAT was removed or replaced (a full copy under
// `deleted` / `before`), not just an id, so a mistaken delete can be put back
// by hand from the log. Firestore rejects `undefined`, so details go through a
// JSON round-trip that drops undefined fields.
const auditSafe = (obj) => (obj === undefined ? null : JSON.parse(JSON.stringify(obj)));

async function writeAuditLog(action, details) {
    try {
        const user = firebase.auth().currentUser;
        await db.collection(`artifacts/${getAppId()}/public/data/audit-logs`).add({
            timestamp: firebase.firestore.FieldValue.serverTimestamp(),
            user: user ? user.email : 'unknown',
            action,
            year: selectedYear,
            details: auditSafe(details)
        });
    } catch (e) {
        console.error("Audit log error:", e);
    }
    // Any audited action also bumps the global "last updated" marker.
    touchLastUpdated();
}

// Read the audit log newest-first, one page at a time, for the admin's
// "Sejarah Perubahan" view. Reads only. firestore.rules lets only the admin
// read audit-logs. `after` is the last document of the previous page.
export async function fetchAuditLogs({ after = null, limit = 30 } = {}) {
    let q = db.collection(`artifacts/${getAppId()}/public/data/audit-logs`)
        .orderBy('timestamp', 'desc')
        .limit(limit);
    if (after) q = q.startAfter(after);
    const snap = await q.get();
    return {
        entries: snap.docs.map(d => ({ id: d.id, ...d.data() })),
        last: snap.docs.length ? snap.docs[snap.docs.length - 1] : null,
        done: snap.docs.length < limit
    };
}

// --- FUNGSI REAL-TIME LISTENER ---
export function subscribeToQuarterData(quarterKey, onUpdateCallback) {
    // 1. Matikan listener lama jika ada
    if (activeListener) {
        activeListener();
        activeListener = null;
    }

    // Generation counter — callbacks dari subscription lama diabaikan
    const generation = ++listenerGeneration;

    if (!navigator.onLine) {
        showToastNotification("Tiada sambungan internet.", "danger");
    }

    const currentQuarterNum = parseInt(quarterKey.replace('q', ''));
    let previousQuarterKey = null;
    if (currentQuarterNum > 1) {
        previousQuarterKey = `q${currentQuarterNum - 1}`;
    }

    // Dynamic Path based on YEAR using safe ID
    const basePath = `artifacts/${getAppId()}/public/data/kpi-${selectedYear}`;

    // Fetch previous quarter once (for trend). A failure here must NOT block the
    // main listener — fall back to "no previous data" so trends are simply absent.
    //
    // Serve it from the cache when we already have it: this used to re-read the
    // document from the server on EVERY quarter switch, including switching back
    // to a quarter just visited, so a q1→q4→q1 walk billed several reads for
    // documents already sitting in memory. It only feeds the trend arrows, which
    // are historical — the live listener below still keeps the visible quarter
    // fresh. `null` means "cached", handled after the await.
    const cachedPrev = previousQuarterKey ? kpiDataCache[previousQuarterKey] : null;
    const prevQuarterPromise = (previousQuarterKey && !cachedPrev)
        ? db.collection(basePath).doc(previousQuarterKey).get().catch(() => null)
        : Promise.resolve(null);

    prevQuarterPromise.then(prevSnap => {
        // Abaikan jika subscription baru sudah dilancarkan
        if (generation !== listenerGeneration) return;

        const previousData = cachedPrev
            ? cachedPrev
            : ((prevSnap && prevSnap.exists) ? prevSnap.data() : null);

        // 2. Start Real-time Listener
        const docRef = db.collection(basePath).doc(quarterKey);

        activeListener = docRef.onSnapshot((docSnap) => {
            // Abaikan callback dari subscription lama
            if (generation !== listenerGeneration) return;
            if (!(docSnap.metadata && docSnap.metadata.fromCache)) markServerSync();

            hideLoading();

            if (docSnap.exists) {
                const currentData = docSnap.data();

                // Update Cache
                kpiDataCache[quarterKey] = currentData;
                if (previousData && previousQuarterKey) {
                    kpiDataCache[previousQuarterKey] = previousData;
                }

                // Callback to UI (false = not empty)
                onUpdateCallback(currentData, previousData, false);
            } else {
                console.log(`Dokumen untuk ${selectedYear} ${quarterKey} tidak dijumpai.`);
                // Return flag empty untuk handle UI
                onUpdateCallback(null, null, true);
            }
        }, (error) => {
            if (generation !== listenerGeneration) return;
            console.error("Ralat Sync:", error);
            hideLoading();
            const msg = error.code === 'permission-denied'
                ? "Tiada kebenaran membaca data."
                : "Gagal memuatkan data. Semak sambungan internet.";
            showToastNotification(msg, "danger");
            // Tell the UI to render an error/retry state instead of leaving skeletons.
            onUpdateCallback(null, null, false, error);
        });

    }).catch(error => {
        if (generation !== listenerGeneration) return;
        console.error("Ralat sync:", error);
        hideLoading();
        showToastNotification("Gagal memuatkan data. Semak sambungan internet.", "danger");
        onUpdateCallback(null, null, false, error);
    });
}

// Fungsi untuk Charts.js (Fetch Once)
export async function getKpiDataFromFirestore(quarterKey) {
    if (kpiDataCache[quarterKey]) {
        return kpiDataCache[quarterKey];
    }

    try {
        const docRef = db.collection(`artifacts/${getAppId()}/public/data/kpi-${selectedYear}`).doc(quarterKey);
        const docSnap = await docRef.get();

        if (docSnap.exists) {
            const data = docSnap.data();
            kpiDataCache[quarterKey] = data;
            return data;
        } else {
            return { placeholder: true };
        }
    } catch (error) {
        console.error("Ralat get data:", error);
        return { placeholder: true };
    }
}

// --- WRITE PLUMBING -------------------------------------------------------
//
// Every writer below rewrites the WHOLE `kpis` array of a quarter document.
// With a plain WriteBatch the document was read, mutated in memory and written
// back with no check that it hadn't changed in between — so two admins (or two
// tabs, or a phone and a laptop) editing DIFFERENT KPIs in the same quarter
// silently clobbered each other, and BOTH saw "Berjaya!". A transaction re-reads
// under a snapshot and retries on contention, so the loser can never overwrite
// the winner.

// Firestore transactions need a live connection — unlike a queued batch write
// they cannot settle from the offline cache. Fail fast with a clear message
// rather than leaving the blocking overlay up until the network returns.
function assertOnline() {
    if (navigator.onLine) return true;
    showToastNotification("Tiada sambungan internet. Perubahan tidak disimpan.", "danger");
    return false;
}

// Read-modify-write across several quarter docs, atomically.
//
// `mutate(data, quarterNum)` receives the document data and should mutate
// `data.kpis` in place; return false to leave that quarter untouched.
//
// Firestore requires every read to precede every write inside the callback, and
// may re-run the callback on contention — so `mutate` must not touch anything
// outside the `data` object it is handed (no toasts, no DOM, no shared state).
async function runQuarterTransaction(quarterNums, mutate) {
    const basePath = `artifacts/${getAppId()}/public/data/kpi-${selectedYear}`;
    return db.runTransaction(async (t) => {
        const refs = quarterNums.map(n => db.collection(basePath).doc(`q${n}`));
        const snaps = await Promise.all(refs.map(ref => t.get(ref)));   // ALL reads first

        const pending = [];
        snaps.forEach((snap, i) => {
            if (!snap.exists) return;
            const data = snap.data();
            if (mutate(data, quarterNums[i], snap) === false) return;
            pending.push([refs[i], data]);
        });

        pending.forEach(([ref, data]) =>
            t.update(ref, { kpis: data.kpis, footerDate: nowFooterDate() }));
    });
}

// Tolerant numeric compare — stored values are sometimes strings.
const sameNumber = (a, b) => {
    const na = Number(a), nb = Number(b);
    if (Number.isNaN(na) || Number.isNaN(nb)) return a === b;
    return na === nb;
};

// Identity match for breakdown items. When BOTH carry a stable `id` (new
// Penjanaan records) match purely by id — bulletproof even for look-alike rows.
// Otherwise fall back to name+value+bulan (legacy items / other KPIs).
//
// `bulan` is compared as a string with a '' sentinel, NOT via Number(): a record
// with no bulan gives Number(undefined) === NaN, and NaN never equals itself, so
// a numeric compare could never match a legacy record and every lookup silently
// degraded to the looser name+value path.
const sameItem = (a, b) => {
    if (!a || !b) return false;
    if (a.id != null && a.id !== '' && b.id != null && b.id !== '') {
        return String(a.id) === String(b.id);
    }
    return a.name === b.name &&
        Number(a.value) === Number(b.value) &&
        String(a.bulan ?? '') === String(b.bulan ?? '');
};

// Stable id for new breakdown items. Existing items keep whatever they have
// (usually nothing) — `sameItem` still falls back to name+value+bulan for them,
// so nothing already stored needs to change.
const genItemId = () =>
    `it-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const quartersFrom = (startQuarterNum) => {
    const out = [];
    for (let i = startQuarterNum; i <= 4; i++) out.push(i);
    return out;
};
const ALL_QUARTERS = [1, 2, 3, 4];

// --- CRUD FUNCTIONS (ADMIN) ---

// 1. ADD NEW KPI (To all 4 quarters of selected year)
export async function addNewKpi(kpiData) {
    if (!isEditMode) return;

    if (!navigator.onLine) {
        showToastNotification("Tiada sambungan internet.", "danger");
        return;
    }

    showLoading("Menambah KPI...");
    const basePath = `artifacts/${getAppId()}/public/data/kpi-${selectedYear}`;
    const DUPLICATE = 'kpi/duplicate-name';

    try {
        await db.runTransaction(async (t) => {
            const refs = ALL_QUARTERS.map(i => db.collection(basePath).doc(`q${i}`));
            const snaps = await Promise.all(refs.map(ref => t.get(ref)));   // ALL reads first
            const pending = [];

            for (let i = 1; i <= 4; i++) {
                const doc = snaps[i - 1];

                let currentKpis = [];
                let title = "";
                let subtitle = "";

                if (i === 1) { title = "Suku Pertama"; subtitle = `Januari - Mac ${selectedYear}`; }
                if (i === 2) { title = "Suku Kedua"; subtitle = `April - Jun ${selectedYear}`; }
                if (i === 3) { title = "Suku Ketiga"; subtitle = `Julai - September ${selectedYear}`; }
                if (i === 4) { title = "Suku Keempat"; subtitle = `Oktober - Disember ${selectedYear}`; }

                if (doc.exists) {
                    const data = doc.data();
                    currentKpis = data.kpis || [];
                    if (data.title) title = data.title;
                    if (data.subtitle) subtitle = data.subtitle;
                }

                // Semak duplikat pada suku pertama sahaja
                if (i === 1 && currentKpis.some(k => k.name.toLowerCase() === kpiData.name.toLowerCase())) {
                    const dup = new Error('Duplicate KPI name');
                    dup.code = DUPLICATE;
                    throw dup;   // aborts the transaction — nothing is written
                }

                // Push new KPI
                currentKpis.push(kpiData);

                pending.push([refs[i - 1], {
                    title: title,
                    subtitle: subtitle,
                    kpis: currentKpis,
                    footerDate: nowFooterDate()
                }]);
            }

            pending.forEach(([ref, payload]) => t.set(ref, payload, { merge: true }));
        });

        await writeAuditLog('ADD_KPI', { name: kpiData.name, id: kpiData.id });
        showToastNotification("KPI berjaya ditambah!", "success");

    } catch (e) {
        if (e && e.code === DUPLICATE) {
            showToastNotification(`KPI "${kpiData.name}" sudah wujud.`, "danger");
            return;
        }
        console.error("Error adding KPI:", e);
        if (e.code === 'permission-denied') {
            showToastNotification("GAGAL: Tiada kebenaran. Pastikan anda Login.", "danger");
        } else {
            showToastNotification("Gagal menambah KPI. Sila cuba lagi.", "danger");
        }
    } finally {
        hideLoading();
    }
}

// 2. EDIT KPI STRUCTURE (Name/Target)
export async function updateKpiStructure(kpiId, newName, newTarget) {
    if (!isEditMode) return;
    if (!assertOnline()) return;

    const cleanName = String(newName || '').trim();
    const parsedTarget = parseFloat(newTarget);
    if (!cleanName || !Number.isFinite(parsedTarget) || parsedTarget < 0) {
        showToastNotification("Nama dan sasaran mesti sah (sasaran 0 atau lebih).", "danger");
        return;
    }

    showLoading("Mengemas kini struktur...");

    try {
        await runQuarterTransaction(ALL_QUARTERS, (data) => {
            data.kpis = data.kpis.map(k => {
                if (k.id === kpiId) {
                    let finalTarget = parsedTarget;
                    // If KPI has a checklist, ignore manual target and use list length
                    if (k.details && Array.isArray(k.details.targetList) && k.details.targetList.length > 0) {
                        finalTarget = k.details.targetList.length;
                    }
                    return { ...k, name: cleanName, target: finalTarget };
                }
                return k;
            });
        });
        await writeAuditLog('EDIT_KPI_STRUCTURE', { kpiId, newName: cleanName, newTarget: parsedTarget });
        showToastNotification("Struktur KPI dikemas kini!", "success");
    } catch (e) {
        console.error(e);
        if (e.code === 'permission-denied') {
            showToastNotification("AKSES DITOLAK.", "danger");
        } else {
            showToastNotification("Gagal kemas kini.", "danger");
        }
    } finally {
        hideLoading();
    }
}

// 3. DELETE KPI
export function deleteKpi(kpiId) {
    if (!isEditMode) return;

    // Name the KPI in the dialog (any cached quarter has it)
    const known = Object.values(kpiDataCache)
        .map(d => d && Array.isArray(d.kpis) ? d.kpis.find(k => k.id === kpiId) : null)
        .find(Boolean);
    showConfirmModal(
        "Padam KPI ini?",
        "KPI ini akan dibuang daripada SEMUA suku tahun untuk semua pengguna, bersama butirannya. Salinannya disimpan dalam Sejarah Perubahan.",
        async () => {
            if (!assertOnline()) return;
            showLoading("Memadam KPI...");

            // Copy of the KPI as it stood in each quarter. Keyed by quarter and
            // assigned (not pushed), so a re-run of the transaction overwrites
            // rather than duplicates.
            const deleted = {};
            try {
                await runQuarterTransaction(ALL_QUARTERS, (data, qNum) => {
                    const gone = data.kpis.find(k => k.id === kpiId);
                    deleted[`q${qNum}`] = gone ? auditSafe(gone) : null;
                    data.kpis = data.kpis.filter(k => k.id !== kpiId);
                });
                await writeAuditLog('DELETE_KPI', { kpiId, deleted });
                showToastNotification("KPI berjaya dipadam.", "success");
            } catch (e) {
                console.error(e);
                if (e.code === 'permission-denied') {
                    showToastNotification("AKSES DITOLAK.", "danger");
                } else {
                    showToastNotification("Gagal memadam.", "danger");
                }
            } finally {
                hideLoading();
            }
        },
        {
            okLabel: 'Padam KPI',
            preview: known ? { title: known.name, meta: `Sasaran tahunan ${known.isCurrency ? "RM " : ""}${Number(known.target || 0).toLocaleString("en-US")}${known.isPercentage ? "%" : ""} · tahun ${selectedYear}` } : null
        }
    );
}

// 4. CLONE FROM PREVIOUS YEAR
//
// Copies the KPI structure of `sourceYear` into the year currently selected,
// with every value reset to 0 and the record lists (programmes, Penjanaan
// entries) left empty. This OVERWRITES the target year's quarter
// documents, so it guards against the ways it used to destroy data:
//   - the target year is captured once, up front: switching the year selector
//     while the reads are in flight can no longer redirect the write;
//   - source and target must differ (copying a year onto itself zeroed it);
//   - a source year with no data aborts with nothing written (it used to
//     "succeed" and report a copy that never happened);
//   - with `options.backup`, the target year's current documents are first
//     downloaded as a JSON file, and the reset is cancelled if that fails.
export async function cloneFromYear(sourceYear, options = {}) {
    if (!isEditMode) return;
    if (!assertOnline()) return;

    const targetYear = String(selectedYear);
    sourceYear = String(sourceYear);
    if (sourceYear === targetYear) {
        showToastNotification("Tahun sumber dan tahun sasaran tidak boleh sama. Tiada perubahan dibuat.", "danger");
        return;
    }

    showLoading(`Menyalin data dari ${sourceYear}...`);
    const sourcePath = `artifacts/${getAppId()}/public/data/kpi-${sourceYear}`;
    const targetPath = `artifacts/${getAppId()}/public/data/kpi-${targetYear}`;

    try {
        const sourceSnaps = await Promise.all(
            ALL_QUARTERS.map(i => db.collection(sourcePath).doc(`q${i}`).get()));
        if (!sourceSnaps.some(snap => snap.exists)) {
            showToastNotification(`Tiada data KPI ${sourceYear} untuk disalin. Tiada perubahan dibuat.`, "danger");
            return;
        }

        if (options.backup) {
            const targetSnaps = await Promise.all(
                ALL_QUARTERS.map(i => db.collection(targetPath).doc(`q${i}`).get()));
            if (!downloadYearBackup(targetYear, targetSnaps)) {
                showToastNotification("Salinan sandaran gagal dimuat turun. Reset dibatalkan, tiada perubahan dibuat.", "danger");
                return;
            }
        }

        // Reset values to 0 for new year. Lists of RECORDS (each programme of
        // Kembara / Bicara / Ziarah, each Penjanaan entry) belong to the year
        // they happened in, so they start empty; other lists are structure
        // (names to fill in) and keep their names with value 0.
        const RECORD_LIST_KPI_IDS = new Set(['kembara', 'bicara', 'ziarah', 'pendanaan']);
        // Helper to reset item values recursively
        const resetItemValues = (items) => {
            return items.map(item => {
                const newItem = { ...item, value: 0 };
                if (item.subItems && Array.isArray(item.subItems)) {
                    newItem.subItems = resetItemValues(item.subItems);
                }
                return newItem;
            });
        };

        const batch = db.batch();
        sourceSnaps.forEach((sourceDoc, idx) => {
            if (!sourceDoc.exists) return;
            const i = idx + 1;
            const data = sourceDoc.data();

            const cleanKpis = (data.kpis || []).map(k => ({
                ...k,
                value: 0,
                details: k.details ? {
                    ...k.details,
                    items: (k.details.items && !(k.details.type === 'breakdownList' && RECORD_LIST_KPI_IDS.has(k.id)))
                        ? resetItemValues(k.details.items) : [],
                    achieved: []
                } : null
            }));

            const targetDocRef = db.collection(targetPath).doc(`q${i}`);

            let title = `Suku ${i}`;
            let subtitle = `(${targetYear})`;
            if (i === 1) { title = "Suku Pertama"; subtitle = `(Januari - Mac ${targetYear})`; }
            if (i === 2) { title = "Suku Kedua"; subtitle = `(April - Jun ${targetYear})`; }
            if (i === 3) { title = "Suku Ketiga"; subtitle = `(Julai - September ${targetYear})`; }
            if (i === 4) { title = "Suku Keempat"; subtitle = `(Oktober - Disember ${targetYear})`; }

            batch.set(targetDocRef, {
                title: title,
                subtitle: subtitle,
                kpis: cleanKpis,
                footerDate: nowFooterDate()
            });
        });
        await batch.commit();
        await writeAuditLog('CLONE_YEAR', { sourceYear, targetYear, backup: !!options.backup });
        showToastNotification(`Berjaya menyalin struktur dari ${sourceYear} ke ${targetYear}!`, "success");
    } catch (e) {
        console.error(e);
        if (e.code === 'permission-denied') {
            showToastNotification("AKSES DITOLAK: Admin sahaja.", "danger");
        } else {
            showToastNotification("Gagal menyalin data.", "danger");
        }
    } finally {
        hideLoading();
    }
}

// Save a year's four quarter documents to the admin's computer as JSON, so a
// reset can always be undone by hand. Returns false if the file could not be
// produced. Reads only; nothing is written to Firestore.
function downloadYearBackup(year, snaps) {
    const docs = {};
    snaps.forEach((snap, idx) => { docs[`q${idx + 1}`] = snap.exists ? snap.data() : null; });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    return downloadJson(`Sandaran_KPI_${year}_${stamp}.json`,
        { app: getAppId(), year: String(year), exportedAt: new Date().toISOString(), docs });
}

// Hand the browser a JSON file to save. Returns false if it could not be built.
function downloadJson(filename, payload) {
    try {
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        return true;
    } catch (e) {
        console.error("downloadJson error:", e);
        return false;
    }
}

// --- FULL BACKUP (admin, read-only) ---------------------------------------
// One JSON file for the admin to keep off-site (e.g. the office Google
// Drive). It only READS. Per year: KPI quarters, Takwim, the "last updated"
// marker, Tugasan dokumen and its public copy (dokumen-awam). Once: the
// staff list (tugasanStaf) and the whole asset check (aset). The client SDK
// can't list collections, so it walks a fixed year range; years with no
// documents are left out of the file. The robot's last-run note
// (tugasan/robot) is left out: the robot rewrites it every morning.
// A private part this account cannot read is named in `tidakDisertakan`
// and in the toast; the rest still downloads.
export const BACKUP_FIRST_YEAR = 2020;

export async function downloadFullBackup() {
    if (!isEditMode) return false;
    if (!assertOnline()) return false;
    showLoading("Menyediakan sandaran...");
    try {
        const base = `artifacts/${getAppId()}/public/data`;
        const lastYear = new Date().getFullYear() + 1;
        const years = {};
        const missing = [];
        let docCount = 0;
        const privateGet = (ref, label) => ref.get().catch((e) => {
            console.warn(`Backup: ${label} unreadable`, e);
            if (!missing.includes(label)) missing.push(label);
            return null;
        });
        for (let y = BACKUP_FIRST_YEAR; y <= lastYear; y++) {
            const [quarters, takwim, meta, tugasan, awam] = await Promise.all([
                Promise.all(ALL_QUARTERS.map(i => db.collection(`${base}/kpi-${y}`).doc(`q${i}`).get())),
                db.collection(`${base}/takwim-${y}`).doc('main').get(),
                db.collection(`${base}/meta`).doc(String(y)).get(),
                privateGet(tugasanRef(y), 'tugasan dokumen'),
                dokumenAwamRef(y).get()
            ]);
            const kpi = {};
            quarters.forEach((snap, idx) => { if (snap.exists) { kpi[`q${idx + 1}`] = snap.data(); docCount++; } });
            const entry = {};
            if (Object.keys(kpi).length) entry.kpi = kpi;
            if (takwim.exists) { entry.takwim = takwim.data(); docCount++; }
            if (meta.exists) { entry.meta = meta.data(); docCount++; }
            if (tugasan && tugasan.exists) { entry.tugasan = tugasan.data(); docCount++; }
            if (awam.exists) { entry.dokumenAwam = awam.data(); docCount++; }
            if (Object.keys(entry).length) years[y] = entry;
        }
        const staf = await privateGet(tugasanRef('staf'), 'senarai staf');
        if (staf && staf.exists) docCount++;
        let aset = null;
        try {
            aset = await readAsetBackup();
            ['aset', 'bilik', 'tetapan', 'kitaran'].forEach(k => { docCount += Object.keys(aset[k]).length; });
            Object.values(aset.semakan).forEach(list => { docCount += Object.keys(list).length; });
        } catch (e) {
            console.warn('Backup: aset unreadable', e);
            missing.push('data aset');
        }
        if (!docCount) {
            showToastNotification("Tiada data dijumpai untuk disandarkan.", "danger");
            return false;
        }
        const now = new Date();
        const stamp = now.toISOString().slice(0, 10);
        const ok = downloadJson(`Sandaran_Penuh_KPI_Alumni_${stamp}.json`, {
            app: getAppId(),
            exportedAt: now.toISOString(),
            exportedBy: (firebase.auth().currentUser || {}).email || null,
            years,
            tugasanStaf: staf && staf.exists ? staf.data() : null,
            aset,
            tidakDisertakan: missing
        });
        const done = `Sandaran dimuat turun (${Object.keys(years).length} tahun, ${docCount} dokumen)`;
        if (!ok) showToastNotification("Fail sandaran gagal dihasilkan.", "danger");
        else if (missing.length) showToastNotification(`${done}, tetapi ${missing.join(', ')} tidak dapat dibaca dan tiada dalam fail.`, "danger");
        else showToastNotification(`${done}.`, "success");
        return ok;
    } catch (e) {
        console.error("downloadFullBackup error:", e);
        showToastNotification("Gagal menyediakan sandaran. Semak sambungan internet.", "danger");
        return false;
    } finally {
        hideLoading();
    }
}

// --- STANDARD UPDATE FUNCTIONS ---

export async function saveBulkKpiValues(kpiId, valuesObj) {
    if (!isEditMode) return;
    if (!assertOnline()) return;
    showLoading("Menyimpan nilai semua suku...");
    try {
        await runQuarterTransaction(ALL_QUARTERS, (data, qNum) => {
            const qKey = `q${qNum}`;
            if (valuesObj[qKey] === undefined) return false;
            const kpiIndex = data.kpis.findIndex(k => k.id === kpiId);
            if (kpiIndex === -1) return false;
            data.kpis[kpiIndex].value = valuesObj[qKey];
        });
        await writeAuditLog('BULK_UPDATE_VALUES', { kpiId, values: valuesObj });
        showToastNotification('Nilai semua suku dikemas kini!', 'success');
    } catch (e) {
        console.error(e);
        showToastNotification("Ralat simpan nilai bulk.", "danger");
    } finally {
        hideLoading();
    }
}

export async function updateKpiValueInFirestore(quarterKey, kpiId, newValue, bulan = null) {
    if (!isEditMode) return;
    if (!assertOnline()) return;
    const startQuarterNum = parseInt(quarterKey.replace('q', ''), 10);
    const stamp = new Date().toISOString();   // hoisted: the tx callback may re-run

    const basePath = `artifacts/${getAppId()}/public/data/kpi-${selectedYear}`;
    const quarterNums = quartersFrom(startQuarterNum);

    showLoading("Menyimpan...");
    let oldValue = null;   // for the audit log; reassigned if the transaction re-runs
    try {
        await db.runTransaction(async (t) => {
            const refs = quarterNums.map(n => db.collection(basePath).doc(`q${n}`));
            const snaps = await Promise.all(refs.map(ref => t.get(ref)));   // ALL reads first

            // The value a later quarter INHERITED from this one, i.e. the figure it
            // would still be showing if nobody had set it deliberately.
            const startSnap = snaps[0];
            if (!startSnap.exists) return;
            const sIdx = startSnap.data().kpis.findIndex(k => k.id === kpiId);
            if (sIdx === -1) return;
            const inheritedValue = startSnap.data().kpis[sIdx].value;
            oldValue = inheritedValue;

            const pending = [];
            for (let n = 0; n < snaps.length; n++) {
                const snap = snaps[n];
                if (!snap.exists) continue;
                const data = snap.data();
                const kpiIndex = data.kpis.findIndex(k => k.id === kpiId);
                if (kpiIndex === -1) continue;

                if (n > 0) {
                    // Carry the new figure forward ONLY while the later quarter is
                    // still showing what it inherited. A quarter holding a DIFFERENT
                    // figure was set deliberately — so stop, and leave it and every
                    // quarter after it alone.
                    //
                    // Before this, correcting Q2 silently wiped a Q4 figure the admin
                    // had already entered. When the quarters are in sync (the normal
                    // case) the outcome is exactly as before.
                    if (!sameNumber(data.kpis[kpiIndex].value, inheritedValue)) break;
                }

                data.kpis[kpiIndex].value = newValue;
                data.kpis[kpiIndex].updatedAt = stamp;
                // bulan hanya disimpan untuk suku yang diedit, bukan propagate
                // (bulan Jan-Mac tiada makna dalam Suku 2).
                if (n === 0 && bulan !== null) {
                    data.kpis[kpiIndex].bulan = bulan;
                }
                pending.push([refs[n], data]);
            }

            pending.forEach(([ref, data]) =>
                t.update(ref, { kpis: data.kpis, footerDate: nowFooterDate() }));
        });
        await writeAuditLog('UPDATE_VALUE', { kpiId, quarterKey, oldValue, newValue, bulan });
        showToastNotification('Nilai dikemas kini!', 'success');
    } catch (e) {
        console.error(e);
        showToastNotification("Ralat simpan.", "danger");
    } finally {
        hideLoading();
    }
}

export async function updateKpiDescriptionInFirestore(kpiId, text) {
    if (!isEditMode) return;
    if (!assertOnline()) return;
    showLoading("Menyimpan...");
    try {
        await runQuarterTransaction(ALL_QUARTERS, (data) => {
            const idx = data.kpis.findIndex(k => k.id === kpiId);
            if (idx === -1) return false;
            data.kpis[idx].description = text;
        });
        await writeAuditLog('EDIT_KPI_DESCRIPTION', { kpiId });
        showToastNotification('Deskripsi disimpan!', 'success');
    } catch (e) {
        console.error(e);
        showToastNotification("Ralat simpan.", "danger");
    } finally {
        hideLoading();
    }
}

export async function updateKpiDetailsList(quarterKey, kpiId, itemName, isChecked) {
    if (!isEditMode) return;
    if (!assertOnline()) return;
    const startQuarterNum = parseInt(quarterKey.replace('q', ''), 10);
    showLoading("Menyimpan...");
    try {
        await runQuarterTransaction(quartersFrom(startQuarterNum), (data) => {
            const kpiIndex = data.kpis.findIndex(k => k.id === kpiId);
            if (kpiIndex === -1) return false;
            const achieved = data.kpis[kpiIndex].details.achieved || [];
            const idx = achieved.indexOf(itemName);
            if (isChecked) { if (idx === -1) achieved.push(itemName); }
            else { if (idx > -1) achieved.splice(idx, 1); }
            data.kpis[kpiIndex].details.achieved = achieved;

            // SYNC VALUE WITH ACHIEVED COUNT
            if (data.kpis[kpiIndex].details.targetList) {
                data.kpis[kpiIndex].value = achieved.length;
            }
        });
        await writeAuditLog('TOGGLE_CHECKLIST_ITEM', { kpiId, quarterKey, itemName, isChecked });
        showToastNotification('Status dikemas kini!', 'success');
    } catch (e) {
        console.error(e);
        showToastNotification("Ralat simpan.", "danger");
    } finally {
        hideLoading();
    }
}

export async function updateKpiTargetListItem(quarterKey, kpiId, payload, action) {
    if (!isEditMode) return;
    if (!assertOnline()) return;
    const startQuarterNum = parseInt(quarterKey.replace('q', ''), 10);
    showLoading("Menyimpan...");
    try {
        await runQuarterTransaction(quartersFrom(startQuarterNum), (data) => {
            const idx = data.kpis.findIndex(k => k.id === kpiId);
            if (idx === -1) return false;

            const kpi = data.kpis[idx];
            if (!kpi.details) return false;

            const targetList = kpi.details.targetList || [];
            const achieved = kpi.details.achieved || [];

            // Apply the SAME operation to THIS quarter's own lists.
            //
            // The old code copied the start quarter's targetList over every later
            // quarter wholesale (`targetList = [...sourceList]`) and then filtered
            // that quarter's `achieved` against it. Any checklist item that existed
            // only in Q3/Q4 — added directly at that quarter — was therefore
            // silently deleted, together with its achievement record, just because
            // the admin edited an unrelated item back in Q1.
            //
            // Applying the operation per quarter keeps each quarter's own items
            // intact. When the lists are already in sync (the normal case) the
            // result is byte-identical to the old behaviour.
            if (action === 'add') {
                if (!targetList.includes(payload)) targetList.push(payload);
            } else if (action === 'delete') {
                const t = targetList.indexOf(payload); if (t > -1) targetList.splice(t, 1);
                const a = achieved.indexOf(payload); if (a > -1) achieved.splice(a, 1);
            } else if (action === 'edit') {
                const t = targetList.indexOf(payload.oldName); if (t > -1) targetList[t] = payload.newName;
                const a = achieved.indexOf(payload.oldName); if (a > -1) achieved[a] = payload.newName;
            }

            kpi.details.targetList = targetList;
            kpi.details.achieved = achieved;
            if (Array.isArray(targetList)) kpi.target = targetList.length;

            // Keep the displayed count in step with the checklist — the same
            // formula updateKpiDetailsList already uses. Previously only the LATER
            // quarters got this, so deleting an achieved item left the quarter you
            // were actually editing showing a count one too high.
            if (kpi.details.targetList) kpi.value = achieved.length;
        });
        await writeAuditLog('UPDATE_TARGET_LIST', { kpiId, quarterKey, action, payload });
        showToastNotification('Senarai dikemas kini!', 'success');
        const btn = document.querySelector(`.show-details-btn[data-kpi-id="${kpiId}"]`);
        closeModal(document.getElementById('details-modal'));
        showDetailsModal(kpiId, btn);
    } catch (e) {
        console.error(e);
        showToastNotification("Ralat simpan.", "danger");
    } finally {
        hideLoading();
    }
}

// opts.quiet (used by "Pulihkan" in Sejarah Perubahan): no toasts and no
// reopening of Butiran; the caller reads the result instead:
// 'ok' | 'duplicate' | 'not-found' | 'offline' | 'error'. opts.auditExtra is
// merged into the audit entry (e.g. { restoredFrom: <audit entry id> }).
export async function updateKpiBreakdownList(quarterKey, kpiId, payload, action, opts = {}) {
    if (!isEditMode) return 'error';
    const basePath = `artifacts/${getAppId()}/public/data/kpi-${selectedYear}`;
    const startQuarterNum = parseInt(quarterKey.replace('q', ''), 10);
    const NOT_FOUND = 'kpi/item-not-found';
    const DUPLICATE_ITEM = 'kpi/duplicate-item';
    if (opts.quiet ? !navigator.onLine : !assertOnline()) return 'offline';
    showLoading("Menyimpan...");
    try {
        // breakdownList items are cumulative (an item added at Qn propagates Qn..Q4),
        // but items starting at different quarters mean each quarter's `items` array can
        // have a DIFFERENT order/length. So a fixed numeric index is only valid for the
        // start quarter. For delete/edit we capture the target item's identity from the
        // start quarter, then re-locate it by identity in every quarter Qn..Q4.

        // EDIT touches every quarter, ADD/DELETE only Qn..Q4.
        //
        // An item's IDENTITY (name / bulan / id) is one fact about one record, so a
        // rename or a month correction must reach the copies in EARLIER quarters
        // too — otherwise Q1 keeps the old name for the same row, which is both
        // what you reported and what later breaks identity matching. Its VALUE is
        // per-quarter and cumulative, so that still only ever moves forward.
        const quarterNums = action === 'edit' ? ALL_QUARTERS : quartersFrom(startQuarterNum);
        const startPos = quarterNums.indexOf(startQuarterNum);

        // Mint the id ONCE, out here: the transaction callback can re-run on
        // contention, and every quarter must receive the same id.
        const addPayload = action === 'add'
            ? { ...payload, id: payload.id || genItemId() }
            : null;

        let auditItem = null;   // the row deleted / as it was before an edit
        await db.runTransaction(async (t) => {
            const refs = quarterNums.map(n => db.collection(basePath).doc(`q${n}`));
            const snaps = await Promise.all(refs.map(ref => t.get(ref)));   // ALL reads first

            // Locating the same record in an EARLIER quarter, where the two copies
            // may legitimately have drifted apart — a previous edit started at Q2
            // rewrote Q2..Q4 but left Q1 behind, so the values no longer match and
            // strict identity would find nothing.
            //
            // Strict match first. Only if the item carries no id do we fall back to
            // the name, and then only when exactly one row matches: with two
            // look-alikes we skip rather than guess and touch the wrong record.
            const findEarlierCopy = (items, identity) => {
                const strict = items.findIndex(it => sameItem(it, identity));
                if (strict !== -1) return strict;
                if (identity.id != null && identity.id !== '') return -1;
                const matches = [];
                items.forEach((it, i) => { if (it.name === identity.name) matches.push(i); });
                return matches.length === 1 ? matches[0] : -1;
            };

            const itemsOf = (snap) => {
                if (!snap || !snap.exists) return null;
                const ki = snap.data().kpis.findIndex(k => k.id === kpiId);
                if (ki === -1) return null;
                return snap.data().kpis[ki].details.items || [];
            };

            let targetIdentity = null;
            if (action === 'delete' || action === 'edit') {
                const startItems = itemsOf(snaps[startPos]);
                if (startItems) {
                    const targetIndex = typeof payload === 'number' ? payload : payload.index;
                    const expected = (payload && typeof payload === 'object') ? payload.expect : null;

                    let candidate = startItems[targetIndex] || null;
                    // The index came from the rendered modal. If the document moved
                    // underneath it — another admin, another device, or the live
                    // listener re-rendering — that index now points at a DIFFERENT
                    // row, and the identity propagation below would delete/overwrite
                    // that wrong row consistently across all four quarters. So when
                    // the caller tells us what it displayed, verify before acting.
                    if (expected && !sameItem(candidate, expected)) {
                        candidate = startItems.find(it => sameItem(it, expected)) || null;
                    }
                    targetIdentity = candidate;
                    auditItem = candidate;
                }
                if (!targetIdentity) {
                    const missing = new Error('Item not found');
                    missing.code = NOT_FOUND;
                    throw missing;   // aborts the transaction — nothing is written
                }
            }

            if (action === 'add') {
                // Decide "is this a duplicate?" ONCE, against the quarter the admin
                // is actually looking at. The old code re-ran this check inside the
                // loop, so a look-alike sitting in Q3 silently swallowed the add for
                // Q3 and Q4 — the later totals stayed permanently short while the
                // toast still said it saved.
                const startItems = itemsOf(snaps[startPos]) || [];
                const isDup = addPayload.tarikh
                    ? startItems.some(it => it.name === addPayload.name && String(it.tarikh ?? '') === String(addPayload.tarikh ?? ''))
                    : addPayload.bulan != null
                    ? startItems.some(it => it.name === addPayload.name && String(it.bulan ?? '') === String(addPayload.bulan ?? ''))
                    : startItems.some(it => it.name === addPayload.name);
                if (isDup) {
                    const dup = new Error('Duplicate item');
                    dup.code = DUPLICATE_ITEM;
                    throw dup;
                }
            }

            const pending = [];
            snaps.forEach((doc, n) => {
                if (!doc.exists) return;
                const data = doc.data();
                const kpiIndex = data.kpis.findIndex(k => k.id === kpiId);
                if (kpiIndex === -1) return;
                const items = data.kpis[kpiIndex].details.items || [];

                if (action === 'add') {
                    items.push(addPayload);
                } else if (action === 'delete') {
                    const idx = items.findIndex(it => sameItem(it, targetIdentity));
                    if (idx === -1) return;
                    items.splice(idx, 1);
                } else if (action === 'edit') {
                    const isForward = quarterNums[n] >= startQuarterNum;
                    const idx = isForward
                        ? items.findIndex(it => sameItem(it, targetIdentity))
                        : findEarlierCopy(items, targetIdentity);
                    if (idx === -1) return;
                    // Merge, never replace: a wholesale assignment dropped the item's
                    // stable `id` (and its `bulan` whenever the month select was left
                    // blank), which is what degraded matching to the fuzzy path.
                    const { value, ...identity } = payload.data;
                    items[idx] = isForward
                        ? { ...items[idx], ...payload.data }   // Qn..Q4: identity + value
                        : { ...items[idx], ...identity };      // earlier: identity only
                }

                data.kpis[kpiIndex].details.items = items;
                pending.push([refs[n], data]);
            });

            // A restore into a year that no longer has this KPI: say so rather
            // than log a restore that wrote nothing
            if (opts.quiet && !pending.length) {
                const missing = new Error('KPI not found');
                missing.code = NOT_FOUND;
                throw missing;
            }

            pending.forEach(([ref, data]) =>
                t.update(ref, { kpis: data.kpis, footerDate: nowFooterDate() }));
        });
        await writeAuditLog('UPDATE_BREAKDOWN_ITEM', {
            kpiId, quarterKey, action,
            ...(action === 'delete' ? { deleted: auditItem } : {}),
            ...(action === 'edit' ? { before: auditItem, after: payload && payload.data } : {}),
            ...(action === 'add' ? { added: addPayload } : {}),
            ...(opts.auditExtra || {})
        });
        if (opts.quiet) return 'ok';
        showToastNotification('Butiran dikemas kini!', 'success');
        const btn = document.querySelector(`.show-details-btn[data-kpi-id="${kpiId}"]`);
        closeModal(document.getElementById('details-modal'));
        showDetailsModal(kpiId, btn);
    } catch (e) {
        if (opts.quiet) {
            if (e && e.code === NOT_FOUND) return 'not-found';
            if (e && e.code === DUPLICATE_ITEM) return 'duplicate';
            console.error(e);
            return 'error';
        }
        if (e && e.code === NOT_FOUND) {
            showToastNotification("Item tidak dijumpai. Sila buka semula butiran dan cuba lagi.", "danger");
            return;
        }
        if (e && e.code === DUPLICATE_ITEM) {
            showToastNotification("Butiran dengan nama dan tarikh/bulan yang sama sudah wujud.", "danger");
            return;
        }
        console.error(e);
        showToastNotification("Ralat simpan.", "danger");
    } finally {
        hideLoading();
    }
}

// Move a breakdown item from one starting quarter to another, ATOMICALLY.
//
// Breakdown items are cumulative: one that starts at Qn exists in Qn..Q4. So
// changing which quarter a record belongs to means removing it from its old
// range and inserting it into the new one. That used to be two separate
// updateKpiBreakdownList calls — a delete, then an add. If the second one failed
// (network drop, permission error, tab closed) the record was simply GONE, and
// the caller could not even tell, because the writer caught its own error and
// resolved normally. For fundraising records that is money quietly vanishing.
//
// One transaction: either the record moves, or nothing changes at all.
export async function moveKpiBreakdownItem(kpiId, fromQuarterKey, toQuarterKey, targetIdentity, newData) {
    if (!isEditMode) return false;
    if (!assertOnline()) return false;

    const basePath = `artifacts/${getAppId()}/public/data/kpi-${selectedYear}`;
    const fromNum = parseInt(fromQuarterKey.replace('q', ''), 10);
    const toNum = parseInt(toQuarterKey.replace('q', ''), 10);
    const NOT_FOUND = 'kpi/item-not-found';
    // Mint once, outside the callback — a retry must not change the id.
    const item = { ...newData, id: newData.id || targetIdentity?.id || genItemId() };

    showLoading("Memindahkan...");
    try {
        await db.runTransaction(async (t) => {
            const refs = ALL_QUARTERS.map(n => db.collection(basePath).doc(`q${n}`));
            const snaps = await Promise.all(refs.map(ref => t.get(ref)));   // ALL reads first

            // Confirm the record really is where the caller thinks it is before
            // touching anything.
            let found = false;
            const fromSnap = snaps[fromNum - 1];
            if (fromSnap && fromSnap.exists) {
                const ki = fromSnap.data().kpis.findIndex(k => k.id === kpiId);
                if (ki !== -1) {
                    const items = fromSnap.data().kpis[ki].details.items || [];
                    found = items.some(it => sameItem(it, targetIdentity));
                }
            }
            if (!found) {
                const missing = new Error('Item not found at source quarter');
                missing.code = NOT_FOUND;
                throw missing;
            }

            const pending = [];
            snaps.forEach((snap, i) => {
                if (!snap.exists) return;
                const qNum = i + 1;
                const data = snap.data();
                const ki = data.kpis.findIndex(k => k.id === kpiId);
                if (ki === -1) return;
                const items = data.kpis[ki].details.items || [];
                let changed = false;

                if (qNum >= fromNum) {                       // out of the old range
                    const idx = items.findIndex(it => sameItem(it, targetIdentity));
                    if (idx !== -1) { items.splice(idx, 1); changed = true; }
                }
                if (qNum >= toNum) {                         // into the new range
                    items.push(item);
                    changed = true;
                }
                if (!changed) return;

                data.kpis[ki].details.items = items;
                pending.push([refs[i], data]);
            });

            pending.forEach(([ref, data]) =>
                t.update(ref, { kpis: data.kpis, footerDate: nowFooterDate() }));
        });

        await writeAuditLog('MOVE_BREAKDOWN_ITEM', {
            kpiId, from: fromQuarterKey, to: toQuarterKey,
            name: item.name, value: item.value, bulan: item.bulan
        });
        showToastNotification('Rekod dipindahkan!', 'success');
        return true;
    } catch (e) {
        if (e && e.code === NOT_FOUND) {
            showToastNotification("Rekod asal tidak dijumpai. Sila muat semula dan cuba lagi.", "danger");
            return false;
        }
        console.error(e);
        showToastNotification("Ralat memindahkan rekod. Tiada perubahan dibuat.", "danger");
        return false;
    } finally {
        hideLoading();
    }
}

export async function updateKpiProgressListItem(quarterKey, kpiId, itemName, subItemName, newValue) {
    if (!isEditMode) return;
    if (!assertOnline()) return;
    const startQuarterNum = parseInt(quarterKey.replace('q', ''), 10);
    showLoading("Menyimpan...");
    try {
        await runQuarterTransaction(quartersFrom(startQuarterNum), (data) => {
            const kpiIndex = data.kpis.findIndex(k => k.id === kpiId);
            if (kpiIndex === -1) return false;
            const itemIndex = data.kpis[kpiIndex].details.items.findIndex(i => i.name === itemName);
            if (itemIndex === -1) return false;
            if (subItemName) {
                const subItems = data.kpis[kpiIndex].details.items[itemIndex].subItems;
                const subIdx = subItems ? subItems.findIndex(si => si.name === subItemName) : -1;
                if (subIdx > -1) subItems[subIdx].value = newValue;
            } else {
                data.kpis[kpiIndex].details.items[itemIndex].value = newValue;
            }

            // Recalculate Main Value (Weighted Average)
            const kpi = data.kpis[kpiIndex];
            if (kpi.details && kpi.details.items) {
                let totalScore = 0;
                let totalItems = kpi.details.items.length;

                kpi.details.items.forEach(item => {
                    let itemScore = 0;
                    if (item.subItems && item.subItems.length > 0) {
                        const subTotal = item.subItems.reduce((acc, sub) => acc + sub.value, 0);
                        // Average of sub-items represents this item's completion
                        itemScore = subTotal / item.subItems.length;
                    } else {
                        itemScore = item.value;
                    }
                    totalScore += itemScore;
                });

                // If the main KPI is "Penerbitan" (Percentage based), the Value IS the average percentage
                if (kpi.isPercentage) {
                    kpi.value = totalScore / totalItems;
                }
            }
        });
        await writeAuditLog('UPDATE_PROGRESS_ITEM', { kpiId, quarterKey, itemName, subItemName, newValue });
        showToastNotification('Progres dikemas kini!', 'success');
        const btn = document.querySelector(`.show-details-btn[data-kpi-id="${kpiId}"]`);
        closeModal(document.getElementById('details-modal'));
        showDetailsModal(kpiId, btn);
    } catch (e) {
        console.error(e);
        showToastNotification("Ralat simpan.", "danger");
    } finally {
        hideLoading();
    }
}

// =====================================================================
// TAKWIM (CALENDAR / ACTIVITY) FUNCTIONS
// Path: artifacts/{appId}/public/data/takwim-{year}, single doc "main"
// Doc shape: { events: [{ id, title, date, location, notes, createdAt }] }
// =====================================================================

const takwimDocRef = (year) =>
    db.collection(`artifacts/${getAppId()}/public/data/takwim-${year}`).doc('main');

export function subscribeTakwim(year, callback) {
    try {
        return takwimDocRef(year).onSnapshot((docSnap) => {
            const events = (docSnap.exists && Array.isArray(docSnap.data().events))
                ? docSnap.data().events
                : [];
            callback(events);
        }, (error) => {
            console.error("Ralat sync takwim:", error);
            if (error.code !== 'permission-denied') {
                showToastNotification("Terputus hubungan dengan server.", "danger");
            }
            callback([]);
        });
    } catch (e) {
        console.error("subscribeTakwim error:", e);
        callback([]);
        return () => {};
    }
}

// One-off READ of a year's takwim events (admin "Perlu tindakan" panel).
// Returns null when it cannot be read, so the caller can say nothing rather
// than wrongly report an empty takwim.
export async function getTakwimEvents(year) {
    try {
        const snap = await takwimDocRef(year).get();
        return (snap.exists && Array.isArray(snap.data().events)) ? snap.data().events : [];
    } catch (e) {
        console.warn('getTakwimEvents failed:', e);
        return null;
    }
}

// One-off READ of a quarter document of the selected year, bypassing
// kpiDataCache (that cache only follows the quarter on screen, so q4 can be
// stale after an edit made from an earlier quarter). null on failure / none.
export async function getQuarterOnce(quarterKey) {
    try {
        const snap = await db.collection(`artifacts/${getAppId()}/public/data/kpi-${selectedYear}`).doc(quarterKey).get();
        return snap.exists ? snap.data() : null;
    } catch (e) {
        console.warn('getQuarterOnce failed:', e);
        return null;
    }
}

export async function addTakwimEvent(year, eventData) {
    if (!isEditMode) return;
    if (!navigator.onLine) {
        showToastNotification("Tiada sambungan internet.", "danger");
        return;
    }
    showLoading("Menambah aktiviti...");
    try {
        const ref = takwimDocRef(year);
        const newEvent = {
            id: 'evt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
            title: eventData.title || '',
            date: eventData.date || '',
            dateTo: eventData.dateTo || '',
            location: eventData.location || '',
            status: eventData.status || '',
            notes: eventData.notes || '',
            createdAt: new Date().toISOString()
        };
        await db.runTransaction(async (t) => {
            const doc = await t.get(ref);
            const events = (doc.exists && Array.isArray(doc.data().events)) ? doc.data().events : [];
            events.push(newEvent);
            t.set(ref, { events }, { merge: true });
        });
        await writeAuditLog('ADD_TAKWIM', { year, title: newEvent.title });
        showToastNotification("Aktiviti berjaya ditambah!", "success");
    } catch (e) {
        console.error("addTakwimEvent error:", e);
        if (e.code === 'permission-denied') {
            showToastNotification("AKSES DITOLAK: Admin sahaja.", "danger");
        } else {
            showToastNotification("Gagal menambah aktiviti.", "danger");
        }
    } finally {
        hideLoading();
    }
}

export async function updateTakwimEvent(year, eventId, updatedData) {
    if (!isEditMode) return;
    if (!navigator.onLine) {
        showToastNotification("Tiada sambungan internet.", "danger");
        return;
    }
    showLoading("Mengemas kini aktiviti...");
    let before = null;   // the event as it was, for the audit log
    try {
        const ref = takwimDocRef(year);
        await db.runTransaction(async (t) => {
            const doc = await t.get(ref);
            if (!doc.exists) throw new Error("Takwim tidak dijumpai");
            const events = Array.isArray(doc.data().events) ? doc.data().events : [];
            const idx = events.findIndex(ev => ev.id === eventId);
            if (idx === -1) throw new Error("Aktiviti tidak dijumpai");
            before = { ...events[idx] };
            events[idx] = {
                ...events[idx],
                title: updatedData.title !== undefined ? updatedData.title : events[idx].title,
                date: updatedData.date !== undefined ? updatedData.date : events[idx].date,
                dateTo: updatedData.dateTo !== undefined ? updatedData.dateTo : (events[idx].dateTo || ''),
                location: updatedData.location !== undefined ? updatedData.location : events[idx].location,
                // Saving writes `status`, which moves a legacy event (status word
                // kept in `notes`) to the two-field shape. The form pre-fills
                // both from the legacy note, so nothing is lost.
                status: updatedData.status !== undefined ? updatedData.status : (events[idx].status || ''),
                notes: updatedData.notes !== undefined ? updatedData.notes : events[idx].notes
            };
            t.set(ref, { events }, { merge: true });
        });
        await writeAuditLog('EDIT_TAKWIM', { year, eventId, before, after: updatedData });
        showToastNotification("Aktiviti dikemas kini!", "success");
    } catch (e) {
        console.error("updateTakwimEvent error:", e);
        if (e.code === 'permission-denied') {
            showToastNotification("AKSES DITOLAK: Admin sahaja.", "danger");
        } else {
            showToastNotification("Gagal mengemas kini aktiviti.", "danger");
        }
    } finally {
        hideLoading();
    }
}

// --- RESTORE FROM SEJARAH PERUBAHAN ---
// Put back a KPI or a Takwim activity from the copy its delete left in the
// audit log. Each is one transaction that refuses when a record with the same
// id is already there (restored before, or never really gone), so pressing
// "Pulihkan" twice cannot create a duplicate. Results: 'ok' | 'duplicate' |
// 'not-found' | 'offline' | 'error'; the caller shows the message.
const RESTORE_EXISTS = 'restore/already-exists';

// `deleted` = { q1..q4: kpi or null } as DELETE_KPI logged it. Each quarter
// gets its own copy back (values were per quarter); appended at the end.
export async function restoreDeletedKpi(kpiId, deleted, restoredFrom) {
    if (!isEditMode) return 'error';
    if (!navigator.onLine) return 'offline';
    const copies = deleted && typeof deleted === 'object' ? deleted : {};
    const first = copies.q1 || copies.q2 || copies.q3 || copies.q4;
    if (!first) return 'not-found';
    showLoading("Memulihkan KPI...");
    try {
        let wrote = 0;
        await runQuarterTransaction(ALL_QUARTERS, (data, qNum) => {
            if (data.kpis.some(k => k.id === kpiId)) {
                const dup = new Error('KPI already exists');
                dup.code = RESTORE_EXISTS;
                throw dup;   // aborts the whole transaction: nothing written
            }
            const copy = copies[`q${qNum}`];
            if (!copy) return false;
            data.kpis.push(copy);
            wrote++;
        });
        if (!wrote) return 'not-found';   // the year's quarter documents are gone
        await writeAuditLog('RESTORE_KPI', { kpiId, name: first.name, restoredFrom });
        return 'ok';
    } catch (e) {
        if (e && e.code === RESTORE_EXISTS) return 'duplicate';
        console.error('restoreDeletedKpi error:', e);
        return 'error';
    } finally {
        hideLoading();
    }
}

// `event` = the activity as DELETE_TAKWIM logged it (same id comes back)
export async function restoreTakwimEvent(year, event, restoredFrom) {
    if (!isEditMode) return 'error';
    if (!navigator.onLine) return 'offline';
    if (!event || !event.id) return 'not-found';
    showLoading("Memulihkan aktiviti...");
    try {
        const ref = takwimDocRef(year);
        await db.runTransaction(async (t) => {
            const doc = await t.get(ref);
            const events = (doc.exists && Array.isArray(doc.data().events)) ? doc.data().events : [];
            if (events.some(ev => ev.id === event.id)) {
                const dup = new Error('Event already exists');
                dup.code = RESTORE_EXISTS;
                throw dup;
            }
            events.push({ ...event });
            t.set(ref, { events }, { merge: true });
        });
        await writeAuditLog('RESTORE_TAKWIM', { year, eventId: event.id, title: event.title || '', restoredFrom });
        return 'ok';
    } catch (e) {
        if (e && e.code === RESTORE_EXISTS) return 'duplicate';
        console.error('restoreTakwimEvent error:', e);
        return 'error';
    } finally {
        hideLoading();
    }
}

export async function deleteTakwimEvent(year, eventId) {
    if (!isEditMode) return;
    if (!navigator.onLine) {
        showToastNotification("Tiada sambungan internet.", "danger");
        return;
    }
    showLoading("Memadam aktiviti...");
    try {
        const ref = takwimDocRef(year);
        let deleted = null;
        await db.runTransaction(async (t) => {
            const doc = await t.get(ref);
            if (!doc.exists) throw new Error("Takwim tidak dijumpai");
            const all = Array.isArray(doc.data().events) ? doc.data().events : [];
            deleted = all.find(ev => ev.id === eventId) || null;
            const events = all.filter(ev => ev.id !== eventId);
            t.set(ref, { events }, { merge: true });
        });
        await writeAuditLog('DELETE_TAKWIM', { year, eventId, deleted });
        showToastNotification("Aktiviti dipadam.", "success");
    } catch (e) {
        console.error("deleteTakwimEvent error:", e);
        if (e.code === 'permission-denied') {
            showToastNotification("AKSES DITOLAK: Admin sahaja.", "danger");
        } else {
            showToastNotification("Gagal memadam aktiviti.", "danger");
        }
    } finally {
        hideLoading();
    }
}

// =====================================================================
// PENJANAAN (FUNDRAISING) HELPERS
// Reads the "pendanaan" KPI's details.items from the kpi-{year} collection.
// =====================================================================

export async function getPendanaanItemsForQuarter(year, quarterKey) {
    try {
        const docRef = db.collection(`artifacts/${getAppId()}/public/data/kpi-${year}`).doc(quarterKey);
        const docSnap = await docRef.get();
        if (!docSnap.exists) return [];
        const data = docSnap.data();
        const kpi = (data.kpis || []).find(k => k.id === 'pendanaan');
        if (!kpi || !kpi.details || !Array.isArray(kpi.details.items)) return [];
        return kpi.details.items;
    } catch (e) {
        console.error("getPendanaanItemsForQuarter error:", e);
        return [];
    }
}

export async function getAllPendanaanItems(year) {
    return getPendanaanItemsForQuarter(year, 'q4');
}

export async function getPendanaanKpiTarget(year) {
    try {
        const docRef = db.collection(`artifacts/${getAppId()}/public/data/kpi-${year}`).doc('q4');
        const docSnap = await docRef.get();
        if (!docSnap.exists) return 0;
        const kpi = (docSnap.data().kpis || []).find(k => k.id === 'pendanaan');
        return (kpi && typeof kpi.target === 'number') ? kpi.target : 0;
    } catch (e) {
        console.error("getPendanaanKpiTarget error:", e);
        return 0;
    }
}
// =====================================================================
// TUGASAN DOKUMEN (programme document tasks, phase 1: admin only)
// Path: artifacts/{appId}/public/data/tugasan/
//   {year}  { programs: [{ key, kpiId, name, tarikh, tarikhTamat?, tasks:
//             [{ id, jenis, pic, tarikhAkhir, link, selesai, catatan? }],
//             updatedAt }] }
//   staf    { staf: [{ id, nama, emel }] }
// A programme is matched to its Kembara record by `key` (tugasan.js
// programKey). Nothing in the KPI documents changes. Unlike the dashboard
// data this collection must NOT be public, so every save first checks that
// the firestore.rules lock for it is live (see checkTugasanRules).
// =====================================================================

const tugasanRef = (docId) =>
    db.collection(`artifacts/${getAppId()}/public/data/tugasan`).doc(String(docId));

// One-off reads. null when unreadable, so callers can say nothing rather
// than report "no tasks" wrongly.
export async function getTugasanYear(year) {
    try {
        const snap = await tugasanRef(year).get();
        const programs = snap.exists && Array.isArray(snap.data().programs) ? snap.data().programs : [];
        return programs;
    } catch (e) {
        console.warn('getTugasanYear failed:', e);
        return null;
    }
}

export async function getStafList() {
    try {
        const snap = await tugasanRef('staf').get();
        return snap.exists && Array.isArray(snap.data().staf) ? snap.data().staf : [];
    } catch (e) {
        console.warn('getStafList failed:', e);
        return null;
    }
}

// Last run of the Apps Script robot: { lastRun, ok, mesej } or null
export async function getRobotStatus() {
    try {
        const snap = await tugasanRef('robot').get();
        return snap.exists ? snap.data() : null;
    } catch (e) {
        console.warn('getRobotStatus failed:', e);
        return null;
    }
}

// Is the admin-only rule for `tugasan` live? Asks Firestore as a guest
// through a second, never-signed-in Firebase app: a refusal means the rule
// is deployed. 'locked' | 'open' | 'unknown' (offline / other error).
// Remembered once locked, since rules are not rolled back in practice.
let tugasanRulesLocked = false;
export async function checkTugasanRules() {
    if (tugasanRulesLocked) return 'locked';
    try {
        let probe;
        try { probe = firebase.app('tugasan-probe'); }
        catch (_) { probe = firebase.initializeApp(firebaseConfig, 'tugasan-probe'); }
        await probe.firestore()
            .collection(`artifacts/${getAppId()}/public/data/tugasan`).doc('staf')
            .get({ source: 'server' });
        return 'open';
    } catch (e) {
        if (e && e.code === 'permission-denied') {
            tugasanRulesLocked = true;
            return 'locked';
        }
        console.warn('checkTugasanRules:', e);
        return 'unknown';
    }
}

async function tugasanSaveGuard() {
    if (!isEditMode) return 'error';
    if (!navigator.onLine) return 'offline';
    const rules = await checkTugasanRules();
    if (rules === 'open') return 'rules';
    if (rules !== 'locked') return 'unknown';
    return null;
}

// ---- Dokumen awam --------------------------------------------------------
// Documents the admin chose to show the public ("Paparkan kepada umum" on a
// finished Laporan / Maklum balas / Gambar). A copy of just the kind, the
// programme and the link goes to dokumen-awam/{year}, which the existing
// rules already make public-read / admin-write; staff names, emails and
// due dates never leave the private tugasan collection. Attendance lists
// and kertas kerja (personal data, budgets) can never be published.
export const AWAM_JENIS = ['Laporan', 'Maklum balas', 'Gambar'];

const dokumenAwamRef = (year) =>
    db.collection(`artifacts/${getAppId()}/public/data/dokumen-awam`).doc(String(year));

function awamDocs(prog) {
    return ((prog && prog.tasks) || [])
        .filter(t => t && t.awam && t.selesai && AWAM_JENIS.includes(t.jenis) && /^https?:\/\/\S+$/i.test(String(t.link || '').trim()))
        .map(t => ({ id: t.id, jenis: t.jenis, link: String(t.link).trim() }));
}

// Public read (guests too). [] when none, null when unreadable.
export async function getDokumenAwam(year) {
    try {
        const snap = await dokumenAwamRef(year).get();
        return snap.exists && Array.isArray(snap.data().programs) ? snap.data().programs : [];
    } catch (e) {
        console.warn('getDokumenAwam failed:', e);
        return null;
    }
}

// The Apps Script robot (apps-script/Robot.gs) keeps its own state under
// `robot` on the programme (its Drive folder) and on each task (subfolder,
// emails sent). The form never shows it, so a save carries the stored copy
// over: tasks match by id, a removed task drops its state with it.
function keepRobotState(before, next) {
    if (!before) return next;
    const out = { ...next };
    if (before.robot && !out.robot) out.robot = before.robot;
    const prevTasks = new Map((before.tasks || []).map(t => [t && t.id, t]));
    out.tasks = (next.tasks || []).map(t => {
        const prev = prevTasks.get(t.id);
        return prev && prev.robot && !t.robot ? { ...t, robot: prev.robot } : t;
    });
    return out;
}

// Replace one programme's tasks (insert when new). `program` carries key,
// kpiId, name, tarikh, tarikhTamat and tasks. Returns the programme as
// stored (with the robot's state) on success, else 'offline' | 'rules' |
// 'unknown' | 'error'; the caller shows the message.
export async function saveProgramTugasan(year, program) {
    const blocked = await tugasanSaveGuard();
    if (blocked) return blocked;
    showLoading('Menyimpan tugasan...');
    try {
        const ref = tugasanRef(year);
        const pubRef = dokumenAwamRef(year);
        let before = null;
        let saved = null;
        let awam = [];
        const clean = auditSafe({ ...program, updatedAt: new Date().toISOString() });
        await db.runTransaction(async (t) => {
            const [doc, pub] = await Promise.all([t.get(ref), t.get(pubRef)]);   // all reads first
            const programs = doc.exists && Array.isArray(doc.data().programs) ? doc.data().programs.slice() : [];
            const i = programs.findIndex(p => p && p.key === program.key);
            before = i === -1 ? null : programs[i];
            const merged = keepRobotState(before, clean);
            if (i === -1) programs.push(merged); else programs[i] = merged;
            saved = merged;
            t.set(ref, { programs }, { merge: true });

            // The public copy follows the ticks in the same transaction, so
            // the two can never disagree; written only when it changes
            awam = awamDocs(merged);
            const pubList = pub.exists && Array.isArray(pub.data().programs) ? pub.data().programs : [];
            const rest = pubList.filter(p => !(p && p.key === program.key && (!p.kpiId || p.kpiId === program.kpiId)));
            const next = awam.length ? rest.concat([auditSafe({
                key: program.key, kpiId: program.kpiId, name: program.name, tarikh: program.tarikh,
                ...(program.tarikhTamat ? { tarikhTamat: program.tarikhTamat } : {}), docs: awam
            })]) : rest;
            if (JSON.stringify(next) !== JSON.stringify(pubList)) t.set(pubRef, { programs: next }, { merge: true });
        });
        await writeAuditLog('UPDATE_TUGASAN', {
            year: String(year), kpiId: program.kpiId, name: program.name, key: program.key,
            before, after: saved, awam
        });
        return saved;
    } catch (e) {
        console.error('saveProgramTugasan error:', e);
        return 'error';
    } finally {
        hideLoading();
    }
}

export async function saveStafList(list) {
    const blocked = await tugasanSaveGuard();
    if (blocked) return blocked;
    showLoading('Menyimpan senarai staf...');
    try {
        const ref = tugasanRef('staf');
        let before = null;
        const staf = auditSafe(list);
        await db.runTransaction(async (t) => {
            const doc = await t.get(ref);
            before = doc.exists && Array.isArray(doc.data().staf) ? doc.data().staf : [];
            t.set(ref, { staf }, { merge: true });
        });
        await writeAuditLog('UPDATE_STAF', { before, after: staf });
        return 'ok';
    } catch (e) {
        console.error('saveStafList error:', e);
        return 'error';
    } finally {
        hideLoading();
    }
}
