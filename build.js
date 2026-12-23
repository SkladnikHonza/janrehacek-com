#!/usr/bin/env node
/**
 * build.js — file-based listings generator (categories: pronajem / prodej / investicni)
 *
 * Folder structure: images/listings/{type}/{slug}/
 *   - info.md       YAML frontmatter + Markdown body
 *   - 01-uvodni.jpg cover photo (preferred name)
 *   - 01.jpg ...    additional gallery photos
 *   - _nahled/      smaller JPEG copies of every photo (<name>-800.jpg, <name>-320.jpg).
 *                   Created automatically when the build runs on a Mac (sips);
 *                   commit them together with the photos.
 *
 * Cover lookup order:
 *   1) 01-uvodni.jpg (or .jpeg / .png / .webp)
 *   2) first alphabetically sorted image — with warning
 *
 * Gallery = ALL image files in the folder (including the cover).
 *
 * Generates:
 *   - nabidka/index.html, nabidka/{pronajem,prodej}/index.html   listing indexes
 *   - nabidka/{pronajem,prodej}/{slug}/index.html                detail pages
 *   - investors/index.html, investors/{slug}/index.html          investor landing + details
 *   - index.html — ONLY the block between <!-- NABIDKY:START --> and <!-- NABIDKY:END -->
 *   - sitemap.xml
 *   - dist/        the deployable site: public files only, local asset URLs get ?v=<hash>
 *
 * The build stops (exit 1) when an info.md has an empty field, an unknown
 * "## heading", or no title/price — so a broken listing never reaches the web.
 *
 * Zero npm dependencies. Run: `node build.js`
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const { execFileSync } = require('child_process');

// ===== CONFIG =====
const ROOT = __dirname;
const LISTINGS_DIR = path.join(ROOT, 'images', 'listings');
const TEMPLATES_DIR = path.join(ROOT, '_templates');
const SITEMAP_PATH = path.join(ROOT, 'sitemap.xml');
const HOMEPAGE_PATH = path.join(ROOT, 'index.html');
const DIST_DIR = path.join(ROOT, 'dist');
const GENERATED_DIRS = ['nabidka', 'investors', 'realizace'];   // wiped and regenerated on every build
const SITE_URL = 'https://www.janrehacek.com';

const TYPES = ['pronajem', 'prodej', 'investicni'];   // recognized listing categories
const IMG_EXT = /\.(jpe?g|png|webp)$/i;
const COVER_NAME = /^01-uvodni\.(jpe?g|png|webp)$/i;
// Půdorys nepatří mezi fotky — vypadal by jako špatně vyfocený pokoj.
// Stačí ho pojmenovat pudorys.jpg (nebo pudorys-2.jpg, když je pater víc).
const PUDORYS_NAME = /^pudorys(-\d+)?\.(jpe?g|png|webp)$/i;
// Film o nemovitosti: film.mp4 a k němu úvodní snímek film.jpg.
// Snímek do galerie nespadne, je to jen obrázek před spuštěním videa.
const VIDEO_FILE = 'film.mp4';
const VIDEO_POSTER = /^film\.(jpe?g|png|webp)$/i;

// Smaller copies of every listing photo: width → JPEG quality.
const VARIANT_DIR = '_nahled';
const VARIANTS = { 800: 72, 320: 70 };

// Frontmatter keys that may hold a map (indented "key: value" lines under them).
// Fotky stavu PŘED (realizace): pred-01.jpg, pred-kuchyne.jpg … — mimo galerii.
const PRED_NAME = /^pred[-_]/i;

const MAP_FIELDS = new Set(['info_extra', 'investment_case', 'realizace']);

const AVAILABLE = new Set(['nova', 'aktivni']);      // counted as "aktivní / aktuální"
const CLOSED = new Set(['prodano', 'pronajato']);    // noindex + left out of sitemap
// Co patri POD delici caru na vypisech. Je to sirsi nez CLOSED: rezervovana
// nemovitost se uz koupit neda, ale porad je vlastni nabidka — zustava proto
// v sitemape a v indexu, jen se nemota mezi dostupnymi.
const ZA_CAROU = new Set(['rezervovano', 'prodano', 'pronajato']);

// Languages that should translate every L.* / T.* key (Czech is the HTML default).
const I18N_LANGS = ['sk', 'en', 'de', 'fr', 'it', 'es', 'pl', 'ru', 'ja', 'zh'];

const HOMEPAGE_FEATURED_MAX = 3;
const DEFAULT_CTA = 'Domluvit prohlídku';

const STATIC_ROUTES = ['/', '/about', '/services', '/investicni-strategie', '/housio', '/pro-maklere', '/rekonstrukce', '/odhad-ceny', '/investors', '/references', '/nabidka', '/contact', '/ochrana-osobnich-udaju'];

// Per-type output configuration for DETAIL pages.
//   outputBase — path under ROOT (and URL path) where `{slug}/index.html` lives
//   template   — which template file in _templates/ to use
const DETAIL_OUTPUT = {
    pronajem:   { outputBase: 'nabidka/pronajem', template: 'listing-detail.html' },
    prodej:     { outputBase: 'nabidka/prodej',   template: 'listing-detail.html' },
    investicni: { outputBase: 'investors',        template: 'listing-detail-investor.html' },
};

// Index pages to generate (each filters listings by type or shows all).
//   outputBase — path under ROOT (and URL path) where `index.html` lives
//   filter     — null = all 'nabidka' types; 'investicni' etc. = single type
//   title      — <title> / og:title (≤ 60 chars)
//   describe   — builds the meta description from the page's available listings
const INDEX_PAGES = [
    { outputBase: 'nabidka',          filter: null,         tab: 'vse',      template: 'listing-index.html',
      eyebrow_key: 'listings.eyebrow.all',  h1_key: 'listings.h1.all',  eyebrow: 'Nabídka nemovitostí',  h1: 'Aktuální nabídka <em>nemovitostí.</em>',
      title: 'Nabídka nemovitostí v Moravskoslezském kraji | Jan Řeháček', describe: describeAll },
    { outputBase: 'nabidka/pronajem', filter: 'pronajem',   tab: 'pronajem', template: 'listing-index.html',
      eyebrow_key: 'listings.eyebrow.rent', h1_key: 'listings.h1.rent', eyebrow: 'Pronájem nemovitostí', h1: 'Aktuální <em>pronájmy.</em>',
      title: 'Pronájem bytů v Moravskoslezském kraji | Jan Řeháček', describe: describeRent },
    { outputBase: 'nabidka/prodej',   filter: 'prodej',     tab: 'prodej',   template: 'listing-index.html',
      eyebrow_key: 'listings.eyebrow.sale', h1_key: 'listings.h1.sale', eyebrow: 'Prodej nemovitostí',   h1: 'Aktuální nabídka <em>k prodeji.</em>',
      title: 'Prodej bytů a domů — Ostrava, Karviná a okolí | Jan Řeháček', describe: describeSale },
    { outputBase: 'investors',        filter: 'investicni', tab: null,       template: 'investors-landing.html',
      eyebrow_key: 'listing.investicni.eyebrow', h1_key: 'listing.investicni.heading', eyebrow: 'INVESTIČNÍ PŘÍLEŽITOSTI', h1: 'Investiční příležitosti pro vážné <em>investory.</em>',
      title: 'Investiční nemovitosti — Ostrava a Karviná | Jan Řeháček', describe: describeInvest },
];

// Card badge type label (CZ default; i18n keys: listings.type.{rent,sale,invest})
const TYPE_LABEL = { pronajem: 'PRONÁJEM', prodej: 'PRODEJ',     investicni: 'INVESTICE' };
const TYPE_I18N  = { pronajem: 'listings.type.rent', prodej: 'listings.type.sale', investicni: 'listings.type.invest' };

// Status sorting + presentation
// Nabidky, kterym chybi skutecna trida z PENB a jedou na zakonne nahradni G.
const chybiPENB = [];

const STATUS_ORDER = ['nova', 'aktivni', 'rezervovano', 'prodano', 'pronajato'];
const STATUS_CARD_LABEL = {
    nova:         'NOVÁ NABÍDKA',
    aktivni:      null,            // active = use available_from or "AKTUÁLNÍ"
    rezervovano:  'REZERVOVÁNO',
    pronajato:    'PRONAJATO',
    prodano:      'PRODÁNO',
};
const STATUS_I18N = {
    nova:         'listings.status.new',
    aktivni:      null,
    rezervovano:  'listings.status.reserved',
    pronajato:    'listings.status.rented',
    prodano:      'listings.status.sold',
};
const STATUS_CLASS = {
    nova:         'status-active',
    aktivni:      'status-active',
    rezervovano:  'status-reserved',
    pronajato:    'status-closed',
    prodano:      'status-closed',
};

// Icon mapping for spec cards
const SPEC_ICONS = {
    'Rok rekonstrukce':     '⌂',
    'Energetická třída':    '⚡',
    'Výtah':                '⇕',
    'Sklep':                '▦',
    'Balkon':               '◐',
    'Balkon / lodžie':      '◐',
    'Lodžie':               '◐',
    'Parkování':            '⌭',
    'Parking':              '⌭',
    'Garáž':                '⌭',
    'Orientace':            '☀',
    'Vybavení':             '✓',
    'Typ stavby':           '⌂',
    'Vlastnictví':          '◊',
    'Stav':                 '✦',
    'Podlahové vytápění':   '♨',
    'Kuchyňská linka':      '⌂',
    'Koupelna':             '◐',
    'Okna':                 '⊞',
    'Podlahy':              '▦',
    'Omítky':               '✦',
    'Rozvody':              '⚡',
};

// Recognized body section headings (aliases → canonical). Any other "## heading" fails the build.
const SECTION_ALIASES = {
    'O této nemovitosti':   'description',
    'O nemovitosti':        'description',
    'Popis':                'description',
    'Vybavení a stav':      'specs',
    'Specifikace':          'specs',
    'Podmínky pronájmu':    'rental_terms',  // currently unused (data lives in sidebar)
    'Hlavní výhody projektu': 'highlights',
    'Investiční záměr':       'investment_intent',
    'Stav nemovitosti':       'state_description',
    'Investiční potenciál':   'investment_case_md',  // markdown body fallback if frontmatter map absent
    // Realizace: výsledek prodeje/pronájmu pod nadpisem ### Výsledek
    'Příběh realizace':       'realizace_pribeh',
};

// ===== HELPERS =====
function escapeHtml(s) {
    if (s == null) return '';
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/**
 * Shared-term i18n attribute for short panel/spec labels & values.
 * Returns ` data-i18n="T.<text>"` only for texts containing a real word
 * (≥3 letters); pure numbers/units/prices (56 m², 3+1, 2 390 000 Kč) get no
 * key and keep the Czech default in every language. Skips texts with chars
 * unsafe for an attribute/key.
 */
