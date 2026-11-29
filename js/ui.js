// --- JS/UI.JS ---
import {
    updateKpiDetailsList,
    updateKpiTargetListItem,
    updateKpiBreakdownList,
    updateKpiProgressListItem,
    kpiDataCache,
    selectedYear
} from './api.js';

import { decorateProgramRows, decoratePublicDocs, TUGASAN_KPI_IDS } from './tugasan.js';
import { statusTier, statusHex, statusBarClass, kpiStatusPct, isPacedKpi, getPaceFraction, STATUS_LABEL } from './status.js';

const BULAN_MY = ['', 'Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogos', 'Sep', 'Okt', 'Nov', 'Dis'];
const BULAN_FULL = ['', 'Januari', 'Februari', 'Mac', 'April', 'Mei', 'Jun', 'Julai', 'Ogos', 'September', 'Oktober', 'November', 'Disember'];

// Escape a value before it goes into an HTML string. Covers both element content
// and quoted-attribute contexts.
//
// Everything rendered from Firestore — KPI names, checklist items, breakdown
// rows — is admin-authored free text, and the details modal and table view built
// it straight into innerHTML. A name containing markup therefore executed in
// every visitor's browser, on the app's own origin, for as long as it stayed in
// the document. takwim.js and penjanaan.js already escaped; this is the shared
// copy they now all use.
//
// Round-trips safely through data-* attributes: the parser decodes the entity on
// its way into the DOM, so `dataset.itemName` still reads back the original text.
export function escapeHtml(str) {
    return String(str == null ? '' : str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// Build <option> tags for a quarter's valid months (Q1 → Jan–Mac, etc.)
function bulanOptionsHTML(qNum, selectedBulan) {
    const mStart = (qNum - 1) * 3 + 1;
    const mEnd = qNum * 3;
    let html = '<option value="">Pilih bulan</option>';
    for (let m = mStart; m <= mEnd; m++) {
        html += `<option value="${m}"${selectedBulan === m ? ' selected' : ''}>${BULAN_FULL[m]}</option>`;
    }
    return html;
}

// Count KPIs: every breakdown item is ONE event, so `value` is always 1, each
// entry carries a `tarikh` (YYYY-MM-DD), and `bulan` is derived from that date
// instead of being picked by hand.
const COUNT_KPI_IDS = new Set(['kembara', 'bicara', 'ziarah']);

// Kembara events also record how many alumni turned up (`hadir`). Optional
// metadata per event — it never changes the KPI's value (one event = 1).
const HADIR_KPI_ID = 'kembara';

// Date bounds (YYYY-MM-DD) for the whole year — the event's date decides which
// quarter the record starts in, so it is not tied to the quarter in view.
function yearTarikhBounds() {
    return {
        min: `${selectedYear}-01-01`,
        max: `${selectedYear}-12-31`
    };
}

const bulanFromTarikh = (tarikh) => {
    const m = /^\d{4}-(\d{2})-\d{2}$/.exec(tarikh || '');
    return m ? parseInt(m[1], 10) : null;
};

const parseTarikh = (tarikh) => {
    const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(tarikh || '');
    return m ? { mo: parseInt(m[1], 10), d: parseInt(m[2], 10) } : null;
};

// Attendance input → null when left blank (no record), a non-negative whole
// number when valid, NaN when the admin typed something invalid.
function parseHadirInput(input) {
    if (!input || input.value.trim() === '') return null;
    const n = Number(input.value.trim());
    return Number.isInteger(n) && n >= 0 ? n : NaN;
}

// "5 Jul" for a single day; "5–7 Jul" / "30 Jun–2 Jul" when the event spans days.
const formatTarikhRange = (start, end) => {
    const s = parseTarikh(start);
    if (!s) return '';
    const e = parseTarikh(end);
    if (!e || (e.mo === s.mo && e.d === s.d)) return `${s.d} ${BULAN_MY[s.mo]}`;
    if (e.mo === s.mo) return `${s.d}–${e.d} ${BULAN_MY[s.mo]}`;
    return `${s.d} ${BULAN_MY[s.mo]}–${e.d} ${BULAN_MY[e.mo]}`;
};

// ── Phosphor icon mapping (legacy FA names → Phosphor names) ──
const FA_TO_PHOSPHOR = {
    'fa-users':           'ph-users',
    'fa-chart-line':      'ph-trend-up',
    'fa-money-bill-wave': 'ph-money',
    'fa-handshake':       'ph-handshake',
    'fa-bullhorn':        'ph-megaphone',
    'fa-trophy':          'ph-trophy',
    'fa-globe-asia':      'ph-globe',
    'fa-globe':           'ph-globe',
    'fa-graduation-cap':  'ph-graduation-cap',
    'fa-star':            'ph-star',
    'fa-chart-bar':       'ph-chart-bar',
    // Other Font Awesome names an older KPI may carry
    'fa-route':           'ph-path',
    'fa-map-marked-alt':  'ph-path',
    'fa-microphone':      'ph-microphone-stage',
    'fa-microphone-alt':  'ph-microphone-stage',
    'fa-heart':           'ph-heart',
    'fa-hand-holding-heart': 'ph-hand-heart',
    'fa-book':            'ph-book-open',
    'fa-book-open':       'ph-book-open',
    'fa-link':            'ph-link',
    'fa-money':           'ph-money',
    'fa-megaphone':       'ph-megaphone',
};

// When a KPI's stored icon is missing, unknown or the generic bar chart, pick
// one from its id / name, so KPIs no longer share the same bar-chart icon
// (owner's request; icons follow the redesign canvas). Nothing is written:
// the stored value is left as it is. Most specific words first ("Program
// Ziarah Kasih" must match "ziarah" before "program").
const KPI_ICON_RULES = [
    [/kembara/, 'ph-path'],
    [/bicara/, 'ph-microphone-stage'],
    [/ziarah/, 'ph-heart'],
    [/penerbitan|terbitan/, 'ph-book-open'],
    [/kolaborasi/, 'ph-link'],
    [/antarabangsa|chapter/, 'ph-globe-hemisphere-east'],
    [/anak kandung|\bikon\b/, 'ph-star'],
    [/pendanaan|penjanaan|dana/, 'ph-money'],
    [/hebahan|media sosial/, 'ph-megaphone'],
    [/kepuasan/, 'ph-smiley'],
    [/data alumni|pendaftaran|alumni baharu/, 'ph-users'],
    [/libat sama|program/, 'ph-handshake'],
];

export function kpiIcon(kpi) {
    const stored = getPhosphorIcon(kpi && kpi.icon);
    if (stored !== 'ph-chart-bar' || !kpi) return stored;
    const text = `${kpi.id || ''} ${kpi.name || ''}`.toLowerCase();
    const rule = KPI_ICON_RULES.find(([re]) => re.test(text));
    return rule ? rule[1] : stored;
}

// Options for the breakdown delete confirmation (redesign canvas,
// Admin-Padam): the record itself and what happens to this quarter's
// cumulative total. The delete runs from this quarter onwards (api.js), so
// the impact line names the quarter rather than the record's own month.
const isoToDmy = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
};
function breakdownDeleteOptions(kpi, item, activeQuarter) {
    const qNum = String(activeQuarter).replace(/^q/, '');
    const meta = [];
    if (COUNT_KPI_IDS.has(kpi.id)) {
        if (item.tarikh) {
            meta.push(item.tarikhTamat && item.tarikhTamat !== item.tarikh
                ? `${isoToDmy(item.tarikh)} hingga ${isoToDmy(item.tarikhTamat)}` : isoToDmy(item.tarikh));
        }
        if (kpi.id === HADIR_KPI_ID && item.hadir != null) meta.push(`${Number(item.hadir).toLocaleString('en-US')} hadir`);
    } else {
        meta.push(formatItemValue(kpi, item.value));
        const b = parseInt(item.bulan, 10) || bulanFromTarikh(item.tarikh);
        if (BULAN_FULL[b]) meta.push(`${BULAN_FULL[b]} ${selectedYear}`);
    }
    const total = calculateKpiValue(kpi);
    const after = Math.max(0, total - (Number(item.value) || 0));
    const fmt = (n) => kpi.isCurrency ? formatItemValue(kpi, n) : Number(n).toLocaleString('en-US');
    return {
        okLabel: 'Padam rekod',
        preview: { title: item.name || 'Rekod tanpa nama', meta: meta.join(' · ') },
        impact: {
            text: `Jumlah terkumpul Suku ${qNum} akan berubah daripada ${fmt(total)} kepada `,
            strong: fmt(after)
        }
    };
}

// A labelled form field for the admin add forms. `full` spans both columns
// of the sm:grid-cols-2 layout; `hint` is a short line under the input.
function formField(id, label, inputHtml, { full = false, hint = '' } = {}) {
    return `<div class="${full ? 'sm:col-span-2' : ''}">
        <label for="${id}" class="block text-xs font-semibold text-gray-600 mb-1">${escapeHtml(label)}</label>
        ${inputHtml}
        ${hint ? `<p class="text-[11px] text-gray-400 mt-1">${escapeHtml(hint)}</p>` : ''}
    </div>`;
}

// Breakdown rows use the same money format as the card, so a record reads
// "RM 42,000.00" in the list and on the card rather than a bare "42,000".
function formatItemValue(kpi, value) {
    const n = Number(value) || 0;
    return kpi.isCurrency
        ? `RM ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        : n.toLocaleString();
}

export function getPhosphorIcon(faIcon) {
    if (!faIcon) return 'ph-chart-bar';
    // Allow-list rather than passthrough: this value is interpolated into a
    // quoted class="" attribute in the table view, so an icon name like
    // `ph-x" onmouseover="…` would otherwise break straight out of it.
    if (/^ph-[a-z0-9-]+$/.test(faIcon)) return faIcon;
    return FA_TO_PHOSPHOR[faIcon] || 'ph-chart-bar';
}

// Global UI State (Exported)
export let isEditMode = false;

// Function to update edit mode
export function setEditMode(mode) {
    isEditMode = mode;

    // Toggle Add Button Container
    const addContainer = document.getElementById('add-kpi-container');
    if (addContainer) addContainer.style.display = mode ? 'block' : 'none';

    // Toggle Empty State Actions
    const adminActions = document.getElementById('admin-setup-actions');
    if (adminActions) adminActions.style.display = mode ? 'flex' : 'none'; // Flex for layout

    // Toggle Card Buttons
    const cards = document.querySelectorAll('.kpi-card');
    cards.forEach(card => {
        const settingsBtn = card.querySelector('.settings-btn');
        const editValBtn = card.querySelector('.edit-kpi-btn');
        const infoBtn = card.querySelector('.info-btn');

        if (settingsBtn) settingsBtn.style.display = mode ? 'block' : 'none';
        if (editValBtn) editValBtn.style.display = mode ? 'inline-block' : 'none';

        // Update Info Icon
        if (mode) {
            infoBtn.innerHTML = '<i class="fas fa-align-left"></i>';
            infoBtn.title = "Edit Deskripsi";
        } else {
            infoBtn.innerHTML = '<i class="fas fa-info-circle"></i>';
            infoBtn.title = "Maklumat Lanjut";
        }
    });
}

let lastFocusedElement = null;
let toastTimeout;

// DOM Helpers (Safe Selectors)
const getEl = (id) => document.getElementById(id);

// --- NEW LOADING FUNCTIONS ---
export function showLoading(message = "Memproses...") {
    const overlay = getEl('global-loading-overlay');
    const text = getEl('loading-text');
    if (overlay && text) {
        text.textContent = message;
        overlay.classList.remove('hidden');
    }
}

export function hideLoading() {
    const overlay = getEl('global-loading-overlay');
    if (overlay) {
        overlay.classList.add('hidden');
    }
}

// --- CONFIRM MODAL ---
// options.requireText: the user must type this exact text (e.g. the year being
// wiped) before the confirm button unlocks. Used for irreversible actions so a
// stray tap on "Teruskan" can't destroy data. options.okLabel renames the button.
export function showConfirmModal(title, message, onConfirm, options = {}) {
    const modal = document.getElementById('confirm-modal');
    const titleEl = document.getElementById('confirm-modal-title');
    const msgEl = document.getElementById('confirm-modal-message');
    const okBtn = document.getElementById('confirm-modal-ok-btn');
    const cancelBtn = document.getElementById('confirm-modal-cancel-btn');

    if (!modal || !titleEl || !msgEl || !okBtn || !cancelBtn) return;

    titleEl.textContent = title;
    msgEl.textContent = message;

    // Reset Listeners (Clone to remove old listeners)
    const newOk = okBtn.cloneNode(true);
    okBtn.parentNode.replaceChild(newOk, okBtn);

    const newCancel = cancelBtn.cloneNode(true);
    cancelBtn.parentNode.replaceChild(newCancel, cancelBtn);

    newOk.textContent = options.okLabel || 'Teruskan';

    // tone 'safe' (e.g. restoring a record): blue dialog with an undo icon
    // instead of the red warning used for deletes and resets
    const safe = options.tone === 'safe';
    modal.classList.toggle('confirm-safe', safe);
    const iconPath = document.getElementById('confirm-modal-icon-path');
    if (iconPath) {
        if (!iconPath.dataset.warn) iconPath.dataset.warn = iconPath.getAttribute('d');
        iconPath.setAttribute('d', safe ? 'M3 7v6h6 M3.5 13a9 9 0 1 0 2.6-6.4L3 9' : iconPath.dataset.warn);
    }

    // Optional record preview ({ title, meta }) and impact line
    // ({ text, strong }: "...daripada X kepada <strong>Y</strong>."), so the
    // admin sees exactly which record goes and what happens to the total
    const previewEl = document.getElementById('confirm-modal-preview');
    if (previewEl) {
        const pv = options.preview;
        previewEl.classList.toggle('hidden', !pv);
        document.getElementById('confirm-modal-preview-title').textContent = pv ? pv.title || '' : '';
        const metaEl = document.getElementById('confirm-modal-preview-meta');
        metaEl.textContent = pv ? pv.meta || '' : '';
        metaEl.classList.toggle('hidden', !(pv && pv.meta));
    }
    const impactEl = document.getElementById('confirm-modal-impact');
    if (impactEl) {
        const im = options.impact;
        impactEl.classList.toggle('hidden', !im);
        impactEl.innerHTML = im
            ? escapeHtml(im.text || '') + (im.strong ? `<strong>${escapeHtml(im.strong)}</strong>.` : '')
            : '';
    }

    // Typed confirmation (fresh input each time so old listeners don't stack)
    const typedWrap = document.getElementById('confirm-modal-typed');
    const oldInput = document.getElementById('confirm-modal-input');
    const required = options.requireText ? String(options.requireText) : '';
    let typedInput = null;
    if (typedWrap && oldInput) {
        typedInput = oldInput.cloneNode(false);
        typedInput.value = '';
        oldInput.parentNode.replaceChild(typedInput, oldInput);
        typedWrap.classList.toggle('hidden', !required);
        const label = document.getElementById('confirm-modal-input-label');
        if (label) label.textContent = required ? `Taip ${required} untuk mengesahkan:` : '';
    }
    const typedOk = () => !required || (typedInput && typedInput.value.trim() === required);
    const syncOk = () => {
        newOk.disabled = !typedOk();
        newOk.classList.toggle('opacity-50', newOk.disabled);
        newOk.classList.toggle('cursor-not-allowed', newOk.disabled);
    };
    if (typedInput) typedInput.addEventListener('input', syncOk);
    syncOk();

    newOk.addEventListener('click', () => {
        if (!typedOk()) return;
        onConfirm();
        modal.classList.add('hidden');
        syncBodyScrollLock();
    });

    newCancel.addEventListener('click', () => {
        modal.classList.add('hidden');
        syncBodyScrollLock();
    });

    modal.classList.remove('hidden');
    syncBodyScrollLock();
    if (required && typedInput) typedInput.focus();
}

// --- INPUT MODAL ---
export function showInputModal(title, message, currentValue, onConfirm, options = {}) {
    const modal = document.getElementById('input-modal');
    const titleEl = document.getElementById('input-modal-title');
    const msgEl = document.getElementById('input-modal-message');
    const inputEl = document.getElementById('input-modal-field');
    const okBtn = document.getElementById('input-modal-ok-btn');
    const cancelBtn = document.getElementById('input-modal-cancel-btn');

    if (!modal || !inputEl || !okBtn || !cancelBtn) return;

    titleEl.textContent = title;
    msgEl.textContent = message;
    inputEl.value = currentValue || '';

    // Optional context (value editor): icon, eyebrow line, live preview of the
    // achievement after saving, and a note (e.g. "running total since January")
    const setText = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text || ''; };
    const iconEl = document.getElementById('input-modal-icon');
    if (iconEl) iconEl.className = `ph-duotone ${options.icon || 'ph-chart-bar'}`;
    setText('input-modal-eyebrow', options.eyebrow || 'Kemas kini nilai');
    const noteEl = document.getElementById('input-modal-note');
    setText('input-modal-note-text', options.note);
    if (noteEl) noteEl.classList.toggle('hidden', !options.note);
    const step = options.step || 1;
    const maxVal = options.isPercentage ? 100 : Infinity;
    inputEl.step = 'any';
    inputEl.max = options.isPercentage ? '100' : '';
    const previewEl = document.getElementById('input-modal-preview');
    const renderPreview = () => {
        if (!previewEl) return;
        const target = Number(options.target);
        const v = parseFloat(inputEl.value);
        if (!options.target || !target || isNaN(v)) { previewEl.classList.add('hidden'); return; }
        const pct = options.isPercentage ? v : (v / target) * 100;
        const targetText = options.isCurrency
            ? `RM ${target.toLocaleString('en-US')}`
            : target.toLocaleString('en-US') + (options.isPercentage ? '%' : '');
        previewEl.innerHTML = `Sasaran tahunan ${escapeHtml(targetText)} · pencapaian selepas simpan <strong>${pct.toFixed(1)}%</strong>`;
        previewEl.classList.remove('hidden');
    };
    inputEl.oninput = renderPreview;
    renderPreview();
    // Stepper: replace the buttons so listeners from an earlier open don't stack
    ['input-modal-minus', 'input-modal-plus'].forEach((id, i) => {
        const oldBtn = document.getElementById(id);
        if (!oldBtn) return;
        const btn = oldBtn.cloneNode(true);
        oldBtn.parentNode.replaceChild(btn, oldBtn);
        btn.addEventListener('click', () => {
            const cur = parseFloat(inputEl.value) || 0;
            const next = Math.min(maxVal, Math.max(0, cur + (i ? step : -step)));
            inputEl.value = String(Math.round(next * 100) / 100);
            renderPreview();
        });
    });

    // Month selector — show/hide and configure per options
    const monthRow = document.getElementById('input-modal-month-row');
    const monthSelect = document.getElementById('input-modal-month');
    if (monthRow && monthSelect) {
        if (options.showMonth) {
            monthRow.classList.remove('hidden');
            // Show only months valid for the quarter
            if (options.monthRange) {
                const [mStart, mEnd] = options.monthRange;
                Array.from(monthSelect.options).forEach(opt => {
                    const v = parseInt(opt.value);
                    opt.hidden = v < mStart || v > mEnd;
                });
            } else {
                Array.from(monthSelect.options).forEach(opt => { opt.hidden = false; });
            }
            if (options.defaultMonth) monthSelect.value = String(options.defaultMonth);
        } else {
            monthRow.classList.add('hidden');
        }
    }

    // Reset Listeners
    const newOk = okBtn.cloneNode(true);
    okBtn.parentNode.replaceChild(newOk, okBtn);

    const newCancel = cancelBtn.cloneNode(true);
    cancelBtn.parentNode.replaceChild(newCancel, cancelBtn);

    const closeModal = () => { modal.classList.add('hidden'); syncBodyScrollLock(); };

    const getMonthVal = () => (options.showMonth && monthSelect) ? parseInt(monthSelect.value) : null;

    // A caller that rejects the value returns false — keep the dialog open so
    // what was typed is still on screen to correct. Previously the sheet closed
    // unconditionally and the entry was thrown away, leaving only a toast that
    // was no longer attached to any field.
    const submit = () => {
        if (onConfirm(inputEl.value, getMonthVal()) === false) {
            inputEl.focus();
            inputEl.select();
            return;
        }
        closeModal();
    };

    newOk.addEventListener('click', submit);
    newCancel.addEventListener('click', closeModal);
    const closeX = document.getElementById('input-modal-close');
    if (closeX) closeX.onclick = closeModal;

    inputEl.onkeydown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            submit();
        }
    };

    modal.classList.remove('hidden');
    syncBodyScrollLock();
    setTimeout(() => inputEl.focus(), 100);
}

export function renderSkeletons() {
    const kpiGridContainer = getEl('kpi-grid-container');
    if (!kpiGridContainer) return;

    const emptyState = getEl('empty-state-container');
    if (emptyState) emptyState.classList.add('hidden');

    kpiGridContainer.innerHTML = '';
    const skeletonCount = 6;
    for (let i = 0; i < skeletonCount; i++) {
        // Match new card layout: status-bar | header(icon+name+actions) | value | progress
        const skeletonHTML = `
            <div class="kpi-card bg-white rounded-2xl flex flex-col relative overflow-hidden animate-pulse" role="status" aria-label="Memuatkan data KPI...">
                <!-- Status left bar -->
                <div class="absolute left-0 top-0 bottom-0 w-1 bg-gray-200 rounded-l-2xl"></div>

                <!-- HEADER: icon container + name + action cluster -->
                <div class="flex items-start px-5 pt-4 pb-3 gap-3">
                    <div class="w-11 h-11 rounded-xl bg-gray-200 flex-shrink-0"></div>
                    <div class="flex-1 min-w-0 pt-1 space-y-2">
                        <div class="h-4 bg-gray-200 rounded w-4/5"></div>
                        <div class="h-3 bg-gray-100 rounded w-2/5"></div>
                    </div>
                    <div class="flex items-center gap-1 flex-shrink-0">
                        <div class="w-7 h-7 rounded-md bg-gray-100"></div>
                        <div class="w-7 h-7 rounded-md bg-gray-100"></div>
                    </div>
                </div>

                <!-- VALUE SECTION -->
                <div class="px-5 mt-auto space-y-2">
                    <div class="h-8 bg-gray-200 rounded w-2/5"></div>
                    <div class="h-3 bg-gray-100 rounded w-1/3"></div>
                </div>

                <!-- PROGRESS SECTION -->
                <div class="px-5 pb-4 mt-3">
                    <div class="flex justify-between mb-1.5">
                        <div class="w-7 h-7 rounded-full bg-gray-100"></div>
                        <div class="h-3 bg-gray-100 rounded w-12"></div>
                    </div>
                    <div class="h-5 bg-gray-200 rounded-full w-full"></div>
                </div>

                <!-- Shimmer overlay -->
                <div class="absolute inset-0 -translate-x-full skeleton-shimmer bg-gradient-to-r from-transparent via-white/40 to-transparent"></div>
            </div>
        `;
        kpiGridContainer.insertAdjacentHTML('beforeend', skeletonHTML);
    }
}

export function createKpiCard(kpi) {
    const template = getEl('kpi-card-template');
    const cardClone = template.content.cloneNode(true);
    const cardElement = cardClone.querySelector('.kpi-card');
    // Lets the phone list's KPI sheet reach this card's buttons
    cardElement.dataset.kpiId = kpi.id;
    const displayPercentage = getKpiPercentage(kpi);
    // Colours follow the pace-adjusted figure (see status.js); the bar, ring and
    // percentage text still show progress against the full annual target.
    const statusPct = kpiStatusPct(kpi, displayPercentage);
    const isComplete = displayPercentage >= 100;

    cardElement.querySelector('.show-chart-btn').dataset.kpiId = kpi.id;
    const detailsBtn = cardElement.querySelector('.show-details-btn');

    // Status chip (same tier and words as the phone rows)
    const tier = statusTier(statusPct);
    const chip = cardElement.querySelector('.kpi-status-chip');
    if (chip) {
        chip.textContent = STATUS_LABEL[tier] || '';
        chip.classList.add(`kpi-status-chip-${tier}`);
    }

    // Details chip: names what it opens and how many records sit behind it.
    // With a Butiran button the history button shrinks to an icon.
    if (kpi.details) {
        cardElement.classList.add('has-details');
        detailsBtn.dataset.kpiId = kpi.id;
        detailsBtn.classList.remove('hidden');
        const records = kpi.details.items || kpi.details.achieved;
        const count = Array.isArray(records) ? records.length : 0;
        if (count > 0) {
            cardElement.querySelector('.kpi-details-label').textContent = `Butiran (${count})`;
            detailsBtn.setAttribute('aria-label', `Lihat butiran, ${count} rekod`);
        }
    }

    // Pace marker: where a cumulative KPI should stand by now
    const paceMarker = cardElement.querySelector('.kpi-pace-marker');
    const paceFraction = getPaceFraction();
    if (paceMarker && isPacedKpi(kpi) && paceFraction < 1) {
        const expectedPct = paceFraction * 100;
        paceMarker.style.left = `${expectedPct}%`;
        paceMarker.classList.remove('hidden');
        cardElement.querySelector('.kpi-bar-track').title =
            `Jangkaan setakat ini: ${expectedPct.toFixed(0)}% daripada sasaran tahunan`;
    }

    cardElement.querySelector('.kpi-icon').classList.add(kpiIcon(kpi));
    const kpiNameEl = cardElement.querySelector('.kpi-name');
    kpiNameEl.textContent = kpi.name;
    kpiNameEl.dataset.kpiId = kpi.id;
    // The name opens Focus mode on click, but it is a plain heading — without
    // these it is unreachable by keyboard and announced as static text.
    kpiNameEl.setAttribute('role', 'button');
    kpiNameEl.setAttribute('tabindex', '0');
    kpiNameEl.setAttribute('aria-label', `Papar fokus untuk ${kpi.name}`);

    // #8: Coloured left status bar
    const statusBarEl = cardElement.querySelector('.kpi-status-bar');
    if (statusBarEl) {
        statusBarEl.classList.add(getStatusColor(statusPct));
    }

    // #9: Status-tinted icon container background
    const iconContainer = cardElement.querySelector('.kpi-icon-container');
    if (iconContainer) {
        iconContainer.classList.add('icon-bg-' + statusTier(statusPct));
    }

    // Ring progress: set CSS vars for conic-gradient
    const ringWrap = cardElement.querySelector('.kpi-ring-wrap');
    if (ringWrap) {
        const cappedPct = Math.min(displayPercentage, 100);
        const ringColor = statusHex(statusPct);
        ringWrap.style.setProperty('--ring-pct', `${cappedPct}%`);
        ringWrap.style.setProperty('--ring-color', ringColor);
    }

    // --- SETTINGS BUTTON (NEW) ---
    const settingsBtn = cardElement.querySelector('.settings-btn');
    if (settingsBtn) {
        settingsBtn.dataset.kpiId = kpi.id; // Store ID for click handler in main.js
        settingsBtn.style.display = isEditMode ? 'flex' : 'none'; // flex to match .kpi-action-btn
    }

    // --- LOGIC DESKRIPSI/INFO BUTTON ---
    const infoBtn = cardElement.querySelector('.info-btn');
    const popover = cardElement.querySelector('.desc-popover');
    const popoverText = cardElement.querySelector('.desc-text');
    const editDescModal = getEl('edit-desc-modal');
    const descInput = getEl('desc-input');

    popoverText.textContent = kpi.description || "Tiada maklumat lanjut disediakan oleh admin.";

    if (isEditMode) {
        infoBtn.innerHTML = '<i class="fas fa-align-left"></i>';
        infoBtn.title = "Edit Deskripsi KPI";
        infoBtn.onclick = (e) => {
            e.stopPropagation();
            editDescModal.dataset.kpiId = kpi.id;
            descInput.value = kpi.description || "";
            openModal(editDescModal, infoBtn);
        };
        popover.remove();
    } else {
        infoBtn.innerHTML = '<i class="fas fa-info-circle"></i>';
        infoBtn.title = "Lihat Info Lanjut";
        infoBtn.onclick = (e) => {
            e.stopPropagation();
            document.querySelectorAll('.desc-popover').forEach(p => {
                if (p !== popover) p.classList.add('hidden');
            });
            popover.classList.toggle('hidden');
        };
        cardElement.addEventListener('mouseleave', () => {
            popover.classList.add('hidden');
        });
    }

    const statusDot = cardElement.querySelector('.status-dot');
    if (isComplete) {
        statusDot.classList.remove('hidden');
    } else {
        statusDot.classList.add('hidden');
    }

    const trendElement = cardElement.querySelector('.kpi-trend');
    if (kpi.trend) {
        const chipClass = kpi.trendColor.includes('green') ? 'kpi-trend-chip-up' :
                          kpi.trendColor.includes('red')   ? 'kpi-trend-chip-down' : 'kpi-trend-chip-flat';
        trendElement.innerHTML = `<i class="fas ${escapeHtml(kpi.trendIcon)} text-xs mr-1"></i>${escapeHtml(kpi.trend)}`;
        trendElement.className = `kpi-trend inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold ${chipClass}`;
        trendElement.title = 'Berbanding suku lepas';
    } else {
        trendElement.remove();
    }

    cardElement.querySelector('.progress-bar').classList.add(getStatusColor(statusPct));
    cardElement.querySelector('.progress-bar').dataset.targetWidth = `${Math.min(displayPercentage, 100)}%`;

    // "value / target" (redesign): full figures, RM for money, % for scores
    const targetDisplay = cardElement.querySelector('.kpi-target-display');
    if (kpi.isPercentage) {
        targetDisplay.textContent = '/ 100%';
    } else if (typeof kpi.target === 'number') {
        targetDisplay.textContent = `/ ${kpi.isCurrency ? 'RM ' : ''}${kpi.target.toLocaleString('en-US')}`;
    } else {
        targetDisplay.remove();
    }

    // #4: Tarikh nilai terakhir dikemas kini
    const updatedAtEl = cardElement.querySelector('.kpi-updated-at');
    if (updatedAtEl) {
        if (kpi.updatedAt) {
            const d = new Date(kpi.updatedAt);
            updatedAtEl.textContent = isNaN(d) ? '' : `Dikemas kini ${d.toLocaleDateString('en-GB')}`;
        } else {
            updatedAtEl.remove();
        }
    }


    const editBtn = cardElement.querySelector('.edit-kpi-btn');
    if (isEditMode && kpi.hasOwnProperty('value')) {
        // Hide edit button if KPI has sub-items/list (Value is calculated)
        if (kpi.details && (kpi.details.items || (kpi.details.targetList && kpi.details.targetList.length > 0))) {
            if (editBtn) editBtn.remove();
        }
    } else {
        if (editBtn) editBtn.remove();
    }

    return cardElement;
}

export function animateCardElements(card, kpi) {
    const displayPercentage = getKpiPercentage(kpi);
    const valueToAnimate = calculateKpiValue(kpi);

    const bar = card.querySelector('.progress-bar');
    if (bar) bar.style.width = bar.dataset.targetWidth;

    const animatedValueEl = card.querySelector('.animated-value');
    if (animatedValueEl) {
        let formatter = kpi.isPercentage ? val => `${val.toFixed(1)}%` :
            kpi.isCurrency ? val => `RM ${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` :
                val => Math.floor(val).toLocaleString();
        animateValue(animatedValueEl, 0, valueToAnimate, 1500, formatter);
    }

    const percentageDisplayEl = card.querySelector('.kpi-percentage-display');
    if (percentageDisplayEl) {
        animateValue(percentageDisplayEl, 0, displayPercentage, 1500, val => `${val.toFixed(1)}%`);
    }

    if (displayPercentage >= 100) {
        setTimeout(() => {
            card.style.boxShadow = '0 0 0 4px rgba(67,160,71,0.32), 0 8px 28px rgba(67,160,71,0.22)';
            setTimeout(() => { card.style.boxShadow = ''; }, 1100);
        }, 1700);
    }
}

export function showDetailsModal(kpiId, triggerElement) {
    const paginationContainer = getEl('pagination');
    const detailsModal = getEl('details-modal');

    if (!paginationContainer || !detailsModal) {
        console.error("Critical elements missing");
        return;
    }

    const activeQuarter = `q${paginationContainer.querySelector('.active').dataset.quarter}`;

    if (!kpiDataCache[activeQuarter] || !kpiDataCache[activeQuarter].processedKpis) {
        console.error("Data cache not ready for", activeQuarter);
        return;
    }

    const kpi = kpiDataCache[activeQuarter].processedKpis.find(k => k.id === kpiId);
    if (!kpi || !kpi.details) {
        console.error("KPI details not found for", kpiId);
        return;
    }

    const detailsModalTitle = getEl('details-modal-title');
    const detailsModalDescription = getEl('details-modal-description');
    const detailsList = getEl('details-list');
    const detailsAddNewWrapper = getEl('details-add-new-wrapper');
    const detailsSummary = getEl('details-summary');

    const { type, title, description, achieved, targetList, items } = kpi.details;
    detailsModalTitle.textContent = title || kpi.name;
    const topbarTitle = getEl('details-topbar-title');
    if (topbarTitle) topbarTitle.textContent = `Butiran KPI · Suku ${activeQuarter.replace('q', '')}`;
    const chartBtn = getEl('details-chart-btn');
    if (chartBtn) chartBtn.dataset.kpiId = kpi.id;
    const overview = getEl('details-overview');
    if (overview) overview.innerHTML = detailsOverviewHtml(kpi, activeQuarter);
    detailsModalDescription.textContent = description;
    detailsList.innerHTML = '';
    detailsAddNewWrapper.innerHTML = '';
    if (detailsSummary) {
        detailsSummary.classList.add('hidden');
        detailsSummary.innerHTML = '';
    }

    if (type === 'list') {
        const allItems = [...new Set([...(targetList || [])])];
        allItems.forEach(item => {
            const isAchieved = (achieved || []).includes(item);
            const li = document.createElement('li');
            li.className = 'flex justify-between items-center p-2 rounded-lg hover:bg-gray-50';
            li.dataset.itemName = item;

            li.innerHTML = `
                <label class="flex items-center flex-grow cursor-pointer">
                    <input type="checkbox" class="form-checkbox h-5 w-5 text-brand-primary rounded focus:ring-brand-primary" ${isAchieved ? 'checked' : ''} ${!isEditMode ? 'disabled' : ''} data-item-name="${escapeHtml(item)}">
                    <span class="ml-3 font-semibold item-name">${escapeHtml(item)}</span>
                </label>
                ${isEditMode ? `
                <div class="item-actions flex items-center">
                    <button class="edit-list-item-btn text-gray-400 hover:text-brand-primary mx-2" aria-label="Edit Item"><i class="fas fa-pencil-alt"></i></button>
                    <button class="delete-list-item-btn text-red-400 hover:text-red-600" aria-label="Delete Item"><i class="fas fa-trash-alt"></i></button>
                </div>` : ''}
            `;
            detailsList.appendChild(li);
        });

        if (isEditMode) {
            detailsAddNewWrapper.innerHTML = `
                <div class="add-new-form-wrapper border-t pt-4 mt-4">
                    <label for="new-list-item-name" class="block text-sm font-semibold text-gray-700 mb-2">Tambah Item Baharu</label>
                    <div class="flex gap-2">
                        <input type="text" id="new-list-item-name" placeholder="Nama item" class="flex-grow p-2 border rounded-lg">
                        <button id="save-new-list-item-btn" class="bg-brand-primary text-white font-bold py-2 px-4 rounded-lg hover:bg-blue-800 transition-all" aria-label="Tambah item">
                            <i class="fas fa-plus" aria-hidden="true"></i>
                        </button>
                    </div>
                </div>
            `;
            document.getElementById('save-new-list-item-btn').onclick = async () => {
                const nameInput = document.getElementById('new-list-item-name');
                const newItemName = nameInput.value.trim();
                if (newItemName) {
                    await updateKpiTargetListItem(activeQuarter, kpi.id, newItemName, 'add');
                } else {
                    showToastNotification('Sila masukkan nama item.', 'danger');
                }
            };
        }

        if (isEditMode) {
            detailsList.onclick = async (e) => {
                const checkbox = e.target.closest('input[type="checkbox"]');
                const deleteBtn = e.target.closest('.delete-list-item-btn');
                const editBtn = e.target.closest('.edit-list-item-btn');

                if (checkbox) {
                    const itemName = checkbox.dataset.itemName;
                    const isChecked = checkbox.checked;
                    await updateKpiDetailsList(activeQuarter, kpi.id, itemName, isChecked);
                }
                if (deleteBtn) {
                    const li = deleteBtn.closest('li');
                    const itemName = li.dataset.itemName;
                    // Confirm first — this writes to Firestore immediately and there
                    // is no undo. Every other destructive action in the app asks;
                    // a mistap on a 13px trash icon should not be the exception.
                    showConfirmModal(
                        'Padam Item?',
                        `Padam "${itemName}" daripada senarai? Tindakan ini tidak boleh diundur.`,
                        () => updateKpiTargetListItem(activeQuarter, kpi.id, itemName, 'delete')
                    );
                    return;
                }
                if (editBtn) {
                    const li = editBtn.closest('li');
                    const itemName = li.dataset.itemName;
                    handleEditListItem(li, kpi.id, itemName);
                }
            };
        }

    } else if (type === 'progressList') {
        (items || []).forEach(item => {
            const li = document.createElement('li');
            let percentage;
            if (item.subItems) {
                const subTotal = item.subItems.reduce((sum, sub) => sum + sub.value, 0);
                percentage = item.subItems.length > 0 ? subTotal / item.subItems.length : 0;
            } else {
                percentage = item.value;
            }
            const statusBarColor = getStatusColor(percentage);
            li.innerHTML = `<div class="w-full">
                    <div class="flex justify-between mb-1 items-center">
                        <span class="text-base font-medium text-gray-700">${escapeHtml(item.name)}</span>
                        <span class="text-sm font-medium text-gray-700 value-wrapper flex items-center">
                            <span class="value-text">${percentage.toFixed(2)}%</span>
                            ${isEditMode && item.hasOwnProperty('value') ? `<button class="edit-kpi-btn" data-item-name="${escapeHtml(item.name)}" aria-label="Edit Nilai"><i class="fas fa-pencil-alt"></i></button>` : ''}
                        </span>
                    </div>
                    <div class="w-full bg-gray-200 rounded-full h-2.5">
                        <div class="${statusBarColor} h-2.5 rounded-full" style="width: ${Math.min(percentage, 100)}%"></div>
                    </div>
                </div>`;
            if (item.subItems) {
                const subList = document.createElement('ul');
                subList.className = 'pl-6 mt-3 space-y-3';
                item.subItems.forEach(subItem => {
                    const subLi = document.createElement('li');
                    const subPercentage = subItem.value;
                    const subStatusBarColor = getStatusColor(subPercentage);
                    subLi.innerHTML = `<div class="w-full">
                            <div class="flex justify-between mb-1 items-center">
                                <span class="text-sm font-medium text-gray-600">${escapeHtml(subItem.name)}</span>
                                <span class="text-xs font-medium text-gray-600 value-wrapper flex items-center">
                                        <span class="value-text">${subPercentage.toFixed(2)}%</span>
                                    ${isEditMode ? `<button class="edit-kpi-btn" data-item-name="${escapeHtml(item.name)}" data-subitem-name="${escapeHtml(subItem.name)}" aria-label="Edit Nilai"><i class="fas fa-pencil-alt"></i></button>` : ''}
                                </span>
                            </div>
                            <div class="w-full bg-gray-200 rounded-full h-2">
                                <div class="${subStatusBarColor} h-2 rounded-full" style="width: ${Math.min(subPercentage, 100)}%"></div>
                            </div>
                        </div>`;
                    subList.appendChild(subLi);
                });
                li.querySelector('.w-full').appendChild(subList);
            }
            detailsList.appendChild(li);
        });
        if (isEditMode) {
            detailsList.onclick = (e) => {
                const editBtn = e.target.closest('.edit-kpi-btn');
                if (editBtn) {
                    const itemName = editBtn.dataset.itemName;
                    const subItemName = editBtn.dataset.subitemName;
                    handleModalEdit(editBtn, kpi.id, itemName, subItemName);
                }
            };
        }
    } else if (type === 'breakdownList') {
        // Pemilih bulan per-item hanya untuk 2026 dan ke atas
        const showMonth = parseInt(selectedYear) >= 2026;
        const qNum = parseInt(activeQuarter.replace('q', ''), 10);

        const isCountKpi = COUNT_KPI_IDS.has(kpi.id);

        // Auto-sort by month for 2026+ (items without bulan sink to the end).
        // Count KPIs sort by full date when present; legacy rows keep the month
        // order. Keep the ORIGINAL array index so edit/delete still map to
        // kpi.details.items.
        let ordered = (items || []).map((item, index) => ({ item, index }));
        if (isCountKpi) {
            const sortKey = (it) => {
                if (it.tarikh) return Date.parse(it.tarikh) || Infinity;
                const b = Number(it.bulan);
                return b ? new Date(selectedYear, b - 1, 1).getTime() : Infinity;
            };
            ordered = ordered.sort((a, b) => {
                const ka = sortKey(a.item), kb = sortKey(b.item);
                return ka !== kb ? ka - kb : a.index - b.index;
            });
        } else if (showMonth) {
            ordered = ordered.sort((a, b) => {
                const ba = Number(a.item.bulan) || 99;
                const bb = Number(b.item.bulan) || 99;
                return ba !== bb ? ba - bb : a.index - b.index;
            });
        }

        ordered.forEach(({ item, index }) => {
            const li = document.createElement('li');
            li.className = 'breakdown-item flex items-start gap-3 px-3 py-2.5';
            li.dataset.index = String(index);
            const isEventRow = isCountKpi && showMonth;
            const tanggal = isEventRow && item.tarikh
                ? formatTarikhRange(item.tarikh, item.tarikhTamat) : '';
            // The date already carries the month, so the month badge would be
            // redundant on count-KPI rows that have one.
            const bulanBadge = (showMonth && item.bulan && !(isEventRow && item.tarikh))
                ? `<span class="breakdown-bulan-badge">${BULAN_MY[item.bulan]}</span>` : '';
            // Kembara rows also carry how many alumni attended.
            const hadirChip = isEventRow && kpi.id === HADIR_KPI_ID && item.hadir != null
                ? `<span class="breakdown-hadir-chip"><i class="fas fa-users"></i><span>${Number(item.hadir).toLocaleString()} alumni</span></span>` : '';
            // Second line: the event's date (or a nudge to backfill it) plus the
            // attendance chip.
            const dateMeta = tanggal
                ? `<i class="fas fa-calendar-day"></i><span>${tanggal}</span>`
                : (isEditMode && isEventRow
                    ? `<i class="fas fa-exclamation-circle"></i><span>Tiada tarikh</span>`
                    : '');
            const metaRow = (dateMeta || hadirChip)
                ? `<p class="breakdown-meta${!tanggal && isEditMode && isEventRow ? ' breakdown-meta-warn' : ''}">${dateMeta}${hadirChip}</p>`
                : '';
            const valueCell = isEventRow
                ? ''
                : `<span class="font-bold text-brand-primary item-value">${escapeHtml(formatItemValue(kpi, item.value))}</span>`;
            const actions = isEditMode ? `
                <div class="item-actions flex items-center">
                    <button class="edit-breakdown-item-btn text-gray-400 hover:text-brand-primary" data-index="${index}"><i class="fas fa-pencil-alt"></i></button>
                    <button class="delete-breakdown-item-btn text-red-400 hover:text-red-600 ml-2" data-index="${index}"><i class="fas fa-trash-alt"></i></button>
                </div>` : '';
            li.innerHTML = `
                <div class="min-w-0 flex-1">
                    <span class="font-semibold text-sm text-gray-800 break-words item-name">${escapeHtml(item.name)}${bulanBadge}</span>
                    ${metaRow}
                </div>
                <div class="flex items-center gap-2 flex-shrink-0">
                    ${valueCell}
                    ${actions}
                </div>
            `;
            detailsList.appendChild(li);
        });

        // Documents the admin published for each programme (everyone sees them)
        if (isCountKpi && showMonth && TUGASAN_KPI_IDS.has(kpi.id)) decoratePublicDocs(kpi, detailsList);

        if (isEditMode) {
            // Count KPIs in 2026+ pick a date instead of a value + month: the
            // value is fixed at 1 and `bulan` is derived from the date.
            const useTarikh = isCountKpi && showMonth;
            // Every field gets a visible label (placeholders vanish as soon as
            // you type) and the grid stacks to one column on a phone.
            const inputCls = 'w-full p-2 border rounded-lg bg-white text-sm';
            const valueField = useTarikh
                ? ''
                : formField('new-breakdown-value', kpi.isCurrency ? 'Jumlah (RM)' : 'Nilai',
                    `<input type="number" id="new-breakdown-value" min="0" step="any" inputmode="decimal" class="${inputCls}">`);
            const addMonthField = !useTarikh && showMonth
                ? formField('new-breakdown-bulan', 'Bulan',
                    `<select id="new-breakdown-bulan" class="${inputCls}">${bulanOptionsHTML(qNum, null)}</select>`) : '';
            if (useTarikh) {
                // Programmes (Kembara and the other count KPIs) are added in a
                // full form (redesign canvas, Admin-Kembara); the save logic
                // moved there unchanged
                detailsAddNewWrapper.innerHTML = `
                    <div class="add-new-form-wrapper border-t pt-4 mt-4">
                        <button type="button" id="add-program-btn" class="w-full bg-brand-primary text-white font-bold py-3 px-4 rounded-xl hover:bg-blue-800 transition-all flex items-center justify-center gap-2">
                            <i class="fas fa-plus" aria-hidden="true"></i> Tambah program
                        </button>
                    </div>`;
                document.getElementById('add-program-btn').onclick = () => openProgramForm(kpi);
                // Tugasan dokumen per programme (admin only, tugasan.js)
                if (TUGASAN_KPI_IDS.has(kpi.id)) decorateProgramRows(kpi, detailsList);
            } else {
            detailsAddNewWrapper.innerHTML = `
                <div class="add-new-form-wrapper border-t pt-4 mt-4">
                    <h4 class="text-sm font-semibold text-gray-700 mb-3">Tambah Butiran Baharu</h4>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        ${formField('new-breakdown-name', 'Nama butiran',
                            `<input type="text" id="new-breakdown-name" class="${inputCls}">`, { full: true })}
                        ${valueField}
                        ${addMonthField}
                    </div>
                    <button id="save-new-breakdown-btn" class="w-full mt-3 bg-brand-primary text-white font-bold py-2 px-4 rounded-lg hover:bg-blue-800 transition-all">
                        Simpan Butiran
                    </button>
                </div>
            `;
            document.getElementById('save-new-breakdown-btn').onclick = async () => {
                const nameInput = document.getElementById('new-breakdown-name');
                const name = nameInput.value.trim();
                const valueInput = document.getElementById('new-breakdown-value');
                const bulanSel = document.getElementById('new-breakdown-bulan');
                const value = parseFloat(valueInput.value);
                const bulan = bulanSel && bulanSel.value ? parseInt(bulanSel.value, 10) : null;
                if (name && !isNaN(value)) {
                    const payload = { name, value };
                    if (bulan !== null) payload.bulan = bulan;
                    await updateKpiBreakdownList(activeQuarter, kpi.id, payload, 'add');
                    nameInput.value = '';
                    valueInput.value = '';
                    if (bulanSel) bulanSel.value = '';
                } else {
                    showToastNotification('Sila isi nama dan nilai yang sah.', 'danger');
                }
            };
            }
            detailsList.onclick = async (e) => {
                const deleteBtn = e.target.closest('.delete-breakdown-item-btn');
                const editBtn = e.target.closest('.edit-breakdown-item-btn');
                if (deleteBtn) {
                    const itemIndex = parseInt(deleteBtn.dataset.index, 10);
                    const target = kpi.details.items[itemIndex];
                    // Confirm first — immediate Firestore write, no undo.
                    showConfirmModal(
                        'Padam rekod ini?',
                        'Rekod akan dibuang daripada dashboard untuk semua pengguna. Salinannya disimpan dalam Sejarah Perubahan.',
                        // `expect` = the row as it was rendered. api.js verifies the
                        // index still points at it before deleting, so a document
                        // that changed while this modal was open can't make us
                        // delete the wrong row.
                        () => updateKpiBreakdownList(
                            activeQuarter, kpi.id,
                            { index: itemIndex, expect: target },
                            'delete'
                        ),
                        target ? breakdownDeleteOptions(kpi, target, activeQuarter) : { okLabel: 'Padam rekod' }
                    );
                    return;
                }
                if (editBtn) {
                    const itemIndex = parseInt(editBtn.dataset.index, 10);
                    const li = editBtn.closest('li');
                    const item = kpi.details.items[itemIndex];
                    handleEditBreakdownItem(li, kpi.id, itemIndex, item);
                }
            };
        }
    }
    openModal(detailsModal, triggerElement);
}

// Summary at the top of Butiran (redesign canvas, Phone-Butiran): value /
// target, status, bar with the expectation marker, two figures, and for
// breakdown lists a small chart of the records per quarter.
function detailsOverviewHtml(kpi, activeQuarter) {
    const value = calculateKpiValue(kpi);
    const pct = getKpiPercentage(kpi);
    const sPct = kpiStatusPct(kpi, pct);
    const tier = statusTier(sPct);
    const money = (n) => `RM ${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const valueText = kpi.isPercentage ? `${value.toFixed(1)}%`
        : kpi.isCurrency ? money(value) : Math.floor(value).toLocaleString('en-US');
    const targetText = typeof kpi.target !== 'number' ? ''
        : kpi.isCurrency ? money(kpi.target)
        : kpi.target.toLocaleString('en-US') + (kpi.isPercentage ? '%' : '');
    const fraction = getPaceFraction();
    const marker = isPacedKpi(kpi) && fraction < 1
        ? `<span class="details-bar-marker" style="left:${(fraction * 100).toFixed(2)}%"></span>` : '';
    const items = (kpi.details && Array.isArray(kpi.details.items)) ? kpi.details.items : [];

    // Second figure: attendance for Kembara, the remaining amount for money
    // KPIs, else the number of records
    let tile2 = null;
    if (kpi.id === HADIR_KPI_ID) {
        const hadir = items.reduce((sum, it) => sum + (Number(it.hadir) || 0), 0);
        tile2 = ['Jumlah kehadiran', `${hadir.toLocaleString('en-US')} alumni`];
    } else if (kpi.isCurrency && typeof kpi.target === 'number') {
        const baki = kpi.target - value;
        tile2 = baki > 0 ? ['Baki untuk capai sasaran', money(baki)] : ['Melebihi sasaran', money(-baki)];
    } else if (items.length) {
        tile2 = ['Bilangan rekod', items.length.toLocaleString('en-US')];
    }

    // Records per quarter, from each item's month (or its date)
    let chart = '';
    if (kpi.details && kpi.details.type === 'breakdownList') {
        const perQ = [0, 0, 0, 0];
        let dated = 0;
        items.forEach(it => {
            const bulan = Number(it.bulan) || bulanFromTarikh(it.tarikh);
            if (!bulan) return;
            perQ[Math.ceil(bulan / 3) - 1] += Number(it.value) || 0;
            dated++;
        });
        if (dated) {
            const max = Math.max(...perQ, 1);
            const activeQ = parseInt(activeQuarter.replace('q', ''), 10);
            const label = (n) => kpi.isCurrency
                ? (n >= 1000 ? `RM ${(n / 1000).toFixed(1)}k` : `RM ${n.toLocaleString('en-US')}`)
                : n.toLocaleString('en-US');
            chart = `
            <div class="details-quarters">
                <p class="details-quarters-title">${kpi.isCurrency ? 'Kutipan ikut suku' : 'Rekod ikut suku'}</p>
                <div class="details-quarters-bars">
                    ${perQ.map((n, i) => {
                        // Quarters after the one on screen aren't in this data, so
                        // say "-" rather than a misleading 0
                        const later = i + 1 > activeQ;
                        return `
                    <div class="details-quarter${later ? ' is-later' : ''}">
                        <span class="details-quarter-num">${later ? '-' : escapeHtml(label(n))}</span>
                        <span class="details-quarter-bar${i + 1 === activeQ ? ' is-active' : ''}" style="height:${later ? 2 : Math.max(Math.round(n / max * 64), n ? 4 : 2)}px"></span>
                        <span class="details-quarter-label">Suku ${i + 1}</span>
                    </div>`;
                    }).join('')}
                </div>
            </div>`;
        }
    }

    return `
    <div class="details-summary-card">
        <div class="flex items-end justify-between gap-2">
            <p class="details-big"><span>${escapeHtml(valueText)}</span>${targetText ? `<span class="details-big-target">/ ${escapeHtml(targetText)}</span>` : ''}</p>
            <span class="details-status details-status-${tier}">${STATUS_LABEL[tier]}</span>
        </div>
        <div class="details-bar"><span class="details-bar-fill" style="width:${Math.min(pct, 100).toFixed(2)}%;background:${statusHex(sPct)}"></span>${marker}</div>
        <div class="details-tiles${tile2 ? '' : ' details-tiles-single'}">
            <div class="details-tile"><p>Pencapaian</p><p>${Math.min(pct, 999).toFixed(1)}%</p></div>
            ${tile2 ? `<div class="details-tile"><p>${escapeHtml(tile2[0])}</p><p>${escapeHtml(tile2[1])}</p></div>` : ''}
        </div>
    </div>
    ${chart}`;
}

function handleEditListItem(liElement, kpiId, oldItemName) {
    const itemNameSpan = liElement.querySelector('.item-name');
    const itemActions = liElement.querySelector('.item-actions');
    const checkbox = liElement.querySelector('input[type="checkbox"]');
    const label = checkbox.parentElement;
    const paginationContainer = getEl('pagination');

    itemNameSpan.style.display = 'none';
    itemActions.style.display = 'none';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ml-3 p-1 border rounded-lg bg-gray-100 flex-grow';
    input.value = oldItemName;

    label.appendChild(input);
    input.focus();
    input.select();

    const saveChanges = async () => {
        const newItemName = input.value.trim();
        const cleanup = () => {
            input.removeEventListener('blur', saveChanges);
            input.removeEventListener('keydown', handleKeydown);
            input.remove();
            itemNameSpan.style.display = 'inline';
        };

        if (newItemName && newItemName !== oldItemName) {
            itemNameSpan.textContent = 'Menyimpan...';
            itemNameSpan.style.display = 'inline';
            input.remove();
            const activeQuarterKey = `q${paginationContainer.querySelector('.active').dataset.quarter}`;
            await updateKpiTargetListItem(activeQuarterKey, kpiId, { oldName: oldItemName, newName: newItemName }, 'edit');
        } else {
            cleanup();
        }
    };

    const handleKeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
        else if (e.key === 'Escape') { cleanup(); }
    };

    input.addEventListener('blur', saveChanges);
    input.addEventListener('keydown', handleKeydown);
}

function handleEditBreakdownItem(liElement, kpiId, itemIndex, item) {
    const originalHTML = liElement.innerHTML;
    const paginationContainer = getEl('pagination');
    const qNum = parseInt(paginationContainer.querySelector('.active').dataset.quarter, 10);
    const showMonth = parseInt(selectedYear) >= 2026;
    // Count KPIs edit a date instead of a value. The date is metadata here — an
    // edit never changes which quarter the record starts in — so any date in the
    // year is allowed (legacy rows can be backfilled with their true date).
    const useTarikh = COUNT_KPI_IDS.has(kpiId) && showMonth;
    const tb = yearTarikhBounds();
    const monthField = showMonth && !useTarikh
        ? `<select class="edit-bulan p-1 border rounded-lg bg-gray-100 text-sm" aria-label="Bulan">${bulanOptionsHTML(qNum, item.bulan || null)}</select>` : '';
    const tarikhField = useTarikh
        ? `<input type="date" class="edit-tarikh p-1 border rounded-lg bg-gray-100 text-sm" aria-label="Tarikh mula" value="${escapeHtml(item.tarikh || '')}" min="${tb.min}" max="${tb.max}" title="Tarikh mula">
           <input type="date" class="edit-tarikh-tamat p-1 border rounded-lg bg-gray-100 text-sm" aria-label="Tarikh tamat (pilihan)" value="${escapeHtml(item.tarikhTamat || '')}" min="${tb.min}" max="${tb.max}" title="Tarikh tamat (kosong jika sehari)">` : '';
    const valueField = useTarikh
        ? ''
        : `<input type="number" class="w-24 p-1 border rounded-lg bg-gray-100 edit-value text-sm" aria-label="Nilai" value="${escapeHtml(item.value)}">`;
    const hadirField = useTarikh && kpiId === HADIR_KPI_ID
        ? `<input type="number" class="w-36 p-1 border rounded-lg bg-gray-100 edit-hadir text-sm" min="0" step="1" inputmode="numeric" aria-label="Bilangan alumni hadir" placeholder="Bil. alumni hadir" value="${item.hadir != null ? escapeHtml(item.hadir) : ''}" title="Bilangan alumni yang hadir">`
        : '';

    liElement.innerHTML = `
        <div class="flex flex-col w-full gap-1">
            <div class="flex flex-wrap gap-1 w-full">
                <input type="text" class="flex-1 min-w-0 p-1 border rounded-lg bg-gray-100 edit-name text-sm" aria-label="Nama butiran" value="${escapeHtml(item.name)}">
                ${monthField}
                ${tarikhField}
            </div>
            <div class="flex items-center gap-1">
                ${valueField}
                ${hadirField}
                <div class="flex items-center ml-auto gap-2">
                    <button class="save-breakdown-item-btn text-green-500 hover:text-green-700"><i class="fas fa-check"></i></button>
                    <button class="cancel-breakdown-edit-btn text-red-500 hover:text-red-700"><i class="fas fa-times"></i></button>
                </div>
            </div>
        </div>
    `;

    const nameInput = liElement.querySelector('.edit-name');
    nameInput.focus();
    nameInput.select();

    liElement.querySelector('.save-breakdown-item-btn').onclick = async () => {
        const newName = nameInput.value.trim();
        if (useTarikh) {
            const tarikh = liElement.querySelector('.edit-tarikh').value;
            const tarikhTamat = liElement.querySelector('.edit-tarikh-tamat').value;
            const bulan = bulanFromTarikh(tarikh);
            if (!newName || !bulan || !tarikh.startsWith(`${selectedYear}-`)
                || (tarikhTamat && !tarikhTamat.startsWith(`${selectedYear}-`))) {
                showToastNotification(`Sila isi nama dan tarikh yang sah (tahun ${selectedYear}).`, 'danger');
                liElement.innerHTML = originalHTML;
                return;
            }
            if (tarikhTamat && tarikhTamat < tarikh) {
                showToastNotification('Tarikh tamat mesti selepas tarikh mula.', 'danger');
                return;
            }
            const hadir = parseHadirInput(liElement.querySelector('.edit-hadir'));
            if (Number.isNaN(hadir)) {
                showToastNotification('Bilangan hadir mesti nombor bulat positif.', 'danger');
                return;
            }
            const data = { name: newName, bulan, tarikh };
            if (tarikhTamat && tarikhTamat !== tarikh) data.tarikhTamat = tarikhTamat;
            else if (item.tarikhTamat) data.tarikhTamat = null;   // cleared
            if (hadir !== null) data.hadir = hadir;
            else if (item.hadir != null) data.hadir = null;       // cleared
            const activeQuarterKey = `q${qNum}`;
            await updateKpiBreakdownList(
                activeQuarterKey, kpiId,
                { index: itemIndex, data, expect: item },
                'edit'
            );
            return;
        }
        const newValue = parseFloat(liElement.querySelector('.edit-value').value);
        const bulanSel = liElement.querySelector('.edit-bulan');
        const bulan = bulanSel && bulanSel.value ? parseInt(bulanSel.value, 10) : null;

        if (newName && !isNaN(newValue)) {
            const data = { name: newName, value: newValue };
            if (bulan !== null) data.bulan = bulan;
            const activeQuarterKey = `q${qNum}`;
            // `expect` = the row as it was when this editor opened; api.js checks the
            // index still resolves to it before writing.
            await updateKpiBreakdownList(
                activeQuarterKey, kpiId,
                { index: itemIndex, data, expect: item },
                'edit'
            );
        } else {
            showToastNotification('Nama dan nilai tidak sah.', 'danger');
            liElement.innerHTML = originalHTML;
        }
    };

    liElement.querySelector('.cancel-breakdown-edit-btn').onclick = () => {
        liElement.innerHTML = originalHTML;
    };
}

function handleModalEdit(editBtn, kpiId, itemName, subItemName = null) {
    if (!isEditMode) return;
    const valueWrapper = editBtn.closest('.value-wrapper');
    const valueTextElement = valueWrapper.querySelector('.value-text');
    const originalText = valueTextElement.textContent;
    const originalValue = parseFloat(originalText);
    const paginationContainer = getEl('pagination');

    editBtn.style.display = 'none';

    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'w-20 bg-gray-100 border border-brand-primary rounded text-center font-bold text-gray-700 p-0.5';
    input.value = originalValue;

    valueTextElement.style.display = 'none';
    valueWrapper.insertBefore(input, editBtn);
    input.focus();
    input.select();

    const saveChanges = async () => {
        const newValue = parseFloat(input.value);
        input.removeEventListener('blur', saveChanges);
        input.removeEventListener('keydown', handleKeydown);

        valueTextElement.style.display = 'inline';
        editBtn.style.display = 'inline-block';
        input.remove();

        if (isNaN(newValue) || newValue === originalValue) return;

        if (newValue < 0 || newValue > 100) {
            showToastNotification("Nilai peratusan mesti antara 0 - 100.", "danger");
            return;
        }

        valueTextElement.innerHTML = `<i class="fas fa-spinner fa-spin text-brand-primary"></i>`;
        const activeQuarterKey = `q${paginationContainer.querySelector('.active').dataset.quarter}`;
        await updateKpiProgressListItem(activeQuarterKey, kpiId, itemName, subItemName, newValue);
    };

    const handleKeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
        else if (e.key === 'Escape') {
            input.removeEventListener('blur', saveChanges);
            input.removeEventListener('keydown', handleKeydown);
            valueTextElement.style.display = 'inline';
            editBtn.style.display = 'inline-block';
            input.remove();
        }
    };

    input.addEventListener('blur', saveChanges);
    input.addEventListener('keydown', handleKeydown);
}

// --- NEW FILTER FUNCTION ---
export function filterDashboardCards(statusFilter) {
    const cards = document.querySelectorAll('.kpi-card');

    cards.forEach(card => {
        const progressBar = card.querySelector('.progress-bar');

        let status = 'all';
        if (progressBar.classList.contains('bg-status-good')) status = 'good';
        else if (progressBar.classList.contains('bg-status-ok')) status = 'ok';
        else if (progressBar.classList.contains('bg-status-bad')) status = 'bad';

        if (statusFilter === 'all' || status === statusFilter) {
            card.classList.remove('hidden');
            card.classList.add('flex'); // Restore flex
        } else {
            card.classList.add('hidden');
            card.classList.remove('flex');
        }
    });

    // Phone list rows follow the same filter (they carry their tier)
    const rows = document.querySelectorAll('.kpi-row');
    let shownRows = 0;
    rows.forEach(row => {
        const show = statusFilter === 'all' || row.dataset.tier === statusFilter;
        row.classList.toggle('hidden', !show);
        if (show) shownRows++;
    });
    // Admin desktop table rows (admin-table.js) too
    document.querySelectorAll('.admin-row').forEach(row => {
        row.classList.toggle('hidden', !(statusFilter === 'all' || row.dataset.tier === statusFilter));
    });

    const listHeading = document.getElementById('kpi-list-heading');
    if (listHeading && rows.length) {
        listHeading.textContent = statusFilter === 'all'
            ? `${rows.length} petunjuk prestasi`
            : `${shownRows} daripada ${rows.length} petunjuk prestasi`;
    }

    const emptySearchState = document.getElementById('empty-search-state');
    if (emptySearchState) {
        const visibleCount = document.querySelectorAll('.kpi-card:not(.hidden)').length;
        if (visibleCount === 0 && cards.length > 0) {
            emptySearchState.classList.remove('hidden');
        } else {
            emptySearchState.classList.add('hidden');
        }
    }
}



// --- HELPER FUNCTIONS (Exported) ---

// Tracks the in-flight rAF per element so a re-render can cancel the previous
// run. Without this, two loops fight over the same node — the overall-gauge text
// is a persistent element, so back-to-back snapshots used to leave whichever
// animation finished last as the winner. A Map (not a WeakMap) because the
// beforeprint handler below walks the live animations and snaps them to their
// final value, so a printed sheet never captures a half-counted number.
const _activeAnims = new Map();

// Counts UP to the real figure and never shows anything else.
//
// The previous version displayed `Math.random() * 100` — formatted exactly like
// live data ("RM 47.23") — for the first 60% of the animation, then converged
// with ±10 noise. Every render therefore put FALSE numbers on screen for ~1.5s,
// on first load, on every quarter switch and on every real-time update, so a
// glance or a screenshot could capture a figure that was never real.
export function animateValue(element, start, end, duration, formatter) {
    if (!element) return;

    const prev = _activeAnims.get(element);
    if (prev) cancelAnimationFrame(prev.handle);

    const finish = () => {
        _activeAnims.delete(element);
        element.textContent = formatter(end);
        element.style.fontFamily = "";
        element.style.color = "";
    };

    const state = { handle: 0, finish };
    _activeAnims.set(element, state);

    // Honour the OS "reduce motion" setting — land on the true value at once.
    const reduceMotion = typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || !duration || duration <= 0 || !isFinite(end)) {
        finish();
        return;
    }

    element.style.fontFamily = "'Courier New', monospace"; // stop digits jittering
    let startTime = null;

    const step = (timestamp) => {
        if (_activeAnims.get(element) !== state) return; // finished or superseded
        if (startTime === null) startTime = timestamp;
        const progress = Math.min((timestamp - startTime) / duration, 1);

        if (progress < 1) {
            // Monotonic ease-out: every frame is a real value on the way to the
            // final one, so nothing misleading is ever rendered.
            const eased = 1 - Math.pow(1 - progress, 3);
            element.textContent = formatter(start + (end - start) * eased);
            state.handle = requestAnimationFrame(step);
        } else {
            finish();
        }
    };
    state.handle = requestAnimationFrame(step);
}

