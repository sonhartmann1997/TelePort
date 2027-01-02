import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const readMod = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function computeEffectiveScales(opts: {
  width: number;
  isTv: boolean;
  all: number;
  text: number;
  cover: number;
  menu: number;
}) {
  const { width: w, isTv: isTvDev } = opts;
  const desktopCinemaBoost = isTvDev
    ? (w >= 1600 ? 1.18 : (w >= 1200 ? 1.0 : 0.85))
    : (w >= 900 ? 1.42 : (w >= 700 ? 1.15 : 1.0));
  const sAll = Math.min(1.65, Math.max(0.65, Number(opts.all || 100) / 100));
  const sText = Math.min(1.65, Math.max(0.7, Number(opts.text || 100) / 100));
  const sCover = Math.min(1.85, Math.max(0.65, Number(opts.cover || 100) / 100));
  const sMenu = Math.min(1.55, Math.max(0.7, Number(opts.menu || 100) / 100));
  const menuBoost = isTvDev ? Math.min(1.05, desktopCinemaBoost) : Math.min(1.22, desktopCinemaBoost);
  const clampScale = (val: number, minV: number, maxV: number) => Math.min(maxV, Math.max(minV, val));
  const effAll = clampScale(sAll * desktopCinemaBoost, 0.72, isTvDev ? 1.56 : (w >= 900 ? 1.88 : 1.52));
  const effText = clampScale(sText * sAll * desktopCinemaBoost, 0.78, isTvDev ? 1.58 : (w >= 900 ? 1.98 : 1.56));
  const effCover = clampScale(sCover * sAll * desktopCinemaBoost, 0.68, isTvDev ? 1.85 : (w >= 900 ? 2.30 : 1.72));
  const effMenu = clampScale(sMenu * sAll * menuBoost, 0.78, isTvDev ? 1.38 : (w >= 900 ? 1.48 : 1.32));
  const effTopbar = clampScale(
    sMenu * (0.72 + 0.28 * sAll) * Math.min(1.10, menuBoost),
    0.80,
    w >= 1100 ? 1.32 : (w >= 700 ? 1.22 : (w >= 540 ? 1.12 : 1.06))
  );
  const effBadge = clampScale(0.86 + (effText - 1) * 0.34, 0.78, 1.32);
  return { effAll, effText, effCover, effMenu, effTopbar, effBadge };
}

test('UI scale soft-capping stays strictly bounded across extreme Desktop, Mobile & TV combos', () => {
  const cases = [
    { name: 'desktop-min', width: 1440, isTv: false, all: 65, text: 70, cover: 65, menu: 70 },
    { name: 'desktop-100', width: 1440, isTv: false, all: 100, text: 100, cover: 100, menu: 100 },
    { name: 'desktop-max', width: 1440, isTv: false, all: 160, text: 160, cover: 160, menu: 160 },
    { name: 'mobile-min', width: 390, isTv: false, all: 65, text: 70, cover: 65, menu: 70 },
    { name: 'mobile-max', width: 390, isTv: false, all: 160, text: 160, cover: 160, menu: 160 },
    { name: 'tv-960-max', width: 960, isTv: true, all: 160, text: 160, cover: 160, menu: 160 },
    { name: 'mixed-stress', width: 1280, isTv: false, all: 100, text: 160, cover: 65, menu: 160 },
  ];

  for (const c of cases) {
    const r = computeEffectiveScales(c);
    assert.ok(r.effAll >= 0.72 && r.effAll <= 1.88, `${c.name}: effAll out of bounds (${r.effAll})`);
    assert.ok(r.effText >= 0.78 && r.effText <= 1.98, `${c.name}: effText out of bounds (${r.effText})`);
    assert.ok(r.effCover >= 0.68 && r.effCover <= 2.30, `${c.name}: effCover out of bounds (${r.effCover})`);
    assert.ok(r.effMenu >= 0.78 && r.effMenu <= 1.48, `${c.name}: effMenu out of bounds (${r.effMenu})`);
    assert.ok(r.effTopbar >= 0.80 && r.effTopbar <= 1.32, `${c.name}: effTopbar out of bounds (${r.effTopbar})`);
    assert.ok(r.effBadge >= 0.78 && r.effBadge <= 1.32, `${c.name}: effBadge out of bounds (${r.effBadge})`);
  }

  // Mobile narrow viewport keeps topbar tight at 160% so search bar is never crushed
  const mobMax = computeEffectiveScales({ width: 390, isTv: false, all: 160, text: 160, cover: 160, menu: 160 });
  assert.ok(mobMax.effTopbar <= 1.06, `narrow mobile effTopbar must stay <= 1.06, got ${mobMax.effTopbar}`);
});

