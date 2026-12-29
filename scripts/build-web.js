/**
 * scripts/build-web.js — assemble the web pit wall (aio.apexandchillracing.co.uk).
 * -----------------------------------------------------------------------------
 * The web app is the desktop's Team and Schedule tabs and account screens, served over
 * https. "Looks the same" is not a goal here, it is a build rule: every file
 * that paints the board is COPIED from electron/control-panel/ untouched, so
 * the two cannot drift. The only web-specific sources live in web/src/ — the
 * browser bridge (window.apex), the page frame, and a few frame-only CSS
 * rules — and this script glues them together into web/dist/:
 *
 *   node scripts/build-web.js            # → web/dist/
 *   node scripts/build-web.js --serve    # …and serve it on http://127.0.0.1:8790
 *
 * Three pages come out:
 *   index.html — the account screens: auth.html with the web CSP, a viewport
 *                tag and the bridge script; auth.js runs against the bridge.
 *   board.html — web/src/board.html with the <section data-view="team"> and
 *                <section data-view="schedule"> blocks lifted out of
 *                index.html verbatim.
 *   follow.html — a driver's guest link: no account, none of the desktop's
 *                files. web/src/follow.* copied as they are.
 *
 * Plain Node, no dependencies, so the GitHub Pages workflow runs it without an
 * `npm install`. web/dist is gitignored — the workflow rebuilds it on deploy.
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.join(__dirname, '..');
const PANEL = path.join(ROOT, 'electron', 'control-panel');
const SRC = path.join(ROOT, 'web', 'src');
const DEV = path.join(ROOT, 'web', 'dev');
const OUT = path.join(ROOT, 'web', 'dist');

/** Desktop files copied verbatim. Order is irrelevant here (the pages set it). */
const PANEL_FILES = [
  // Stylesheets, exactly the desktop's.
  'control-panel.css',
  'hub.css',
  'setup-editor.css', // .su-guide — the "How it works" dialog frame
  'fuel-panel.css',   // .fuel-* tiles the board reuses
  'team-panel.css',
  'schedule-panel.css',
  'auth.css',
  // The board and the account screens.
  'icons.js',
  'team-fuel.js',
  'team-charts.js',
  'team-dashboard.js',
  'team-panel.js',
  'team-guide.js',
  // The Schedule tab: the renderer, and the calendar rules the bridge applies
  // to the copy a desktop published (see web-bridge.js).
  'schedule-core.js',
  'schedule-panel.js',
  'auth.js',
  // Legal documents, opened from the register screen.
  'legal.html',
];

const ASSETS = ['apex-aio-lockup.svg', 'apex-aio-icon.svg', 'icon.png'];

/** Web-only sources, copied as they are. */
const WEB_FILES = [
  'web-bridge.js', 'web-shell.js', 'web.css', 'manifest.webmanifest', 'CNAME',
  'follow.html', 'follow.js', 'follow.css', 'support.html',
];

const WEB_CSP =
  "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; " +
  "img-src 'self' data:; connect-src 'self' https://svtyxuhbsbbodsecbnsc.supabase.co; " +
  "manifest-src 'self'; base-uri 'self'; form-action 'self';";