// window.print() snapshots the page while rAF is paused, so printing within the
// first 1.5s of a render used to capture half-counted figures (in the monospace
// animation font). Snap every running count-up to its final value instead.
if (typeof window !== 'undefined') {
    window.addEventListener('beforeprint', () => {
        Array.from(_activeAnims.values()).forEach((state) => state.finish());
    });
}

export function getStatusColor(percentage) {
    return statusBarClass(percentage);
}

export function showToastNotification(message, type = 'info') {
    if (toastTimeout) clearTimeout(toastTimeout);

    const toast = getEl('toast-notification');
    const toastMessage = getEl('toast-message');
    const toastIcon = getEl('toast-icon');

    const types = {
        success: { class: 'text-green-500', icon: 'fa-check-circle', border: 'border-green-500' },
        danger: { class: 'text-red-500', icon: 'fa-exclamation-triangle', border: 'border-red-500' },
        info: { class: 'text-blue-500', icon: 'fa-info-circle', border: 'border-blue-500' }
    };

    const config = types[type];

    toast.className = `fixed right-4 top-4 bg-white rounded-lg shadow-xl border-l-4 overflow-hidden z-50 ${config.border}`;
    toastIcon.className = `fas ${config.icon} text-xl ${config.class}`;
    // The toast is the app's only feedback channel — every save confirmation and
    // every permission/validation error lands here. Errors interrupt; the rest
    // waits for a pause. (Set here because className above is reassigned wholesale,
    // which would drop anything expressed as a class.)
    toast.setAttribute('role', type === 'danger' ? 'alert' : 'status');
    toast.setAttribute('aria-live', type === 'danger' ? 'assertive' : 'polite');
    toastMessage.textContent = message;

    requestAnimationFrame(() => {
        toast.classList.add('show');
    });

    toastTimeout = setTimeout(() => {
        toast.classList.remove('show');
    }, 4000);
}

