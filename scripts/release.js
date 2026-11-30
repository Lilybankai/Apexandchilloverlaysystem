/**
 * scripts/release.js — one release command, two channels.
 * -----------------------------------------------------------------------------
 * From v0.57.0 there are two feeds on the same GitHub repo:
 *
 *   stable — a normal GitHub release. `electron-updater` asks GitHub for
 *            `/releases/latest`, which by definition skips prereleases, so this
 *            is what every driver gets and the only thing they CAN get.
 *   beta   — the same installer published as a GitHub **prerelease**, from a
 *            version carrying a `-beta.N` tag. Invisible to `/releases/latest`,
 *            and therefore invisible to everyone whose app is on stable.
 *
 * The channel is not a flag anyone has to remember: it is read off the version
 * in package.json. `0.57.0` publishes to stable, `0.58.0-beta.1` publishes to
 * beta. That is deliberate — the failure that matters here is publishing a
 * half-finished build to the five people testing the platform, and a flag you
 * can forget is exactly how that happens. There is nothing to forget: to cut a
 * beta, give it a beta version number.
 *
 *   npm run release             # channel decided by package.json's version
 *   node scripts/release.js --dry-run   # build + notes, publish nothing
 *
 * Runs as npm's `release` script, so the `prerelease` hook (check-changelog.js)
 * has already refused to start unless CHANGELOG.md documents this exact version,
 * and the `postrelease` hook (publish-notes.js) puts those notes on the release
 * page afterwards and verifies the prerelease flag landed the right way up.
 *
 * Before packaging it re-bakes Ohne Speed's reference times
 * (fetch-reference-times.js --if-changed), so every installer's fallback table
 * is the latest sheet. That step WARNS and carries on with the committed table
 * if the sheet cannot be fetched, or if a track label on it is unmapped (a
 * rename that needs a human in reference-tracks.js) — it never fails a release.
 * If the table changed, commit overlay/js/data/reference-times.json afterwards.
 *
 * Needs `GH_TOKEN` for the publish step:
 *   GH_TOKEN=$(gh auth token) npm run release
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');

/* -------------------------------------------------------------------------- */
/*  Which channel is this?                                                     */
/* -------------------------------------------------------------------------- */

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = String(pkg.version || '');

// The same module the APP uses to decide what a beta is, so the release script
// and the installs it feeds can never hold two different opinions.
const uc = require('../electron/updateChannel');

const verdict = uc.checkPublishableVersion(version);
if (!verdict.ok) {
  console.error(
    `\n  RELEASE FAILED\n\n  package.json's version is ${verdict.reason}.\n\n` +
      `  This repo publishes exactly two kinds of build:\n` +
      `    X.Y.Z          → stable, every driver gets it\n` +
      `    X.Y.Z-beta.N   → beta, only installs following the beta channel\n`,
  );
  process.exit(1);
}

const channel = verdict.channel;
const isBeta = channel === 'beta';

/* -------------------------------------------------------------------------- */
/*  Steps                                                                      */
/* -------------------------------------------------------------------------- */

const BUILDER = path.join(ROOT, 'node_modules', 'electron-builder', 'cli.js');
const TSC = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

/**
 * Every step is a direct `node <script>` call rather than `npm run <name>`:
 * spawning npm on Windows means spawning a `.cmd` through a shell, and this is
 * the one script in the repo where an argument being re-parsed by cmd.exe could
 * quietly change what gets published.
 */
function run(label, script, scriptArgs, env) {
  console.log(`\n  ── ${label}`);
  execFileSync(process.execPath, [script, ...scriptArgs], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...(env || {}) },
  });
}

/**
 * Re-bake Ohne Speed's reference times, so the copy every installer ships as
 * its offline/first-run fallback is the latest sheet (the app also refreshes it
 * at runtime — electron/referenceUpdater.js). The one step that may fail
 * WITHOUT failing the release: the committed table is a working table, and a
 * Google outage or a renamed track on release day is no reason to hold a build.
 *
 *   exit 0  table written (or unchanged — `--if-changed` leaves the file alone)
 *   exit 2  a sheet track label needs a human (rename / new circuit): WARNING,
 *           ship the committed table, fix reference-tracks.js afterwards
 *   other   fetch or sheet failure: WARNING, ship the committed table
 *
 * A changed table is left in the working tree for you to commit.
 */