function ti(text) {
    if (text == null) return '';
    const s = String(text);
    if (/["<>&]/.test(s)) return '';
    // Krátké údaje typu „5. NP“ nebo „až 7,28 %“ se taky překládají.
    if (!/\p{L}{3,}/u.test(s) && !/\bNP\b|^(až|cca|od|do) /u.test(s)) return '';
    return ` data-i18n="T.${s}"`;
}

/** Minimal YAML frontmatter parser. */
function parseFrontmatter(src) {
    const m = src.match(/^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n([\s\S]*)$/);
    if (!m) throw new Error('chybí úvodní blok mezi řádky --- (YAML frontmatter)');
    const data = {};
    let currentMap = null;
    for (const line of m[1].split(/\r?\n/)) {
        if (!line.trim() || line.trim().startsWith('#')) continue;
        if (/^\s{2,}/.test(line) && currentMap) {
            const nm = line.trim().match(/^([^:]+):\s*(.*)$/);
            if (nm) {
                let v = nm[2].trim();
                if ((v.startsWith('"') && v.endsWith('"')) ||
                    (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
                currentMap[nm[1].trim()] = v;
            }
            continue;
        }
        const tm = line.match(/^([a-z_][a-z0-9_]*):\s*(.*)$/);
        if (!tm) continue;
        const key = tm[1];
        let val = tm[2].trim();
        if (val === '') { data[key] = {}; currentMap = data[key]; continue; }
        currentMap = null;
        if ((val.startsWith('"') && val.endsWith('"')) ||
            (val.startsWith("'") && val.endsWith("'"))) {
            val = val.slice(1, -1);
        }
        data[key] = val;
    }
    return { data, body: m[2] };
}

/** Split Markdown body by H2 headings; map heading → canonical key via SECTION_ALIASES. */
function parseSections(body) {
    const sections = {};
    const headings = [];
    if (!body) return { sections, headings };
    const parts = body.split(/^##\s+/m);
    for (let i = 1; i < parts.length; i++) {
        const [heading, ...rest] = parts[i].split('\n');
        const h = heading.trim();
        headings.push(h);
        const canonical = SECTION_ALIASES[h];
        if (canonical) sections[canonical] = rest.join('\n').trim();
    }
    return { sections, headings };
}

/** Minimal markdown inline: **bold** + *italic* + escape. Safe for body prose. */
function renderInline(s) {
    let out = escapeHtml(s);
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
    return out;
}

function renderDescription(text, i18nKey) {
    if (!text) return '';
    const ps = text.split(/\n\s*\n/)
        .map(p => p.trim()).filter(Boolean)
        .map(p => '                <p>' + renderInline(p) + '</p>')
        .join('\n');
    if (!i18nKey) return ps;
    return `            <div data-i18n-html="${i18nKey}">\n${ps}\n            </div>`;
}

function parseSpecs(text) {
    if (!text) return [];
    return text.split('\n')
        .map(l => l.trim())
        .filter(l => l.startsWith('-'))
        .map(l => {
            const m = l.match(/^-\s*\**\s*([^:*]+?)\s*\**\s*:\s*(.*)$/);
            return m ? { label: m[1].trim(), value: m[2].trim() } : null;
        })
        .filter(Boolean);
}

function renderSpecCards(specs) {
    if (!specs.length) return '            <!-- No spec entries -->';
    return specs.map(s => {
        const icon = SPEC_ICONS[s.label] || '⌂';
        return `            <div class="listing-spec-card">
                <div class="listing-spec-icon">${icon}</div>
                <div class="listing-spec-label"${ti(s.label)}>${escapeHtml(s.label)}</div>
                <div class="listing-spec-value"${ti(s.value)}>${escapeHtml(s.value)}</div>
            </div>`;
    }).join('\n');
}

// Canonical info-panel labels → i18n keys (CZ default text is the literal map key).
// Custom info_extra keys from info.md fall through as shared terms (T.*).
const INFO_LABEL_I18N = {
    'Dispozice':   'listings.info.disposition',
    'Plocha':      'listings.info.area',
    'Patro':       'listings.info.floor',
    'Typ stavby':  'listings.info.buildingType',
    'Vlastnictví': 'listings.info.ownership',
    'Stav':        'listings.info.condition',
    'Energetická třída': 'listings.info.energyClass',
    'Lokalita':    'listings.info.location',
};

/**
 * Investicni info panel — investment-oriented sidebar with property metrics.
 * Layout: large price → state badge → property metrics.
 */
function renderInvestorInfoPanel(l) {
    const rows = [];
    if (l.price_per_sqm)        rows.push(['Cena za m²',           l.price_per_sqm, 'listings.info.pricePerSqm']);
    if (l.size_total)           rows.push(['Celková plocha',       l.size_total,    'listings.info.areaTotal']);
    if (l.units != null && l.units !== '') rows.push(['Bytové jednotky', String(l.units), 'listing.detail.units']);
    if (l.occupancy)            rows.push(['Obsazenost',            l.occupancy,     'listings.info.occupancy']);
    if (l.energy_class)         rows.push(['Energetická třída',    l.energy_class,  'listings.info.energyClass']);
    if (l.info_extra && typeof l.info_extra === 'object') {
        for (const k of Object.keys(l.info_extra)) rows.push([k, l.info_extra[k]]);
    }
    if (l.declaration_of_owner) rows.push(['Prohlášení vlastníka',  l.declaration_of_owner, 'listing.detail.declaration']);
    if (l.location_long)        rows.push(['Lokalita',              l.location_long, 'listings.info.location']);

    const rowsHtml = rows.map(([label, value, key]) =>
        `                    <div class="listing-info-row">
                        <span class="listing-info-label"${key ? ` data-i18n="${key}"` : ti(label)}>${escapeHtml(label)}</span>
                        <span class="listing-info-value"${ti(value)}>${escapeHtml(value)}</span>
                    </div>`
    ).join('\n');

    // The badge text comes from info.md (e.g. "Po rekonstrukci" / "K rekonstrukci"),
    // so it is translated as a shared term — never through a fixed key.
    const stateBadge = l.state
        ? `                <div class="listing-info-state-row">
                    <span class="listing-info-label" data-i18n="listing.detail.state.label">Stav nemovitosti</span>
                    <span class="listing-info-state-badge"${ti(l.state)}>${escapeHtml(l.state)}</span>
                </div>`
        : '';

    return `                <div class="listing-info-pricelabel" data-i18n="listings.info.priceLabel.invest">Cena</div>
                <div class="listing-info-price">${escapeHtml(l.price || 'Cena na vyžádání')}</div>
${stateBadge}
                <div class="listing-info-table">
${rowsHtml}
                </div>`;
}

/** Highlights bullet-list section (parsed from `## Hlavní výhody projektu` body). */
function renderHighlights(text, i18nKey) {
    if (!text) return '';
    const items = text.split('\n')
        .map(l => l.trim())
        .filter(l => l.startsWith('-'))
        .map(l => '                    <li>' + escapeHtml(l.replace(/^-\s*/, '')) + '</li>')
        .join('\n');
    if (!items) return '';
    const hlAttr = i18nKey ? ` data-i18n-html="${i18nKey}"` : '';
    return `        <section class="listing-highlights-section">
            <div class="container">
                <h2 class="section-title" data-i18n="listing.detail.highlights.title">Hlavní výhody projektu</h2>
                <ul class="listing-highlights"${hlAttr}>
${items}
                </ul>
            </div>
        </section>`;
}

/** Investment-case dark box (uses frontmatter investment_case map). */
function renderInvestmentCase(ic) {
    if (!ic || typeof ic !== 'object') return '';
    const rows = [];
    // gross_margin = estimated resale − purchase price; renovation costs are NOT deducted,
    // so it must not be called "marže".
    if (ic.buy_price_per_sqm)    rows.push(['Cena za m² (nákup)',                     ic.buy_price_per_sqm,    false, 'listing.detail.ic.buy']);
    if (ic.market_price_per_sqm) rows.push(['Tržní cena za m² po rekonstrukci',       ic.market_price_per_sqm, false, 'listing.detail.ic.market']);
    if (ic.estimated_resale)     rows.push(['Předpokládaná prodejní cena',            ic.estimated_resale,     false, 'listing.detail.ic.resale']);
    if (ic.gross_margin)         rows.push(['Rozdíl proti odhadované prodejní ceně',  ic.gross_margin,         true,  'listing.detail.ic.diff']);
    if (!rows.length) return '';
    const rowsHtml = rows.map(([label, value, highlight, key]) =>
        `                    <div class="investment-case-row${highlight ? ' is-highlight' : ''}">
                        <span class="investment-case-label" data-i18n="${key}">${escapeHtml(label)}</span>
                        <span class="investment-case-value">${escapeHtml(value)}</span>
                    </div>`
    ).join('\n');
    return `        <section class="listing-investment-case-section">
            <div class="container">
                <h2 class="section-title" data-i18n="listing.detail.investment_case.title">Investiční potenciál</h2>
                <div class="investment-case">
${rowsHtml}
                </div>
                <p class="investment-case-disclaimer" data-i18n="listing.detail.investment_case.disclaimer">Čísla jsou orientační, vycházejí z aktuálních lokálních benchmarků. Přesná kalkulace dle individuálního projektu rekonstrukce a strategie prodeje.</p>
            </div>
        </section>`;
}

/** Investment-intent section: paragraphs + optional blockquote (markdown `> ` lines). */
function renderInvestmentIntent(text, i18nKey) {
    if (!text) return '';
    const blocks = text.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
    const html = blocks.map(b => {
        if (b.startsWith('>')) {
            // Strip leading '>' on each line, leading/trailing surrounding *…* (markdown italic),
            // and tidy the Czech curly quotes that wrap the quote body.
            let quote = b.split('\n')
                .map(l => l.replace(/^>\s*/, ''))
                .join(' ')
                .trim()
                .replace(/^[*_]+|[*_]+$/g, '')
                .trim();
            // The quoted text itself stays — including its inner Czech „…" pair
            return '                <blockquote class="listing-quote">' + renderInline(quote) + '</blockquote>';
        }
        return '                <p>' + renderInline(b) + '</p>';
    }).join('\n');
    return `        <section class="listing-intent-section">
            <div class="container">
                <h2 class="section-title" data-i18n="listing.detail.intent.title">Investiční záměr</h2>
                <div class="listing-intent-body"${i18nKey ? ` data-i18n-html="${i18nKey}"` : ''}>
${html}
                </div>
            </div>
        </section>`;
}

/** Generic "Stav nemovitosti" prose section. */
function renderStateDescription(text, i18nKey) {
    if (!text) return '';
    const html = text.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean)
        .map(p => '                <p>' + renderInline(p) + '</p>').join('\n');
    return `        <section class="listing-state-section">
            <div class="container">
                <h2 class="section-title" data-i18n="listing.detail.state.title">Stav nemovitosti</h2>
                <div class="listing-state-body"${i18nKey ? ` data-i18n-html="${i18nKey}"` : ''}>
${html}
                </div>
            </div>
        </section>`;
}

/** Render info panel sidebar — variant based on type (rental shows kauce/provize/availability). */
function renderInfoPanel(l) {
    const isRental = l.type === 'pronajem';
    const priceLabel    = isRental ? 'Měsíční nájemné' : 'Cena';
    const priceLabelKey = isRental ? 'listings.info.priceLabel.rent' : 'listings.info.priceLabel.sale';
    const rows = [];

    if (l.disposition)    rows.push(['Dispozice',  l.disposition]);
    if (l.area)           rows.push(['Plocha',     l.area + ' m²']);
    if (l.floor)          rows.push(['Patro',      l.floor]);
    if (l.building_type)  rows.push(['Typ stavby', l.building_type]);
    if (l.ownership)      rows.push(['Vlastnictví', l.ownership]);
    if (l.condition)      rows.push(['Stav',       l.condition]);
    if (l.energy_class)   rows.push(['Energetická třída', l.energy_class]);
    if (l.location_long || l.location_short)
        rows.push(['Lokalita', l.location_long || l.location_short]);
    if (l.info_extra && typeof l.info_extra === 'object') {
        for (const k of Object.keys(l.info_extra)) {
            rows.push([k, l.info_extra[k]]);
        }
    }

    const labelAttr = (label) => INFO_LABEL_I18N[label] ? ` data-i18n="${INFO_LABEL_I18N[label]}"` : ti(label);

    let rentalExtras = '';
    if (isRental && (l.deposit || l.commission || l.available_from)) {
        const items = [];
        if (l.deposit)        items.push(`<div><span data-i18n="listings.info.deposit">Kauce</span><strong>${escapeHtml(l.deposit)}</strong></div>`);
        if (l.commission)     items.push(`<div><span data-i18n="listings.info.commission">Provize</span><strong>${escapeHtml(l.commission)}</strong></div>`);
        if (l.available_from) items.push(`<div><span data-i18n="listings.info.availableFrom">Dostupnost</span><strong${ti(l.available_from)}>${escapeHtml(l.available_from)}</strong></div>`);
        rentalExtras = `                <div class="listing-info-rental-extras">\n                    ${items.join('\n                    ')}\n                </div>`;
    }

    const rowsHtml = rows.map(([label, value]) =>
        `                    <div class="listing-info-row">
                        <span class="listing-info-label"${labelAttr(label)}>${escapeHtml(label)}</span>
                        <span class="listing-info-value"${ti(value)}>${escapeHtml(value)}</span>
                    </div>`
    ).join('\n');

    const priceText = l.price || 'Cena na vyžádání';
    const priceAttr = priceText === 'Cena na vyžádání' ? ' data-i18n="listings.info.priceOnRequest"' : '';

    return `                <div class="listing-info-pricelabel" data-i18n="${priceLabelKey}">${priceLabel}</div>
                <div class="listing-info-price"${priceAttr}>${escapeHtml(priceText)}</div>
${rentalExtras}
                <div class="listing-info-table">
${rowsHtml}
                </div>`;
}

// `_nahled/` and other sub-folders are skipped: only files with an image extension count.
function listImages(slug, type) {
    const dir = path.join(LISTINGS_DIR, type, slug);
    return fs.readdirSync(dir, { withFileTypes: true })
        .filter(e => e.isFile() && IMG_EXT.test(e.name))
        .map(e => e.name)
        .filter((name, _, vse) => {
            // Repozitář leží na ploše v iCloudu a ten občas založí kopii
            // „film 2.jpg“ vedle „film.jpg“. V galerii by byla jako fotka navíc.
            const puvodni = name.replace(/ \d+(\.\w+)$/, '$1');
            if (puvodni === name || !vse.includes(puvodni)) return true;
            console.warn(`  ⚠ ${type}/${slug}: přeskakuji kopii z iCloudu „${name}“ — smaž ji`);
            return false;
        })
        .sort();
}

function findCover(images) {
    const exact = images.find(f => COVER_NAME.test(f));
    return exact || images[0] || null;
}

// ===== IMAGES: dimensions, URLs, smaller variants =====

/** Width/height from the file header (JPEG SOFn, PNG IHDR, WebP VP8/VP8L/VP8X). null if unknown. */
function parseImageSize(buf) {
    // PNG
    if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString('ascii', 12, 16) === 'IHDR') {
        return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    // WebP
    if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
        const chunk = buf.toString('ascii', 12, 16);
        if (chunk === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
        if (chunk === 'VP8L') {
            const b = buf.readUInt32LE(21);
            return { width: (b & 0x3fff) + 1, height: ((b >>> 14) & 0x3fff) + 1 };
        }
        if (chunk === 'VP8X') return { width: buf.readUIntLE(24, 3) + 1, height: buf.readUIntLE(27, 3) + 1 };
        return null;
    }
    // JPEG — walk the segments until a Start-Of-Frame marker
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
        let i = 2;
        let orientation = 1;
        while (i + 9 < buf.length) {
            if (buf[i] !== 0xff) { i++; continue; }
            const marker = buf[i + 1];
            if (marker === 0xff) { i++; continue; }                                   // fill byte
            if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue; }  // no length
            if (marker === 0xd9 || marker === 0xda) break;                           // EOI / scan data
            const len = buf.readUInt16BE(i + 2);
            if (marker === 0xe1 && buf.toString('latin1', i + 4, i + 10) === 'Exif\0\0') {
                orientation = exifOrientation(buf, i + 10, i + 2 + len);
            }
            const isSOF = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
            if (isSOF) {
                const h = buf.readUInt16BE(i + 5);
                const w = buf.readUInt16BE(i + 7);
                // EXIF orientation 5–8 = rotated 90°: browsers display it with swapped sides
                return orientation >= 5 && orientation <= 8 ? { width: h, height: w } : { width: w, height: h };
            }
            i += 2 + len;
        }
    }
    return null;
}

function exifOrientation(buf, tiff, end) {
    try {
        const le = buf.toString('ascii', tiff, tiff + 2) === 'II';
        const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
        const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
        const ifd = tiff + u32(tiff + 4);
        if (ifd + 2 > end) return 1;
        const n = u16(ifd);
        for (let k = 0; k < n; k++) {
            const e = ifd + 2 + k * 12;
            if (e + 12 > end) break;
            if (u16(e) === 0x0112) return u16(e + 8);
        }
    } catch (e) { /* malformed EXIF → assume upright */ }
    return 1;
}

/**
 * Remove the EXIF block (camera data incl. GPS coordinates) from a generated JPEG copy.
 * Skipped when the photo is stored rotated (EXIF orientation ≠ 1), because the
 * orientation flag lives in that block. Returns true when the file was rewritten.
 */
function stripExif(file) {
    const buf = fs.readFileSync(file);
    if (buf[0] !== 0xff || buf[1] !== 0xd8) return false;
    const keep = [buf.subarray(0, 2)];
    let i = 2, stripped = false;
    while (i + 4 <= buf.length && buf[i] === 0xff) {
        const marker = buf[i + 1];
        if (marker === 0xda) break;                        // start of image data: copy the rest as is
        const len = buf.readUInt16BE(i + 2);
        const isExif = marker === 0xe1 && buf.toString('latin1', i + 4, i + 10) === 'Exif\0\0';
        if (isExif && exifOrientation(buf, i + 10, i + 2 + len) !== 1) return false;
        if (isExif) stripped = true;
        else keep.push(buf.subarray(i, i + 2 + len));
        i += 2 + len;
    }
    if (!stripped) return false;
    keep.push(buf.subarray(i));
    fs.writeFileSync(file, Buffer.concat(keep));
    return true;
}

const _sizeCache = new Map();
function imageSize(file) {
    if (_sizeCache.has(file)) return _sizeCache.get(file);
    let dim = null;
    try { dim = parseImageSize(fs.readFileSync(file)); } catch (e) { dim = null; }
    _sizeCache.set(file, dim);
    return dim;
}

function mimeOf(file) {
    if (/\.png$/i.test(file)) return 'image/png';
    if (/\.webp$/i.test(file)) return 'image/webp';
    return 'image/jpeg';
}

const imgPath = (l, file) => path.join(LISTINGS_DIR, l.type, l.slug, file);
const imgUrl  = (l, file) => `/images/listings/${l.type}/${l.slug}/${encodeURIComponent(file)}`;
const variantName = (file, w) => `${file.replace(IMG_EXT, '')}-${w}.jpg`;

/** The smaller copy of a photo, if it exists: { url, width, height } — else null. */
function variant(l, file, w) {
    const name = variantName(file, w);
    const abs = path.join(LISTINGS_DIR, l.type, l.slug, VARIANT_DIR, name);
    if (!fs.existsSync(abs)) return null;
    const dim = imageSize(abs) || {};
    return { url: `/images/listings/${l.type}/${l.slug}/${VARIANT_DIR}/${encodeURIComponent(name)}`, width: dim.width, height: dim.height };
}

const dimsAttr = (d) => (d && d.width && d.height ? ` width="${d.width}" height="${d.height}"` : '');

/**
 * Create missing _nahled/<name>-800.jpg and -320.jpg for every listing photo
 * (macOS `sips`; elsewhere just report what is missing — pages fall back to originals).
 * Re-runnable: existing files are kept; copies of deleted photos are removed.
 */
function generateVariants(listings) {
    const canSips = process.platform === 'darwin' && fs.existsSync('/usr/bin/sips');
    let made = 0, missing = 0, removed = 0;
    for (const l of listings) {
        const dir = path.join(LISTINGS_DIR, l.type, l.slug);
        const outDir = path.join(dir, VARIANT_DIR);
        const wanted = new Set();
        const byBase = new Map();
        for (const file of [...l.gallery, ...l.pudorysy]) {
            const base = file.replace(IMG_EXT, '');
            if (byBase.has(base)) {
                console.warn(`  ⚠ ${l.type}/${l.slug}: "${byBase.get(base)}" a "${file}" mají stejné jméno — náhled bude jen pro jednu z nich`);
            }
            byBase.set(base, file);
            const src = path.join(dir, file);
            const dim = imageSize(src);
            for (const [w, quality] of Object.entries(VARIANTS)) {
                const name = variantName(file, w);
                wanted.add(name);
                const out = path.join(outDir, name);
                if (fs.existsSync(out)) continue;
                if (!canSips) { missing++; continue; }
                fs.mkdirSync(outDir, { recursive: true });
                const args = ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(quality)];
                if (!dim || dim.width > Number(w)) args.push('--resampleWidth', String(w));   // never upscale
                args.push(src, '--out', out);
                try {
                    execFileSync('sips', args, { stdio: 'ignore' });
                    stripExif(out);   // sips copies EXIF incl. GPS; the copies don't need it
                    made++;
                } catch (e) {
                    console.warn(`  ⚠ ${l.type}/${l.slug}/${file}: náhled ${w}px se nepodařilo vytvořit (${e.message})`);
                }
            }
        }
        if (fs.existsSync(outDir)) {
            for (const f of fs.readdirSync(outDir)) {
                if (!f.startsWith('.') && !wanted.has(f)) { fs.rmSync(path.join(outDir, f), { force: true }); removed++; }
            }
        }
    }
    if (made) console.log(`  → vytvořeno ${made} nových náhledů v ${VARIANT_DIR}/`);
    if (removed) console.log(`  → smazáno ${removed} náhledů po odstraněných fotkách`);
    if (missing) console.warn(`  ⚠ chybí ${missing} náhledů (${VARIANT_DIR}/) — spusťte "node build.js" na Macu a nahrajte je; zatím se použijí originály`);
}

/**
 * Czech-default plural for the "Zobrazit … X fotek" button.
 * The runtime JS re-renders this string per language via Intl.PluralRules,
 * keyed off data-i18n-key="listings.photos" + data-i18n-count="{n}".
 */
function pluralizePhotos(n) {
    if (n === 1)              return 'Zobrazit fotku';
    if (n >= 2 && n <= 4)     return `Zobrazit všechny ${n} fotky`;
    return `Zobrazit všech ${n} fotek`;
}

/**
 * Airbnb-style gallery: hero tile (left, 2 rows tall) + 2×2 thumbnails (right).
 * Shows up to 5 tiles; the 5th carries a "+N dalších" overlay when more remain.
 * Hero tile = original photo (high priority); small tiles = 800px copies.
 * Full image list is embedded as JSON in data-gallery for the lightbox JS
 * (`src` = original, `thumb` = 320px copy for the lightbox strip).
 */
function renderGallery(l, heroRibbon) {
    const images = l.gallery;
    if (!images.length && !l.pudorysy.length) return '            <!-- No gallery photos -->';
    const title = l.title;
    const titleEsc = escapeHtml(title);
    const visible = images.slice(0, 5);
    const remaining = Math.max(0, images.length - visible.length);

    // Lightbox payload — every image with a readable alt and a watermark flag.
    // Půdorysy jdou do stejného seznamu jako fotky — lightbox je pak umí
    // otevřít tímtéž ovládáním, jen na ně v mřížce fotek neodkazuje nic.
    const galleryData = [...images, ...l.pudorysy].map((file, i) => {
        const item = { src: imgUrl(l, file) };
        const thumb = variant(l, file, 320);
        if (thumb) item.thumb = thumb.url;
        item.alt = i >= images.length ? `${title} — půdorys` : (i === 0 ? title : `${title} — foto ${i + 1}`);
        item.watermark = i === 0 && l.cover_is_visualization;
        return item;
    });
    const dataAttr = escapeHtml(JSON.stringify(galleryData));
    // Bez fotek zbude jen seznam půdorysů pro prohlížeč obrázků, nic viditelného.
    if (!images.length) return `<div class="listing-gallery" data-gallery="${dataAttr}" style="display:none"></div>`;

    const watermarkBadge = '<span class="listing-watermark" aria-hidden="true" data-i18n="listing.detail.visualization_badge">Vizualizace po rekonstrukci</span>';

    const tiles = visible.map((file, i) => {
        const alt  = i === 0 ? titleEsc : `${titleEsc} — foto ${i + 1}`;
        const hero = i === 0 ? ' is-hero' : '';
        const img  = i === 0
            ? `<img src="${imgUrl(l, file)}" alt="${alt}" loading="eager" fetchpriority="high">`
            : `<img src="${(variant(l, file, 800) || {}).url || imgUrl(l, file)}" alt="${alt}" loading="lazy" decoding="async">`;
        const showOverlay = (i === visible.length - 1) && remaining > 0;
        const wm = i === 0 && l.cover_is_visualization ? `\n                ${watermarkBadge}` : '';
        const rb = i === 0 && heroRibbon ? `\n                ${heroRibbon}` : '';
        return `            <button type="button" class="listing-gallery-item${hero}" data-gallery-open data-index="${i}" aria-label="Otevřít fotku ${i + 1} z ${images.length}">
                ${img}${wm}${rb}${showOverlay ? `
                <span class="listing-gallery-more" aria-hidden="true" data-i18n-key="listings.photos.more" data-i18n-count="${remaining}">+${remaining} dalších</span>` : ''}
            </button>`;
    }).join('\n');

    return `        <div class="listing-gallery-wrap">
            <div class="listing-gallery" data-gallery="${dataAttr}">
${tiles}
            </div>
            <button type="button" class="listing-gallery-showall" data-gallery-open data-index="0" aria-label="${escapeHtml(pluralizePhotos(images.length))}">
                <svg viewBox="0 0 20 20" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M3 3h6v6H3V3zm8 0h6v6h-6V3zM3 11h6v6H3v-6zm8 0h6v6h-6v-6z"/></svg>
                <span data-i18n-key="listings.photos" data-i18n-count="${images.length}">${escapeHtml(pluralizePhotos(images.length))}</span>
            </button>
        </div>${l.fotky_note ? `
        <p class="listing-fotky-pozn"${ti(l.fotky_note)}>${escapeHtml(l.fotky_note)}</p>` : ''}`;
}

function renderCardBadge(l) {
    const typeLbl  = TYPE_LABEL[l.type] || '';
    const typeKey  = TYPE_I18N[l.type] || '';
    const status   = l.status || 'aktivni';
    const klass    = STATUS_CLASS[status] || 'status-active';
    const typeSpan = typeLbl ? `<span data-i18n="${typeKey}">${escapeHtml(typeLbl)}</span>` : '';

    // Build a "[type] · [extra]" pair. The status word is i18n-aware via
    // STATUS_I18N; available_from text comes from info.md and stays raw.
    let extraSpan = '';
    if (status === 'aktivni') {
        if (l.type === 'pronajem' && l.available_from) {
            extraSpan = `<span${ti(l.available_from)}>${escapeHtml(String(l.available_from).toUpperCase())}</span>`;
        }
    } else if (status === 'pronajato' || status === 'prodano' || status === 'rezervovano') {
        // Slovo uz nese cervena paska pres fotku (renderCoverStamp),
        // rohovy odznak by ho jen zopakoval podruhe vedle sebe.
        return '';
    } else if (status === 'nova') {
        const statusLbl = STATUS_CARD_LABEL[status];
        const statusKey = STATUS_I18N[status];
        extraSpan = `<span data-i18n="${statusKey}">${escapeHtml(statusLbl)}</span>`;
    }

    const sep = extraSpan ? '<span class="badge-sep"> · </span>' : '';
    return `                    <div class="listing-card-badge ${klass}">${typeSpan}${sep}${extraSpan}</div>`;
}

function renderCardMeta(l) {
    const parts = [];
    if (l.disposition)   parts.push(l.disposition);
    if (l.area)          parts.push(l.area + ' m²');
    if (l.floor)         parts.push(l.floor);
    else if (l.building_type) parts.push(l.building_type);

    return parts.map((p, i) => {
        return (i === 0 ? '' : '                        <span class="sep">·</span>\n')
             + `                        <span${ti(p)}>${escapeHtml(p)}</span>`;
    }).join('\n');
}

/** Card cover: 800px copy + srcset with the original; falls back to the original alone. */
function cardImage(l) {
    if (!l.cover) {
        // Nabídka zatím bez fotek: na kartu jde půdorys. Celý, ne oříznutý.
        const plan = l.pudorysy[0] && (variant(l, l.pudorysy[0], 800) || { url: imgUrl(l, l.pudorysy[0]) });
        if (plan) return { src: plan.url, srcset: '', dims: `${dimsAttr(plan)} style="object-fit:contain;background:#fff"` };
        return { src: '/images/og-default.jpg', srcset: '', dims: '' };
    }
    const orig = imgUrl(l, l.cover);
    const origDim = imageSize(imgPath(l, l.cover));
    const v = variant(l, l.cover, 800);
    if (!v) return { src: orig, srcset: '', dims: dimsAttr(origDim) };
    const srcset = origDim && v.width && v.width < origDim.width
        ? ` srcset="${v.url} ${v.width}w, ${orig} ${origDim.width}w" sizes="(max-width: 700px) 92vw, 400px"`
        : '';
    return { src: v.url, srcset, dims: dimsAttr(v) };
}

function listingUrl(l) {
    return `/${DETAIL_OUTPUT[l.type].outputBase}/${l.slug}`;
}

/** Cervena paska pres fotku: "PRODÁNO", "PRONAJATO", "REZERVOVÁNO".
 *  U prodanych a pronajatych jde s paskou i trida is-closed, ktera fotku
 *  odbarvi do seda — prodana nemovitost se pak v mrizce pozna jeste driv,
 *  nez si clovek precte jedine slovo.
 *
 *  Rezervovana paska ma, ale seda NENI: porad je to ziva nabidka, jen je
 *  zadana. Kdyby vypadala stejne jako prodana, zajemce by ji preskocil —
 *  a pritom rezervace casto padne. */
function renderCoverStamp(l) {
    if (!ZA_CAROU.has(l.status)) return '';
    const lbl = STATUS_CARD_LABEL[l.status];
    const key = STATUS_I18N[l.status];
    return `                    <span class="listing-stamp" data-i18n="${key}">${escapeHtml(lbl)}</span>`;
}

/** Mapa lokality. Načítá se až na kliknutí — ze dvou důvodů: ať stránka
 *  nestahuje cizí skript, dokud o něj nikdo nestojí, a ať se k OpenStreetMap
 *  nedostane IP adresa každého návštěvníka, který mapu ani nechtěl. */
function renderMapa(l) {
    const shoda = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(l.gps || '');
    if (!shoda) return '';
    const lat = Number(shoda[1]);
    const lon = Number(shoda[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '';
    const o = 0.0055;   // výřez kolem bodu, zhruba čtvrt kilometru na každou stranu
    const ramec = [lon - o, lat - o / 2, lon + o, lat + o / 2].map((x) => x.toFixed(5)).join(',');
    const osm = `https://www.openstreetmap.org/export/embed.html?bbox=${ramec}&layer=mapnik&marker=${lat},${lon}`;
    const mapy = `https://mapy.cz/zakladni?x=${lon}&y=${lat}&z=16&source=coor&id=${lon},${lat}`;
    const kde = escapeHtml(l.location_long || l.location_short);
    return `        <section class="listing-mapa-sekce">
            <div class="container">
                <h2 class="section-title" data-i18n="listing.detail.mapa">Kde to je</h2>
                <p class="listing-mapa-adresa"${ti(l.location_long || l.location_short)}>${kde}</p>
                <div class="listing-mapa" data-mapa="${escapeHtml(osm)}">
                    <button type="button" class="listing-mapa-tlacitko" data-i18n="listing.detail.mapa_zobrazit">Zobrazit mapu</button>
                    <p class="listing-mapa-pozn" data-i18n="listing.detail.mapa_pozn">Mapu načte OpenStreetMap, až na ni kliknete.</p>
                </div>
                <a class="listing-mapa-odkaz" href="${escapeHtml(mapy)}" target="_blank" rel="noopener noreferrer" data-i18n="listing.detail.mapa_mapy">Otevřít v Mapy.cz →</a>
            </div>
        </section>`;
}

/** Půdorys. Kupující si podle něj srovná, jestli se mu tam vejde život —
 *  a podle průzkumů to hlavně zvedá kvalitu dotazů, protože na prohlídku
 *  pak chodí lidé, kterým dispozice sedí. Otevírá se ve stejném lightboxu
 *  jako fotky, jen v mřížce fotek mezi nimi není. */
function renderPudorysy(l) {
    if (!l.pudorysy.length) return '';
    const dlazdice = l.pudorysy.map((file, i) => {
        const nahled = variant(l, file, 800) || {};
        const poradi = l.gallery.length + i;   // index v seznamu lightboxu
        const popis = l.pudorysy.length > 1 ? `Půdorys ${i + 1}` : 'Půdorys';
        return `                    <button type="button" class="listing-pudorys" data-gallery-open data-index="${poradi}" aria-label="${escapeHtml(popis)} — otevřít">
                        <img src="${nahled.url || imgUrl(l, file)}" alt="${escapeHtml(`${l.title} — ${popis.toLowerCase()}`)}" loading="lazy" decoding="async"${dimsAttr(nahled)}>
                    </button>`;
    }).join('\n');
    return `        <section class="listing-pudorys-sekce">
            <div class="container">
                <h2 class="section-title" data-i18n="listing.detail.pudorys">Půdorys</h2>
                <div class="listing-pudorysy">
${dlazdice}
                </div>${l.pudorys_note ? `
                <p class="listing-pudorys-pozn"${ti(l.pudorys_note)}>${escapeHtml(l.pudorys_note)}</p>` : ''}
            </div>
        </section>`;
}

/** Film. Stahuje se až po spuštění (preload="none"), takže stránku
 *  nezdrží ani na mobilních datech. */
function renderVideo(l) {
    if (!l.video) return '';
    const poster = l.video.poster ? imgUrl(l, l.video.poster) : '';
    const dim = l.video.poster ? imageSize(imgPath(l, l.video.poster)) : null;
    return `<section class="listing-video-sekce">
    <div class="container">
        <h2 class="section-title" data-i18n="listing.detail.video">Film</h2>
        <video class="listing-video" controls playsinline preload="none"${poster ? ` poster="${poster}"` : ''}${dimsAttr(dim)} aria-label="${escapeHtml(`${l.title} — film`)}">
            <source src="${imgUrl(l, l.video.file)}" type="video/mp4">
        </video>${l.video_ai ? `
        <p class="listing-pudorys-pozn" data-i18n="listing.detail.video_ai">Dům i byt skutečně stojí, jejich vzhled ve filmu vychází z reality. Stavbu od základů, nábytek a okolí dotvořila umělá inteligence.</p>` : ''}
    </div>
</section>

`;
}

function renderCard(l, cardTpl) {
    const img = cardImage(l);
    return renderTemplate(cardTpl, {
        href: listingUrl(l),
        title: escapeHtml(l.title),
        title_key: `L.${l.type}.${l.slug}.title`,
        price: cenaHtml(l.price),
        location_short: escapeHtml(l.location_short),
        short_description: escapeHtml(l.short_description),
        short_key: `L.${l.type}.${l.slug}.short`,
        cover_src: img.src,
        cover_srcset: img.srcset,
        cover_dims: img.dims,
        cover_alt: escapeHtml(l.title),
        card_class: CLOSED.has(l.status) ? ' is-closed' : '',
        prodano_za: (() => {
            // Jen u uzavřených nabídek a jen když jsou data vyplněná.
            // Vymýšlet si, jak dlouho se co prodávalo, nepřipadá v úvahu.
            if (!CLOSED.has(l.status)) return '';
            const doba = dobaHtml(l);
            if (!doba) return '';
            return `                    <div class="listing-card-doba">${doba}</div>`;
        })(),
        cover_stamp: renderCoverStamp(l),
        cover_watermark: l.cover_is_visualization
            ? '                    <span class="listing-watermark listing-watermark-card" aria-hidden="true" data-i18n="listing.detail.visualization_badge">Vizualizace po rekonstrukci</span>'
            : '',
        badge: renderCardBadge(l),
        meta_line: renderCardMeta(l),
    });
}

// ===== NÁVRH: REALIZACE =====

/** [DOPLNIT: …] v textu → žlutě zvýrazněné místo, které musí Honza vyplnit. */
let doplnitPocet = 0;
function renderDoplnit(html) {
    return html.replace(/\[DOPLNIT:?\s*([^\]]*)\]/g, (_, co) => {
        doplnitPocet++;
        return `<mark class="doplnit">DOPLNIT${co ? ': ' + co : ''}</mark>`;
    });
}

// Průměrná doba prodeje podle Honzy (10. 12. 2026), dokud chybí data u všech realizací.
const PRUMER_PRODEJE_DNU = 25;


function parsePribeh(text) {
    const casti = {};
    for (const kus of String(text || '').split(/^###\s+/m).slice(1)) {
        const [nadpis, ...zbytek] = kus.split('\n');
        casti[nadpis.trim()] = zbytek.join('\n').trim();
    }
    return casti;
}

function odstavce(text) {
    return text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
        .map((p) => `<p>${renderDoplnit(renderInline(p))}</p>`).join('');
}

/** Fakta realizace do štítků: role, výsledek („Prodáno za 4 týdny“), délka prací. */
function realizaceFakta(l) {
    const r = l.realizace || {};
    const fakta = [];
    if (r.cena_prodeje) fakta.push(`<span data-i18n="rz.fakt.cena">Prodejní cena</span> ${renderDoplnit(escapeHtml(r.cena_prodeje))}`);
    if (r.kupujici) fakta.push(/invest/i.test(r.kupujici)
        ? '<span data-i18n="rz.fakt.investor">Koupil investor</span>'
        : '<span data-i18n="rz.fakt.vlastni">Koupeno do vlastního bydlení</span>');
    const doba = dobaHtml(l);
    if (doba) fakta.push(doba);
    if (r.prace) fakta.push(`<span${ti(r.prace)}>${renderDoplnit(escapeHtml(r.prace))}</span>`);
    return fakta;
}

/** Blok „Jak to proběhlo“ na detailu uzavřené nabídky. */
function renderRealizaceBlok(l) {
    if (!CLOSED.has(l.status) || !l.realizace_pribeh) return '';
    const casti = parsePribeh(l.realizace_pribeh);
    const vysledek = casti['Výsledek'] ? `\n        <div class="realizace-vysledek" data-i18n-html="L.${l.type}.${l.slug}.vysledek">${odstavce(casti['Výsledek'])}</div>` : '';
    // Srovnání před/po jen u nabídek s rekonstrukcí — když jsou ve složce
    // fotky pred-*.jpg. Většina prodejů rekonstrukci nemá, tak se nic neukáže.
    const pred = l.pred[0] ? imgUrl(l, l.pred[0]) : null;
    const po = l.cover ? imgUrl(l, l.cover) : null;
    const srovnani = pred && po ? `
        <div class="realizace-srovnani">
            <figure><img src="${pred}" alt="Stav před" loading="lazy"><figcaption data-i18n="rz.before">Před</figcaption></figure>
            <figure><img src="${po}" alt="Stav po" loading="lazy"><figcaption data-i18n="rz.after">Po</figcaption></figure>
        </div>` : '';
    const r = l.realizace || {};
    const citace = r.citace ? `
        <blockquote class="realizace-citace">„${renderDoplnit(escapeHtml(r.citace))}“<cite>${renderDoplnit(escapeHtml(r.citace_autor || ''))}</cite></blockquote>` : '';
    return `<section class="realizace-blok">
    <div class="container">
        <div class="section-eyebrow" data-i18n="rz.eyebrow">Realizace</div>
        <h2 class="section-title" data-i18n="rz.how">Jak to proběhlo</h2>
        <div class="realizace-fakta">${realizaceFakta(l).map((f) => `<span>${f}</span>`).join('')}</div>${vysledek}${srovnani}${citace}
        <div class="realizace-zpet"><a href="/realizace" data-i18n="rz.back">← Všechny realizace</a></div>
    </div>
</section>`;
}

/** Stránka /realizace — uzavřené nabídky jako důkaz, ne jako archiv inzerátů. */
function buildRealizace(listings, cardTpl, projekty = [], pripravovane = []) {
    // Stejný byt bývá v prodeji i v investicích — na realizacích jen jednou.
    const videno = new Set();
    const uzavrene = listings
        .filter((l) => CLOSED.has(l.status) && !l.skryto)
        .sort((a, b) => (a.type === 'prodej' ? -1 : 1) - (b.type === 'prodej' ? -1 : 1))
        .filter((l) => (videno.has(l.slug) ? false : videno.add(l.slug)));
    const plocha = uzavrene.reduce((a, l) => a + (areaNumber(l) || 0), 0);
    const sDaty = uzavrene.map(dnuNaTrhu).filter((d) => d !== null);
    // Dokud nemají všechny realizace vyplněná data „nabidnuto:“ a „prodano:“,
    // platí průměr, který uvedl Honza (10. 12. 2026). Jakmile data budou
    // u všech, spočítá se sám.
    const prumerDnu = sDaty.length === uzavrene.length && sDaty.length
        ? Math.round(sDaty.reduce((a, b) => a + b, 0) / sDaty.length)
        : PRUMER_PRODEJE_DNU;
    const prumer = `za ${prumerDnu} ${pluralCz(prumerDnu, 'den', 'dny', 'dní')}`;
    const cisla = [
        [String(uzavrene.length), pluralCz(uzavrene.length, 'prodaná nemovitost', 'prodané nemovitosti', 'prodaných nemovitostí'), 'rz.stat.count'],
        [`${plocha.toLocaleString('cs-CZ')} m²`, 'v předaných bytech a domech', 'rz.stat.area'],
        prumer ? [`<span data-i18n-key="rz.dni" data-i18n-count="${prumerDnu}">${prumer.replace(/^za /, '')}</span>`, 'průměrně od nabídky po podpis', 'rz.stat.time'] : ['<mark class="doplnit">DOPLNIT</mark>', 'průměrná doba prodeje (pole „nabidnuto:“ a „prodano:“)', ''],
    ];
    const karty = uzavrene.map((l) => {
        const casti = parsePribeh(l.realizace_pribeh);
        const vytah = (casti['Výsledek'] || '').split(/\n\s*\n/)[0] || '[DOPLNIT: jedna věta, jak to dopadlo]';
        const img = cardImage(l);
        return `            <a href="${listingUrl(l)}#realizace" class="realizace-karta">
                <div class="realizace-karta-foto"><img src="${img.src}"${img.srcset} alt="${escapeHtml(l.title)}" loading="lazy" decoding="async"${img.dims}>
                    <span class="realizace-karta-stitek" data-i18n="${l.status === 'pronajato' ? 'rz.rented' : 'rz.sold'}">${l.status === 'pronajato' ? 'Pronajato' : 'Prodáno'}</span></div>
                <div class="realizace-karta-telo">
                    <div class="listing-card-location">${escapeHtml(l.location_short)}</div>
                    <h3 data-i18n="L.${l.type}.${l.slug}.title">${escapeHtml(l.title)}</h3>
                    <div class="realizace-fakta">${realizaceFakta(l).map((f) => `<span>${f}</span>`).join('')}</div>
                    <div class="realizace-karta-text" data-i18n-html="L.${l.type}.${l.slug}.vysledek">${odstavce(vytah)}</div>
                    <span class="listing-card-link" data-i18n="rz.card.link">Celý příběh →</span>
                </div>
            </a>`;
    }).join('\n');

    let html = readTemplate('listing-index.html');
    const zacatek = html.indexOf('<main id="obsah">');
    const konec = html.indexOf('</main>');
    const telo = `<main id="obsah">

<header class="page-header">
    <div class="container">
        <div class="page-header-eyebrow" data-i18n="rz.eyebrow">Realizace</div>
        <h1 data-i18n-html="rz.h1">Co už máme <em>za sebou.</em></h1>
        <p class="page-header-text" data-i18n="rz.lead">Byty a domy, které jsme prodali nebo pronajali. U každé najdete, v jakém stavu nemovitost byla, co jsme s ní udělali a jak to dopadlo.</p>
        <div class="realizace-cisla">
${cisla.map(([c, p, k]) => `            <div><strong>${c}</strong><span${k ? ` data-i18n="${k}"` : ''}>${p}</span></div>`).join('\n')}
        </div>
    </div>
</header>
${renderProjektyBlok(projekty)}
${renderPripravovaneBlok(pripravovane)}
<section class="listings-section">
    <div class="container">
        <div class="realizace-mrizka">
${karty}
        </div>
    </div>
</section>

<section class="listing-cta-block">
    <div class="container">
        <div class="section-eyebrow" data-i18n="rz.cta.eyebrow">Máte podobnou nemovitost?</div>
        <h2 data-i18n-html="rz.cta.title">Řeknu vám, kolik za ni dostanete a&nbsp;jak rychle.</h2>
        <p data-i18n="rz.cta.text">Odhad ceny je zdarma a nezávazný. Ozvu se obvykle do 24 hodin.</p>
        <p><a href="/odhad-ceny" class="btn btn-primary" data-i18n="nav.valuation">Odhad ceny zdarma</a> &nbsp; <a href="/investors" class="btn btn-outline" data-i18n="rz.cta.invest">Aktuální investice</a></p>
    </div>
</section>

`;
    html = html.slice(0, zacatek) + telo + html.slice(konec);
    html = renderTemplate(html, {
        page_title: 'Realizace — prodané a pronajaté nemovitosti | Jan Řeháček',
        meta_description: `Prodané a pronajaté byty a domy na Ostravsku a Karvinsku: výchozí stav, co se udělalo a jak to dopadlo.`,
        canonical: SITE_URL + '/realizace',
    });
    html = html.replace(' class="active" data-i18n="nav.listings"', ' data-i18n="nav.listings"')
        .replace('<a href="/realizace" data-i18n="nav.realizace">', '<a href="/realizace" class="active" data-i18n="nav.realizace">');
    if (projekty.length || pripravovane.length) html = html.replace('<script src="/assets/realizace-i18n.js" defer></script>', '<script src="/assets/realizace-i18n.js" defer></script>\n<script src="/assets/projekty-i18n.js" defer></script>');
    const dir = path.join(ROOT, 'realizace');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), html);
    console.log(`  → realizace/index.html  (${uzavrene.length} realizací)`);
    return path.join(dir, 'index.html');
}

// ===== PROJEKTY V PŘÍPRAVĚ =====
// Domy, které teprve připravujeme k rekonstrukci a prodeji a mají vlastní web
// (např. josefarohla.cz). Bez čísel z provozu a bez vlastní stránky na tomhle
// webu — karta na /realizace odkazuje ven na web projektu.
// Data: images/projekty-pripravovane/<slug>/info.md + 01-uvodni.*
// Texty se překládají v assets/projekty-i18n.js (pp.* a L.pp.<slug>.*).

const PRIPRAVOVANE_DIR = path.join(ROOT, 'images', 'projekty-pripravovane');

function loadPripravovane() {
    if (!fs.existsSync(PRIPRAVOVANE_DIR)) return [];
    const out = [];
    for (const slug of fs.readdirSync(PRIPRAVOVANE_DIR).sort()) {
        const file = path.join(PRIPRAVOVANE_DIR, slug, 'info.md');
        if (!fs.existsSync(file)) continue;
        const { data, body } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
        for (const k of ['title', 'location_short', 'web', 'prodavajici',
            's1_hodnota', 's1_popis', 's2_hodnota', 's2_popis', 's3_hodnota', 's3_popis']) {
            if (data[k] === undefined || data[k] === '') throw new Error(`projekty-pripravovane/${slug}/info.md: chybí pole „${k}:“`);
        }
        if (!/^https:\/\/[^\s"'<>]+$/.test(data.web)) throw new Error(`projekty-pripravovane/${slug}/info.md: „web:“ musí být adresa https://…`);
        const perex = (body.split(/^##\s+Perex\s*$/m)[1] || '').split(/^##\s+/m)[0].trim();
        if (!perex) throw new Error(`projekty-pripravovane/${slug}/info.md: chybí část „## Perex“`);
        const cover = fs.readdirSync(path.join(PRIPRAVOVANE_DIR, slug)).find((f) => COVER_NAME.test(f));
        if (!cover) throw new Error(`projekty-pripravovane/${slug}: chybí titulní fotka 01-uvodni.*`);
        out.push({ slug, ...data, perex, cover, vizualizace: String(data.vizualizace).toLowerCase() === 'true' });
    }
    return out;
}

/** Široká karta projektu v přípravě — odkaz na jeho vlastní web. */
function renderPripravovanyKarta(p) {
    const kp = `L.pp.${p.slug}`;
    const domena = p.web.replace(/^https:\/\//, '').replace(/\/$/, '');
    const cislo = (n) => {
        const v = p[`s${n}_hodnota`];
        // Čistě číselné hodnoty (9, 129–136 m²) se nepřekládají, slovní ano.
        const slovni = /[a-zá-ž]{3,}/i.test(v.replace(/m²/g, ''));
        return `<div><strong${slovni ? ` data-i18n="${kp}.s${n}.v"` : ''}>${escapeHtml(v)}</strong><span data-i18n="${kp}.s${n}.l">${escapeHtml(p[`s${n}_popis`])}</span></div>`;
    };
    return `            <a href="${escapeHtml(p.web)}" class="projekt-karta" target="_blank" rel="noopener">
                <div class="projekt-karta-foto"><img src="/images/projekty-pripravovane/${p.slug}/${p.cover}" alt="${escapeHtml(p.title)}" loading="lazy" decoding="async">
                    <span class="realizace-karta-stitek projekt-stitek-priprava" data-i18n="pp.badge">V přípravě</span>${p.vizualizace ? `
                    <span class="listing-watermark listing-watermark-card" aria-hidden="true" data-i18n="listing.detail.visualization_badge">Vizualizace po rekonstrukci</span>` : ''}</div>
                <div class="projekt-karta-telo">
                    <div class="listing-card-location">${escapeHtml(p.location_short)}</div>
                    <h3 data-i18n="${kp}.title">${escapeHtml(p.title)}</h3>
                    <p class="projekt-karta-text" data-i18n="${kp}.perex">${escapeHtml(p.perex)}</p>
                    <div class="projekt-mini">
                        ${[1, 2, 3].map(cislo).join('\n                        ')}
                    </div>
                    <div class="realizace-fakta"><span><span data-i18n="pp.seller">Prodávající:</span> ${escapeHtml(p.prodavajici)}</span><span data-i18n="pp.fakt.3d">3D model a vizualizace</span></div>
                    <span class="listing-card-link"><span data-i18n="pp.link">Web projektu</span> ${escapeHtml(domena)} ↗</span>
                </div>
            </a>`;
}

function renderPripravovaneBlok(pripravovane) {
    if (!pripravovane.length) return '';
    return `
<section class="projekty-blok projekty-blok-priprava">
    <div class="container">
        <div class="section-eyebrow" data-i18n="pp.section">Projekty v přípravě</div>
        <p class="projekty-blok-text" data-i18n="pp.section.text">Domy, které připravujeme k rekonstrukci a prodeji. Každý projekt má vlastní web s půdorysy, vizualizacemi a 3D modelem.</p>
${pripravovane.map(renderPripravovanyKarta).join('\n')}
    </div>
</section>
`;
}

/** Totéž jako blok výše, ale jako položka přes celou šířku mřížky nabídek
 *  (/nabidka a /nabidka/prodej) — stojí za aktuálními nabídkami, před čarou
 *  „Již není v nabídce“. */
function renderPripravovaneVMrizce(pripravovane) {
    if (!pripravovane.length) return '';
    return `            <div class="listing-grid-projekty">
                <div class="section-eyebrow" data-i18n="pp.section">Projekty v přípravě</div>
                <p class="projekty-blok-text" data-i18n="pp.section.text">Domy, které připravujeme k rekonstrukci a prodeji. Každý projekt má vlastní web s půdorysy, vizualizacemi a 3D modelem.</p>
${pripravovane.map(renderPripravovanyKarta).join('\n')}
            </div>`;
}

// ===== BĚŽÍCÍ PROJEKTY =====
// Domy, které po rekonstrukci dál držíme a pronajímáme (ne nabídky).
// Data: images/projekty/<slug>/info.md, stránka: /realizace/<slug>,
// karta: blok „Běžící projekty“ nahoře na /realizace.
// Texty se překládají v assets/projekty-i18n.js (pj.* a L.projekt.<slug>.*).

const PROJEKTY_DIR = path.join(ROOT, 'images', 'projekty');
const PROJEKT_CISLA = ['kupni_cena', 'rekonstrukce', 'pocet_bytu', 'byty_na_patro', 'plocha_bytu',
    'plocha_sklepu', 'najem', 'pronajato_bytu', 'pojisteni_rocne'];

function loadProjekty() {
    if (!fs.existsSync(PROJEKTY_DIR)) return [];
    const out = [];
    for (const slug of fs.readdirSync(PROJEKTY_DIR).sort()) {
        const file = path.join(PROJEKTY_DIR, slug, 'info.md');
        if (!fs.existsSync(file)) continue;
        const { data, body } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
        for (const k of ['title', 'nazev', 'location_short', 'investor', 'stav_k', ...PROJEKT_CISLA]) {
            if (data[k] === undefined || data[k] === '') throw new Error(`projekty/${slug}/info.md: chybí pole „${k}:“`);
        }
        for (const k of PROJEKT_CISLA) {
            const n = Number(String(data[k]).replace(/\s/g, ''));
            if (!Number.isFinite(n)) throw new Error(`projekty/${slug}/info.md: „${k}:“ není číslo`);
            data[k] = n;
        }
        const casti = {};
        for (const kus of body.split(/^##\s+/m).slice(1)) {
            const [nadpis, ...zbytek] = kus.split('\n');
            casti[nadpis.trim()] = zbytek.join('\n').trim();
        }
        const fotky = fs.readdirSync(path.join(PROJEKTY_DIR, slug)).filter((f) => IMG_EXT.test(f)).sort();
        if (!fotky.some((f) => COVER_NAME.test(f))) throw new Error(`projekty/${slug}: chybí titulní fotka 01-uvodni.*`);
        out.push({ slug, ...data, casti, fotky, popisky: data.fotky || {} });
    }
    return out;
}

const nbsp = (s) => String(s).replace(/ /g, ' ');
const tisice = (n) => nbsp(Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' '));
const procenta = (x, d = 2) => nbsp(x.toFixed(d).replace('.', ',') + ' %');

/** Všechno, co se ze vstupních čísel dá spočítat — ať nikde nezůstane staré číslo. */
function projektCisla(p) {
    const investice = p.kupni_cena + p.rekonstrukce;
    const plocha = p.pocet_bytu * p.plocha_bytu;
    const mesicne = p.najem * p.pronajato_bytu;
    const rocne = mesicne * 12;
    return {
        investice, plocha, mesicne, rocne,
        hruby: rocne / investice * 100,
        poPojisteni: (rocne - p.pojisteni_rocne) / investice * 100,
        navratnost: investice / rocne,
        obsazenost: Math.round(p.pronajato_bytu / p.pocet_bytu * 100),
        podilNakupu: p.kupni_cena / investice * 100,
        najemM2: Math.round(p.najem / p.plocha_bytu),
        citlivost: [100, 95, 90].map((o) => ({ o, rocne: rocne * o / 100, vynos: rocne * o / 100 / investice * 100 })),
    };
}

const projektUrl = (p) => `/realizace/${p.slug}`;
const projektFoto = (p, f) => `/images/projekty/${p.slug}/${f}`;
const projektCover = (p) => p.fotky.find((f) => COVER_NAME.test(f));

/** Široká karta nahoře na /realizace. */
function renderProjektKarta(p) {
    const c = projektCisla(p);
    const kp = `L.projekt.${p.slug}`;
    return `            <a href="${projektUrl(p)}" class="projekt-karta">
                <div class="projekt-karta-foto"><img src="${projektFoto(p, projektCover(p))}" alt="${escapeHtml(p.title)}" loading="lazy" decoding="async">
                    <span class="realizace-karta-stitek" data-i18n="pj.badge">V provozu</span></div>
                <div class="projekt-karta-telo">
                    <div class="listing-card-location">${escapeHtml(p.location_short)}</div>
                    <h3 data-i18n="${kp}.title">${escapeHtml(p.title)}</h3>
                    <p class="projekt-karta-text" data-i18n="${kp}.perex">${escapeHtml(p.casti['Perex'] || '')}</p>
                    <div class="projekt-mini">
                        <div><strong>${nbsp(formatCzk(c.investice))}</strong><span data-i18n="pj.stat.invest">celková investice</span></div>
                        <div><strong>${procenta(c.hruby)}</strong><span data-i18n="pj.stat.yield">hrubý roční výnos</span></div>
                        <div><strong>${c.obsazenost}&nbsp;%</strong><span data-i18n="pj.stat.occ">obsazenost bytů</span></div>
                    </div>
                    <div class="realizace-fakta"><span data-i18n="pj.fakt.housio">Správa přes Housio</span><span>${escapeHtml(p.investor)}</span></div>
                    <span class="listing-card-link" data-i18n="pj.link">Celý projekt →</span>
                </div>
            </a>`;
}

function renderProjektyBlok(projekty) {
    if (!projekty.length) return '';
    return `
<section class="projekty-blok">
    <div class="container">
        <div class="section-eyebrow" data-i18n="pj.section">Běžící projekty</div>
        <p class="projekty-blok-text" data-i18n="pj.section.text">Domy, které po rekonstrukci dál držíme a pronajímáme. Čísla jsou ze skutečného provozu.</p>
${projekty.map(renderProjektKarta).join('\n')}
    </div>
</section>
`;
}

/** Dům v řezu: patra shora dolů, byty vedle sebe, dole sklepy. */
function renderProjektDum(p) {
    const pater = Math.ceil(p.pocet_bytu / p.byty_na_patro);
    const patra = [];
    for (let f = pater; f >= 1; f--) {
        const byty = [];
        for (let b = (f - 1) * p.byty_na_patro + 1; b <= Math.min(f * p.byty_na_patro, p.pocet_bytu); b++) {
            const pronajato = b <= p.pronajato_bytu;
            byty.push(`<div class="projekt-byt"><b><span data-i18n="pj.unit">Byt</span> ${b}</b><span class="projekt-byt-meta">${escapeHtml(p.dispozice)} · ${p.plocha_bytu}&nbsp;m²</span><span class="projekt-byt-najem">${tisice(p.najem)}&nbsp;Kč</span>${pronajato ? '<span class="projekt-pill" data-i18n="rz.rented">Pronajato</span>' : ''}</div>`);
        }
        patra.push(`                <div class="projekt-patro"><span class="projekt-np" data-i18n="pj.np.${f}">${f}. NP</span>${byty.join('')}</div>`);
    }
    return `<div class="projekt-dum" role="img" aria-label="${p.pocet_bytu} bytů na ${pater} podlažích, ${p.pronajato_bytu} pronajato">
            <div class="projekt-strecha"></div>
            <div class="projekt-fasada">
${patra.join('\n')}
            </div>
            <div class="projekt-sklep"><span data-i18n="pj.cellar">Suterén: sklepní kóje</span> ${p.pocet_bytu}&nbsp;×&nbsp;${p.plocha_sklepu}&nbsp;m²</div>
        </div>`;
}

function buildProjekt(p) {
    const c = projektCisla(p);
    const kp = `L.projekt.${p.slug}`;
    const reko = (p.casti['Rekonstrukce'] || '').split('\n');
    const rekoText = reko.filter((r) => r.trim() && !/^\s*-\s/.test(r)).join(' ').trim();
    const rekoBody = reko.filter((r) => /^\s*-\s/.test(r)).map((r) => r.replace(/^\s*-\s*/, '').trim());
    const radek = (key, label, value, cls = '') => `<div${cls ? ` class="${cls}"` : ''}><dt data-i18n="${key}">${label}</dt><dd>${value}</dd></div>`;
    const housio = [
        ['pj.h1', 'Nájmy a cash flow', 'Předpisy, platby a čistý příjem celého domu na jednom místě.'],
        ['pj.h2', 'Kontrola plateb', 'Housio porovná předpis s přijatou platbou a upozorní, kdo dluží.'],
        ['pj.h3', 'Konce smluv', 'Upozornění e-mailem 30, 14, 7, 3 a 1 den předem.'],
        ['pj.h4', 'Pojištění, revize a energie', 'Dodavatelé, čísla smluv a EAN pohromadě, na revize upozorní předem.'],
        ['pj.h5', 'Doklady', 'Potvrzení o platbě v PDF a roční vyúčtování služeb.'],
    ];

    const telo = `<main id="obsah">

<header class="page-header">
    <div class="container">
        <div class="page-header-eyebrow" data-i18n="pj.eyebrow">Běžící projekt</div>
        <h1>${escapeHtml(p.nazev)}</h1>
        <p class="page-header-text" data-i18n="${kp}.lead">${escapeHtml(p.casti['Úvod'] || '')}</p>
        <div class="realizace-cisla">
            <div><strong>${tisice(c.investice)}&nbsp;Kč</strong><span data-i18n="pj.stat.invest">celková investice</span></div>
            <div><strong>${tisice(c.rocne)}&nbsp;Kč</strong><span data-i18n="pj.stat.rent">roční nájemné</span></div>
            <div class="projekt-cislo-hlavni"><strong>${procenta(c.hruby)}</strong><span data-i18n="pj.stat.yield">hrubý roční výnos</span></div>
            <div><strong>${c.obsazenost}&nbsp;%</strong><span data-i18n="pj.stat.occ">obsazenost bytů</span></div>
        </div>
        <p class="projekt-stav"><span data-i18n="pj.asof">Stav k</span> ${escapeHtml(p.stav_k)}</p>
    </div>
</header>

<section class="projekt-sekce">
    <div class="container projekt-dva">
        <div>
            <h2 class="projekt-h2" data-i18n="pj.invest.h">Investice</h2>
            <div class="projekt-tabulka">
                <table>
                    <thead><tr><th data-i18n="pj.th.item">Položka</th><th data-i18n="pj.th.total">Celkem</th><th data-i18n="pj.th.unit">Na byt</th><th data-i18n="pj.th.m2">Na m²</th></tr></thead>
                    <tbody>
                        <tr><td data-i18n="pj.row.buy">Kupní cena</td><td>${tisice(p.kupni_cena)}</td><td>${tisice(p.kupni_cena / p.pocet_bytu)}</td><td>${tisice(p.kupni_cena / c.plocha)}</td></tr>
                        <tr><td data-i18n="pj.row.reno">Rekonstrukce</td><td>${tisice(p.rekonstrukce)}</td><td>${tisice(p.rekonstrukce / p.pocet_bytu)}</td><td>${tisice(p.rekonstrukce / c.plocha)}</td></tr>
                        <tr class="projekt-soucet"><td data-i18n="pj.th.total">Celkem</td><td>${tisice(c.investice)}</td><td>${tisice(c.investice / p.pocet_bytu)}</td><td>${tisice(c.investice / c.plocha)}</td></tr>
                    </tbody>
                </table>
            </div>
            <div class="projekt-pruh" role="img" aria-label="Nákup ${procenta(c.podilNakupu, 1)}, rekonstrukce ${procenta(100 - c.podilNakupu, 1)}"><span style="width:${c.podilNakupu.toFixed(1)}%"></span><span></span></div>
            <div class="projekt-legenda"><span><i class="projekt-legenda-nakup"></i><span data-i18n="pj.legend.buy">Nákup</span> ${procenta(c.podilNakupu, 1)}</span><span><i class="projekt-legenda-reko"></i><span data-i18n="pj.row.reno">Rekonstrukce</span> ${procenta(100 - c.podilNakupu, 1)}</span></div>
            <p class="projekt-pozn" data-i18n="pj.invest.note">Částky v Kč. Cena za m² počítá s obytnou plochou bez sklepních kójí.</p>
        </div>
        <div>
            <h2 class="projekt-h2" data-i18n="pj.yield.h">Výnos</h2>
            <dl class="projekt-radky">
                ${radek('pj.y.month', 'Měsíční nájemné', `${tisice(c.mesicne)}&nbsp;Kč`)}
                ${radek('pj.y.year', 'Roční nájemné', `${tisice(c.rocne)}&nbsp;Kč`)}
                ${radek('pj.y.gross', 'Hrubý roční výnos', procenta(c.hruby), 'projekt-radek-hlavni')}
                ${radek('pj.y.ins', 'Pojištění domu za rok (kalkulace)', `−${tisice(p.pojisteni_rocne)}&nbsp;Kč`)}
                ${radek('pj.y.net', 'Výnos po pojištění', procenta(c.poPojisteni))}
                ${radek('pj.y.payback', 'Prostá návratnost z hrubého nájemného', `${c.navratnost.toFixed(1).replace('.', ',')}&nbsp;<span data-i18n="pj.years">roku</span>`)}
            </dl>
            <div class="projekt-tabulka">
                <table>
                    <thead><tr><th data-i18n="pj.sens.occ">Obsazenost</th><th data-i18n="pj.y.year">Roční nájemné</th><th data-i18n="pj.y.gross">Hrubý roční výnos</th></tr></thead>
                    <tbody>
${c.citlivost.map((s) => `                        <tr><td>${s.o}&nbsp;%${s.o === c.obsazenost ? ' <span class="projekt-dnes" data-i18n="pj.today">dnes</span>' : ''}</td><td>${tisice(s.rocne)}&nbsp;Kč</td><td>${procenta(s.vynos)}</td></tr>`).join('\n')}
                    </tbody>
                </table>
            </div>
            <p class="projekt-pozn" data-i18n="pj.yield.note">Výnos nezahrnuje daň z nemovitosti ani náklady na správu. Zálohy na služby a energie platí nájemníci navíc, proto se do výnosu nepočítají.</p>
        </div>
    </div>
</section>

<section class="projekt-sekce projekt-sekce-alt">
    <div class="container">
        <h2 class="projekt-h2" data-i18n="pj.units.h">Byty v domě</h2>
        <div class="projekt-byty">
        ${renderProjektDum(p)}
        <dl class="projekt-radky">
            ${radek('pj.p.disp', 'Dispozice', escapeHtml(p.dispozice))}
            ${radek('pj.p.area', 'Plocha bytu', `${p.plocha_bytu}&nbsp;m² + ${p.plocha_sklepu}&nbsp;m² <span data-i18n="pj.p.cellar">sklep</span>`)}
            ${radek('pj.p.total', 'Obytná plocha celkem', `${c.plocha}&nbsp;m²`)}
            ${radek('pj.p.own', 'Vlastnictví', '<span data-i18n="pj.p.own.v">osobní, samostatné jednotky</span>')}
            ${radek('pj.p.m2', 'Nájemné za m² měsíčně', `${c.najemM2}&nbsp;Kč`)}
            ${radek('pj.p.let', 'Pronajato', `<span data-i18n="${kp}.pronajato">${escapeHtml(p.casti['Pronajato'] || '')}</span>`)}
            ${radek('pj.p.investor', 'Investor', p.investor_web ? `<a href="${escapeHtml(p.investor_web)}" target="_blank" rel="noopener noreferrer">${escapeHtml(p.investor)}</a>` : escapeHtml(p.investor))}
        </dl>
        </div>
    </div>
</section>

<section class="projekt-sekce">
    <div class="container">
        <h2 class="projekt-h2"><span data-i18n="pj.reno.h">Rekonstrukce</span> ${escapeHtml(p.rok_rekonstrukce || '')}</h2>
        <p class="projekt-reko-cislo"><strong>${tisice(p.rekonstrukce)}&nbsp;Kč</strong> · ${tisice(p.rekonstrukce / p.pocet_bytu)}&nbsp;Kč <span data-i18n="pj.perunit">na byt</span></p>
        ${rekoText ? `<p class="projekt-reko-text" data-i18n="${kp}.reno.text">${escapeHtml(rekoText)}</p>` : ''}
        <ul class="projekt-reko-seznam">
${rekoBody.map((t, i) => `            <li data-i18n="${kp}.reno.${i + 1}">${escapeHtml(t)}</li>`).join('\n')}
        </ul>
        <div class="projekt-fotky">
${p.fotky.map((f) => {
        const popisek = p.popisky[f] || '';
        return `            <figure><img src="${projektFoto(p, f)}" alt="${escapeHtml(popisek)}"${popisek ? ` data-i18n-alt="T.${escapeHtml(popisek)}"` : ''} loading="lazy" decoding="async">${popisek ? `<figcaption${ti(popisek)}>${escapeHtml(popisek)}</figcaption>` : ''}</figure>`;
    }).join('\n')}
        </div>
    </div>
</section>

<section class="projekt-sekce projekt-sekce-alt">
    <div class="container">
        <h2 class="projekt-h2" data-i18n="pj.housio.h">Správa přes Housio</h2>
        <p class="projekt-reko-text" data-i18n="pj.housio.text">Nájmy celého domu spravujeme v aplikaci Housio, kterou vyvíjíme pro pronajímatele.</p>
        <div class="projekt-housio">
${housio.map(([k, t, d]) => `            <div><h3 data-i18n="${k}.t">${t}</h3><p data-i18n="${k}.d">${d}</p></div>`).join('\n')}
        </div>
        <p class="realizace-zpet"><a href="/housio" data-i18n="pj.housio.link">Více o Housiu →</a></p>
    </div>
</section>

<section class="listing-cta-block">
    <div class="container">
        <div class="section-eyebrow" data-i18n="pj.cta.eyebrow">Hledáte podobnou investici?</div>
        <h2 data-i18n="pj.cta.title">Ukážu vám, co právě nabízíme investorům.</h2>
        <p data-i18n="pj.cta.text">Byty a domy s výnosem, často už pronajaté. Ozvu se obvykle do 24 hodin.</p>
        <p><a href="/investors" class="btn btn-primary" data-i18n="rz.cta.invest">Aktuální investice</a> &nbsp; <a href="/investicni-strategie" class="btn btn-outline" data-i18n="nav.strategy">Investiční strategie</a></p>
        <p class="realizace-zpet"><a href="/realizace" data-i18n="rz.back">← Všechny realizace</a></p>
    </div>
</section>

`;
    let html = readTemplate('listing-index.html');
    html = html.slice(0, html.indexOf('<main id="obsah">')) + telo + html.slice(html.indexOf('</main>'));
    html = renderTemplate(html, {
        page_title: escapeHtml(`${p.nazev} — běžící projekt | Jan Řeháček`),
        meta_description: escapeHtml(`Investiční projekt ${p.investor}: ${p.pocet_bytu} bytů ${p.dispozice} po rekonstrukci, investice ${formatCzk(c.investice)}, hrubý výnos ${procenta(c.hruby).replace(/ /g, ' ')}, obsazenost ${c.obsazenost} %, správa přes Housio.`),
        canonical: SITE_URL + projektUrl(p),
    });
    html = html.replace('https://www.janrehacek.com/images/og-default.jpg', SITE_URL + projektFoto(p, projektCover(p)))
        .replace(/<meta property="og:image:width" content="\d+">\s*<meta property="og:image:height" content="\d+">\s*/, '')
        .replace(' class="active" data-i18n="nav.listings"', ' data-i18n="nav.listings"')
        .replace('<a href="/realizace" data-i18n="nav.realizace">', '<a href="/realizace" class="active" data-i18n="nav.realizace">')
        .replace('<script src="/assets/realizace-i18n.js" defer></script>', '<script src="/assets/realizace-i18n.js" defer></script>\n<script src="/assets/projekty-i18n.js" defer></script>');
    const dir = path.join(ROOT, 'realizace', p.slug);
    fs.mkdirSync(dir, { recursive: true });
    const out = path.join(dir, 'index.html');
    fs.writeFileSync(out, html);
    console.log(`  → realizace/${p.slug}/index.html  (běžící projekt)`);
    return out;
}

// ===== DETAIL-PAGE PIECES =====

/** Parent pages of a listing, shared by visible breadcrumbs and JSON-LD. */
function breadcrumbTrail(l) {
    const trail = [{ name: 'Domů', path: '/', key: 'nav.home' }];
    if (l.type === 'investicni') {
        trail.push({ name: 'Pro investory', path: '/investors', key: 'nav.investors' });
    } else {
        trail.push({ name: 'Nabídka', path: '/nabidka', key: 'nav.listings' });
        trail.push(l.type === 'pronajem'
            ? { name: 'Pronájem', path: '/nabidka/pronajem', key: 'listings.tabs.rent' }
            : { name: 'Prodej',   path: '/nabidka/prodej',   key: 'listings.tabs.sale' });
    }
    return trail;
}

function renderBreadcrumbs(l) {
    const links = breadcrumbTrail(l).map(c => `<a href="${c.path}" data-i18n="${c.key}">${escapeHtml(c.name)}</a>`);
    return `<nav class="breadcrumbs" aria-label="Drobečková navigace">${links.join('<span aria-hidden="true">/</span>')}</nav>`;
}

/** Contact button: custom `cta:` text from info.md (shared-term key) or the default key. */
function renderCtaButton(l) {
    const custom = l.cta && l.cta.trim() !== DEFAULT_CTA ? l.cta.trim() : '';
    return custom
        ? `<a href="/contact" class="btn btn-primary"${ti(custom)}>${escapeHtml(custom)}</a>`
        : `<a href="/contact" class="btn btn-primary" data-i18n="listing.detail.cta.viewing">${DEFAULT_CTA}</a>`;
}

/** Link between the two pages of a property listed both for sale and for investors. */
function renderCrosslink(l, dupSlugs) {
    if (!dupSlugs.has(l.slug)) return '';
    if (l.type === 'prodej') {
        return `\n        <p class="listing-crosslink"><a href="/investors/${l.slug}" data-i18n="listings.crosslink.toInvest">Tuto nemovitost najdete i mezi investičními příležitostmi — s výnosem a investičními čísly →</a></p>`;
    }
    if (l.type === 'investicni') {
        return `\n        <p class="listing-crosslink"><a href="/nabidka/prodej/${l.slug}" data-i18n="listings.crosslink.toSale">Tato nemovitost je i v běžné nabídce k prodeji →</a></p>`;
    }
    return '';
}

/** "2 420 000 Kč" → 2420000. null when there is no plain number (e.g. "Cena na vyžádání", "2,5 mil."). */
function priceNumber(s) {
    const str = String(s || '');
    const m = str.match(/\d{1,3}(?:[  .]\d{3})+(?!\d)|\d+/);
    if (!m) return null;
    const after = str.slice(m.index + m[0].length);
    if (/^,\d/.test(after) || /mil|tis/i.test(str)) return null;   // decimals / abbreviations → don't guess
    return Number(m[0].replace(/\D/g, ''));
}

/** Floor area in m² for structured data: `area:` or a plain "56 m²" size_total. */
function areaNumber(l) {
    let v = null;
    if (l.area !== '' && l.area != null) v = parseFloat(String(l.area).replace(',', '.'));
    else {
        const m = String(l.size_total || '').match(/^\s*(\d+(?:[.,]\d+)?)\s*m²\s*$/);
        if (m) v = parseFloat(m[1].replace(',', '.'));
    }
    return Number.isFinite(v) ? v : null;
}

function buildJsonLd(l, canonical, imageUrl) {
    const availability = CLOSED.has(l.status) ? 'https://schema.org/SoldOut'
        : l.status === 'rezervovano' ? 'https://schema.org/LimitedAvailability'
        : 'https://schema.org/InStock';
    const price = priceNumber(l.price);
    const offer = { '@type': 'Offer', priceCurrency: 'CZK', availability };
    if (price != null) {
        if (l.type === 'pronajem') {
            offer.priceSpecification = { '@type': 'UnitPriceSpecification', price, priceCurrency: 'CZK', unitCode: 'MON' };
        } else {
            offer.price = price;
        }
    }

    const listing = { '@type': 'RealEstateListing', name: l.title };
    if (l.short_description) listing.description = l.short_description;
    listing.url = canonical;
    if (imageUrl) listing.image = imageUrl;
    listing.offers = offer;
    // RealEstateListing je typ stránky — adresa a plocha patří samotné nemovitosti (about)
    const property = { '@type': 'Accommodation', name: l.title };
    const locality = l.location_short || l.location_long;
    if (locality) property.address = { '@type': 'PostalAddress', addressLocality: locality, addressCountry: 'CZ' };
    const area = areaNumber(l);
    if (area != null) property.floorSize = { '@type': 'QuantitativeValue', value: area, unitCode: 'MTK' };
    if (property.address || property.floorSize) listing.about = property;

    const crumbs = breadcrumbTrail(l).concat([{ name: l.title, path: listingUrl(l) }]);
    const breadcrumbs = {
        '@type': 'BreadcrumbList',
        itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: SITE_URL + c.path })),
    };

    return JSON.stringify({ '@context': 'https://schema.org', '@graph': [listing, breadcrumbs] })
        .replace(/<\//g, '<\\/');
}

function ogImage(l) {
    const file = l.cover ? imgPath(l, l.cover) : path.join(ROOT, 'images', 'og-default.jpg');
    const url = SITE_URL + (l.cover ? imgUrl(l, l.cover) : '/images/og-default.jpg');
    const dim = imageSize(file);
    if (!dim) console.warn(`  ⚠ ${l.type}/${l.slug}: nelze zjistit rozměry úvodní fotky`);
    return { url, width: dim ? dim.width : '', height: dim ? dim.height : '', type: mimeOf(file) };
}

/**
 * Czech-default plural for "X aktivních nabídek".
 * Runtime JS re-renders this per language via Intl.PluralRules, keyed off
 * data-i18n-key="listings.count" + data-i18n-count="{n}".
 */
function pluralizeOffers(n) {
    if (n === 1)              return `${n} aktivní nabídka`;
    if (n >= 2 && n <= 4)     return `${n} aktivní nabídky`;
    return `${n} aktivních nabídek`;
}

/** Czech-default plural for "X aktivních příležitostí" (investor landing counter). */
function pluralizeInvestorOffers(n) {
    if (n === 1)              return `${n} aktivní příležitost`;
    if (n >= 2 && n <= 4)     return `${n} aktivní příležitosti`;
    return `${n} aktivních příležitostí`;
}

/**
 * Shorten a price string for the mobile sticky CTA bar.
 * "15 900 000 Kč" → "15,9 mil Kč";  "13 900 Kč / měsíc" → "13,9 tis. Kč / měsíc"
 * Falls back to the original string if no numeric token can be parsed.
 */
function shortenPriceForSticky(s) {
    if (!s) return '';
    const digits = (s.match(/\d+/g) || []).join('');
    if (!digits) return escapeHtml(s);
    const n = parseInt(digits, 10);
    if (!Number.isFinite(n)) return escapeHtml(s);
    // Currency: take the last alpha token (Kč, EUR, …). Default to Kč.
    const curMatch = s.match(/(Kč|CZK|EUR|€|USD|\$)/i);
    const currency = curMatch ? curMatch[0] : 'Kč';
    // Trailing qualifier like "/ měsíc"
    const suffixMatch = s.match(/\/\s*\S+\s*$/);
    const suffix = suffixMatch ? ' ' + suffixMatch[0].trim() : '';
    const fmt = (val, unit) => {
        let str = val.toFixed(1);
        if (str.endsWith('.0')) str = str.slice(0, -2);
        const s2 = `${str.replace('.', ',')} <span data-i18n="rz.cena.${unit === 'mil' ? 'mil' : 'tis'}">${unit}</span> ${escapeHtml(currency)}`;
        return suffix ? s2 + ' ' + cenaHtml(suffix.trim()) : s2;
    };
    if (n >= 1_000_000) return fmt(n / 1_000_000, 'mil');
    if (n >= 1_000)     return fmt(n / 1_000,     'tis.');
    return escapeHtml(s);
}

// ===== INDEX-PAGE META DESCRIPTIONS (built from the listings on the page) =====

function pluralCz(n, one, few, many) {
    if (n === 1) return one;
    if (n >= 2 && n <= 4) return few;
    return many;
}

/** Kolik dní nabídka ležela, než se prodala. null, když data chybí nebo nedávají smysl. */
function dnuNaTrhu(l) {
    // Když Honza zná jen počet dní (ne data), zapíše ho do realizace: dnu_prodeje: 5
    const r = l.realizace || {};
    if (r.dnu_prodeje !== undefined && /^\d+$/.test(String(r.dnu_prodeje))) return Number(r.dnu_prodeje);
    if (!l.nabidnuto || !l.prodano_kdy) return null;
    const od = new Date(l.nabidnuto);
    const do_ = new Date(l.prodano_kdy);
    if (Number.isNaN(+od) || Number.isNaN(+do_)) return null;
    const dnu = Math.round((do_ - od) / 86400000);
    return dnu >= 0 ? dnu : null;
}

/** „za 9 dní“ · „za 3 týdny“ · „za 4 měsíce“ — podle toho, co se líp čte. */
/** Cena do HTML: „/ měsíc“ a „Cena na vyžádání“ dostanou překladový klíč. */
function cenaHtml(price) {
    if (!price) return '';
    if (price === 'Cena na vyžádání') return '<span data-i18n="listings.info.priceOnRequest">Cena na vyžádání</span>';
    return escapeHtml(price).replace(/\/\s*měsíc\s*$/, '/ <span data-i18n="rz.mesic">měsíc</span>');
}

/** „Prodáno za 20 dní“ s překladem: v cizích jazycích vždy ve dnech (klíč s množným číslem). */
function dobaHtml(l) {
    const dnu = dnuNaTrhu(l);
    const doba = dobaProdeje(dnu);
    if (!doba) return '';
    const slovo = l.status === 'pronajato' ? 'Pronajato' : 'Prodáno';
    const klic = l.status === 'pronajato' ? 'rz.pronajato' : 'rz.prodano';
    return `<span data-i18n-key="${klic}" data-i18n-count="${dnu}">${escapeHtml(`${slovo} ${doba}`)}</span>`;
}

function dobaProdeje(dnu) {
    if (dnu === null) return '';
    // Do 99 dní přesně ve dnech — „za 33 dní“ je přesnější než zaokrouhlené „za 5 týdnů“.
    if (dnu <= 99) return `za ${dnu} ${pluralCz(dnu, 'den', 'dny', 'dní')}`;
    if (dnu <= 70) {
        const t = Math.round(dnu / 7);
        return `za ${t} ${pluralCz(t, 'týden', 'týdny', 'týdnů')}`;
    }
    const m = Math.round(dnu / 30);
    return `za ${m} ${pluralCz(m, 'měsíc', 'měsíce', 'měsíců')}`;
}

/** "2 290 000" → "2,29 mil. Kč";  13900 → "13 900 Kč" */
function formatCzk(n) {
    if (n >= 1e6) return (n / 1e6).toFixed(2).replace(/\.?0+$/, '').replace('.', ',') + ' mil. Kč';
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' Kč';
}

function minPrice(ls) {
    const prices = ls.map(l => priceNumber(l.price)).filter(n => n != null);
    return prices.length ? Math.min(...prices) : null;
}

/** "Karviná — ČSL. armády" → "Karviná";  "Ostrava-Poruba — Oty Synka" → "Ostrava" */
function cityOf(l) {
    const s = l.location_short || l.location_long || '';
    return s.split(/\s*[—–,]\s*|\s+-\s+/)[0].split('-')[0].trim();
}

/** Cities of the listings, most frequent first (ties: build order), max 4 + "a okolí". */
function citiesText(ls) {
    const count = new Map();
    for (const l of ls) {
        const c = cityOf(l);
        if (c) count.set(c, (count.get(c) || 0) + 1);
    }
    const cities = [...count.keys()].sort((a, b) => count.get(b) - count.get(a));
    if (cities.length > 4) return cities.slice(0, 4).join(', ') + ' a okolí';
    if (cities.length <= 1) return cities[0] || '';
    return cities.slice(0, -1).join(', ') + ' a ' + cities[cities.length - 1];
}

function describeAll(avail) {
    const n = avail.length;
    if (!n) return 'Aktuální nabídka bytů a domů k prodeji i pronájmu v Moravskoslezském kraji od Jana Řeháčka — investora a realitního experta.';
    const sale = minPrice(avail.filter(l => l.type === 'prodej'));
    const rent = minPrice(avail.filter(l => l.type === 'pronajem'));
    const prices = [
        sale != null ? `prodej od ${formatCzk(sale)}` : '',
        rent != null ? `pronájem od ${formatCzk(rent)} měsíčně` : '',
    ].filter(Boolean).join(', ');
    return `Byty a domy k prodeji i pronájmu — ${citiesText(avail)}. ${n} ${pluralCz(n, 'aktuální nabídka', 'aktuální nabídky', 'aktuálních nabídek')}${prices ? ': ' + prices : ''}.`;
}

function describeSale(avail) {
    const n = avail.length;
    if (!n) return 'Byty a domy na prodej v Moravskoslezském kraji od Jana Řeháčka — investora a realitního experta. Nové nabídky zde zveřejňujeme průběžně.';
    const min = minPrice(avail);
    const price = min == null ? '' : (n === 1 ? ` za ${formatCzk(min)}` : ` s cenou od ${formatCzk(min)}`);
    return `Byty a domy na prodej — ${citiesText(avail)}. ${n} ${pluralCz(n, 'aktuální nabídka', 'aktuální nabídky', 'aktuálních nabídek')}${price}. Fotografie a podrobný popis u každé nabídky.`;
}

function describeRent(avail) {
    const n = avail.length;
    if (!n) return 'Pronájem bytů v Moravskoslezském kraji od Jana Řeháčka — investora a realitního experta. Nové nabídky zde zveřejňujeme průběžně.';
    const min = minPrice(avail);
    const price = min == null ? '' : (n === 1 ? `, nájem ${formatCzk(min)} měsíčně` : `, nájem od ${formatCzk(min)} měsíčně`);
    const noCommission = avail.every(l => /^0\s*Kč$|bez provize/i.test(String(l.commission).trim()));
    return `Pronájem bytů v Moravskoslezském kraji — ${citiesText(avail)}. ${n} ${pluralCz(n, 'aktuální nabídka', 'aktuální nabídky', 'aktuálních nabídek')}${price}${noCommission ? ', bez provize' : ''}. Fotografie a podrobný popis u každé nabídky.`;
}

function describeInvest(avail) {
    const n = avail.length;
    if (!n) return 'Investiční nemovitosti pro vážné investory — činžovní domy, bytové jednotky a celé projekty s důrazem na výnos a likviditu.';
    const min = minPrice(avail);
    const price = min == null ? '' : ` s cenou od ${formatCzk(min)}`;
    return `Investiční nemovitosti — ${citiesText(avail)}. ${n} ${pluralCz(n, 'aktivní příležitost', 'aktivní příležitosti', 'aktivních příležitostí')}${price}, s důrazem na výnos a likviditu.`;
}

/** Big category-choice cards shown only on /nabidka root, above the secondary filter tabs. */
function renderCategoryCards(counts) {
    return `        <div class="category-choice">
            <a href="/nabidka/pronajem" class="category-card">
                <div class="category-card-icon" aria-hidden="true">
                    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="17" cy="24" r="8"/>
                        <path d="M25 24h17M38 24v6M32 24v4"/>
                    </svg>
                </div>
                <div class="category-card-body">
                    <div class="category-card-eyebrow" data-i18n="listings.cat.rent.eyebrow">Nabídka pronájmů</div>
                    <h2 class="category-card-title" data-i18n="listings.cat.rent.title">Pronájem</h2>
                    <p class="category-card-subtitle" data-i18n="listings.cat.rent.desc">Byty a domy k pronajmutí přímo od majitele — bez provize, ihned k nastěhování.</p>
                </div>
                <div class="category-card-meta">
                    <span data-i18n-key="listings.count" data-i18n-count="${counts.pronajem}">${pluralizeOffers(counts.pronajem)}</span>
                    <span class="category-card-arrow">→</span>
                </div>
            </a>
            <a href="/nabidka/prodej" class="category-card">
                <div class="category-card-icon" aria-hidden="true">
                    <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M8 23L24 9l16 14"/>
                        <path d="M12 21v18h24V21"/>
                        <path d="M20 39V28h8v11"/>
                    </svg>
                </div>
                <div class="category-card-body">
                    <div class="category-card-eyebrow" data-i18n="listings.cat.sale.eyebrow">Nabídka k prodeji</div>
                    <h2 class="category-card-title" data-i18n="listings.cat.sale.title">Prodej</h2>
                    <p class="category-card-subtitle" data-i18n="listings.cat.sale.desc">Pečlivě vybrané byty a domy k investici i k bydlení po důkladné due diligence.</p>
                </div>
                <div class="category-card-meta">
                    <span data-i18n-key="listings.count" data-i18n-count="${counts.prodej}">${pluralizeOffers(counts.prodej)}</span>
                    <span class="category-card-arrow">→</span>
                </div>
            </a>
        </div>`;
}

/** Secondary filter nav under the hero. `activeTab` is one of 'vse' | 'pronajem' | 'prodej'. */
function renderFilterNav(activeTab, showLabel) {
    const tab = (key, href, label, i18nKey) =>
        `<a href="${href}"${key === activeTab ? ' class="active" aria-current="page"' : ''} data-i18n="${i18nKey}">${label}</a>`;
    const label = showLabel
        ? '        <div class="listings-tabs-label" data-i18n="listings.tabs.label">Nebo si projděte všechny nabídky</div>\n'
        : '';
    return `${label}        <nav class="listings-tabs" aria-label="Filtr nabídek">
            ${tab('vse',      '/nabidka',          'Vše',      'listings.tabs.all')}
            ${tab('pronajem', '/nabidka/pronajem', 'Pronájem', 'listings.tabs.rent')}
            ${tab('prodej',   '/nabidka/prodej',   'Prodej',   'listings.tabs.sale')}
        </nav>`;
}

function renderTemplate(template, replacements) {
    return template.replace(/\{\{(\w+)\}\}/g, (match, key) => {
        if (replacements[key] !== undefined) return replacements[key];
        console.warn(`  ⚠ Unmapped placeholder {{${key}}}`);
        return match;
    });
}

function readTemplate(name) {
    return fs.readFileSync(path.join(TEMPLATES_DIR, name), 'utf8');
}

/**
 * Read + validate one listing. Problems are pushed to `errors` (the build
 * stops after reading all listings, so every problem is reported at once).
 */
function readListing(type, slug, errors) {
    const rel = `images/listings/${type}/${slug}/info.md`;
    const infoPath = path.join(ROOT, rel);
    if (!fs.existsSync(infoPath)) {
        errors.push(`${rel}: soubor chybí`);
        return null;
    }
    let parsed;
    try {
        parsed = parseFrontmatter(fs.readFileSync(infoPath, 'utf8'));
    } catch (e) {
        errors.push(`${rel}: ${e.message}`);
        return null;
    }
    const { data, body } = parsed;
    const { sections, headings } = parseSections(body);

    // (a) "price:" with nothing after it parses as an empty map → "[object Object]" on the page
    for (const [key, val] of Object.entries(data)) {
        if (val && typeof val === 'object' && !MAP_FIELDS.has(key)) {
            errors.push(`${rel}: pole "${key}" nemá hodnotu — napište ji na stejný řádek (např. "${key}: …"), nebo řádek smažte`);
        }
    }
    // (b) unknown "## heading" → its text would silently disappear from the page
    for (const h of headings) {
        if (!SECTION_ALIASES[h]) {
            errors.push(`${rel}: neznámý nadpis "## ${h}" — povolené nadpisy: ${Object.keys(SECTION_ALIASES).map(x => `"${x}"`).join(', ')}`);
        }
    }
    // (c) required fields
    for (const f of ['title', 'price']) {
        if (data[f] == null || (typeof data[f] === 'string' && !data[f].trim())) {
            errors.push(`${rel}: chybí povinné pole "${f}"`);
        }
    }

    const vsechny = listImages(slug, type);
    const pudorysy = vsechny.filter((f) => PUDORYS_NAME.test(f));
    const pred = vsechny.filter((f) => PRED_NAME.test(f));
    const images = vsechny.filter((f) => !PUDORYS_NAME.test(f) && !PRED_NAME.test(f) && !VIDEO_POSTER.test(f));
    const video = fs.existsSync(path.join(LISTINGS_DIR, type, slug, VIDEO_FILE))
        ? { file: VIDEO_FILE, poster: vsechny.find((f) => VIDEO_POSTER.test(f)) || null }
        : null;
    const cover = findCover(images);

    if (data.type && data.type !== type) {
        console.warn(`  ⚠ ${slug}: frontmatter type="${data.type}" disagrees with folder type="${type}"`);
    }
    if (!cover) {
        console.warn(`  ⚠ ${slug}: no cover image found (looked for 01-uvodni.*, then any image)`);
    } else if (!COVER_NAME.test(cover)) {
        console.warn(`  ⚠ ${slug}: 01-uvodni.* not found — using "${cover}" as cover instead`);
    }

    const str = (v) => (typeof v === 'string' ? v : '');

    // Energeticka trida. Zakon c. 406/2000 Sb., § 7a: pri prodeji i pronajmu
    // se ukazatele z PENB uvadeji v inzerci. Kdyz vlastnik prukaz nepredlozi,
    // smi se uvest nejhorsi trida G — tu tedy dosadime, ale nahlas, protoze
    // na zrekonstruovanem byte zbytecne sraz dojem.
    let energyClass = str(data.energy_class).trim() || 'G';
    if (energyClass.toUpperCase() === 'G') chybiPENB.push(`${type}/${slug}`);

    return {
        slug,
        type,
        title: str(data.title) || slug,
        status: str(data.status) || 'aktivni',
        order: (data.order != null && data.order !== '') ? Number(data.order) : null,
        price: str(data.price) || 'Cena na vyžádání',
        deposit: str(data.deposit),
        commission: str(data.commission),
        available_from: str(data.available_from),
        location: str(data.location),
        location_short: str(data.location_short) || str(data.location),
        location_long: str(data.location_long) || str(data.location_short) || str(data.location),
        disposition: str(data.disposition),
        area: str(data.area),
        floor: str(data.floor),
        building_type: str(data.building_type),
        ownership: str(data.ownership),
        condition: str(data.condition),
        // Trida energeticke narocnosti z PENB. § 7a zakona c. 406/2000 Sb. ukladá
        // uvest ji v inzerci pri prodeji i pronajmu; kdyz vlastnik prukaz nepredlozi,
        // uvadi se nejhorsi trida G. Proto se tu nic nedomysli — kdyz pole chybi,
        // build na to nahlas upozorni a dosadi G.
        energy_class: energyClass,
        gps: str(data.gps),
        // Kdy šla nabídka ven a kdy se prodala. Z toho se počítá „prodáno za…“,
        // což je u makléře ten nejlepší důkaz — ne přídavné jméno, ale číslo.
        nabidnuto: str(data.nabidnuto),
        prodano_kdy: str(data.prodano),
        short_description: str(data.short_description),
        info_extra: data.info_extra || null,
        // Investicni-specific frontmatter fields
        price_per_sqm: str(data.price_per_sqm),
        size_total: str(data.size_total),
        units: str(data.units),
        state: str(data.state),
        occupancy: str(data.occupancy),
        declaration_of_owner: str(data.declaration_of_owner),
        cta: str(data.cta),
        cover_is_visualization: String(data.cover_is_visualization).toLowerCase() === 'true',
        // Stazeni nabidky z webu bez mazani. Cte se stejne jako
        // cover_is_visualization — z info.md chodi retezec, ne boolean.
        skryto: String(data.skryto).toLowerCase() === 'true',
        // Poznamka pod pudorysem. Pouziva se, kdyz se plocha na vykresu lisi
        // od smluvni — vykres byva prekresleny a neni meritkem.
        pudorys_note: str(data.pudorys_note),
        // Poznamka hned pod galerii, napr. ze nejde o vizualizaci. Psat jen to,
        // co na fotkach opravdu plati — kupujici na ni spoleha.
        fotky_note: str(data.fotky_note),
        // Realizace (NÁVRH): krátká fakta do karty a hlavičky příběhu.
        realizace: data.realizace || null,
        realizace_pribeh: sections.realizace_pribeh || '',
        investment_case: data.investment_case || null,
        description:        sections.description || '',
        highlights:         sections.highlights || '',
        investment_intent:  sections.investment_intent || '',
        state_description:  sections.state_description || '',
        specs: parseSpecs(sections.specs || ''),
        cover,
        gallery: images,
        pudorysy,
        video,
        // `video_ai: true` = film vytvořila AI podle výkresů a fotek. Pod přehrávačem
        // to pak stojí napsané — kupující musí vědět, že se nedívá na záznam.
        video_ai: String(data.video_ai).toLowerCase() === 'true',
        pred,
    };
}

/** All listings, validated and sorted. Exits with code 1 when any info.md is broken. */
function loadListings() {
    if (!fs.existsSync(LISTINGS_DIR)) {
        console.error(`✗ Listings folder missing: ${LISTINGS_DIR}`);
        process.exit(1);
    }
    const errors = [];
    const listings = [];
    const skryte = [];
    for (const type of TYPES) {
        const typeDir = path.join(LISTINGS_DIR, type);
        if (!fs.existsSync(typeDir)) continue;
        const slugs = fs.readdirSync(typeDir)
            .filter(f => !f.startsWith('_') && !f.startsWith('.'))
            .filter(f => fs.statSync(path.join(typeDir, f)).isDirectory())
            .sort();   // same order on every machine (Linux readdir order is not alphabetical)
        for (const slug of slugs) {
            const l = readListing(type, slug, errors);
            // `skryto: true` v info.md nabidku stahne z webu, ale nechá ji ležet
            // ve složce i s fotkami. Slozky nabidka/ a investors/ se pred kazdym
            // buildem mazou a generuji znovu, takze stranka zmizi sama — ze
            // seznamu, ze sitemapy i z llms.txt. Vraceni je prepsani jednoho
            // radku, nic se nemusi delat znovu.
            if (l && l.skryto) { skryte.push(`${type}/${slug}`); continue; }
            if (l) listings.push(l);
        }
    }
    if (errors.length) {
        console.error(`✗ Build zastaven — ${errors.length} ${pluralCz(errors.length, 'chyba', 'chyby', 'chyb')} v info.md:`);
        for (const e of errors) console.error(`  • ${e}`);
        process.exit(1);
    }

    if (skryte.length) {
        console.log(`  · skryto (skryto: true v info.md): ${skryte.join(', ')}`);
    }

    // Poradi na vypisech: 1) skupina podle stavu, 2) rucni `order`, 3) datum
    // `nabidnuto` od nejnovejsiho, 4) abecedne (stabilni razeni zdedene z readdiru).
    //
    // Bod 3 pribyl proto, aby nove nabidky slo videt nahore bez rucniho
    // cislovani. Nabidka bez data se radi az za ty s datem — nova dostane
    // `nabidnuto:` v info.md a tim predbehne starsi, u kterych datum nezname.
    const kdyNabidnuto = (l) => {
        if (!l.nabidnuto) return null;
        const d = new Date(l.nabidnuto);
        return Number.isNaN(+d) ? null : +d;
    };
    listings.sort((a, b) => {
        const ai = STATUS_ORDER.indexOf(a.status);
        const bi = STATUS_ORDER.indexOf(b.status);
        const sa = ai === -1 ? 99 : ai;
        const sb = bi === -1 ? 99 : bi;
        if (sa !== sb) return sa - sb;
        const oa = (a.order != null && !Number.isNaN(a.order)) ? a.order : 100;
        const ob = (b.order != null && !Number.isNaN(b.order)) ? b.order : 100;
        if (oa !== ob) return oa - ob;
        const na = kdyNabidnuto(a);
        const nb = kdyNabidnuto(b);
        if (na !== nb) {
            if (na === null) return 1;      // bez data az za ty s datem
            if (nb === null) return -1;
            return nb - na;                 // novejsi driv
        }
        return 0;
    });
    return listings;
}

// ===== llms.txt =====
//
// PROČ: jazykové modely dnes odpovídají na dotazy typu „kdo je dobrý makléř
// v Ostravě". Když na webu není krátké, strojově čitelné shrnutí, musí si ho
// model poskládat z marketingových nadpisů — nebo si tě nevybere vůbec.
// Soubor se skládá z toho, co na webu už je, ne z druhého popisu, co zastará.

function llmsTxt(listings) {
    const aktivni = listings.filter((l) => AVAILABLE.has(l.status) || l.status === 'rezervovano');
    const prodane = listings.filter((l) => CLOSED.has(l.status));
    const unikatni = (ls) => [...new Map(ls.map((l) => [l.slug, l])).values()];

    const radek = (l) => {
        const kde = l.location_long || l.location_short;
        const stav = l.status === 'rezervovano' ? ' (rezervováno)' : '';
        return `- [${l.title}](${SITE_URL}${listingUrl(l)})${stav}: ${l.price}, ${kde}. ${l.short_description}`;
    };

    const nabidka = unikatni(aktivni).length
        ? unikatni(aktivni).map(radek).join('\n')
        : '(momentálně žádná aktivní nabídka)';

    return `# Jan Řeháček

> Realitní makléř a investor z Ostravy. Prodej a pronájem bytů, domů a činžovních
> domů na Ostravsku a Karvinsku, investiční příležitosti pro klienty, rekonstrukce
> přes vlastní prověřené řemeslníky a platforma Housio na správu pronájmu.

Provozovatel: US Europe Group s.r.o., IČO 06779808, DIČ CZ06779808, Třebovická 5050/78, 722 00 Ostrava, Česko.
Kontakt: invest@janrehacek.com · +420 608 177 099
Web: ${SITE_URL}
Působnost: Ostrava, Karviná, Havířov, Horní Suchá, Petřvald a okolí (Moravskoslezský kraj).
Jazyky webu: čeština, slovenština, angličtina, němčina, francouzština, italština, španělština, polština, ruština, japonština, čínština.

## Co dělám

- **Prodej a pronájem nemovitostí** na Ostravsku a Karvinsku — byty, rodinné a činžovní domy, pozemky.
- **Odhad ceny nemovitosti zdarma** (${SITE_URL}/odhad-ceny): tržní odhad z realizovaných prodejů v okolí, ručně, do dvou pracovních dnů. Není to znalecký posudek — ten pro banku, dědictví nebo rozvod smí vystavit jen soudní znalec.
- **Investiční příležitosti** (${SITE_URL}/investors): nemovitosti vybrané pro výnos, s čísly a investičním záměrem.
- **Investiční strategie** (${SITE_URL}/investicni-strategie): jak se dívat na své investice (hrubý a čistý výnos, výnos z vlastních peněz), jak koupit první investiční byt, jak z jednoho bytu udělat portfolio a kde se v realitách vydělávají první větší peníze. Obecný návod s modelovými čísly, ne investiční doporučení.
- **Rekonstrukce** (${SITE_URL}/rekonstrukce): zednické práce, elektroinstalace, koupelny na klíč, podlahy, čištění fasád — přes prověřené živnostníky, se kterými dlouhodobě spolupracuju.
- **Housio** (https://www.housio.app): vlastní aplikace na správu pronájmu — nemovitosti, nájemníci, smlouvy, platby, revize.

## Aktuální nabídka

${nabidka}

## Hlídací pes

Kdo mezi aktuálními nabídkami nenajde to svoje, může si na ${SITE_URL}/nabidka nechat
poslat upozornění, jakmile přijde něco, co odpovídá jeho zadání.

## Prodané a pronajaté

Dřívější obchody zůstávají na webu pod čarou „Již není v nabídce“: ${prodane.length ? unikatni(prodane).length : 0} nemovitostí.

## Stránky

- [Úvod](${SITE_URL}/)
- [O mně](${SITE_URL}/about)
- [Služby](${SITE_URL}/services)
- [Investiční strategie](${SITE_URL}/investicni-strategie)
- [Odhad ceny zdarma](${SITE_URL}/odhad-ceny)
- [Rekonstrukce](${SITE_URL}/rekonstrukce)
- [Nabídka nemovitostí](${SITE_URL}/nabidka)
- [Pro investory](${SITE_URL}/investors)
- [Pro makléře](${SITE_URL}/pro-maklere)
- [Reference](${SITE_URL}/references)
- [Housio](${SITE_URL}/housio)
- [Kontakt](${SITE_URL}/contact)
- [Ochrana osobních údajů](${SITE_URL}/ochrana-osobnich-udaju)
`;
}

// ===== STRUKTUROVANÁ DATA RUČNĚ PSANÝCH STRÁNEK =====
//
// PROČ TO SKLÁDÁ BUILD: adresa, telefon a oblast působení se dřív neopakovaly
// nikde, protože JSON-LD byl jen na dvou stránkách z devíti. Opisovat je do
// sedmi dalších ručně znamená, že se po první změně telefonu rozejdou.
// Tady je jeden zdroj a build je rozsype do značek JSONLD:START/END.
//
// Makléř je `RealEstateAgent` (podtyp LocalBusiness) — právě podle něj skládá
// Google místní výsledky. Osoba zůstává zvlášť a je na firmu navázaná.

const OSOBA = `${SITE_URL}/#jan`;
const MAKLER = `${SITE_URL}/#makler`;
const WEB = `${SITE_URL}/#web`;

// Odkazy na profily jinde. Google je používá k propojení téže entity —
// čím víc ověřitelných míst, tím jistější si je, že jde pořád o jednoho člověka.
// Jen profily TÉHOŽ člověka. facebook.com/housioapp je stránka Housia,
// ne Janův profil — do sameAs nepatří, Google by tím dvě různé entity slepil
// v jednu. Až přibude LinkedIn nebo vlastní FB stránka, patří sem.
const PROFILY = [
    'https://www.instagram.com/skladnikhonza',
];

// Kraj není město — jako City by to byl nesmysl, který si Google přebere po svém.
const PUSOBNOST = [
    ...['Ostrava', 'Karviná', 'Havířov', 'Horní Suchá', 'Petřvald'].map((n) => ({ '@type': 'City', name: n })),
    { '@type': 'AdministrativeArea', name: 'Moravskoslezský kraj' },
];

function zakladniUzly() {
    return [
        {
            '@type': 'RealEstateAgent',
            '@id': MAKLER,
            name: 'Jan Řeháček — reality a investice',
            legalName: 'US Europe Group s.r.o.',
            identifier: '06779808',
            vatID: 'CZ06779808',
            url: `${SITE_URL}/`,
            image: `${SITE_URL}/images/jan-rehacek.jpg`,
            telephone: '+420608177099',
            email: 'invest@janrehacek.com',
            address: {
                '@type': 'PostalAddress',
                streetAddress: 'Třebovická 5050/78',
                postalCode: '722 00',
                addressLocality: 'Ostrava',
                addressCountry: 'CZ',
            },
            areaServed: PUSOBNOST,
            founder: { '@id': OSOBA },
            sameAs: PROFILY,
        },
        {
            '@type': 'Person',
            '@id': OSOBA,
            name: 'Jan Řeháček',
            url: `${SITE_URL}/`,
            image: `${SITE_URL}/images/jan-rehacek.jpg`,
            jobTitle: 'Investor a realitní expert',
            description: 'Investor, realitní expert a zakladatel platformy pro správu nemovitostí Housio.',
            email: 'invest@janrehacek.com',
            telephone: '+420608177099',
            knowsAbout: ['Investiční nemovitosti', 'Správa nemovitostí', 'Nájemní bydlení', 'Rekonstrukce bytů'],
            worksFor: { '@id': MAKLER },
            sameAs: PROFILY,
        },
        {
            '@type': 'WebSite',
            '@id': WEB,
            url: `${SITE_URL}/`,
            name: 'Jan Řeháček',
            inLanguage: 'cs',
            publisher: { '@id': OSOBA },
        },
    ];
}

function sluzba(nazev, popis, zdarma = false) {
    return {
        '@type': 'Service',
        name: nazev,
        description: popis,
        provider: { '@id': MAKLER },
        areaServed: PUSOBNOST,
        ...(zdarma ? { offers: { '@type': 'Offer', price: 0, priceCurrency: 'CZK' } } : {}),
    };
}

// Co se vysype na kterou stránku. Typ WebPage dostane každá — drobečky
// a provázání na firmu dávají vyhledávači kontext i tam, kde nic dalšího není.
const STRANKY_JSONLD = {
    'index.html': { cesta: '/', nazev: 'Jan Řeháček — investor a realitní expert',
        popis: 'Investiční nemovitosti, správa portfolia a rekonstrukce na Ostravsku a Karvinsku.' },
    'about.html': { cesta: '/about', nazev: 'O mně', typ: 'AboutPage',
        popis: 'Příběh, čísla a vize za jedním jménem.' },
    'services.html': { cesta: '/services', nazev: 'Služby',
        popis: 'Chytrý nákup, růst hodnoty portfolia, mentoring, stavební práce a investiční poradenství.',
        navic: () => [
            sluzba('Investiční poradenství', 'Výběr, posouzení a nákup investiční nemovitosti.'),
            sluzba('Správa nemovitostí', 'Vedení portfolia, nájemníci, smlouvy a výnosnost.'),
            sluzba('Mentoring pro investory', 'Jak vyhodnotit příležitost a spočítat riziko.'),
        ] },
    'investicni-strategie.html': { cesta: '/investicni-strategie', nazev: 'Investiční strategie',
        popis: 'Jak se dívat na své investice, jak koupit první investiční byt, jak z jednoho bytu udělat portfolio a kde se v realitách vydělávají první větší peníze.' },
    'references.html': { cesta: '/references', nazev: 'Reference',
        popis: 'Co o spolupráci říkají klienti.' },
    'rekonstrukce.html': { cesta: '/rekonstrukce', nazev: 'Rekonstrukce bytů',
        popis: 'Zednické práce, elektroinstalace, koupelny na klíč, podlahy i čištění fasád.',
        navic: () => [sluzba('Rekonstrukce bytů a domů',
            'Zednické práce, elektroinstalace, koupelny na klíč, podlahy a čištění fasád na Ostravsku a Karvinsku.')] },
    'odhad-ceny.html': { cesta: '/odhad-ceny', nazev: 'Odhad ceny nemovitosti zdarma',
        popis: 'Kolik je vaše nemovitost doopravdy. Odhad zdarma a nezávazně do dvou pracovních dnů.',
        navic: () => [sluzba('Odhad ceny nemovitosti',
            'Odhad tržní ceny bytu, domu nebo pozemku z realizovaných prodejů v okolí. Zdarma a nezávazně.', true)] },
    'contact.html': { cesta: '/contact', nazev: 'Kontakt', typ: 'ContactPage',
        popis: 'E-mail, telefon a formulář.' },
    'pro-maklere.html': { cesta: '/pro-maklere', nazev: 'Pro makléře',
        popis: 'Partnerský program pro realitní makléře.' },
    'housio.html': { cesta: '/housio', nazev: 'Housio',
        popis: 'Platforma pro správu pronájmu nemovitostí.',
        navic: () => [{
            '@type': 'SoftwareApplication',
            name: 'Housio',
            applicationCategory: 'BusinessApplication',
            operatingSystem: 'Web, iOS, Android',
            url: 'https://www.housio.app',
            author: { '@id': OSOBA },
            offers: { '@type': 'Offer', price: 0, priceCurrency: 'CZK' },
        }] },
};

function drobecky(cesta, nazev) {
    const polozky = [{ '@type': 'ListItem', position: 1, name: 'Domů', item: `${SITE_URL}/` }];
    if (cesta !== '/') polozky.push({ '@type': 'ListItem', position: 2, name: nazev, item: `${SITE_URL}${cesta}` });
    return { '@type': 'BreadcrumbList', itemListElement: polozky };
}

function updateJsonLd() {
    const re = /(<!-- JSONLD:START -->)[\s\S]*?([ \t]*)(<!-- JSONLD:END -->)/;
    let zmeneno = 0, celkem = 0;
    for (const [soubor, cfg] of Object.entries(STRANKY_JSONLD)) {
        const cesta = path.join(ROOT, soubor);
        if (!fs.existsSync(cesta)) { console.warn(`  ⚠ ${soubor}: stránka neexistuje`); continue; }
        const src = fs.readFileSync(cesta, 'utf8');
        if (!re.test(src)) { console.warn(`  ⚠ ${soubor}: značky JSONLD:START/END nenalezeny`); continue; }

        const graf = [
            ...zakladniUzly(),
            {
                '@type': cfg.typ || 'WebPage',
                '@id': `${SITE_URL}${cfg.cesta}#stranka`,
                url: `${SITE_URL}${cfg.cesta === '/' ? '/' : cfg.cesta}`,
                name: cfg.nazev,
                description: cfg.popis,
                inLanguage: 'cs',
                isPartOf: { '@id': WEB },
                about: { '@id': MAKLER },
            },
            drobecky(cfg.cesta, cfg.nazev),
            ...(cfg.navic ? cfg.navic() : []),
        ];
        const blok = `<script type="application/ld+json">\n${JSON.stringify({ '@context': 'https://schema.org', '@graph': graf }, null, 1)}\n</script>`;
        const out = src.replace(re, (m, start, indent, end) => `${start}\n${blok}\n${indent}${end}`);
        celkem++;
        if (out !== src) { fs.writeFileSync(cesta, out); zmeneno++; }
    }
    console.log(`  → strukturovaná data: ${celkem} stránek${zmeneno ? ` (${zmeneno} změněno)` : ' beze změny'}`);
}

/**
 * Homepage: replace everything between <!-- NABIDKY:START --> and <!-- NABIDKY:END -->
 * with cards of up to 3 available investment listings. Writes only when something changed.
 */
function updateHomepage(listings, cardTpl, file = HOMEPAGE_PATH,
                        znacka = 'NABIDKY',
                        vyber = (l) => l.type === 'investicni' && AVAILABLE.has(l.status)) {
    if (!fs.existsSync(file)) return false;
    const src = fs.readFileSync(file, 'utf8');
    const re = new RegExp(`(<!-- ${znacka}:START -->)[\\s\\S]*?\\n?([ \\t]*)(<!-- ${znacka}:END -->)`);
    if (!re.test(src)) {
        console.log(`  · ${path.basename(file)}: značky <!-- ${znacka}:START --> / <!-- ${znacka}:END --> nenalezeny — doporučené nabídky přeskočeny`);
        return false;
    }
    const featured = listings
        .filter(vyber)
        .slice(0, HOMEPAGE_FEATURED_MAX);
    const cards = featured.map(l => renderCard(l, cardTpl)).join('\n');
    const out = src.replace(re, (m, start, indent, end) => `${start}\n${cards ? cards + '\n' : ''}${indent}${end}`);
    if (out === src) {
        console.log(`  · ${path.basename(file)}: ${znacka} beze změny (${featured.length})`);
        return true;
    }
    fs.writeFileSync(file, out);
    console.log(`  → ${path.basename(file)}: ${znacka} aktualizovány (${featured.length} ${pluralCz(featured.length, 'karta', 'karty', 'karet')})`);
    return true;
}

/** Evaluate assets/script.js + assets/listings-i18n.js in a sandbox and return window.translations. */
function loadTranslations() {
    const noop = () => {};
    const el = { classList: { add: noop, remove: noop, toggle: noop, contains: () => false }, style: {},
                 setAttribute: noop, getAttribute: () => null, addEventListener: noop, appendChild: noop };
    const ctx = {
        document: {
            querySelectorAll: () => [], querySelector: () => null, getElementById: () => null,
            addEventListener: noop, createElement: () => el, body: el,
            documentElement: { setAttribute: noop, getAttribute: () => 'cs' },
        },
        navigator: { language: 'cs', languages: ['cs'] },
        localStorage: { getItem: () => null, setItem: noop },
        location: { href: '', pathname: '/', search: '', hash: '' },
        console: { log: noop, warn: noop, error: noop },
        setTimeout: noop, clearTimeout: noop, setInterval: noop, requestAnimationFrame: noop,
        matchMedia: () => ({ matches: false, addEventListener: noop }),
        Intl,
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    for (const f of ['assets/script.js', 'assets/listings-i18n.js', 'assets/realizace-i18n.js', 'assets/projekty-i18n.js']) {
        try {
            vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f, timeout: 5000 });
        } catch (e) {
            // Runtime DOM code may fail in the sandbox; the dictionaries are assigned before it.
        }
    }
    return ctx.translations || {};
}

/** Warn (never fail) about L.* / T.* keys used in generated pages that some language lacks. */
function checkTranslations(htmlFiles) {
    const dict = loadTranslations();
    if (!Object.keys(dict).length) {
        console.warn('  ⚠ i18n: slovníky se nepodařilo načíst — kontrola překladů přeskočena');
        return;
    }
    const keys = new Set();
    const re = /data-i18n(?:-html)?="([LT]\.[^"]*)"/g;
    for (const f of htmlFiles) {
        for (const m of fs.readFileSync(f, 'utf8').matchAll(re)) keys.add(m[1]);
    }
    const missing = [];
    for (const k of [...keys].sort()) {
        const langs = I18N_LANGS.filter(lang => !(dict[lang] && Object.prototype.hasOwnProperty.call(dict[lang], k)));
        if (langs.length) missing.push({ k, langs });
    }
    if (!missing.length) {
        console.log(`  ✓ i18n: všech ${keys.size} klíčů L.* / T.* je přeloženo do ${I18N_LANGS.length} jazyků`);
        return;
    }
    console.warn(`  ⚠ i18n: ${missing.length} z ${keys.size} klíčů L.* / T.* chybí v některém jazyce (zobrazí se česky):`);
    for (const { k, langs } of missing.slice(0, 20)) {
        console.warn(`      ${k}  [${langs.length === I18N_LANGS.length ? 'všechny jazyky' : langs.join(', ')}]`);
    }
    if (missing.length > 20) console.warn(`      … a dalších ${missing.length - 20}`);
}

/**
 * dist/ = only what the public may see (no README, build.js, templates, info.md).
 * HTML copies get ?v=<sha1:8> on local /assets/*.css|js and /images/*.jpg|png|webp URLs
 * so those files can be cached forever.
 */
function buildDist() {
    fs.rmSync(DIST_DIR, { recursive: true, force: true });
    fs.mkdirSync(DIST_DIR, { recursive: true });

    // Veřejný klíč Turnstile se doplňuje sem z proměnné prostředí, aby nebyl
    // natvrdo v repozitáři a šel měnit bez zásahu do kódu. Když není nastavená,
    // zástupný text zůstane a stránka widget vůbec nenačte.
    const TURNSTILE = process.env.TURNSTILE_SITEKEY || '';

    const SKIP_ROOT = new Set(['README.md', 'AGENTS.md', 'build.js', 'nahled.js', 'vercel.json',
        'package.json', 'package-lock.json', 'Spustit-nahled.command',
        // Návrhy referencí nesmí na web, dokud je klient neodsouhlasí.
        'NAVRHY-REFERENCI.md']);
    const PUBLIC_IMG = /\.(jpe?g|png|webp|gif|svg|ico)$/i;
    const ASSET_URL = /(?<=["'\s,(;=]|janrehacek\.com)\/(?:assets\/[^"'\s?#&<>()]+?\.(?:css|js)|images\/[^"'\s?#&<>()]+?\.(?:jpe?g|png|webp|mp4))(?![\w.?%\/-])/gi;
    const stats = { files: 0, bytes: 0, versioned: 0 };
    const unresolved = new Set();
    const hashes = new Map();

    const hashOf = (urlPath) => {
        if (hashes.has(urlPath)) return hashes.get(urlPath);
        let rel = urlPath;
        try { rel = decodeURIComponent(urlPath); } catch (e) { /* keep as is */ }
        const file = path.join(ROOT, rel);
        let h = null;
        if (file.startsWith(ROOT + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
            h = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex').slice(0, 8);
        }
        hashes.set(urlPath, h);
        return h;
    };
    const versionUrls = (html) => html.replace(ASSET_URL, (u) => {
        const h = hashOf(u);
        if (!h) { unresolved.add(u); return u; }
        stats.versioned++;
        return `${u}?v=${h}`;
    });
    const copy = (rel) => {
        const src = path.join(ROOT, rel);
        const dest = path.join(DIST_DIR, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        // Klíč Turnstile se doplňuje do HTML i do assets/poptavka.js — odesílání
        // formuláře se z contact.html přestěhovalo do toho skriptu, takže
        // zástupný text je dnes i tam.
        const jeSkriptPoptavky = rel.replace(/\\/g, '/') === 'assets/poptavka.js';
        if (/\.html$/i.test(rel) || jeSkriptPoptavky) {
            const zdroj = fs.readFileSync(src, 'utf8');
            const out = (jeSkriptPoptavky ? zdroj : versionUrls(zdroj))
                .replaceAll('__TURNSTILE_SITEKEY__', TURNSTILE);
            fs.writeFileSync(dest, out);
            stats.bytes += Buffer.byteLength(out);
        } else {
            fs.copyFileSync(src, dest);
            stats.bytes += fs.statSync(src).size;
        }
        stats.files++;
    };
    const walk = (relDir, accept) => {
        const abs = path.join(ROOT, relDir);
        if (!fs.existsSync(abs)) return;
        for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
            if (e.name.startsWith('.')) continue;
            const rel = path.join(relDir, e.name);
            if (e.isDirectory()) walk(rel, accept);
            else if (e.isFile() && accept(e.name)) copy(rel);
        }
    };

    for (const e of fs.readdirSync(ROOT, { withFileTypes: true })) {
        if (e.isFile() && !e.name.startsWith('.') && !SKIP_ROOT.has(e.name)) copy(e.name);
    }
    walk('assets', () => true);
    walk('nabidka', () => true);
    walk('investors', () => true);
    walk('realizace', () => true);
    walk('domov', () => true);           // tajny oddil: jen zasifrovana data + verejna brana s heslem
    walk('popelnik', () => true);        // tajny oddil popelniku: stejne jako domov
    walk('images', (name) => PUBLIC_IMG.test(name) || name === VIDEO_FILE);

    if (unresolved.size) {
        console.warn(`  ⚠ dist: ${unresolved.size} odkazů na neexistující soubory (bez ?v=): ${[...unresolved].slice(0, 5).join(', ')}`);
    }
    console.log(`  → dist/: ${stats.files} souborů, ${(stats.bytes / 1048576).toFixed(1)} MB, ${stats.versioned} URL s ?v=`);
}

// ===== BUILD =====
function build() {
    const listings = loadListings();
    console.log(`Found ${listings.length} listing(s): ${listings.map(l => `${l.type}/${l.slug}`).join(', ')}`);

    generateVariants(listings);

    // Start from empty output folders so a deleted listing leaves no page behind.
    for (const d of GENERATED_DIRS) fs.rmSync(path.join(ROOT, d), { recursive: true, force: true });

    const written = [];
    const cardTpl = readTemplate('listing-card.html');
    const tplCache = {};
    const tpl = (name) => (tplCache[name] = tplCache[name] || readTemplate(name));

    // Slugs listed both for sale and for investors → cross-link the two pages
    const slugsOf = (type) => new Set(listings.filter(l => l.type === type).map(l => l.slug));
    const investSlugs = slugsOf('investicni');
    const dupSlugs = new Set([...slugsOf('prodej')].filter(s => investSlugs.has(s)));

    // Detail pages — output path + template depend on listing type
    for (const l of listings) {
        const cfg = DETAIL_OUTPUT[l.type];
        if (!cfg) { console.warn(`  ⚠ ${l.type}/${l.slug}: no DETAIL_OUTPUT config`); continue; }
        const dir = path.join(ROOT, cfg.outputBase, l.slug);
        fs.mkdirSync(dir, { recursive: true });

        const canonical = SITE_URL + listingUrl(l);
        const og = ogImage(l);
        const isInvest = l.type === 'investicni';
        // Stuha pres uvodni fotku detailu. Krome rezervace i prodano/pronajato —
        // kdo prijde na stranku z Googlu nebo ze sdileneho odkazu, musi hned
        // videt, ze uz je po vsem.
        const statusRibbon = STATUS_CARD_LABEL[l.status] && l.status !== 'nova'
            ? `<span class="listing-ribbon" data-i18n="${STATUS_I18N[l.status]}">${escapeHtml(STATUS_CARD_LABEL[l.status])}</span>`
            : '';
        const kp = `L.${l.type}.${l.slug}`;   // i18n key prefix for this listing's translatable content

        const html = renderTemplate(tpl(cfg.template), {
            slug: l.slug,
            type: l.type,
            type_label: TYPE_LABEL[l.type] || '',
            title: escapeHtml(l.title),
            // Přípona se jménem jen když se titulek vejde do ~60 znaků, které Google ukáže
            page_title: escapeHtml((l.title + ' | Jan Řeháček').length <= 60 ? l.title + ' | Jan Řeháček' : l.title),
            title_key: `${kp}.title`,
            price: cenaHtml(l.price),
            location_short: escapeHtml(l.location_short),
            location_long: escapeHtml(l.location_long),
            disposition: escapeHtml(l.disposition),
            area: escapeHtml(l.area + ' m²'),
            floor: escapeHtml(l.floor || ''),
            short_description: escapeHtml(l.short_description),
            robots_meta: CLOSED.has(l.status) ? '\n<meta name="robots" content="noindex, follow">' : '',
            jsonld: buildJsonLd(l, canonical, og.url),
            og_image: og.url,
            og_image_width: String(og.width),
            og_image_height: String(og.height),
            og_image_type: og.type,
            cover_src: l.cover ? imgUrl(l, l.cover) : '/images/og-default.jpg',
            cover_filename: l.cover || '',
            // Formulář pod nabídkou zná svou nemovitost rovnou z buildu —
            // nespoléhá na sessionStorage jako ten na /contact, takže poptávka
            // nese správný byt i u člověka, který přišel přímo z vyhledávače.
            form_subject: escapeHtml('Poptávka: ' + l.title),
            form_nabidka: escapeHtml(l.title + ' — ' + canonical),
            // Do e-mailu s poptávkou, ať se pozná bez otevírání odkazu, o co jde.
            form_interest: escapeHtml({ investicni: 'Realitní investice', prodej: 'Prodej nemovitosti', pronajem: 'Pronájem' }[l.type] || 'Nemovitost'),
            form_title: escapeHtml(l.title),
            form_message: escapeHtml('Mám zájem o prohlídku: ' + l.title),
            pudorysy: renderPudorysy(l),
            video: renderVideo(l),
            realizace_blok: renderRealizaceBlok(l),
            mapa: renderMapa(l),
            status_ribbon: isInvest ? '' : statusRibbon,
            cover_watermark_class: l.cover_is_visualization ? ' has-watermark' : '',
            cover_watermark_overlay: l.cover_is_visualization
                ? '    <span class="listing-watermark listing-watermark-hero" aria-hidden="true" data-i18n="listing.detail.visualization_badge">Vizualizace po rekonstrukci</span>'
                : '',
            breadcrumbs: renderBreadcrumbs(l),
            crosslink: renderCrosslink(l, dupSlugs),
            cta_button: renderCtaButton(l),
            description_html: renderDescription(l.description, `${kp}.desc`),
            info_panel: isInvest ? renderInvestorInfoPanel(l) : renderInfoPanel(l),
            spec_cards: renderSpecCards(l.specs),
            gallery_items: renderGallery(l, isInvest ? statusRibbon : ''),
            // Investicni-only sections
            highlights_section:        isInvest ? renderHighlights(l.highlights, `${kp}.hl`) : '',
            investment_case_section:   isInvest ? renderInvestmentCase(l.investment_case) : '',
            investment_intent_section: isInvest ? renderInvestmentIntent(l.investment_intent, `${kp}.intent`) : '',
            state_section:             isInvest ? renderStateDescription(l.state_description, `${kp}.state`) : '',
            // Sticky CTA for mobile (investicni only)
            sticky_cta: isInvest
                ? `        <div class="listing-detail-cta-sticky">
            <div class="listing-detail-cta-sticky-price">${shortenPriceForSticky(l.price)}</div>
            ${renderCtaButton(l)}
        </div>`
                : '',
            // Pre-built convenience strings for hero meta line (nabidka templates only)
            hero_meta_disposition: l.disposition ? `<span>✦ ${escapeHtml(l.disposition)} <span data-i18n="listing.detail.meta.disposition">dispozice</span></span>` : '',
            hero_meta_area:        l.area ? `<span>◊ ${escapeHtml(l.area)} m² <span data-i18n="listing.detail.meta.area">užitné plochy</span></span>` : '',
            hero_meta_floor:       l.floor ? `<span>⛶ <span${ti(l.floor)}>${escapeHtml(l.floor)}</span></span>` : (l.building_type ? `<span>⛶ <span${ti(l.building_type)}>${escapeHtml(l.building_type)}</span></span>` : ''),
            type_index_path: isInvest ? '/investors' : `/nabidka/${l.type}`,
        });

        let vystup = html;
        if (!l.cover) {
            // Nabídka zatím bez fotek: hlavička bez obrázku a žádný nadpis
            // „Galerie“ nad prázdnem. Až fotky přibudou, vrátí se to samo.
            vystup = vystup
                .replace(/<section class="listing-hero">\s*<img [^>]*>/, '<section class="listing-hero is-bez-fotky">')
                .replace(/<section class="listing-gallery-section">[\s\S]*?<\/section>\n\n/, () => l.pudorysy.length ? renderGallery(l, '') + '\n\n' : '');
        }
        if (CLOSED.has(l.status)) {
            // Prodaný byt už prohlídku nenabízí — z výzvy je pozvánka pro
            // majitele podobné nemovitosti (NÁVRH).
            vystup = vystup
                .replace(/<div class="section-eyebrow" data-i18n="(?:listings|investors)\.detail\.cta_eyebrow">[^<]*<\/div>/,
                    '<div class="section-eyebrow" data-i18n="rz.cta.eyebrow">Máte podobnou nemovitost?</div>')
                .replace(/<h2 data-i18n-html="listings\.detail\.cta_title">[^<]*(?:&nbsp;[^<]*)?<\/h2>/,
                    '<h2 data-i18n-html="rz.cta.title">Řeknu vám, kolik za ni dostanete a&nbsp;jak rychle.</h2>')
                .replace(/<p data-i18n="(?:listings|investors)\.detail\.cta_text">[^<]*<\/p>/,
                    '<p data-i18n="rz.cta.text">Odhad ceny je zdarma a nezávazný. Ozvu se obvykle do 24 hodin.</p>')
                .replace(escapeHtml('Mám zájem o prohlídku: ' + l.title), escapeHtml('Mám podobnou nemovitost jako ' + l.title + ' a zajímá mě odhad ceny.'))
                .replace(' data-i18n-prefill="listings.detail.form_prefill"', ' data-i18n-prefill="rz.form_prefill"');
        }
        const out = path.join(dir, 'index.html');
        fs.writeFileSync(out, vystup);
        written.push(out);
        console.log(`  → ${cfg.outputBase}/${l.slug}/index.html  (${l.gallery.length} photo${l.gallery.length === 1 ? '' : 's'})`);
    }

    const projekty = loadProjekty();
    const pripravovane = loadPripravovane();
    written.push(buildRealizace(listings, cardTpl, projekty, pripravovane));
    for (const p of projekty) written.push(buildProjekt(p));
    if (doplnitPocet) { console.error(`✗ ${doplnitPocet}× „DOPLNIT“ — nevyplněné místo nesmí na ostrý web`); process.exit(1); }

    // Available (nova/aktivni) counts per type — the "X aktivních nabídek" labels on /nabidka.
    const availableOf = (ls) => ls.filter(l => AVAILABLE.has(l.status));
    const counts = {
        pronajem: availableOf(listings.filter(l => l.type === 'pronajem')).length,
        prodej:   availableOf(listings.filter(l => l.type === 'prodej')).length,
    };

    // Index pages (unified + per-type)
    const NABIDKA_TYPES = new Set(['pronajem', 'prodej']);
    for (const page of INDEX_PAGES) {
        // For nabidka root (filter:null) → only pronajem + prodej, not investicni
        const filtered = page.filter
            ? listings.filter(l => l.type === page.filter)
            : listings.filter(l => NABIDKA_TYPES.has(l.type));
        const avail = availableOf(filtered);
        const isNabidkaRoot = page.outputBase === 'nabidka' && page.filter === null;
        const isInvestorLanding = page.template === 'investors-landing.html';

        // Prodane a pronajate uz jsou diky STATUS_ORDER na konci mrizky.
        // Pred prvni z nich vlozime delici caru s popiskem, aby bylo videt,
        // kde aktualni nabidka konci a kde zacina archiv.
        const kusy = [];
        let caraVlozena = false;
        // Projekty v přípravě se prodávají → patří do Vše a Prodej, ne do Pronájmu.
        const projektyBlok = (isNabidkaRoot || page.filter === 'prodej') ? renderPripravovaneVMrizce(pripravovane) : '';
        let projektyVlozeny = !projektyBlok;
        for (const l of filtered) {
            if (!projektyVlozeny && ZA_CAROU.has(l.status)) { kusy.push(projektyBlok); projektyVlozeny = true; }
            if (!caraVlozena && ZA_CAROU.has(l.status) && kusy.length) {
                // Z archivu se dá udělat důkaz: kolik se prodalo a jak rychle.
                // Průměr se počítá jen z nabídek, kde jsou data vyplněná —
                // jinak by se tvářil přesněji, než jaký doopravdy je.
                const uzavrene = filtered.filter((x) => CLOSED.has(x.status));
                const sDaty = uzavrene.map(dnuNaTrhu).filter((d) => d !== null);
                let souhrn = '';
                if (uzavrene.length) {
                    const kolik = `<span data-i18n-key="rz.pocet" data-i18n-count="${uzavrene.length}">${uzavrene.length} ${pluralCz(uzavrene.length, 'nemovitost', 'nemovitosti', 'nemovitostí')}</span>`;
                    // Průměr jen tehdy, když mají data VŠECHNY. Spočítat ho ze dvou
                    // a napsat ho vedle čtyř by znamenalo tvrdit něco, co neplatí.
                    let doba = '';
                    if (sDaty.length === uzavrene.length) {
                        const prumer = Math.round(sDaty.reduce((a, b) => a + b, 0) / sDaty.length);
                        doba = `, <span data-i18n-key="rz.prumerne" data-i18n-count="${prumer}">průměrně ${escapeHtml(dobaProdeje(prumer))}</span>`;
                    }
                    souhrn = `<span class="listing-divider-souhrn">${kolik + doba}</span>`
                        + ' <a class="listing-divider-odkaz" href="/realizace" data-i18n="rz.divider.link">Všechny realizace →</a>';
                }
                // „Již není v nabídce" by u rezervované nemovitosti nebyla pravda —
                // porad je nabizena, jen je zadana. Popisek se proto lisi podle
                // toho, co pod carou stoji.
                const jeRezervovana = filtered.some((x) => x.status === 'rezervovano');
                const klic = jeRezervovana ? 'listings.divider.unavailable' : 'listings.divider.closed';
                const popis = jeRezervovana ? 'Rezervované a prodané' : 'Již není v nabídce';
                kusy.push('            <div class="listing-divider" role="separator">'
                    + `<span data-i18n="${klic}">${popis}</span>`
                    + souhrn + '</div>');
                caraVlozena = true;
            }
            kusy.push(renderCard(l, cardTpl));
        }
        if (!projektyVlozeny) kusy.push(projektyBlok);
        const cardsHtml = kusy.join('\n');

        const outDir = path.join(ROOT, page.outputBase);
        fs.mkdirSync(outDir, { recursive: true });

        // Placeholder for empty investor landing (uses .coming-soon block)
        const investorEmpty = isInvestorLanding && !filtered.length
            ? `        <section class="coming-soon">
            <div class="coming-soon-inner">
                <span class="coming-soon-icon" aria-hidden="true">⌂</span>
                <h2 data-i18n="investors.placeholder.title">Brzy zde najdete aktuální nabídky</h2>
                <p data-i18n="investors.placeholder.text">Pracuji na první sérii investičních příležitostí. Pokud máte zájem o spolupráci nebo chcete být první, kdo se dozví o nových projektech, ozvěte se.</p>
                <a href="/contact" class="btn btn-primary" data-i18n="investors.placeholder.cta" style="padding: 14px 28px; font-size: 14.5px; font-weight: 600;">Domluvit schůzku</a>
            </div>
        </section>`
            : '';

        const replacements = {
            canonical: `${SITE_URL}/${page.outputBase}`,
            page_title: escapeHtml(page.title),
            meta_description: escapeHtml(page.describe(avail)),
            cards: cardsHtml || '            <!-- žádné nabídky v této kategorii -->',
            eyebrow: page.eyebrow,
            eyebrow_key: page.eyebrow_key,
            h1: page.h1,
            h1_key: page.h1_key,
            category_cards: isNabidkaRoot ? renderCategoryCards(counts) : '',
            filter_nav: !isInvestorLanding ? renderFilterNav(page.tab, isNabidkaRoot) : '',
            counter: avail.length
                ? `<span class="listings-counter" data-i18n-key="listing.investicni.counter" data-i18n-count="${avail.length}">${pluralizeInvestorOffers(avail.length)}</span>`
                : '',
            grid_or_placeholder: investorEmpty,
            empty_notice: !isInvestorLanding && !filtered.length
                ? `<div class="listings-empty" style="text-align:center;color:var(--text-muted);padding:60px 0;">
            <p data-i18n="listings.empty.text">Aktuálně zde nemáme žádnou nabídku. Mrkněte na další kategorie nebo nás kontaktujte.</p>
            <a href="/contact" class="btn btn-primary" data-i18n="nav.contact">Kontakt</a>
        </div>`
                : '',
        };

        const out = path.join(outDir, 'index.html');
        let indexHtml = renderTemplate(tpl(page.template), replacements);
        if (projektyBlok) indexHtml = indexHtml.replace('<script src="/assets/realizace-i18n.js" defer></script>', '<script src="/assets/realizace-i18n.js" defer></script>\n<script src="/assets/projekty-i18n.js" defer></script>');
        fs.writeFileSync(out, indexHtml);
        written.push(out);
        console.log(`  → ${page.outputBase}/index.html  (${filtered.length} card${filtered.length === 1 ? '' : 's'})`);
    }

    // Homepage featured investment cards
    if (updateHomepage(listings, cardTpl)) written.push(HOMEPAGE_PATH);
    // Druha mrizka na homepage: nejnovejsi nabidky k prodeji a pronajmu.
    // Investicni sekce je zamerne jen investicni — ma jiny nadpis i jine
    // publikum — takze prodeje by se do ni nevesly, aniz by nadpis zacal lhat.
    updateHomepage(listings, cardTpl, HOMEPAGE_PATH, 'NABIDKY-PRODEJ',
        (l) => (l.type === 'prodej' || l.type === 'pronajem') && AVAILABLE.has(l.status));

    // Strukturovaná data ručně psaných stránek
    updateJsonLd();

    // llms.txt — krátké shrnutí pro jazykové modely
    fs.writeFileSync(path.join(ROOT, 'llms.txt'), llmsTxt(listings));
    console.log(`  → llms.txt (${(llmsTxt(listings).length / 1024).toFixed(1)} kB)`);

    // Sitemap — no lastmod/changefreq/priority (Google ignores the latter two;
    // a build date on every URL would be a false "changed" signal).
    const urls = [
        ...STATIC_ROUTES,
        ...INDEX_PAGES
            .filter(p => p.outputBase !== 'nabidka' && p.outputBase !== 'investors')
            .map(p => '/' + p.outputBase),
        ...listings.filter(l => !CLOSED.has(l.status)).map(listingUrl),
        '/realizace',
        ...projekty.map(projektUrl),
    ];
    const sitemap = '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        urls.map(u => `  <url>\n    <loc>${SITE_URL}${u}</loc>\n  </url>`).join('\n') +
        '\n</urlset>\n';
    fs.writeFileSync(SITEMAP_PATH, sitemap);
    console.log(`  → sitemap.xml (${urls.length} URLs)`);

    checkTranslations(written);
    buildDist();

    if (chybiPENB.length) {
        console.log(`  ⚠ energetická třída "G" u ${chybiPENB.length} nabídek — tedy „průkaz nedoložen"`);
        for (const x of chybiPENB) console.log(`      ${x}`);
        console.log('      až průkaz přijde, přepiš "energy_class:" v info.md skutečnou třídou');
    }
    console.log('✓ Build complete');
}

if (require.main === module) build();

module.exports = { loadListings, updateHomepage, readTemplate, parseImageSize, priceNumber, stripExif };