export function openModal(modalElement, triggerElement) {
    if (!modalElement) return;
    lastFocusedElement = triggerElement || document.activeElement;
    modalElement.classList.add('is-open');
    syncBodyScrollLock();
    document.dispatchEvent(new CustomEvent('modal-opened', { detail: { modalId: modalElement.id } }));
    const firstFocusableElement = modalElement.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    if (firstFocusableElement) firstFocusableElement.focus();

    // Login: start in the email field, not on the close button.
    if (modalElement.id === 'password-modal') {
        const emailInput = document.getElementById('email-input');
        if (emailInput && !emailInput.disabled) emailInput.focus();
    }
}

export function closeModal(modalElement) {
    if (!modalElement) return;
    modalElement.classList.remove('is-open');
    syncBodyScrollLock();
    // Defer focus restore to the next frame. The trigger that opened the modal
    // (e.g. a card's "butiran" button) sits behind the modal; focusing it
    // synchronously while the close gesture's touch/click events are still in
    // flight let those events resolve against the now-focused element behind
    // the overlay — contributing to the N→N-1 quarter jump. One rAF lets the
    // pending input events flush first.
    if (lastFocusedElement) {
        const el = lastFocusedElement;
        requestAnimationFrame(() => { try { el.focus(); } catch (_) {} });
    }

    if (modalElement.id === 'password-modal') {
        const event = new CustomEvent('modal-closed', { detail: { modalId: 'password-modal' } });
        document.dispatchEvent(event);
    }
}