test('Worker CSS & JS modules enforce harmonized typography, refined outlines, and universal no-bleed guards', () => {
  const m8a1 = readMod('worker-modules/08a-1-tma-auth-shell-base.js');
  const m8a2 = readMod('worker-modules/08a-2-tma-css-cinema-vars.js');
  const m8b1 = readMod('worker-modules/08b-1-tma-css-hero-player.js');
  const m8b2 = readMod('worker-modules/08b-2-tma-css-detail-modals-tv.js');
  const m8b3 = readMod('worker-modules/08b-3-tma-css-polish-body-shell.js');
  const m8c2 = readMod('worker-modules/08c-2-tma-js-sidebar-filters-media.js');

  // Scale tokens & automatic sticky header resync
  assert.ok(m8c2.includes('--scale-topbar') && m8c2.includes('--scale-badge'));
  assert.ok(m8c2.includes('syncStickyHeaderCssVars()'));
  assert.ok(m8a1.includes('--tp-fs-menu:') && m8a1.includes('--tp-ctrl-h:'));

  // No-bleed grid track clamping across Desktop, Mobile, TV, Sidebar, and Person Spotlight
  assert.ok(m8b1.includes('minmax(min(100%, calc(136px * var(--scale-cover))), 1fr)'));
  assert.ok(m8a1.includes('minmax(min(100%,'));
  assert.ok(m8a2.includes('minmax(min(100%, calc(122px * var(--scale-menu))), 1fr)'));
  assert.ok(m8b2.includes('minmax(min(100%, calc(132px * var(--scale-cover))), 1fr)'));

  // Badge collision guard on small covers
  assert.ok(m8b1.includes('max-width: calc(100% - 42px)'));

  // Refined hover/focus outlines & Fire TV 0-shadow compliance
  assert.ok(m8b1.includes('outline-offset: -2px'));
  assert.ok(m8b3.includes('UNIVERSAL SCALE HARMONIZATION, REFINED OUTLINES & NO-BLEED GUARD'));
  assert.ok(m8b3.includes('outline-offset: -3px !important;'));
  assert.ok(m8b3.includes('box-shadow: none !important;'));

  // Header dropdowns must NOT be clipped by overflow: hidden on header#topUnifiedBar
  const headerBlock = m8a2.match(/header\s*\{[^}]*\}/);
  assert.ok(headerBlock && !/overflow\s*:\s*hidden/.test(headerBlock[0]), 'header must not clip dropdown children with overflow: hidden');
});

