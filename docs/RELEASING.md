# Releasing — stable and beta

Two feeds, one repo, one command.

| | Version looks like | Published as | Who receives it |
|---|---|---|---|
| **Stable** | `0.57.0` | a normal GitHub release | every install (the default) |
| **Beta** | `0.57.1-beta.1` | a GitHub **prerelease** | only installs switched to the beta channel |

The channel is **read off the version number in `package.json`**. There is no
flag to remember and no second command to get wrong: give a build a `-beta.N`
version and it publishes to beta; give it a plain `x.y.z` and it goes to
everyone.

---

## Why the prerelease flag is the whole thing

An installed app on the stable channel asks GitHub for
`/repos/…/releases/latest`. GitHub's definition of "latest" **excludes
prereleases**, so a build flagged as one is not merely unadvertised — it is
unreachable for a stable install, whatever its version number.

An install on the beta channel instead walks the full releases feed and takes
the newest entry of either kind. Two consequences worth knowing:

- **Beta testers still get stable releases.** `0.57.0` beats `0.57.0-beta.3`, so
  promoting a beta to main is a non-event for the people who were testing it —
  they move onto the release like everyone else.
- **Nothing is "moved" between channels.** Promotion is publishing a new stable
  version, not editing the beta's flag.

`scripts/publish-notes.js` reads the flag back off the published release and
repairs it if it landed wrong, because "we set the env var" is a claim about the
build script, and this is the fact itself.

---

## Cutting a beta

1. `git fetch origin` first — another builder pushes to this repo (see
   `parallel-builder-repo` in the agent memory). Decide the version **after** the
   fetch.
2. Land the work as a `feat(...)` / `fix(...)` commit that carries the code **and**
   its `CHANGELOG.md` section, headed with the beta version:

   ```markdown
   ## 0.57.1-beta.1 — 2026-08-05

   ### Added

   - **What changed, in a sentence.** Then the paragraph that says why it
     matters to someone driving.
   ```