// ---- Accessibility: Esc-to-close + Tab focus-trap (centralised) -----------
// Every modal — the .is-open system plus the .hidden overlays (confirm /
// bulk-edit / ios) — behaves consistently for keyboard users. Focus restore
// is already handled by openModal/closeModal via lastFocusedElement.

// --- FORM SHEET (redesign canvas, Admin-Penjanaan / Admin-Kembara /
// Admin-Takwim) ---
// The add / edit forms share one shell: a header with a close button, the
// title and Simpan; the fields scroll underneath. A dialog on desktop, a full
// page on phones (style.css `.form-sheet`). On phones opening one pushes a
// history entry so Back closes the form instead of leaving the app.
const X_ICON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12 M18 6L6 18"></path></svg>';

export function formSheetHtml({ prefix, formId, title = '', subtitle = '', body = '' }) {
    return `
        <div class="modal-content form-sheet-panel" role="dialog" aria-modal="true" aria-labelledby="${prefix}-title">
            <header class="form-sheet-head">
                <button type="button" id="${prefix}-close" class="form-sheet-x" aria-label="Tutup tanpa simpan">${X_ICON}</button>
                <div class="form-sheet-titles">
                    <h3 id="${prefix}-title">${escapeHtml(title)}</h3>
                    <p id="${prefix}-subtitle">${escapeHtml(subtitle)}</p>
                </div>
                <button type="submit" form="${formId}" class="form-sheet-save">Simpan</button>
            </header>
            <form id="${formId}" class="form-sheet-body" novalidate>${body}</form>
        </div>`;
}

