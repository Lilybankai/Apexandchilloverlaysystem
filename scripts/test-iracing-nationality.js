#!/usr/bin/env node
/**
 * iRacing nationality (src/telemetry/iracing/irCountry.ts): the country behind
 * the standings / relative nationality chip, from the session YAML's
 * `FlairName` (else a `ClubName` that is itself a country).
 *
 * The committed fixtures are anonymised (FlairName "Flair", ClubName "None"),
 * so they must give no country at all; real flair names are written into a
 * copy of the cap4 YAML to check the parse and the provider rows. iRacing's
 * exact spellings want a live check (see irCountry.ts).
 *
 * Run: `npm run test:iracing-nationality` (after `npm run build`).
 */
'use strict';

const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const dist = (m) => require(path.join(__dirname, '..', 'dist', 'telemetry', m));
const { countryFromName, irCountryOf } = dist('iracing/irCountry.js');
const { parseSessionInfo, decodeSessionInfo } = dist('iracing/sessionInfo.js');
const { IRacingProvider } = dist('iracing/iracingProvider.js');
const { CaptureSource } = dist('iracing/captureSource.js');
const { toIracingDemo } = dist('iracing/irDemo.js');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `   [${detail}]`}`);
};
const code = (n) => (countryFromName(n) || {}).code;

/* --- names → codes ----------------------------------------------------------- */
{
  const cases = [
    ['United Kingdom', 'GBR'], ['Germany', 'DEU'], ['United States', 'USA'], ['Netherlands', 'NLD'],
    ['The Netherlands', 'NLD'], ['Brazil', 'BRA'], ['Czech Republic', 'CZE'], ['Czechia', 'CZE'],
    ['Turkey', 'TUR'], ['Türkiye', 'TUR'], ['Korea, Republic of', 'KOR'], ['South Korea', 'KOR'],
    ['Russian Federation', 'RUS'], ["Côte d'Ivoire", 'CIV'], ['Ivory Coast', 'CIV'], ['Bosnia & Herzegovina', 'BIH'],
    ['Trinidad and Tobago', 'TTO'], ['england', 'ENG'], ['Scotland', 'SCO'], ['Wales', 'WAL'],
    ['Northern Ireland', 'NIR'], ['USA', 'USA'], ['Great Britain', 'GBR'], ['Kosovo', 'XKX'],
  ];
  const bad = cases.filter(([n, c]) => code(n) !== c).map(([n, c]) => `${n}→${code(n)} (want ${c})`);
  check('country names, spellings and home nations map to their codes', bad.length === 0, bad.join('; '));
  check('the name is kept as written, for the tooltip', countryFromName('United Kingdom').name === 'United Kingdom');
  check('iso2 for the home nations is gb', countryFromName('Scotland').iso2 === 'gb' && countryFromName('Germany').iso2 === 'de');
  check('flag files: iso2, and gb-eng / gb-wls / gb-sct / gb-nir for the home nations',
    ['England:gb-eng', 'Wales:gb-wls', 'Scotland:gb-sct', 'Northern Ireland:gb-nir', 'Germany:de', 'United Kingdom:gb']
      .every((x) => countryFromName(x.split(':')[0]).flag === x.split(':')[1]));
}

/* --- real flair names from Carl's live lobby (2026-12-28) all resolve ------- */
const FLAGS_DIR = path.join(__dirname, '..', 'overlay', 'img', 'flags');
{
  const lobby = ['United Kingdom', 'Spain', 'Slovakia', 'Germany', 'France', 'Wales', 'Türkiye', 'Sweden', 'Portugal',
    'Poland', 'Italy', 'Hungary', 'England', 'Denmark', 'Czechia', 'Cambodia'];
  const want = ['gb', 'es', 'sk', 'de', 'fr', 'gb-wls', 'tr', 'se', 'pt', 'pl', 'it', 'hu', 'gb-eng', 'dk', 'cz', 'kh'];
  const got = lobby.map((n) => (countryFromName(n) || {}).flag);
  check('every name seen in the live lobby resolves to its flag', got.join() === want.join(),
    lobby.map((n, i) => `${n}→${got[i]}`).filter((_, i) => got[i] !== want[i]).join('; '));
  check('…and each of those flags is bundled', want.every((f) => fs.existsSync(path.join(FLAGS_DIR, `${f}.svg`))),
    want.filter((f) => !fs.existsSync(path.join(FLAGS_DIR, `${f}.svg`))).join());
}

/* --- the bundled flag set ----------------------------------------------------- */
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'telemetry', 'iracing', 'irCountry.ts'), 'utf8');
  const iso2s = [...new Set((src.match(/\b[A-Z]{2}:[A-Z]{3}\b/g) || []).map((x) => x.slice(0, 2).toLowerCase()))];
  const stems = [...iso2s, 'gb-eng', 'gb-wls', 'gb-sct', 'gb-nir'];
  const missing = stems.filter((f) => !fs.existsSync(path.join(FLAGS_DIR, `${f}.svg`)));
  check('a flag file for every country irCountry can name', iso2s.length > 240 && missing.length === 0, missing.join());
  const files = fs.readdirSync(FLAGS_DIR).filter((f) => f.endsWith('.svg'));
  const unsafe = files.filter((f) => {
    const t = fs.readFileSync(path.join(FLAGS_DIR, f), 'utf8');
    return /<script|foreignObject|\son[a-z]+\s*=|javascript:|<!ENTITY|<!DOCTYPE|@import/i.test(t) ||
      /(?:xlink:)?href="(?!#)/i.test(t) || /url\((?!#)/i.test(t);
  });
  check('no flag SVG carries script, handlers or external references', unsafe.length === 0, unsafe.join());
  const lic = fs.existsSync(path.join(FLAGS_DIR, 'LICENSE')) ? fs.readFileSync(path.join(FLAGS_DIR, 'LICENSE'), 'utf8') : '';
  check('the MIT licence ships alongside', /MIT License/.test(lic) && /Lipiridis/.test(lic));
  const bytes = files.reduce((a, f) => a + fs.statSync(path.join(FLAGS_DIR, f)).size, 0);
  check(`the set stays small (${files.length} files, ${(bytes / 1024).toFixed(0)} KB)`, bytes < 2.5 * 1024 * 1024, bytes);
  const builder = fs.readFileSync(path.join(__dirname, '..', 'electron-builder.js'), 'utf8');
  check('packaged: electron-builder ships overlay/**/*', builder.includes("'overlay/**/*'"));
  const none = ['', 'Flair', 'None', 'UK and I', 'DE-AT-CH', 'Benelux', 'Mid-South', 'Pride', 'iRacing'];
  check('no flair, non-country flairs and regional clubs → none', none.every((n) => countryFromName(n) === undefined),
    none.filter((n) => countryFromName(n)).join());
  check('flair wins over club', irCountryOf('Finland', 'Italy').code === 'FIN');
  check('a club that is a country stands in for a missing flair', irCountryOf('', 'Italy').code === 'ITA');
  check('a regional club gives nothing', irCountryOf('Flair', 'UK and I') === undefined);
}

/* --- the parse, over the anonymised fixture and a copy with real flairs ----- */
const DIR = path.join(__dirname, 'fixtures', 'iracing-cap4-race');
const yamlRaw = decodeSessionInfo(zlib.gunzipSync(fs.readFileSync(path.join(DIR, 'session-107.yaml.gz'))));
const anon = parseSessionInfo(yamlRaw);
check('anonymised fixture: no driver gets a country', anon && anon.drivers.every((d) => d.country === undefined));

const FLAIRS = ['United Kingdom', 'Germany', 'Brazil', 'Netherlands', 'Flair', 'England', 'United States', 'Japan', 'Italy', 'Spain', 'France'];
let k = 0;
const real = parseSessionInfo(yamlRaw.replace(/^(\s+)FlairName: .*$/gm, (_m, ind) => `${ind}FlairName: ${FLAIRS[k++ % FLAIRS.length]}`));
const byIdx = new Map(real.drivers.map((d) => [d.carIdx, d]));
const withCountry = real.drivers.filter((d) => d.country);
check('real flair names parse to countries', withCountry.length >= 8, withCountry.length);
check('…with their flag file', withCountry.every((d) => /^[a-z]{2}(-[a-z]{3})?$/.test(d.country.flag)));
check('"Flair" (no flair) gives none', real.drivers.some((d) => !d.country));

/* --- through the provider ---------------------------------------------------- */
{
  const frameOf = (o) => ({
    tick: 1,
    has: (n) => o[n] !== undefined,
    count: (n) => (o[n] === undefined ? 0 : Array.isArray(o[n]) ? o[n].length : 1),
    num: (n, i = 0) => {
      let v = o[n];
      if (Array.isArray(v)) v = v[i];
      else if (i !== 0) return NaN;
      return typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : NaN;
    },
    bool(n, i = 0) {
      const v = this.num(n, i);
      return Number.isFinite(v) && v !== 0;
    },
  });
  const line = zlib
    .gunzipSync(fs.readFileSync(path.join(DIR, 'frames.ndjson.gz')))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .find((o) => o.SessionNum === 2 && o.SessionState === 4 && !o.IsReplayPlaying);
  const p = new IRacingProvider({ verbose: false }, { source: new CaptureSource(DIR) });
  const fr = p.buildFrame(frameOf(line), real, line._t);
  const okRows = fr.standings.every((s) => {
    const d = byIdx.get(s.slotId);
    return d.country ? s.country && s.country.code === d.country.code : s.country === undefined;
  });
  check('standings rows carry each driver\'s country (none where the driver has none)', okRows,
    fr.standings.map((s) => `${s.slotId}:${s.country ? s.country.code : '-'}`).join(' '));
  check('relative rows carry it too', fr.relative.length > 0 &&
    fr.relative.every((r) => (fr.standings.find((s) => s.slotId === r.slotId) || {}).country?.code === r.country?.code));
  const fa = p.buildFrame(frameOf(line), anon, line._t + 100);
  check('anonymised session: no row carries a country', fa.standings.every((s) => s.country === undefined));
}

/* --- the iRacing demo has nationalities (the chip is off by default) -------- */
{
  const frame = {
    source: 'lmu',
    session: { type: 'race', elapsedSec: 10 },
    standings: [1, 2, 3].map((slotId) => ({ slotId, position: slotId, carClass: 'GT3', driverName: `D${slotId}` })),
    relative: [{ slotId: 2, carClass: 'GT3' }],
    fuel: {},
    player: {},
  };
  let demo = null;
  try {
    demo = toIracingDemo(frame, 10);
  } catch (e) {
    check('demo frame builds', false, e.message);
  }
  if (demo) {
    check('demo standings carry countries', demo.standings.every((s) => s.country && /^[A-Z]{3}$/.test(s.country.code) &&
      fs.existsSync(path.join(FLAGS_DIR, `${s.country.flag}.svg`))),
      JSON.stringify(demo.standings.map((s) => s.country)));
    check('demo relative carries them', demo.relative[0].country && demo.relative[0].country.code === demo.standings[1].country.code);
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
