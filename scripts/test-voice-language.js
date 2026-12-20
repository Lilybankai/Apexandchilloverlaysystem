/**
 * scripts/test-voice-language.js — the engineer hears English on any Windows.
 * -----------------------------------------------------------------------------
 * Field report (2026-12, Hungarian Windows): the engineer only worked after
 * switching the whole PC to English and restarting. The listener sidecar built
 * its recogniser and every phrase list in Windows' display language, so on a
 * Hungarian PC LoadGrammar threw "The language for the grammar does not match
 * the language of the speech recognizer" and the listener never started.
 *
 * 1. Static: the sidecar picks an English recogniser and builds its grammars in
 *    that recogniser's culture; engineer.js reads ENGINE / NOENGLISH.
 * 2. Live (Windows with an English recogniser only): run the real sidecar with
 *    the thread culture forced to hu-HU and expect ENGINE en-* and READY.
 */

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SIDECAR = path.join(ROOT, 'electron', 'sidecars', 'voice-recognizer.ps1');
let pass = 0;
let fail = 0;
function check(name, ok, detail) {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? `   [${detail}]` : ''}`);
}

console.log('1. The sidecar and the app');
const ps = fs.readFileSync(SIDECAR, 'utf8');
const eng = fs.readFileSync(path.join(ROOT, 'electron', 'engineer.js'), 'utf8');
check('recogniser chosen from InstalledRecognizers()', /InstalledRecognizers\(\)/.test(ps));
check('en-GB preferred, then en-US', /@\('en-GB', 'en-US'\)/.test(ps));
check('engine built from the chosen RecognizerInfo', /SpeechRecognitionEngine\(\$info\)/.test(ps));
check('no culture-default engine left', !/New-Object System\.Speech\.Recognition\.SpeechRecognitionEngine\s*$/m.test(ps));
const builders = (ps.match(/New-Object System\.Speech\.Recognition\.GrammarBuilder/g) || []).length;
const cultured = (ps.match(/\.Culture = \$culture/g) || []).length;
check('every GrammarBuilder gets the recogniser culture', builders > 0 && cultured >= builders, `${cultured}/${builders}`);
check('ENGINE line printed', /"ENGINE`t"/.test(ps));
check('NOENGLISH before a no-recogniser error', /'NOENGLISH'/.test(ps));
check('engineer.js reads ENGINE', /kind === 'ENGINE'/.test(eng));
check('engineer.js reads NOENGLISH', /kind === 'NOENGLISH'/.test(eng));
check('missing recogniser explains the language pack', /NO_RECOGNISER_HELP/.test(eng) && /Speech recognition/.test(eng));

console.log('\n2. Live on this PC, Windows language forced to Hungarian');
if (process.platform !== 'win32') {
  console.log('  skip  not Windows');
} else {
  const probe = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      'Add-Type -AssemblyName System.Speech; [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers() | % { $_.Culture.Name }',
    ],
    { encoding: 'utf8', timeout: 30000 },
  );
  const cultures = String(probe.stdout || '').split(/\r?\n/).filter(Boolean);
  if (!cultures.some((c) => /^en-/.test(c))) {
    console.log(`  skip  no English recogniser installed (${cultures.join(', ') || 'none'})`);
  } else {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-voice-'));
    try {
      const grammar = path.join(dir, 'g.json');
      fs.writeFileSync(grammar, JSON.stringify([{ intent: 'tyres', phrases: ['tyres', 'tyre temps'] }]));
      const wrapper = path.join(dir, 'hu.ps1');
      fs.writeFileSync(
        wrapper,
        "[System.Threading.Thread]::CurrentThread.CurrentUICulture = 'hu-HU'\r\n" +
          "[System.Threading.Thread]::CurrentThread.CurrentCulture = 'hu-HU'\r\n" +
          `. '${SIDECAR.replace(/'/g, "''")}'\r\n`,
      );
      const run = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', wrapper], {
        encoding: 'utf8',
        input: '',
        timeout: 60000,
        env: { ...process.env, APEX_ENGINEER_GRAMMAR: grammar, APEX_ENGINEER_WAVDIR: dir, APEX_ENGINEER_MIC: '' },
      });
      const out = String(run.stdout || '');
      check('no ERROR line', !/^ERROR/m.test(out), out.split(/\r?\n/).find((l) => l.startsWith('ERROR')) || '');
      check('ENGINE is English', /^ENGINE\ten-[A-Z]+\tenglish/m.test(out), (out.match(/^ENGINE.*$/m) || [''])[0].replace(/\t/g, ' '));
      check('READY', /^READY/m.test(out));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