// Sheets can stack (Senarai staf over a Tugasan form): each one opened on a
// phone pushes its own entry, and Back closes the top one only.
const sheetPhoneQuery = window.matchMedia('(max-width: 639px)');
const sheetStack = [];
document.addEventListener('modal-opened', (e) => {
    const m = document.getElementById(e.detail.modalId);
    if (!m || !m.classList.contains('form-sheet') || !sheetPhoneQuery.matches || sheetStack.includes(m)) return;
    history.pushState({ formSheet: m.id }, '');
    sheetStack.push(m);
});
window.addEventListener('popstate', () => {
    if (!sheetStack.length) return;
    const m = sheetStack.pop();
    if (m.classList.contains('is-open')) closeModal(m);
});
// Every way of closing a form sheet (X, Simpan, backdrop, Escape) comes here
export function closeFormSheet(modal) {
    if (sheetStack[sheetStack.length - 1] === modal) { history.back(); return; }   // popstate above closes it
    const i = sheetStack.indexOf(modal);
    if (i !== -1) sheetStack.splice(i, 1);
    closeModal(modal);
}

// Add-programme form for the count KPIs with dates (Kembara and the like),
// redesign canvas Admin-Kembara. Same checks and payload as the old inline
// form in Butiran; the programme starts in the quarter of its start date and
// cumulative storage carries it into later quarters.
let programFormKpi = null;
function ensureProgramForm() {
    let modal = document.getElementById('program-modal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'program-modal';
    modal.className = 'modal form-sheet fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50';
    modal.innerHTML = formSheetHtml({
        prefix: 'program-modal', formId: 'program-form', title: 'Tambah program',
        body: `
            <div class="fs-field">
                <label for="program-name" class="fs-label">Nama program <span class="fs-req">*</span></label>
                <input type="text" id="program-name" class="fs-input" placeholder="Contoh: Kembara Santuni Alumni di Kuantan">
            </div>
            <div class="fs-field">
                <div class="fs-two">
                    <div class="fs-field">
                        <label for="program-tarikh" class="fs-label">Tarikh mula <span class="fs-req">*</span></label>
                        <input type="date" id="program-tarikh" class="fs-input">
                    </div>
                    <div class="fs-field">
                        <label for="program-tarikh-tamat" class="fs-label">Tarikh tamat</label>
                        <input type="date" id="program-tarikh-tamat" class="fs-input">
                    </div>
                </div>
                <p class="fs-hint">Biarkan tarikh tamat kosong jika program sehari sahaja. Suku ditentukan secara automatik daripada tarikh mula.</p>
            </div>
            <div id="program-hadir-field" class="fs-field">
                <label for="program-hadir" class="fs-label">Bilangan alumni hadir</label>
                <input type="number" id="program-hadir" class="fs-input" min="0" step="1" inputmode="numeric" placeholder="Boleh diisi kemudian">
            </div>
            <div class="fs-summary"><p id="program-info"></p></div>`
    });
    document.body.appendChild(modal);

    const close = () => closeFormSheet(modal);
    modal.querySelector('#program-modal-close').addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    modal.querySelector('#program-tarikh').addEventListener('change', () => renderProgramInfo(modal));

    modal.querySelector('#program-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const kpi = programFormKpi;
        if (!kpi) return;
        const name = modal.querySelector('#program-name').value.trim();
        const tarikh = modal.querySelector('#program-tarikh').value;
        const tarikhTamat = modal.querySelector('#program-tarikh-tamat').value;
        const bulan = bulanFromTarikh(tarikh);
        if (!name || !bulan) {
            showToastNotification('Sila isi nama dan tarikh mula.', 'danger');
            return;
        }
        if (!tarikh.startsWith(`${selectedYear}-`)
            || (tarikhTamat && !tarikhTamat.startsWith(`${selectedYear}-`))) {
            showToastNotification(`Tarikh mesti dalam tahun ${selectedYear}.`, 'danger');
            return;
        }
        if (tarikhTamat && tarikhTamat < tarikh) {
            showToastNotification('Tarikh tamat mesti selepas tarikh mula.', 'danger');
            return;
        }
        const hadir = kpi.id === HADIR_KPI_ID ? parseHadirInput(modal.querySelector('#program-hadir')) : null;
        if (Number.isNaN(hadir)) {
            showToastNotification('Bilangan hadir mesti nombor bulat positif.', 'danger');
            return;
        }
        const startQ = Math.ceil(bulan / 3);
        const payload = { name, value: 1, bulan, tarikh };
        if (tarikhTamat && tarikhTamat !== tarikh) payload.tarikhTamat = tarikhTamat;
        if (hadir !== null) payload.hadir = hadir;
        close();
        await updateKpiBreakdownList(`q${startQ}`, kpi.id, payload, 'add');
    });
    return modal;
}