/** Sources are CRLF on this repo's Windows checkouts; anchors below are LF. */
function read(file) {
  return fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

function write(rel, text) {
  const file = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

function copy(from, rel) {
  const file = path.join(OUT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(from, file);
}

/** Replace exactly one occurrence, or refuse — a drifted anchor must not ship half a page. */
function replaceOnce(text, from, to, what) {
  const n = text.split(from).length - 1;
  if (n !== 1) throw new Error(`build-web: expected exactly one "${what}" in the source, found ${n}`);
  return text.replace(from, to);
}

/* -------------------------------------------------------------------------- */
/*  index.html — the account screens                                          */
/* -------------------------------------------------------------------------- */

function buildAuthPage() {
  let html = read(path.join(PANEL, 'auth.html'));
  html = replaceOnce(
    html,
    /<meta http-equiv="Content-Security-Policy"[\s\S]*?\/>/.exec(html)[0],
    `<meta http-equiv="Content-Security-Policy" content="${WEB_CSP}" />\n` +
      '  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />\n' +
      '  <meta name="theme-color" content="#060a12" />\n' +
      '  <link rel="manifest" href="manifest.webmanifest" />\n' +
      '  <link rel="icon" href="assets/icon.png" />',
    'CSP meta',
  );
  html = replaceOnce(html, '<title>Apex AIO System — Account</title>', '<title>Apex Pit Wall — Sign in</title>', 'title');
  html = replaceOnce(
    html,
    '<script src="icons.js"></script>',
    '<script src="icons.js"></script>\n<script src="web-bridge.js"></script>',
    'icons.js include',
  );
  // The desktop opens Stripe in the system browser and waits; here the page
  // IS the browser and navigates to Checkout, so say so.
  html = replaceOnce(
    html,
    `        Secure checkout by Stripe opens in your browser — your card never
        touches the app.`,
    `        You will be taken to Stripe's secure checkout page — your card never
        touches this site.`,
    'checkout note',
  );
  // The web app has no "continue offline": a browser with no account has
  // nothing to show. The strip below the form stays as it is otherwise.
  write('index.html', html);
}

/* -------------------------------------------------------------------------- */
/*  board.html — the Team view                                                */
/* -------------------------------------------------------------------------- */

/**
 * One <section class="view"> block out of the desktop's index.html, verbatim:
 * everything from its opening tag to the last </section> before the next view,
 * whichever that is. The tag comes back plain: `data-sims` is how the desktop
 * hides a tab for the sim that is picked, and the web picks none.
 */
function extractView(name) {
  const html = read(path.join(PANEL, 'index.html'));
  const open = new RegExp(`<section class="view" data-view="${name}"[^>]*>`).exec(html);
  if (!open) throw new Error(`build-web: could not find the ${name} view in electron/control-panel/index.html`);
  const start = open.index + open[0].length;
  const next = html.indexOf('<section class="view" ', start);
  const end = html.lastIndexOf('</section>', next < 0 ? html.length : next);
  if (end < start) throw new Error(`build-web: ${name} view has no closing </section>`);
  return `<section class="view" data-view="${name}">${html.slice(start, end)}</section>`;
}

function extractTeamView() {
  const startTag = '<section class="view" data-view="team">';
  let block = extractView('team');

  // The only view on the page is active.
  block = replaceOnce(block, startTag, '<section class="view" data-view="team" data-active="true">', 'view tag');

  // The one paragraph that is desktop-specific: the board fills from THIS
  // machine's overlay server there, and from the driver's own desktop here.
  block = replaceOnce(
    block,
    (/<p>Nothing to show yet\.[\s\S]*?<\/p>/.exec(block) || ['<p>Nothing to show yet.'])[0],
    '<p>Nothing to show yet. Open Apex on your racing PC, sign in with this account and join a session. The pit wall fills in as soon as you are on track. (Settings ▸ Application ▸ Web pit wall must be on.) When a teammate is driving with Apex running, switch to <strong>Team</strong> to watch their car.</p>',
    'empty-state copy',
  );
  return block;
}

/**
 * The Schedule tab. Only one thing in it is desktop-specific: the reminder
 * options, which schedule-panel.js hides itself when the bridge has no
 * reminders. So the block ships as it is — web-shell.js decides which of the
 * two views is active.
 */
function extractScheduleView() {
  return extractView('schedule');
}

function buildBoardPage() {
  let html = read(path.join(SRC, 'board.html'));
  html = replaceOnce(html, '<!--TEAM_VIEW-->', extractTeamView(), 'TEAM_VIEW marker');
  html = replaceOnce(html, '<!--SCHEDULE_VIEW-->', extractScheduleView(), 'SCHEDULE_VIEW marker');
  write('board.html', html);
}

/* -------------------------------------------------------------------------- */
/*  Build                                                                     */
/* -------------------------------------------------------------------------- */

function build() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });

  for (const f of PANEL_FILES) copy(path.join(PANEL, f), f);
  for (const f of ASSETS) copy(path.join(PANEL, 'assets', f), path.join('assets', f));
  for (const f of WEB_FILES) copy(path.join(SRC, f), f);

  /* The lifecycle emails' pictures. They are referenced absolutely, at
     <this site>/email/<name>, because an email client will not load anything
     relative — so if this directory is not published the logo and every hero in
     every mail 404s, which is exactly what had been happening since the
     sequences were switched on. scripts/email-assets.js generates into
     web/src/email and says "publish them with build-web.js"; this is that half.
     Copied as a directory rather than a list, because the manifest decides what
     is in it and a second list here would only drift from it. */
  const EMAIL_SRC = path.join(SRC, 'email');
  if (fs.existsSync(EMAIL_SRC)) {
    for (const f of fs.readdirSync(EMAIL_SRC)) {
      copy(path.join(EMAIL_SRC, f), path.join('email', f));
    }
  }

  buildAuthPage();
  buildBoardPage();

  // The dev folder: the demo fixture (scripts/make-web-demo.js) and the size
  // sweep page. Harmless to ship — nothing links to it.
  if (fs.existsSync(DEV)) {
    for (const f of fs.readdirSync(DEV)) copy(path.join(DEV, f), path.join('dev', f));
  }

  // GitHub Pages: no Jekyll pass (it would drop files it thinks are private),
  // and a build stamp support can read off a tester's screen.
  write('.nojekyll', '');
  const pkg = JSON.parse(read(path.join(ROOT, 'package.json')));
  write('version.json', JSON.stringify({ version: pkg.version, builtAt: new Date().toISOString() }, null, 2));

  const count = fs.readdirSync(OUT).length;
  console.log(`build-web: wrote ${count} entries to ${path.relative(ROOT, OUT)}`);
}

/* -------------------------------------------------------------------------- */
/*  --serve: a static server for local checks                                 */
/* -------------------------------------------------------------------------- */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function serve(port) {
  http
    .createServer((req, res) => {
      const rel = decodeURIComponent((req.url || '/').split('?')[0]);
      const file = path.join(OUT, rel === '/' ? 'index.html' : rel);
      if (!file.startsWith(OUT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(file).pipe(res);
    })
    .listen(port, '127.0.0.1', () => {
      console.log(`build-web: serving web/dist on http://127.0.0.1:${port}/  (board: /board.html?demo=1)`);
    });
}

build();
if (process.argv.includes('--serve')) {
  const idx = process.argv.indexOf('--port');
  serve(idx > 0 ? Number(process.argv[idx + 1]) : 8790);
}
