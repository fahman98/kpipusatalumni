// --- JS/WELCOME.JS ---
// Poster sambutan shown over the dashboard on set dates (first used for the
// ISO 9001:2015 re-certification audit, 12-13/11/2026). Read-only: it touches
// no data. Shown once per browser tab session, before the dashboard (which
// keeps loading behind it). Add ?sambutan=1 to the URL to show it on any day
// while a poster is set, for checking how it looks.
//
// No poster is set now (WELCOME = null): the audit poster and its image were
// removed after the visit, since a file in images/ stays reachable by its
// URL. For the next visit, put the image in images/ and set WELCOME to:
//   {
//     key: 'lawatan-xyz-2027',          // new key, so it shows again
//     from: '2027-03-01', until: '2027-03-02',   // device's local day, both ends included
//     image: 'images/sambutan-xyz-2027.webp',     // 1414 x 2000 (or the same ratio)
//     kicker: 'Lawatan ... · Isnin, 01/03/2027',
//     title: 'Selamat datang ke Pusat Alumni UPSI',
//     text: 'Terima kasih atas kunjungan sempena ...',
//     note: 'Prestasi KPI Pusat Alumni 2027',
//     alt: 'The words printed on the poster, for screen readers'
//   }
// Title and text show beside the poster on wide landscape screens; phones
// show the kicker and the button only (the title stays for screen readers).
// After the visit, delete the image and set WELCOME back to null.

import { syncBodyScrollLock } from './ui.js';

const WELCOME = null;

const seenKey = () => 'welcome_seen_' + WELCOME.key;

// sessionStorage can throw (private mode, blocked site data); then the poster
// simply shows on each load during the window.
const seen = () => { try { return !!sessionStorage.getItem(seenKey()); } catch (_) { return false; } };
const rememberSeen = () => { try { sessionStorage.setItem(seenKey(), '1'); } catch (_) {} };

const localDay = (d) => d.getFullYear() + '-'
    + String(d.getMonth() + 1).padStart(2, '0') + '-'
    + String(d.getDate()).padStart(2, '0');

function forcedByUrl() {
    try { return new URLSearchParams(location.search).get('sambutan') === '1'; } catch (_) { return false; }
}

export function initWelcome() {
    if (!WELCOME) return;
    const overlay = document.getElementById('welcome-overlay');
    const poster = document.getElementById('welcome-poster');
    const enterBtn = document.getElementById('welcome-enter-btn');
    if (!overlay || !poster || !enterBtn) return;

    const today = localDay(new Date());
    const inWindow = today >= WELCOME.from && today <= WELCOME.until;
    if (!forcedByUrl() && (!inWindow || seen())) return;

    const setText = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
    setText('welcome-kicker', WELCOME.kicker);
    setText('welcome-title', WELCOME.title);
    setText('welcome-text', WELCOME.text);
    setText('welcome-note', WELCOME.note);

    // The image is only requested when the poster is due, never on other days
    poster.alt = WELCOME.alt;
    poster.src = WELCOME.image;
    const backdrop = overlay.querySelector('.welcome-backdrop');
    if (backdrop) backdrop.style.backgroundImage = `url("${WELCOME.image}")`;

    // Counted as seen once shown, so every way of closing it (button, a click
    // beside the poster, or Escape via the shared handler in ui.js) holds
    // for the rest of the session.
    rememberSeen();
    overlay.classList.remove('hidden');
    syncBodyScrollLock();
    enterBtn.focus({ preventScroll: true });

    const close = () => {
        overlay.classList.add('hidden');
        syncBodyScrollLock();
    };
    enterBtn.addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
        // Empty space only: the poster and the words do not close it
        if (e.target === overlay || e.target.classList.contains('welcome-stage')
            || e.target.classList.contains('welcome-backdrop')) close();
    });
}