function renderProgramInfo(modal) {
    const kpi = programFormKpi;
    const bulan = bulanFromTarikh(modal.querySelector('#program-tarikh').value);
    const target = kpi && typeof kpi.target === 'number' ? ` Sasaran tahunan: ${kpi.target.toLocaleString('en-US')} program.` : '';
    modal.querySelector('#program-info').innerHTML = bulan
        ? `Program ini masuk ke <strong>Suku ${Math.ceil(bulan / 3)}</strong> dan dikira sebanyak 1 program.${escapeHtml(target)}`
        : `Setiap program dikira sebanyak 1.${escapeHtml(target)}`;
}

function openProgramForm(kpi) {
    programFormKpi = kpi;
    const modal = ensureProgramForm();
    modal.querySelector('#program-modal-subtitle').textContent = `${kpi.name} ${selectedYear}`;
    const bounds = yearTarikhBounds();
    ['#program-tarikh', '#program-tarikh-tamat'].forEach(sel => {
        const el = modal.querySelector(sel);
        el.min = bounds.min; el.max = bounds.max; el.value = '';
    });
    modal.querySelector('#program-name').value = '';
    modal.querySelector('#program-hadir').value = '';
    modal.querySelector('#program-hadir-field').classList.toggle('hidden', kpi.id !== HADIR_KPI_ID);
    renderProgramInfo(modal);
    openModal(modal);
}