test('Unified per-theme hover borders, status trigger border, theme-aware skeletons & anti-CLS loading locks', () => {
  const m8a1 = readMod('worker-modules/08a-1-tma-auth-shell-base.js');
  const m8a2 = readMod('worker-modules/08a-2-tma-css-cinema-vars.js');
  const m8b1 = readMod('worker-modules/08b-1-tma-css-hero-player.js');
  const m8b3 = readMod('worker-modules/08b-3-tma-css-polish-body-shell.js');
  const m8c2 = readMod('worker-modules/08c-2-tma-js-sidebar-filters-media.js');

  // Unified semantic per-theme hover & skeleton tokens across Dark, Light, and Cyberpunk
  assert.ok(m8a1.includes('--tp-hover-border:'), 'missing --tp-hover-border token');
  assert.ok(m8a1.includes('--tp-hover-bg:'), 'missing --tp-hover-bg token');
  assert.ok(m8a1.includes('--tp-hover-accent:'), 'missing --tp-hover-accent token');
  assert.ok(m8a1.includes('--tp-skeleton-base:'), 'missing --tp-skeleton-base token');
  assert.ok(m8a1.includes('scrollbar-gutter: stable;'), 'html must reserve scrollbar-gutter to prevent horizontal jumps');

  // Cyberpunk calmed to unified Electric Cyan primary accent (no hot-pink border clash)
  const cyberBlock = m8a1.match(/body\[data-theme="cyberpunk"\]\s*\{[^}]*\}/);
  assert.ok(cyberBlock && cyberBlock[0].includes('--accent-primary: #00d8f0'), 'cyberpunk --accent-primary should be unified calm cyan');

  // Status trigger keeps permanent 1px transparent border + crisp themed hover border (zero jump, clear feedback)
  assert.ok(m8b3.includes('.tp-status-slim-trigger {') && m8b3.includes('border: 1px solid transparent;'));
  assert.ok(m8b3.includes('.tp-status-slim-trigger:hover {') && m8b3.includes('border-color: var(--tp-hover-border'));
  assert.ok(m8b3.includes('.tp-status-slim-btn.is-subtle {'), '.tp-status-slim-btn.is-subtle base rule must exist');

  // Light mode genre trigger hover must NOT flip to harsh solid #0369a1 block
  assert.ok(!m8b3.includes('.search-genre-trigger-btn:hover {\n          background: #0369a1'), 'light genre hover must stay calm');

  // Theme-aware skeletons + poster loading background + reduced-motion + top progress bar + container height lock
  assert.ok(m8b1.includes('var(--tp-skeleton-base'), 'skeletons & poster images must use theme-aware --tp-skeleton-base');
  assert.ok(!m8b1.includes('object-fit: cover;\n        background: #0f172a;'), 'poster img must not flash dark #0f172a in Light theme');
  assert.ok(m8a2.includes('.tp-top-load-progress') && m8a2.includes('prefers-reduced-motion: reduce'), 'missing top progress bar or reduced-motion guard');
  assert.ok(m8b1.includes('.skeleton-poster::after,') && m8b1.includes('prefers-reduced-motion: reduce'), 'skeleton shimmer must respect prefers-reduced-motion');
  assert.ok(m8b3.includes('id="tpTopLoadProgressBar"'), 'missing #tpTopLoadProgressBar element in header');
  assert.ok(m8b3.includes('tp-skeleton-status-row'), 'initial skeleton must display clear loading status indicator');
  assert.ok(m8c2.includes('tp-is-loading'), 'setBusyState must toggle body.tp-is-loading');

  // Detail/Stream/Genre overlays unified onto --tp-hover-border
  const m8b2 = readMod('worker-modules/08b-2-tma-css-detail-modals-tv.js');
  assert.ok(m8a2.includes('.genre-overlay-chip:hover {') && m8a2.includes('border-color: var(--tp-hover-border'), 'genre chip hover must use unified token');
  assert.ok(m8b2.includes('.btn-stream-clean:hover {') && m8b2.includes('border-color: var(--tp-hover-border'), 'stream button hover must use unified token');
});