function bakeReferenceTimes() {
  console.log("\n  ── baking Ohne Speed's reference times");
  try {
    execFileSync(process.execPath, [path.join(__dirname, 'fetch-reference-times.js'), '--if-changed'], {
      cwd: ROOT,
      stdio: 'inherit',
    });
  } catch (err) {
    const needsMapping = err && err.status === 2;
    console.warn(
      `\n  WARNING: reference times NOT refreshed — ${
        needsMapping
          ? 'the sheet has a track label reference-tracks.js does not map (see above).\n' +
            '  A human needs to add or fix it; this release ships the committed table.'
          : 'the sheet could not be fetched or read (see above).\n' +
            '  This release ships the committed table.'
      }\n  overlay/js/data/reference-times.json is unchanged.\n`,
    );
  }
}

console.log(
  `\n  Releasing ${version} to the ${channel.toUpperCase()} channel` +
    `${dryRun ? ' (dry run — nothing will be published)' : ''}.`,
);
if (isBeta) {
  console.log(
    `  It will be published as a GitHub PRERELEASE, so installs on the stable\n` +
      `  channel will not see it.`,
  );
}

// Also npm's `prerelease` hook, so `npm run release` has already passed this.
// Repeated here because a dry run (and anything that calls this file directly)
// gets no hook, and "built an installer nobody can describe" is the one outcome
// the gate exists to prevent.
run('checking the changelog', path.join(__dirname, 'check-changelog.js'), [version]);
run('compiling the server', TSC, ['-p', 'tsconfig.json']);
// The bundled engineer binaries (piper + whisper). Downloads only what the
// tools/ caches are missing; electron-builder's afterPack hook refuses to
// package without them, so this runs before the first packaging step.
run('staging the bundled engineer assets', path.join(__dirname, 'stage-bundled.js'), []);
run('baking the YouTube OAuth client', path.join(__dirname, 'write-oauth-client.js'), []);
bakeReferenceTimes();
run('writing the release notes', path.join(__dirname, 'release-notes.js'), [version]);
// `--publish never` matters more than it looks. With a GH_TOKEN in the
// environment electron-builder publishes from THIS run too — observed on
// v0.57.0, where the packaging step created the GitHub release before the
// publish step ran. For a stable release that is merely untidy (the second run
// overwrites the same assets). For a beta it is the failure this whole feature
// exists to prevent: the release would exist as a FULL release, visible to
// every install on the stable channel, for the minutes between the two runs —
// long enough for a background update check to find it. The release is created
// once, by the step below, with the prerelease flag already decided.
run('packaging the installer', BUILDER, ['--win', '--publish', 'never'], {
  EP_PRE_RELEASE: isBeta ? 'true' : 'false',
});
run('verifying the baked OAuth client', path.join(__dirname, 'verify-oauth-baked.js'), []);

if (dryRun) {
  console.log(`\n  Dry run complete — ${version} built, nothing published.\n`);
  process.exit(0);
}

if (!process.env.GH_TOKEN && !process.env.GITHUB_TOKEN) {
  console.error(
    `\n  RELEASE FAILED\n\n  No GH_TOKEN in the environment, so the publish step would fail\n` +
      `  after a successful build.\n\n  Run it as:\n    GH_TOKEN=$(gh auth token) npm run release\n`,
  );
  process.exit(1);
}

// The releases repo gets a commit and the tag BEFORE the publish step, for the
// same reason the source repo does: if the tag does not already exist, GitHub
// invents it at the default branch's HEAD — which in a repo holding one static
// README is the same commit every time, so every release would share a tag
// date and the beta channel's ordering would be arbitrary. See the script.
run('tagging the releases repo', path.join(__dirname, 'tag-release-repo.js'), [version]);

// EP_PRE_RELEASE is what actually flags the GitHub release as a prerelease, and
// it is set here rather than in package.json because `build.publish.releaseType`
// is a constant and the channel is not. The env var wins over `releaseType`
// (see electron-publish/gitHubPublisher.js), which is exactly what is wanted:
// the version number decides, every time, with nothing to keep in step.
//
// This is the step that CREATES the release, so the flag is right from the
// moment it exists — the flag is never something that gets corrected later
// while the build is already reachable.
run('publishing to GitHub', BUILDER, ['--win', '--publish', 'always'], {
  EP_PRE_RELEASE: isBeta ? 'true' : 'false',
});

console.log(`\n  Published v${version} to the ${channel} channel.\n`);