function getFocusableEls(container) {
    return Array.from(container.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter(el => el.offsetWidth > 0 || el.offsetHeight > 0 || el === document.activeElement);
}

function topOpenModal() {
    // Overlay dialogs (toggled via .hidden) sit above the .is-open modals.
    // `input-modal` belongs here too — it is the dialog used for every KPI value
    // edit, and while it was missing from this list Escape did not close it and
    // Tab walked straight out of it into the page behind.
    // welcome-overlay (poster sambutan) is first: it sits above all of them.
    const overlayIds = ['welcome-overlay', 'confirm-modal', 'input-modal', 'ios-install-modal', 'bulk-edit-modal'];
    for (const id of overlayIds) {
        const m = document.getElementById(id);
        if (m && !m.classList.contains('hidden')) return m;
    }
    const open = document.querySelectorAll('.is-open');
    return open.length ? open[open.length - 1] : null;
}

// Keep the page behind a dialog from scrolling, and its scrollbar from sitting
// next to the dialog. Re-checked on every open/close instead of counting,
// because dialogs stack (a confirm on top of the details modal, for example).
export function syncBodyScrollLock() {
    document.body.classList.toggle('modal-open', topOpenModal() !== null);
}

// True while any dialog is on screen. Used to stop the global number/slash
// shortcuts from acting on the dashboard behind an open modal.
export function isAnyModalOpen() {
    return topOpenModal() !== null;
}

function dismissTopModal(modal) {
    if (modal.classList.contains('is-open')) {
        // Prefer the modal's own close button so any custom teardown runs
        // (e.g. chart destroy, password-modal reset).
        const closeBtn = modal.querySelector('[id$="-close"], [aria-label^="Tutup"]');
        if (closeBtn) closeBtn.click();
        else closeModal(modal);
    } else {
        // .hidden overlays: Esc simply dismisses/cancels them.
        modal.classList.add('hidden');
        syncBodyScrollLock();
    }
}

document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' && e.key !== 'Tab') return;
    const modal = topOpenModal();
    if (!modal) return;

    if (e.key === 'Escape') {
        e.preventDefault();
        dismissTopModal(modal);
        return;
    }

    // Tab: keep focus inside the modal.
    const focusables = getFocusableEls(modal);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!modal.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
    } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
    }
});

// Helper Calculation for Cards (Exported)
export function calculateKpiValue(kpi) {
    if (kpi.details && kpi.details.type === 'breakdownList' && kpi.details.items) {
        return kpi.details.items.reduce((sum, item) => sum + (item.value || 0), 0);
    }
    if (typeof kpi.value === 'number') {
        return kpi.value;
    }
    if (kpi.details) {
        if (kpi.details.type === 'progressList' && kpi.details.items) {
            const total = kpi.details.items.reduce((sum, item) => {
                if (item.subItems) {
                    const subTotal = item.subItems.reduce((subSum, sub) => subSum + sub.value, 0);
                    return sum + (item.subItems.length > 0 ? subTotal / item.subItems.length : 0);
                }
                return sum + item.value;
            }, 0);
            return kpi.details.items.length > 0 ? total / kpi.details.items.length : 0;
        }
        if (kpi.details.type === 'list' && kpi.details.achieved) {
            return kpi.details.achieved.length;
        }
    }
    return 0;
}

export function getKpiPercentage(kpi) {
    const value = calculateKpiValue(kpi);
    if (kpi.isPercentage) return value;
    return kpi.target > 0 ? (value / kpi.target) * 100 : 0;
}