test('Zero unsafe fixed-px grid tracks and full Light/Cyberpunk contrast + text-bleed guards', () => {
  const cssFiles = [
    'worker-modules/08a-1-tma-auth-shell-base.js',
    'worker-modules/08a-2-tma-css-cinema-vars.js',
    'worker-modules/08b-1-tma-css-hero-player.js',
    'worker-modules/08b-2-tma-css-detail-modals-tv.js',
    'worker-modules/08b-3-tma-css-polish-body-shell.js',
  ];
  for (const f of cssFiles) {
    const content = readMod(f);
    assert.ok(
      !/minmax\(\s*\d+px\s*,/.test(content),
      `${f} contains an unclamped minmax(fixedPx, ...) grid track that can overflow narrow viewports`
    );
  }

  const m8a1 = readMod('worker-modules/08a-1-tma-auth-shell-base.js');
  const m8a2 = readMod('worker-modules/08a-2-tma-css-cinema-vars.js');
  const m8b1 = readMod('worker-modules/08b-1-tma-css-hero-player.js');
  const m8b2 = readMod('worker-modules/08b-2-tma-css-detail-modals-tv.js');
  const m8b3 = readMod('worker-modules/08b-3-tma-css-polish-body-shell.js');

  // Light Mode readability fixes for banners, autocomplete typo, translated toggle, delivery chips & facts
  assert.ok(m8a2.includes('body[data-theme="light"] .search-typo-banner'), 'missing Light Mode .search-typo-banner');
  assert.ok(m8a2.includes('body[data-theme="light"] .ac-item-typo-word'), 'missing Light Mode .ac-item-typo-word');
  assert.ok(m8a2.includes('body[data-theme="light"] .tp-vip-alert-banner'), 'missing Light Mode .tp-vip-alert-banner');
  assert.ok(m8b1.includes('body[data-theme="light"] .desc-translate-btn.is-translated'), 'missing Light Mode .desc-translate-btn.is-translated');
  assert.ok(m8b1.includes('body[data-theme="light"] .detail-delivery-chip-btn.is-open'), 'missing Light Mode .detail-delivery-chip-btn.is-open');
  assert.ok(m8b2.includes('body[data-theme="light"] .detail-fact-status {'), 'missing Light Mode plain .detail-fact-status');
  assert.ok(m8b2.includes('body[data-theme="light"] .detail-sticky-mini-left .hero-badge'), 'missing Light Mode sticky mini-header .hero-badge');
  assert.ok(m8b2.includes('body[data-theme="light"] .ep-ghost-btn.admin-remap-btn'), 'missing Light Mode .ep-ghost-btn.admin-remap-btn');
  assert.ok(m8b3.includes('body[data-theme="light"] .detail-sticky-mini-header .detail-btn-glass.teaser-active'), 'missing Light Mode sticky teaser-active');
  assert.ok(m8a1.includes('.tp-overlay-card, .tp-acc-modal') && m8a1.includes('[style*="color:#bae6fd"]'), 'inline Light Mode guard must cover overlay cards & #bae6fd');

  // Cyberpunk consistency overrides + Fire TV 0-shadow preservation
  assert.ok(m8a2.includes('body[data-theme="cyberpunk"] .tp-vip-alert-banner'), 'missing Cyberpunk .tp-vip-alert-banner');
  assert.ok(m8b1.includes('body[data-theme="cyberpunk"] .detail-delivery-chip-btn.is-open'), 'missing Cyberpunk .detail-delivery-chip-btn.is-open');
  assert.ok(m8b3.includes('body[data-theme="cyberpunk"] :is(.detail-credits-drawer, .detail-credits-glass-strip, .tp-kb-help-section)'), 'missing Cyberpunk detail-credits & kb-help');
  assert.ok(m8b3.includes('.tp-kb-help-section, .detail-credits-drawer, .ac-item'), 'Fire TV Cyberpunk 0-shadow guard must cover newly styled Cyberpunk panels');

  // Clamped 2:3 card overlay fonts, sidebar rail badges, settings cards & universal wrapping/bleed guards
  assert.ok(m8a2.includes('.sidebar-drawer.has-subpanel .sidebar-body .sidebar-menu-row.active .sidebar-menu-row-right'), 'active sidebar rail badge must be clamped');
  assert.ok(m8a2.includes('.sidebar-menu-row-right {\n        display: inline-flex;') && m8a2.includes('font-size: clamp(9.5px, calc(11px * var(--scale-text)), 13.5px);'), 'sidebar-menu-row-right font-size must be clamped');
  assert.ok(m8a2.includes('body[data-theme="light"] .rm-filter-toggle-btn.is-active'), 'missing Light Mode .rm-filter-toggle-btn.is-active');
  assert.ok(m8a2.includes('body[data-theme="light"] .rm-az-toggle-btn.is-active'), 'missing Light Mode .rm-az-toggle-btn.is-active');
  assert.ok(m8a2.includes('body[data-theme="light"] .rm-az-chip.active'), 'missing Light Mode .rm-az-chip.active');
  assert.ok(m8b1.includes('.shortcut-cheat-grid {') && m8b1.includes('.shortcut-cheat-card {'), 'missing base CSS for .shortcut-cheat-grid/.shortcut-cheat-card');
  assert.ok(m8b1.includes('.panel-box .btn {') && m8b1.includes('white-space: normal;'), '.panel-box .btn must wrap to prevent narrow smartphone bleed');
  assert.ok(m8b2.includes('.detail-sticky-mini-left .hero-badge {\n        font-size: clamp('), 'sticky mini-header hero-badge must be clamped');
  assert.ok(m8b2.includes('.detail-cast-name {\n        font-size: clamp('), 'detail-cast-name font-size must be clamped');
  assert.ok(m8b2.includes('.detail-sim-title {\n        font-size: clamp('), 'detail-sim-title font-size must be clamped');
  assert.ok(m8b3.includes('width: min(540px, 100%);'), 'tp-vault-banner must use responsive min(540px, 100%) width');
  assert.ok(m8b3.includes('body[data-theme="cyberpunk"] .shortcut-cheat-card'), 'missing Cyberpunk .shortcut-cheat-card');
  assert.ok(m8b3.includes('body[data-theme="cyberpunk"] .worlds-portal-tray'), 'missing Cyberpunk .worlds-portal-tray');
  assert.ok(m8b3.includes('body[data-theme="cyberpunk"] .tp-antispam-hud-card'), 'missing Cyberpunk .tp-antispam-hud-card');
  assert.ok(m8b3.includes('overflow-wrap: anywhere;') && m8b3.includes('.stream-raw-filename'), 'universal no-bleed guard must cover stream filenames & wrapping containers');
});