3. Bump `package.json` to `0.57.1-beta.1` in its own `chore(release):` commit.
4. **Tag that commit and push the tag — before publishing.**

   ```bash
   git tag -a v0.57.1-beta.1 -m "0.57.1-beta.1" && git push origin v0.57.1-beta.1
   ```

   Not optional, and not cosmetic. If the tag does not already exist, GitHub
   creates it at the **default branch's HEAD** — so a release cut from an
   unmerged branch is tagged on a commit that has nothing to do with the build,
   and the release inherits *that* commit's date. An install on the beta channel
   reads `releases.atom`, which is ordered by tag date and not by version, and
   takes the first entry: a release tagged onto an older commit sorts below the
   build the tester is already running and is never offered. It is signed, it is
   flagged, its `latest.yml` is correct, and it is invisible. This is what
   happened to `v0.97.2-beta.3` on 2026-09-04.

   This tag goes on the **source** repo, which is where the commit is and what
   gives the mirror something to attach to. The releases repo needs a tag of
   its own for the same reason, and gets one automatically —
   `tag-release-repo.js` runs inside `npm run release`. See
   [Moving the release feed](#moving-the-release-feed).

5. Publish:

   ```bash
   GH_TOKEN=$(gh auth token) npm run release
   ```

   It prints the channel it has decided on before it does anything. Read that
   line.
6. The next beta is `-beta.2`, and so on. Each gets its own changelog section —
   that is what the beta channel's What's New sheet shows.

`npm run release:dry` builds the installer and the notes without publishing
anything, if you want to check the pipeline.

## Promoting a beta to stable

1. **Fold the beta sections into one.** Replace `## 0.57.1-beta.1`,
   `-beta.2`, … with a single `## 0.57.1 — <date>` section describing the
   release as a whole. `check-changelog.js` refuses to publish a stable version
   while any `x.y.z-beta.*` section for it still exists: drivers on stable never
   ran those builds and need the release, not a diary of how it got there.
2. Bump `package.json` to `0.57.1`.
3. `GH_TOKEN=$(gh auth token) npm run release`.

Everyone on stable is offered it at their next check; everyone on beta is too,
since it is newer than the last beta.

## Releases with nothing in them for drivers

Some releases change nothing a driver can see: admin-only work, a backend
migration, tooling. They still need a `CHANGELOG.md` section — the repo and the
GitHub release page are the record of what shipped, `check-changelog.js` will
refuse the release without one, and so will `release-notes.js` before
electron-builder even starts. What they do not need is the **What's New** panel:
showing every driver a popup about a tab they cannot open is a notification with
nothing in it for them.

Mark the entry instead. An HTML comment on its own line, directly under the
version heading:

```markdown
## 0.99.11 — 2026-09-16
<!-- internal -->

### Added

- **Admin: a Usage pane that says what the app is actually used for.** …
```

The release then behaves exactly like any other (same gate, same auto-update)
except that drivers never read the entry anywhere. `changelog:pending` skips it,
so there is no What's New popup; `changelog:history` skips it, so the footer's
full history does not list it; and `release-notes.js` gives the GitHub release
(which is public, and is what the update banner reads) the one line
"Maintenance update — no changes for drivers." instead of the notes. An upgrade
that spans a marked release **and** an ordinary one still shows the ordinary
one. The full entry lives on in `CHANGELOG.md`, which is the record.

Write the entry properly even so. It is what you will be reading in a year when
you want to know when something changed, and "internal" is about the audience,
not about the standard.

## Switching channels in the app

**Settings → Updates**, visible only to league staff — the same `admin:whoami`
gate as the Admin tab. It is not a security boundary (the beta releases are
public on GitHub); it keeps the five people testing the platform from being one
dropdown away from a build we are midway through breaking. The card also stays
visible to anyone *already running* a beta, so nobody can lose the control that
gets them back.

Switching to stable while running a beta turns on `allowDowngrade`, so the app
offers the newest stable release even though it is numerically older. That is
the only case where this app will ever install a lower version than it is
running.

## What a release must carry

Unchanged from before, and still true for betas: **installer + `.blockmap` +
`latest.yml`**, with hyphenated filenames. `npm run release` gets this right;
hand-uploading with `gh release upload` does not (it turns spaces into dots and
the manifest stops matching). Verify with:

```bash
gh release view v0.57.1 --repo Lilybankai/apex-aio-releases --json assets --jq '.assets[].name'
```

Note that a beta publishes `latest.yml`, not `beta.yml` — for the GitHub
provider, electron-builder puts the manifest under the release's own tag and the
prerelease flag does the separating.

## If something goes out on the wrong channel

```bash
# published a beta as a full release — hide it, now
gh release edit v0.57.1-beta.1 --prerelease=true --latest=false

# published a stable release flagged as a prerelease — nobody is being offered it
gh release edit v0.57.1 --prerelease=false --latest=true
```

Then check what `/releases/latest` actually resolves to:

```bash
gh release view --json tagName,isPrerelease
```

---

## Moving the release feed

**The source repo is private. Installers go to a public repo of their own:
[`Lilybankai/apex-aio-releases`](https://github.com/Lilybankai/apex-aio-releases).**
GitHub release assets on a private repo are not publicly downloadable, so the
two cannot be the same repository.

One file decides this — `scripts/lib/release-target.js` — and three things read
it: `electron-builder.js` (which bakes it into every package), `publish-notes.js`
(which edits the release it names), and `mirror-release.js`. Nothing else should
ever name a repo.

### The thing that makes this dangerous

`electron-builder.js`'s `publish` block is written into
`resources/app-update.yml` **inside the package**, and electron-updater reads
that file rather than anything on GitHub. So **an installed app checks the repo
its own build was told to check** — forever, until it installs a build that says
otherwise.

Which means the old repo cannot simply be switched off. Every copy already on a
driver's PC is looking at `Apexandchilloverlaysystem`, and it can only learn
about the new address from a build it downloads *from the old repo*. Take the
old repo private first and every one of those installs stops updating — no
error, no message, no way back except downloading an installer by hand. Nobody
is told, including us: the check just quietly answers "up to date".

### So: every release goes to both, for now

`npm run release` does this on its own. `MIRROR_TO_LEGACY` in
`scripts/lib/release-target.js` is true, so `postrelease` runs
`mirror-release.js` after `publish-notes.js` and copies the same three assets to
a release of the same tag on the old repo. The output line to look for:

```
  mirror-release: v1.2.3 mirrored to Lilybankai/Apexandchilloverlaysystem (3 assets, stable) — existing installs will find it.
```

If it fails, the release itself is fine — anyone on a recent build gets it — but
**everyone on an older build is not being offered it**, and the script prints the
exact `gh release create` to run by hand.

### Closing the window

In this order, and not before you are satisfied the stragglers are gone:

1. Check the old repo's release download counts have stopped climbing
   (`gh api repos/Lilybankai/Apexandchilloverlaysystem/releases --jq '.[] | "\(.tag_name) \(.assets[0].download_count)"'`).
   A driver's own `%APPDATA%\apex-overlay-system\updater.log` names the version
   it decided was latest, which is the other way to tell.
2. Set `MIRROR_TO_LEGACY = false` in `scripts/lib/release-target.js`.
3. **Then** make the source repo private.

Anyone who never opened the app during the window is stranded on the version
they have and has to install by hand from the releases repo. The length of the
window is the whole mitigation — there is no clever way to reach an app that has
stopped being able to hear us.

### What the releases repo gets per release

A commit and a tag, made by `tag-release-repo.js` before the publish step. Not
decoration: with no commits of its own, GitHub would create every tag at the
same static README commit, every release would share a tag date, and the beta
channel — which walks `releases.atom` in tag-date order — would order them
arbitrarily. The commit is this version's `CHANGELOG.md`, so the repo's history
is the release history.

### Things that still name the old repo on purpose

- `scripts/lib/release-target.js`, as `LEGACY_REPO`. That is the point of it.
- Git remotes. `origin` is the source repo and stays that way; tags are pushed
  there as normal, which is also what gives the mirror a tag to attach to.
- GitHub Pages for the web pit wall (`aio.apexandchillracing.co.uk`) is served
  from the source repo and keeps working while it is private — that needs a
  paid GitHub plan, and this account has one. On a free plan, taking the repo
  private takes the pit wall down with it.

## The bundled MyFFB.exe (Wheel tab)

The Wheel tab (beta) runs `MyFFB.exe`, the force-feedback engine from
**Lilybankai/lmuffb**, as a hidden child process. It ships inside the installer
at `resources\wheel\MyFFB.exe`, and `afterPack` refuses to build without it.

**Rebuild it from Lilybankai/lmuffb before every release that carries the Wheel
tab.** Apex and MyFFB talk over a versioned protocol (`docs/wheel-contract.md`),
and nothing rebuilds or checks the exe for you: a stale `build\MyFFB.exe`
ships whatever protocol it was last built with.

1. In the lmuffb checkout: `git pull`, then `build.bat` (MSVC Build Tools and
   LMU's SharedMemoryInterface header). Output: `lmuffb\build\MyFFB.exe`.
2. `scripts/stage-bundled.js` (run by `npm run release`) copies it into
   `build/bundled/wheel/`. It takes `MYFFB_EXE` if set, otherwise the first
   `lmuffb\build\MyFFB.exe` it finds inside this repo, beside it, or (from a
   git worktree) inside or beside the main checkout. It fails if there is none.
3. `afterPack` signs it with the other bundled binaries. The lmuffb build never
   signs it, so an installer packed without credentials ships it unsigned.

`APEX_MYFFB_EXE` overrides the exe the app runs (dev, or a tester pointed at a
fresh build); it is not used by the build.

## Code signing

Windows builds are signed with **Azure Trusted Signing** (account `apex26`,
North Europe, certificate profile `ApexAIOSystem26b`, subject
`CN=The Lilybank Agency Ltd`). It is configured in `electron-builder.js`, and
turns itself on only when the credentials are present.

The original profile `ApexAIOSystem26` stopped signing after the subscription
was suspended for an unpaid bill (Oct 2026): auth and role were fine, a
certificate was issued and Active, but every request came back HTTP 200 with
`{"status":"Failed"}`. A new profile on the same account and identity
validation signed first time. If that happens again, try a fresh profile
before anything else.

The credentials:

```bash
AZURE_TENANT_ID=…      # Directory (tenant) ID
AZURE_CLIENT_ID=…      # the signing app registration
AZURE_CLIENT_SECRET=…  # its client secret — expires, see below
```

These live in `electron-builder.env`, which the electron-builder CLI loads by
itself on every run. That file is gitignored and holds a live secret. Without
it the build still succeeds and prints a warning, producing an unsigned
installer.

The service principal needs the **Artifact Signing Certificate Profile Signer**
role on the account (the portal has renamed Trusted Signing to Artifact
Signing; the role names moved with it). Assign it to the *app registration*,
not to your own user account — the build authenticates as the service
principal, and a role on a human grants it nothing. Getting this wrong gives a
`403 (Forbidden)` at sign time, after authentication has already succeeded.
Allow 15–30 minutes for a new assignment to take effect.

### Why this does not use `win.azureSignOptions`

electron-builder has built-in Trusted Signing support and it does not work
here. It builds its PowerShell command by joining arguments with spaces and
quoting none of them, so `-Files …\Apex AIO System.exe` is read as three
arguments: the file `…\Apex`, the folder `Overlay`, the filter `System.exe`.
It signs nothing and reports success at the electron-builder level. The
product name would have to lose its spaces to use that path, and it appends
the file argument after the caller's options, so it cannot be pre-quoted from
config either.

`electron-builder.js` therefore registers a custom sign hook that invokes the
same `Invoke-TrustedSigning` PowerShell module directly, with every value
quoted. `signingHashAlgorithms` is pinned to `['sha256']` because
electron-builder otherwise defaults `.exe` to `['sha1','sha256']` and calls the
hook once per algorithm.

### Timestamping is not optional

Trusted Signing certificates are valid for about **three days**. An
untimestamped signature dies with its certificate, so an installer signed on a
Wednesday would start failing signature checks that Saturday — on machines that
had already installed it, too, because electron-updater verifies signatures.
The countersignature is what makes short-lived certificates workable: verifiers
check the signing time against the certificate's validity window rather than
against today's date.

The PowerShell module declares `-TimestampRfc3161` and `-TimestampDigest` with
no defaults, so omitting them applies no timestamp at all and reports success.

### Verifying a signed build

`Get-AuthenticodeSignature` returns `Valid` for an untimestamped file, so it
cannot answer this on its own. Use signtool:

```powershell
& "$env:LOCALAPPDATA\TrustedSigning\Microsoft.Windows.SDK.BuildTools\*\bin\*\x64\signtool.exe" `
  verify /pa /v "release\win-unpacked\Apex AIO System.exe"
```

Three things have to be true:

- `Successfully verified`
- `The signature is timestamped: …` — **not** `File is not timestamped.`
- the subject's CN matches `publisherName` in `electron-builder.js` character
  for character. It is written into `latest.yml`, and electron-updater rejects
  any update whose signature disagrees with it. A mismatch does not fail the
  build; it breaks updating for every install.

### Other ways this goes quiet

- **`build` reappearing in `package.json`.** electron-builder reads that field
  in preference to `electron-builder.js` and never falls through, so the whole
  config — signing included — is ignored without comment.
- **The client secret expiring** (24 months from creation). Builds stop signing
  and carry on succeeding; the warning in the build output is the only tell.
