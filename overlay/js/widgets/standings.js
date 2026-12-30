/**
 * widgets/standings.js — full-field race standings (top-left panel).
 * -----------------------------------------------------------------------------
 * Renders `frame.standings` (StandingEntry[]) as a class-grouped timing tower:
 *
 *   ┌ session strip ─ LAP x/y · laps left · clock (or the session name) ──┐
 *   ├ FASTEST LAP · #20 Robin Frijns · 1:37.833 ──────────────────────────┤
 *   │ POS  ±  DRIVER            GAP     LAST      BEST    VE               │
 *   ├ HYPERCAR · 6 CARS ─────────────────────────────────────────────────┤
 *   │  1   ▲2  ● #7 Kamui Kobayashi   —  1:38.412  1:37.833  57%      [P] │
 *   ├ GT3 · 9 CARS ───────────────────────────────────────────────────────┤
 *   │  ...                                                                 │
 *   └─────────────────────────────────────────────────────────────────────┘
 *
 * Extra columns vs. the plain tower:
 *   - ±  positions gained (green ▲) / lost (red ▼) vs. the grid — scored
 *     within the car's own class. Getting past a car from another class is
 *     not a place gained in the race being run (it was never yours to take),
 *     so the overall `gridPosition` is re-ranked against classmates only and
 *     diffed against the position in class. In a single-class field the two
 *     readings are identical.
 *   - VE virtual-energy % remaining (`virtualEnergy`, LMU's per-car budget) with
 *     a thin fill bar behind it.
 *   - P  a flag on cars in the pit lane (`inPit`), at the right edge of the row
 *     rather than appended to the name — see createRow.
 *   - a penalty badge on any car with a penalty still to serve (`penalties`):
 *     "DT" / "SG" where the sim names the kind (`penaltyKind`), "PEN" where it
 *     does not, "×2" beside it for more than one. Gone the frame it is served.
 *     On by default; the PENALTIES setting or `?standings=pen=off` turns it off.
 *   - iRacing only: IR (the driver's iRating), IR± (the projected iRating
 *     change if the race finished in the current order — a green / red chip)
 *     and a licence chip ("B 1.41", in iRacing's own licence colour) in the
 *     driver cell. Each appears only when the frame actually carries the field
 *     (`iRating`, `iRatingDelta`, `license`), so an LMU tower — which never
 *     does — draws exactly the columns it always has. On an iRacing frame the
 *     VE column (an LMU-only budget) gives its width to them instead. `ir=off`,
 *     `irdelta=off`, `lic=off` on `?standings=` drop any of the three.
 *   - iRacing nationality: a small flag before the name, from the driver's
 *     profile flag (`country`; artwork in overlay/img/flags/). Off unless switched on — the
 *     card's NATIONALITY row, or `flag=on` on `?standings=`.
 *   - RaceRoom: the same three toggles drive RTG (ranked rating, the IR
 *     cells), R± (projected rating change, one decimal, the IR± chip) and REP
 *     (reputation, its own column, banded; our row adds its projected change).
 *     VE is LMU-only. In ranked qualifying (the Leaderboard Challenge) the
 *     panel draws the GLOBAL board for the layout + class instead of the
 *     tower — see renderBoard.
 * Every element of a row can be switched off (ELEMENT_KEYS, plus `avg`, `pen`
 * and the rating toggles above): POS, ±, the car number, the
 * brand badge, the rating marks, GAP, LAST, BEST, VE and the pit flag. An off
 * column collapses and its width goes to the driver names.
 * GAP counts either the cumulative gap to the class leader (the default) or the
 * interval to the car directly in front — an operator setting, because a
 * broadcast tower wants the first and a driver usually wants the second.
 * FASTEST LAP reports one lap per class (the default) or the one fastest lap in
 * the race — an operator setting. Per class is the default because in a
 * multiclass field the overall fastest belongs to the quickest category and says
 * nothing at all about the race the other three are having; a single-class field
 * gets a single line either way, so the default costs nothing there.
 * Highlighting:
 *   - the fastest lap of the race (or of each class) is shown in purple,
 *     persistently;
 *   - a car setting a new personal-best lap flashes its LAST time green for a
 *     few seconds, then fades.
 *
 * Rows are grouped by class (classes ordered by their leader's position), and
 * each group carries a subheader so a viewer instantly reads which category is
 * which. A keyed reconciler (one <tr> per slotId, reused across frames) keeps
 * the DOM churn-free: we only touch text that changed and reorder by moving
 * existing nodes rather than rebuilding innerHTML.
 */
(function () {
  "use strict";

  // What a class looks like and what it is called both come from the shared
  // runtime (js/client.js). This palette and label map used to live here and
  // AGAIN, verbatim, in radar.js — one edit away from the tower and the radar
  // disagreeing about which green is GT3. The relative panel now draws the same
  // colours a third time, which made keeping copies indefensible.
  var classColor = window.ApexOverlay.classColor;
  var classLabel = window.ApexOverlay.classLabel;

  /**
   * A forename that is already an initial — "D" or "D." — and so has nothing
   * left for `forename` mode to keep. `\p{L}` rather than `[A-Za-z]` so an
   * accented initial ("Ó.") is caught too; entry lists are full of them.
   */
  var ALREADY_INITIAL = /^\p{L}\.?$/u;

  /**
   * The driver's name, in whichever of three forms the operator picked.
   *
   *   full      "Matt Haskins" — as the driver entered it, tidied of stray
   *             whitespace and nothing else. The default, and what the tower has
   *             drawn since the old automatic abbreviation was removed.
   *   surname   "M.Haskins"
   *   forename  "Matt.H"
   *
   * The abbreviation used to be forced on everyone, and that was the wrong
   * trade to make FOR a league: an initial is unrecognisable in a field where
   * several drivers share a surname and everyone knows each other by their first
   * name. Which of those two facts identifies a given grid is not something this
   * file can know, so it is now a setting — leagues that race by first name pick
   * `forename`, broadcasts pick `surname`, and the default stays the whole name.
   *
   * Both abbreviations keep the two rating marks: they identify the driver just
   * as the name does, and an operator shortening the names is not asking for
   * them to go. See the note in renderRow.
   *
   * A name with no space in it (an alias, a single-word handle) is returned
   * whole under every mode: there is nothing to abbreviate, and "T." is not a
   * driver. Everything after the first space counts as the surname, so
   * "Van der Merwe" survives as "J.Van der Merwe" rather than losing two thirds
   * of itself. Names that still outrun the column are cut with an ellipsis by
   * the CSS, and the cut falls at the END, so the leading part always survives.
   */
  function displayName(name, mode) {
    if (!name) return "—";
    var clean = name.trim().replace(/\s+/g, " ");
    if (mode !== "surname" && mode !== "forename") return clean;
    var sp = clean.indexOf(" ");
    if (sp <= 0) return clean;
    var first = clean.slice(0, sp);
    var last = clean.slice(sp + 1);
    if (mode === "surname") return first.charAt(0).toUpperCase() + "." + last;
    // `forename` keeps the first name whole and cuts the surname to an initial —
    // but there is no first name to keep when the source has already cut it.
    // LMU writes its AI roster that way ("D. Fisher"), as do plenty of league
    // entry lists, and abbreviating an abbreviation gave "D..F": two dots and
    // two letters, naming nobody, and no wider column could bring it back. Such
    // a name falls back to the surname form, which is the most it can carry.
    if (ALREADY_INITIAL.test(first)) {
      return first.charAt(0).toUpperCase() + "." + last;
    }
    return first + "." + last.charAt(0).toUpperCase();
  }

  /** How long a new personal-best lap flashes green (ms). */
  var PB_FLASH_MS = 5000;

  var mount, setSession, sessFastest, tbody;
  /** The section root, which carries `data-avg` for the AVG column's CSS. */
  var rootEl = null;
  /** "SOF 2431" in the panel header, iRacing only (see updateSof). */
  var sofEl = null;
  /** The tower's <table> (not the RaceRoom board's), for fitNameColumn. */
  var towerTable = null;
  /** What fitNameColumn last applied, so a frame with nothing changed costs a string compare. */
  var fittedKey = "";
  /** The GAP column heading — its wording follows the operator's gap mode. */
  var headGap = null;
  /** The GAP `<col>` — its width follows the operator's decimal count. */
  var gapCol = null;
  /** The AVG `<col>` — its width follows the AVG setting (0 while off). */
  var avgCol = null;
  /**
   * The VE, IR and IR± `<col>`s. Unlike AVG these follow the DATA rather than a
   * setting: VE collapses on an iRacing frame (there is no virtual energy to
   * show), IR and IR± open only when a row carries an iRating / a projected
   * change. All three are written in update() off `data-vecol` / `data-ir` /
   * `data-irdelta` on the section root — the same collapse AVG uses.
   */
  var veCol = null;
  var irCol = null;
  var irdCol = null;
  /** RaceRoom's REP `<col>` — collapsed on every other sim. */
  var repCol = null;
  /**
   * LMU's DMG `<col>`: each car's body damage %, off by default. Opens on the
   * `damage` setting and an LMU frame — like VE, tested on the source, not the
   * data, so a field with no reading shows dashes rather than no column.
   */
  var dmgCol = null;
  /**
   * iRacing's INC `<col>`: each driver's incident points, off by default.
   * Opens on the `incidents` setting and an iRacing frame. While an official
   * session is live iRacing publishes only OUR count (every other car's reads
   * -1 in the session YAML), so the column is mostly blank there by design.
   */
  var incCol = null;
  /**
   * The `<col>`s the per-element switches collapse (see ELEMENT_KEYS): POS, ±,
   * LAST, BEST and the pit flag. GAP and VE are above.
   */
  var posCol = null;
  var deltaCol = null;
  var lastCol = null;
  var bestCol = null;
  var pitCol = null;
  /** Widths, in px at the 12px base, of the switchable fixed columns. */
  var POS_PX = 32;
  var DELTA_PX = 28;
  var LAP_PX = 70;
  var PIT_PX = 23;
  /** Widths, in px at the 12px base, of the data-driven columns. */
  var VE_PX = 42;
  // Holds the iRating chip (the licence chip's safety-rating half, 11px ×
  // 2.35 at the base text) with air either side.
  var IR_PX = 40;
  var IRD_PX = 42;
  /** REP alone, and REP with our row's projected change beside it. */
  var REP_PX = 30;
  var REPD_PX = 68;
  /** DMG: "100%" plus the detached-part mark, with the cell's padding. */
  var DMG_PX = 46;
  /** INC: "17x" (or a team race's "104x") in the label mono, with padding. */
  var INC_PX = 36;
  /** How many points short of the incident limit the INC figure turns amber. */
  var INC_WARN_PTS = 4;
  /**
   * The IR / IR± headings: relabelled RTG / R± on a RaceRoom frame, where the
   * same two columns carry RaceRoom's ranked rating and its projection.
   */
  var headIr = null;
  var headIrd = null;
  /**
   * RaceRoom ranked qualifying (the Leaderboard Challenge): the global board
   * drawn in place of the tower — see renderBoard.
   */
  var mainTable = null;
  var boardTable = null;
  var boardBody = null;
  var boardNote = null;
  var boardSig = "";

  /**
   * Column widths are given in em, NOT px, because they are only correct
   * relative to the text they hold and that text scales with --fs-scale (the
   * operator's "Text size" slider). At a fixed 70px, "1:58.492" clips the moment
   * the slider passes ~110%. em on a <col> resolves against the font-size it
   * inherits from the table, which is --fs-body — so the divisor is the 12px
   * --fs-body is defined as, and the ratios hold at every scale.
   */
  var BASE_PX = 12;

  /**
   * How wide the GAP column has to be, by decimal count: enough for the widest
   * thing it draws, which is a three-figure gap ("+123.456"). The 8px a decimal
   * costs goes to the driver name, which is the column that has none to spare —
   * it is the only one with no width of its own and absorbs whatever is left.
   */
  var GAP_PX = { 1: 46, 2: 54, 3: 62 };
  /** @type {Map<number, object>} slotId -> cached row element + last values. */
  var rows = new Map();
  /** @type {Map<number, object>} slotId -> { laps, best, flashUntil }. */
  var track = new Map();
  /** @type {Map<string, object>} classKey -> cached subheader element. */
  var groups = new Map();
  /**
   * @type {Map<string, object>} banner line key -> cached element. One entry
   * under `__overall`, or one per class in `fastest=class`.
   */
  var fastestLines = new Map();

  function createRow() {
    var tr = document.createElement("tr");
    tr.className = "standings__row";

    var posTd = document.createElement("td");
    posTd.className = "standings__cell standings__pos";

    // Positions gained/lost vs. the grid.
    var deltaTd = document.createElement("td");
    deltaTd.className = "standings__cell standings__delta";

    var driverTd = document.createElement("td");
    driverTd.className = "standings__cell standings__driver";
    // No "YOU" chip. The player's row used to lead with one, on the argument
    // that a colour is ambiguous in a tower where every class owns one. It has
    // since stopped being the only mark: the row now carries the cyan position
    // number, bold name and full-strength text of .standings__row--player, which
    // together are unmistakable — and the chip was the one thing in the DRIVER
    // column that pushed a row's contents out of line with every row above and
    // below it. A tower is read by running the eye straight down it, so a single
    // row that steps sideways costs more than the word was buying.
    // Manufacturer badge, just before the name — the game's own
    // brand artwork, proxied by our server (see renderRow). Hidden until a
    // manufacturer is known, and re-hidden if its file fails to load, so a sim
    // with no badge set (rF2, demo) renders exactly the tower it always did.
    var badge = document.createElement("img");
    badge.className = "standings__badge";
    badge.alt = "";
    badge.hidden = true;
    badge.onerror = function () {
      badge.hidden = true;
    };
    // Driver profile badge — LMU's own safety/reputation mark (Rookie, Good
    // Driver, Warning, …), between the car's brand and the driver's name: the
    // cell reads car-then-driver, and this mark belongs to the DRIVER. Same
    // contract as the brand badge: hidden until the frame names a badge,
    // re-hidden if its artwork fails to load, so offline sessions and sims
    // without the feed render exactly the tower they always did.
    var srBadge = document.createElement("img");
    srBadge.className = "standings__srbadge";
    srBadge.alt = "";
    srBadge.hidden = true;
    srBadge.onerror = function () {
      srBadge.hidden = true;
    };
    // The Driver Rating rank plaque (Bronze→Platinum + tier). The DR plaque
    // ONLY, not the DR+SR pair the relative panel carries: the plaques are
    // wide (112×52 artwork) and this cell is the tower's tightest — the pair
    // measurably cost every row half its name. The tower is the performance
    // ladder, so the performance rating is the one that stays; the safety
    // rating lives in the relative panel, where "who is this car next to me"
    // is the question being asked. Same hidden-until-known contract as every
    // badge in this cell, so an offline session or an unreachable rating
    // service renders exactly the row it always did.
    var drRank = document.createElement("img");
    drRank.className = "standings__rank";
    drRank.alt = "";
    drRank.hidden = true;
    drRank.onerror = function () {
      drRank.hidden = true;
    };
    // iRacing licence chip ("B 1.41"), first mark before the name. It stands
    // in for the DR plaque — the same kind of fact, how the sim grades this
    // driver, and an iRacing row never carries the plaque — but it is placed
    // BEFORE the badge run rather than inside it: the rank/badge spacing is
    // done with adjacent-sibling rules (.standings__rank + .standings__srbadge),
    // and an element between them, even a hidden one, would break that on every
    // LMU row. Hidden until the frame names a licence.
    var licChip = document.createElement("span");
    licChip.className = "standings__lic";
    licChip.hidden = true;
    // iRacing nationality flag, straight before the name: whose country,
    // from the driver's profile flag. An option, off by default
    // (`flag`); hidden until the frame names a country.
    var flagChip = document.createElement("span");
    flagChip.className = "standings__flag";
    flagChip.hidden = true;
    var nameSpan = document.createElement("span");
    // Outstanding-penalty badge. FIRST in the cell but floated to its right
    // edge (see .standings__pen): the name's start stays exactly where every
    // other row's does, and a long name ellipsises short of the badge rather
    // than pushing it out of the clipped cell — the one thing in this cell that
    // must never be the part that gets cut off. Hidden until a car owes one.
    var penChip = document.createElement("span");
    penChip.className = "standings__pen";
    penChip.hidden = true;
    driverTd.appendChild(penChip);
    driverTd.appendChild(licChip);
    driverTd.appendChild(badge);
    driverTd.appendChild(drRank);
    driverTd.appendChild(srBadge);
    driverTd.appendChild(flagChip);
    driverTd.appendChild(nameSpan);

    // Virtual energy: a bar-backed % cell.
    var veTd = document.createElement("td");
    veTd.className = "standings__cell standings__ve";
    var veBar = document.createElement("span");
    veBar.className = "standings__ve-bar";
    var veText = document.createElement("span");
    veText.className = "standings__ve-text";
    veTd.appendChild(veBar);
    veTd.appendChild(veText);

    // iRating and its projected change (iRacing). Past VE, at the end of the
    // run of race facts: the rating is who the driver is, and the projection is
    // what the race so far is worth — both read after the race itself. On an
    // LMU frame both cells are collapsed (see `data-ir` in update()).
    var irTd = document.createElement("td");
    irTd.className = "standings__cell standings__ir";
    // The rating and its projected change read as ONE white pill across the
    // IR and IR± cells ("3.4k ▲26", owner's mock 2026-12-20): this span is its
    // left half, the IR± chip its right, and the two cells' facing paddings
    // are zero so the halves meet. RaceRoom keeps the plain look (data-irpill).
    var irVal = document.createElement("span");
    irVal.className = "standings__irval";
    irTd.appendChild(irVal);
    var irdTd = document.createElement("td");
    irdTd.className = "standings__cell standings__irdelta";
    var irdChip = document.createElement("span");
    irdChip.className = "standings__irchip";
    irdTd.appendChild(irdChip);

    // RaceRoom reputation (REP), and on OUR row its projected change — the
    // one number in the tower only the player's own car can carry (RaceRoom
    // publishes incident points for the player alone). Collapsed on every
    // other sim (`data-rep`).
    var repTd = document.createElement("td");
    repTd.className = "standings__cell standings__rep";
    var repText = document.createElement("span");
    repText.className = "standings__rep-text";
    var repDelta = document.createElement("span");
    repDelta.className = "standings__repchip";
    repDelta.hidden = true;
    repTd.appendChild(repText);
    repTd.appendChild(repDelta);

    // Body damage (LMU, off by default): a percentage off the sim's coarse
    // dent levels, coloured by grade, and a small mark when a part has come
    // off. Collapsed unless the DMG setting is on (`data-dmg`).
    var dmgTd = document.createElement("td");
    dmgTd.className = "standings__cell standings__dmg";
    var dmgText = document.createElement("span");
    dmgText.className = "standings__dmg-text";
    var dmgPart = document.createElement("span");
    dmgPart.className = "standings__dmg-part";
    dmgPart.hidden = true;
    dmgTd.appendChild(dmgText);
    dmgTd.appendChild(dmgPart);

    // Incident points (iRacing, off by default): "4x", iRacing's own way of
    // writing them. Collapsed unless the INC setting is on (`data-inc`).
    var incTd = document.createElement("td");
    incTd.className = "standings__cell standings__inc";
    var incText = document.createElement("span");
    incText.className = "standings__inc-text";
    incTd.appendChild(incText);

    var gapTd = document.createElement("td");
    gapTd.className = "standings__cell standings__gap";

    var bestTd = document.createElement("td");
    bestTd.className = "standings__cell standings__best";

    var lastTd = document.createElement("td");
    // is-crit carries the bloom for a personal best landing (see renderRow). The
    // lap TIME itself is not routed through ctx.crit — every car's last lap
    // changes every lap, and 32 rows blooming in sequence is wallpaper.
    lastTd.className = "standings__cell standings__last is-crit";

    // Rolling last-5 average — the pace a car is actually running, next to the
    // LAST it is derived from. Off by default; the AVG setting shows it, and
    // the whole column (cells, heading, colgroup width) follows `data-avg` on
    // the section root so an off column costs the tower nothing.
    var avgTd = document.createElement("td");
    avgTd.className = "standings__cell standings__avg";
    avgTd.title = "Average of the last 5 laps (pit laps left out)";

    // Pit flag: a marker at the far RIGHT of the row rather than a " ·PIT"
    // glued to the driver's name. The name column is the one the eye reads
    // DOWN the tower, and a suffix there put a transient state inside an
    // identity — it moved with the name, took four more characters off the
    // column that has none to give, and vanished into the text around it. In
    // its own column the flag lands at the same x on every row, which is what
    // makes a pit lane scannable at a glance.
    var pitTd = document.createElement("td");
    pitTd.className = "standings__cell standings__pit";
    var pitFlag = document.createElement("span");
    // `is-off`, not the `hidden` attribute the badge above uses: the flag has to
    // keep its box when it is off or the column would resize as the pit lane
    // fills and empties. See .pit-flag.is-off.
    pitFlag.className = "pit-flag is-off";
    pitFlag.textContent = "P";
    pitFlag.title = "In the pit lane";
    pitTd.appendChild(pitFlag);

    // VE goes to the RIGHT of the lap times, not between the name and the gap.
    // The tower reads left to right as identity then race — who the car is, then
    // where it is and how fast it is going — and energy is neither: it is the
    // strategy fact you consult after you have read the race, and it was
    // interrupting the run of times to sit where it did. Its bar is also the only
    // non-text mark in the table, and against the driver names it was the loudest
    // thing in a column that is meant to be scanned, not looked at.
    // LAST sits next to GAP, BEST outside it. The two of them are read together:
    // the gap tells you where a car is and its last lap tells you whether that
    // gap is about to change. BEST is a season-long fact by comparison — it
    // answers what a car is capable of, which is a question you ask once.
    tr.appendChild(posTd);
    tr.appendChild(deltaTd);
    tr.appendChild(driverTd);
    tr.appendChild(gapTd);
    tr.appendChild(lastTd);
    tr.appendChild(avgTd);
    tr.appendChild(bestTd);
    tr.appendChild(veTd);
    tr.appendChild(irTd);
    tr.appendChild(irdTd);
    tr.appendChild(repTd);
    tr.appendChild(dmgTd);
    tr.appendChild(incTd);
    tr.appendChild(pitTd);

    return {
      tr: tr,
      posTd: posTd,
      deltaTd: deltaTd,
      driverTd: driverTd,
      badge: badge,
      srBadge: srBadge,
      drRank: drRank,
      nameSpan: nameSpan,
      licChip: licChip,
      flagChip: flagChip,
      penChip: penChip,
      irTd: irTd,
      irVal: irVal,
      irdTd: irdTd,
      irdChip: irdChip,
      repTd: repTd,
      repText: repText,
      repDelta: repDelta,
      dmgTd: dmgTd,
      dmgText: dmgText,
      dmgPart: dmgPart,
      incTd: incTd,
      incText: incText,
      veTd: veTd,
      veBar: veBar,
      veText: veText,
      gapTd: gapTd,
      bestTd: bestTd,
      lastTd: lastTd,
      avgTd: avgTd,
      pitFlag: pitFlag,
      cache: {},
    };
  }

  /** A full-width subheader row that introduces a class group. */
  function createGroup() {
    var tr = document.createElement("tr");
    tr.className = "standings__grouprow";
    var td = document.createElement("td");
    td.className = "standings__group";
    // Every column including the AVG one; a span past the drawn columns is
    // harmless when AVG is off, a one-short span would leave a notch when on.
    td.colSpan = 14;
    var dot = document.createElement("span");
    dot.className = "standings__group-dot";
    var label = document.createElement("span");
    label.className = "standings__group-label";
    var count = document.createElement("span");
    count.className = "standings__group-count";
    td.appendChild(dot);
    td.appendChild(label);
    td.appendChild(count);
    tr.appendChild(td);
    return { tr: tr, dot: dot, label: label, count: count, cache: {} };
  }

  // Only write to the DOM when a value actually changed.
  function set(row, key, el, prop, value) {
    if (row.cache[key] === value) return;
    row.cache[key] = value;
    el[prop] = value;
  }

  /* ------------------------------------------------------------------ */
  /*  How much of the field to draw                                      */
  /* ------------------------------------------------------------------ */

  /**
   * A full grid is 20-30 rows: right for a broadcast, far too much screen for
   * someone driving. `view` says how much of it to keep.
   *
   *   limit   'all' draws the field, exactly as this tower always has.
   *   top     leaders always kept
   *   ahead   cars in front of you
   *   behind  cars behind you
   *   scope   whether those are counted inside YOUR CLASS or across the field
   *
   * Two ideas rather than a list of layout modes, because they compose: "three
   * in front, three behind" is top 0 with a 3/3 window, and "top ten of each
   * class" is top 10, scope class. Anything anyone has asked for so far is one
   * of those two with different numbers.
   */
  var view = {
    limit: "all",
    scope: "class",
    top: 0,
    ahead: 3,
    behind: 3,
    gap: "leader",
    fastest: "class",
    decimals: 3,
    names: "full",
    avg: "off",
    pen: "on",
    // iRacing columns. On unless switched off — and only ever DRAWN when the
    // frame carries the data, so on an LMU frame these say nothing. A view
    // arriving from the app without them (every build so far) reads as on.
    ir: "on",
    irdelta: "on",
    lic: "on",
    // iRacing's nationality chip: OFF unless asked for (an option, not a
    // change to every tower), so a view without it draws no chip.
    flag: "off",
    // The per-element switches (see ELEMENT_KEYS). All on: a view arriving
    // from a build that has never heard of them draws the tower it always did.
    place: "on",
    gained: "on",
    num: "on",
    brand: "on",
    ratings: "on",
    gapcol: "on",
    last: "on",
    best: "on",
    ve: "on",
    pit: "on",
    // LMU's DMG column. Off unless switched on, like AVG.
    damage: "off",
    // iRacing's INC column. Off unless switched on, likewise.
    incidents: "off",
  };
  var viewPinned = false;

  /**
   * Every part of a row the operator can switch off, each on by default.
   *
   *   place     POS column            gained   ± column
   *   num       "#7" before the name  brand    manufacturer badge
   *   ratings   DR plaque + safety badge (LMU)
   *   gapcol    GAP / INT column      last     LAST column
   *   best      BEST column           ve       VE column (LMU)
   *   pit       pit-flag column
   *
   * (`avg`, `pen`, `ir`, `irdelta` and `lic` are switches too, with their own
   * histories.) Columns collapse exactly as AVG does — the `<col>` to 0 and the
   * cells clipped off a `data-*` attribute on the section root — so whatever
   * they gave up goes to the driver names, the one column with no width of its
   * own. That is the point of the whole list: a streamer running a big text
   * size who wants "the name and VE and that's about it" gets names that are
   * no longer cut to fit columns they never read. The in-cell marks are simply
   * not drawn while off.
   *
   * `place` and `gapcol` rather than `pos` and `gap`: those two keys already
   * mean the header's count and the gap's reading.
   */
  var ELEMENT_KEYS = [
    "place", "gained", "num", "brand", "ratings",
    "gapcol", "last", "best", "ve", "pit",
  ];

  /** Whether one of the on-by-default switches is on (anything but "off"). */
  function shown(key) {
    return !view || view[key] !== "off";
  }

  /** Legal decimal counts for the GAP column, in the order they read. */
  function clampDecimals(n) {
    return n === 1 || n === 2 ? n : 3;
  }

  /**
   * `?standings=all` or `?standings=top=10,scope=class,ahead=3,behind=3` pins
   * the composition for one OBS source. Same contract as the tyres widget's
   * `?tyres=`: a source set up to show the front of the race must not change
   * because a driver pressed something.
   *
   * `gap=ahead` switches the GAP column to intervals, and `fastest=overall`
   * collapses the banner's per-class lines to the one fastest lap of the race.
   * Both are independent of the composition, so
   * `?standings=all,gap=ahead,fastest=overall` is the whole field with intervals
   * and a single fastest lap. `decimals=1|2|3` sets how precisely that column is
   * read, and `names=full|surname|forename` how the driver names are written.
   * `pen=off` hides the outstanding-penalty badges, and any of ELEMENT_KEYS
   * `=off` drops that part of the row (`?standings=all,gapcol=off,last=off`).
   * Note a pinned view starts from `limit: custom` with nothing counted (your
   * own row alone), so a source that wants the whole field says `all` as well.
   *
   * One more key rides this same param and is NOT read here: `pos=class` puts
   * the driver's class position in the panel HEADER rather than their place in
   * the field. That readout is written by the shared runtime (`updateSessionMeta`
   * in js/client.js), which parses the param for that key alone — the header
   * belongs to the panel shell, not to the tower.
   */
  function initView(params) {
    var raw = (params.get("standings") || "").trim().toLowerCase();
    if (raw) {
      viewPinned = true;
      var next = {
        limit: "custom",
        scope: "class",
        top: 0,
        ahead: 0,
        behind: 0,
        gap: "leader",
        fastest: "class",
        decimals: 3,
        names: "full",
        avg: "off",
        pen: "on",
        ir: "on",
        irdelta: "on",
        lic: "on",
        damage: "off",
        incidents: "off",
        flag: "off",
      };
      for (var k = 0; k < ELEMENT_KEYS.length; k++) next[ELEMENT_KEYS[k]] = "on";
      var parts = raw.split(",");
      for (var i = 0; i < parts.length; i++) {
        var part = parts[i].trim();
        // `all` is a bare token rather than a key=value, so the long-standing
        // `?standings=all` keeps working — and still combines with `gap=`.
        if (part === "all") {
          next.limit = "all";
          continue;
        }
        var kv = part.split("=");
        var key = (kv[0] || "").trim();
        var val = (kv[1] || "").trim();
        if (key === "scope") next.scope = val === "field" ? "field" : "class";
        else if (key === "gap") next.gap = val === "ahead" ? "ahead" : "leader";
        else if (key === "fastest") next.fastest = val === "overall" ? "overall" : "class";
        else if (key === "decimals") next.decimals = clampDecimals(parseInt(val, 10));
        else if (key === "names") {
          next.names = val === "surname" || val === "forename" ? val : "full";
        } else if (key === "avg") {
          // `avg=on` (also accepted: `5`, `last5`) adds the last-5-average
          // column for an OBS source, e.g. `?standings=all,avg=on`.
          next.avg = val === "on" || val === "5" || val === "last5" ? "on" : "off";
        } else if (key === "damage" || key === "dmg") {
          // `damage=on` (or `dmg=on`) adds LMU's body-damage column to an OBS
          // source. Off by default, like AVG.
          next.damage = val === "on" || val === "1" || val === "yes" ? "on" : "off";
        } else if (key === "incidents" || key === "inc") {
          // `inc=on` (or `incidents=on`) adds iRacing's incident-points
          // column to an OBS source. Off by default, like AVG.
          next.incidents = val === "on" || val === "1" || val === "yes" ? "on" : "off";
        } else if (key === "pen") {
          // `pen=off` drops the penalty badges for an OBS source that wants a
          // plain timing tower. Anything else keeps them — they are on by default.
          next.pen = val === "off" || val === "0" || val === "no" ? "off" : "on";
        } else if (key === "flag") {
          // `flag=on` adds iRacing's nationality flag for an OBS source; it
          // is off unless asked for.
          next.flag = val === "on" || val === "1" || val === "yes" ? "on" : "off";
        } else if (
          key === "ir" || key === "irdelta" || key === "lic" ||
          ELEMENT_KEYS.indexOf(key) >= 0
        ) {
          // `ir=off` / `irdelta=off` / `lic=off`: an iRacing OBS source that
          // wants a plainer tower; and any of the per-element switches
          // (ELEMENT_KEYS) the same way — `?standings=all,gapcol=off,last=off,
          // best=off` is a tower of names and VE. Anything else leaves them on.
          next[key] = val === "off" || val === "0" || val === "no" ? "off" : "on";
        } else if (key === "top" || key === "ahead" || key === "behind") {
          var n = parseInt(val, 10);
          if (isFinite(n)) next[key] = Math.min(30, Math.max(0, n));
        }
      }
      view = next;
      return;
    }
    if (window.ApexAppearance && window.ApexAppearance.onStandings) {
      window.ApexAppearance.onStandings(function (next) {
        if (viewPinned || !next) return;
        view = next;
      });
    }
  }

  /** Index of the player in a list, or -1 when they are not in it. */
  function playerIndex(list) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].isPlayer) return i;
    }
    return -1;
  }

  /** Keep the first `n` of `list`. */
  function keepTop(list, n, keep) {
    for (var i = 0; i < n && i < list.length; i++) keep[list[i].slotId] = true;
  }

  /**
   * Keep a window around the player: `ahead` in front, `behind` behind, and the
   * player themselves.
   *
   * With no player in the list — a spectator feed, a replay — the window is
   * anchored at the leader instead of vanishing, so the same setting still
   * draws the same NUMBER of cars. A tower that empties itself the moment you
   * leave the car would look broken rather than configured.
   */
  function keepWindow(list, idx, ahead, behind, keep) {
    var anchor = idx < 0 ? 0 : idx;
    var from = idx < 0 ? 0 : anchor - ahead;
    var to = idx < 0 ? ahead + behind : anchor + behind;
    for (var i = Math.max(0, from); i <= to && i < list.length; i++) {
      keep[list[i].slotId] = true;
    }
  }

  /**
   * The cars this tower draws, in the order the server sent them.
   *
   * Selection only — the caller still groups by class and renders, so a filtered
   * tower is the same tower with fewer rows in it, not a second layout to keep
   * in step with the first.
   */
  function selectField(list) {
    if (!view || view.limit !== "custom") return list;

    var keep = {};
    var fieldPlayer = playerIndex(list);
    if (view.scope === "field") {
      keepTop(list, view.top, keep);
      keepWindow(list, fieldPlayer, view.ahead, view.behind, keep);
    } else {
      var byClass = {};
      var order = [];
      for (var i = 0; i < list.length; i++) {
        var k = list[i].carClass || "—";
        if (!byClass[k]) {
          byClass[k] = [];
          order.push(k);
        }
        byClass[k].push(list[i]);
      }
      for (var g = 0; g < order.length; g++) {
        var members = byClass[order[g]];
        keepTop(members, view.top, keep);
        var pIdx = playerIndex(members);
        // Only the player's own class gets a window — a 3-ahead/3-behind view
        // means the cars racing YOU, not three arbitrary cars from every class.
        // With nobody driving at all (spectating, a replay) there is no "you" to
        // be racing, so every class anchors its window at its own leader. That
        // keeps the two scopes consistent: the same setting draws the same
        // number of cars whether or not anyone is in a car.
        if (pIdx >= 0) keepWindow(members, pIdx, view.ahead, view.behind, keep);
        else if (fieldPlayer < 0) keepWindow(members, -1, view.ahead, view.behind, keep);
      }
    }

    // You are never filtered out of your own standings.
    if (fieldPlayer >= 0) keep[list[fieldPlayer].slotId] = true;

    var out = [];
    for (var j = 0; j < list.length; j++) {
      if (keep[list[j].slotId]) out.push(list[j]);
    }
    // A composition that selects nobody would draw an empty panel, which reads
    // as a broken widget rather than a configured one.
    return out.length ? out : list;
  }

  /* ------------------------------------------------------------------ */
  /*  What the GAP column counts                                         */
  /* ------------------------------------------------------------------ */

  /** Whole laps behind, treating an absent count as "same lap". */
  function lapsOf(n) {
    return typeof n === "number" && n > 0 ? n : 0;
  }

  /**
   * A car's progress as one continuous number of laps, or `null` when the sim
   * gave no track position. See `StandingEntry.lapFraction` on the server.
   */
  function progressOf(e) {
    var f = e && e.lapFraction;
    if (typeof f !== "number" || !isFinite(f) || f < 0 || f > 1) return null;
    var laps = typeof e.lapsCompleted === "number" ? e.lapsCompleted : 0;
    return laps + f;
  }

  /**
   * How many whole laps `prev` is ahead of `e`.
   *
   * Counted off track position where the sim publishes it, because the laps-down
   * figures either car carries are measured against the OVERALL leader and step
   * as that leader passes each of them in turn — so differencing them puts a
   * phantom lap between any two cars the leader is currently sitting between.
   * That is a live-race state, not a corner case: the tower was showing `+1L`
   * for a fifteen-second gap every time the leader worked through a class.
   * Falls back to the difference when there is no position to count from.
   */
  function lapsBetween(e, prev, ownLaps, prevLaps) {
    var a = progressOf(prev);
    var b = progressOf(e);
    if (a !== null && b !== null) return Math.max(0, Math.floor(a - b + 1e-6));
    var d = lapsOf(ownLaps) - lapsOf(prevLaps);
    return d > 0 ? d : 0;
  }

  /**
   * Seconds of gap, to the operator's chosen precision.
   *
   * Local rather than `fmt.gap`, which is fixed at three places and is also what
   * the relative panel draws — this setting is about the standings column, and
   * silently re-cutting every other widget's numbers with it would be a much
   * bigger change than the one being asked for. The shape is otherwise identical
   * to `fmt.gap`, deliberately: a leading `+`, and an em dash where there is no
   * number to show.
   *
   * Three places is the truth the sim gives and stays the default. One is what a
   * driver can actually act on — a gap that reads 1.4 and then 1.3 has moved, and
   * the third decimal flickering every frame is noise being read as information.
   */
  function gapSec(sec, dp, fmt) {
    if (!fmt.has(sec)) return "—";
    return "+" + sec.toFixed(dp);
  }

  /**
   * One GAP cell: a dash when there is nobody in front, whole laps when the
   * deficit is a lap or more, otherwise seconds. Both readings of the column
   * (to the leader, to the car ahead) go through here so they stay one shape.
   */
  function gapCell(isFirst, laps, sec, fmt, dp) {
    if (isFirst) return "—";
    if (laps > 0) return "+" + laps + "L";
    return gapSec(sec, dp, fmt);
  }

  /**
   * Interval to the car directly in front, keyed by slotId.
   *
   * Derived rather than read from `gapToAheadSec`, which is the sim's gap to the
   * next car OVERALL: under a class subheader showing in-class positions, an
   * interval to a Hypercar that happens to be sitting between two GT3s is not
   * the number the row appears to be claiming. Differencing two cars' gaps to
   * their shared class leader cancels the leader term and leaves exactly the
   * in-class interval; `gapToAheadSec` stays as the fallback for a field with no
   * class information, and for a pair the sim gives no class gaps for.
   *
   * Computed from the FULL field, never the drawn rows — with the tower capped
   * to a few cars, the row above yours on screen is usually not the car you are
   * actually chasing.
   */
  function computeIntervals(full, fmt) {
    var out = {};
    var prevInClass = {};
    for (var i = 0; i < full.length; i++) {
      var e = full[i];
      var inClass = fmt.has(e.classPosition) && e.classPosition > 0;
      var key = e.carClass || "—";
      var prev = inClass ? prevInClass[key] : full[i - 1];
      if (inClass) prevInClass[key] = e;

      // Nobody ahead: a class leader when we are counting in class, P1 when we
      // are not. Same dash the leader reading shows, for the same reason.
      if (!prev) {
        out[e.slotId] = { lead: true, laps: 0, sec: -1 };
        continue;
      }

      var laps = inClass
        ? lapsBetween(e, prev, e.classLapsBehind, prev.classLapsBehind)
        : lapsBetween(e, prev, e.lapsBehind, prev.lapsBehind);
      var sec = -1;
      if (inClass && fmt.has(e.gapToClassLeaderSec) && fmt.has(prev.gapToClassLeaderSec)) {
        // Clamped at zero: two gaps sampled a frame apart can cross by a
        // millisecond, and a negative interval to the car in FRONT of you reads
        // as a broken widget rather than as noise.
        sec = Math.max(0, e.gapToClassLeaderSec - prev.gapToClassLeaderSec);
      } else if (prev === full[i - 1]) {
        // No class gaps to difference, but the car ahead in class is also the
        // car ahead overall — so the sim's own figure is the same interval.
        sec = e.gapToAheadSec;
      }
      out[e.slotId] = { lead: false, laps: laps, sec: sec };
    }
    return out;
  }

  function init(root) {
    rootEl = root;
    initView(new URLSearchParams(window.location.search));
    // Before the first frame, so the AVG heading cannot flash into a tower
    // whose setting has it off.
    rootEl.setAttribute("data-avg", view && view.avg === "on" ? "on" : "off");
    // The data-driven columns start in their LMU shape — VE open, IR and IR±
    // shut — so nothing flashes in before the first frame says otherwise.
    rootEl.setAttribute("data-vecol", "on");
    rootEl.setAttribute("data-ir", "off");
    rootEl.setAttribute("data-irdelta", "off");
    rootEl.setAttribute("data-rep", "off");
    rootEl.setAttribute("data-dmg", "off");
    rootEl.setAttribute("data-inc", "off");
    mount = root.querySelector('[data-role="mount"]');
    mount.innerHTML = "";
    // Strength of field in the header bar, straight after the title: the
    // lobby's one number, beside the driver's own position on the right.
    var header = root.querySelector(".panel__header");
    var title = header && header.querySelector(".panel__title");
    if (title) {
      sofEl = document.createElement("span");
      sofEl.className = "panel__sof";
      sofEl.hidden = true;
      sofEl.title = "Strength of field: the lobby's average iRating, worked out the way iRacing does";
      title.insertAdjacentElement("afterend", sofEl);
    }

    // Session strip: the lap counter, the laps still to run, and a countdown
    // clock for timed sessions. Practice and qualifying have a clock but no lap
    // total to count towards, so the counter there is the driver's own tally of
    // laps completed and the session's name moves beside it. The runtime owns
    // all of that wording (client.js `sessionHeadline`) so this strip and the
    // fuel panel's cannot end up disagreeing about how much of the session is
    // left.
    setSession = window.ApexOverlay.sessionStrip(mount, { flush: true });

    // Fastest-lap banner: who holds it and what it is. Sits on its own line
    // under the session strip so it never squeezes the lap counter. A container
    // rather than a single line, because in `fastest=class` it carries one line
    // per class (see updateFastestBanner).
    sessFastest = document.createElement("div");
    sessFastest.className = "standings__fastest";
    sessFastest.hidden = true;
    mount.appendChild(sessFastest);

    var table = document.createElement("table");
    table.className = "standings__table";
    towerTable = table;
    // Explicit column widths via <colgroup> so table-layout:fixed sizes columns
    // deterministically — without this the class-header (a colspan row) makes
    // the browser split the table into equal columns and starve the driver name.
    // The driver column has no width, so it absorbs the remaining space.
    var colgroup = document.createElement("colgroup");
    // pos, ±, driver(rest), gap, last, best, VE, pit — the order the cells are
    // appended in createRow, and it has to stay in step with it (as does the
    // heading row in createHead). The seven fixed columns total 327px, so the
    // driver name gets whatever the panel is wider than that: ~147px at the old
    // 474 default, ~233px at the 560 the in-game layer now starts at (see
    // defaultsFor in ingame.js), of which the class tag, brand badge and DR/SR
    // pair hold ~82px before a letter is drawn. The three time columns are sized
    // for a full "1:58.492" — undersize them and the tenths silently clip off
    // the right.
    //
    // The pit column is 23px of mostly-empty table, and it is reserved on every
    // row on purpose: sizing it to the field's current pit lane would shift
    // every name sideways each time the lane emptied, and the name column is
    // the one being read. Only ~15px of the 23 is chip: the rest is the 8px
    // right gutter that stands it off the panel edge, matching the inset the
    // class subheader and the fastest-lap banner use (see .standings__pit).
    //
    // POS is 32, not 26: the "POS" heading (micro text, 0.1em tracking, 5px
    // padding each side) needs ~29px and was clipped to "PO".
    //
    // Given in em, not px — see BASE_PX at the top of the file for why.
    // Index 5 is the AVG column, 0 until the setting turns it on (update()).
    // Indices 8 and 9 are IR and IR±, 0 until a frame carries iRatings; 7 (VE)
    // goes to 0 on an iRacing or RaceRoom frame; 10 is RaceRoom's REP, 0
    // everywhere else; 11 is LMU's DMG and 12 iRacing's INC, each 0 until its
    // setting is on. See update().
    var widths = [32, 28, 0, GAP_PX[3], 70, 0, 70, VE_PX, 0, 0, 0, 0, 0, 23];
    for (var c = 0; c < widths.length; c++) {
      var col = document.createElement("col");
      if (widths[c] > 0) col.style.width = (widths[c] / BASE_PX).toFixed(3) + "em";
      colgroup.appendChild(col);
    }
    // The GAP column is the one width that is not a constant: it holds a number
    // whose length the operator chooses, and at one decimal "+1.4" is 16px of
    // text in a 62px column. Kept for update() to size, which is where the
    // decimal setting is already read. AVG likewise — its width follows its
    // on/off setting.
    gapCol = colgroup.children[3];
    avgCol = colgroup.children[5];
    veCol = colgroup.children[7];
    irCol = colgroup.children[8];
    irdCol = colgroup.children[9];
    repCol = colgroup.children[10];
    dmgCol = colgroup.children[11];
    incCol = colgroup.children[12];
    // …and the ones the per-element switches collapse (applyElements).
    posCol = colgroup.children[0];
    deltaCol = colgroup.children[1];
    lastCol = colgroup.children[4];
    bestCol = colgroup.children[6];
    pitCol = colgroup.children[13];
    table.appendChild(colgroup);
    table.appendChild(createHead());
    tbody = document.createElement("tbody");
    table.appendChild(tbody);
    mount.appendChild(table);
    mainTable = table;
    // Before the first frame, like data-avg above: a column the operator has
    // switched off must not flash in and back out.
    applyElements();

    initBoard(mount);
    initSponsors(mount);
  }

  /**
   * Column headings, one row, above the first class group.
   *
   * Six of these columns are numbers with no units, and until now the only way
   * to know that the third of them was the car's BEST lap rather than its last
   * was to have been told. That is fine for the operator who configured the
   * panel and useless to everyone watching it.
   *
   * They are deliberately the quietest text in the widget — micro, muted, in the
   * display face — because a heading is read once and then never again, while
   * the rows under it are read all race. The GAP heading is the exception that
   * changes: it says what the column is actually counting, which is an operator
   * setting (see the gap logic in renderRow) and not something a viewer can
   * infer from the numbers. The pit column has no heading — a three-letter word
   * does not fit in the ~15px of chip it allows, and the flag under it carries
   * its own tooltip.
   */
  function createHead() {
    var thead = document.createElement("thead");
    var tr = document.createElement("tr");
    tr.className = "standings__headrow";
    var labels = ["POS", "±", "DRIVER", "GAP", "LAST", "AVG", "BEST", "VE", "IR", "IR±", "REP", "DMG", "INC", ""];
    var classes = ["pos", "delta", "driver", "gap", "last", "avg", "best", "ve", "ir", "irdelta", "rep", "dmg", "inc", "pit"];
    for (var i = 0; i < labels.length; i++) {
      var th = document.createElement("th");
      th.className = "standings__head standings__" + classes[i];
      th.scope = "col";
      th.textContent = labels[i];
      if (classes[i] === "avg") th.title = "Average of the last 5 laps";
      if (classes[i] === "ir") th.title = "iRating";
      if (classes[i] === "irdelta") {
        th.title = "Projected iRating change if the race finished in this order";
      }
      if (classes[i] === "rep") th.title = "RaceRoom reputation";
      if (classes[i] === "dmg") th.title = "Body damage, from the game's dent levels (bodywork only, in steps of about 6%)";
      if (classes[i] === "inc") {
        th.title =
          "Incident points (the team's in a team race). iRacing hides other drivers' points " +
          "while an official session is running, so a blank means not published, not clean";
      }
      tr.appendChild(th);
    }
    headGap = tr.children[3];
    headIr = tr.children[8];
    headIrd = tr.children[9];
    thead.appendChild(tr);
    return thead;
  }

  /* ------------------------------ sponsor strip ---------------------------- */

  /**
   * Rotating sponsor logo strip under the tower, the way a real broadcast
   * timing graphic carries its partners.
   *
   * The list comes from `/sponsors/index.json` (operator configuration served by
   * our own server), NOT from the telemetry frame — branding is static, and
   * putting it on the wire would repeat the same payload 30 times a second.
   * Rotation is a CSS opacity transition driven by one timer, so the widget
   * costs nothing per telemetry frame.
   */
  var sponsorStrip, sponsorImgA, sponsorImgB;
  var sponsorLogos = [];
  var sponsorIdx = 0;
  var sponsorShowingA = true;
  var sponsorTimer = null;

  function initSponsors(root) {
    sponsorStrip = document.createElement("div");
    sponsorStrip.className = "standings__sponsors";
    sponsorStrip.hidden = true;
    // Two stacked images cross-fade between them; swapping the src of a single
    // <img> would flash white while the next file decodes.
    sponsorImgA = document.createElement("img");
    sponsorImgA.className = "standings__sponsor is-on";
    sponsorImgA.alt = "";
    sponsorImgB = document.createElement("img");
    sponsorImgB.className = "standings__sponsor";
    sponsorImgB.alt = "";
    sponsorStrip.appendChild(sponsorImgA);
    sponsorStrip.appendChild(sponsorImgB);
    root.appendChild(sponsorStrip);
    loadSponsors();
  }

  function loadSponsors() {
    fetch("/sponsors/index.json", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (cfg) {
        if (!cfg || !Array.isArray(cfg.logos) || cfg.logos.length === 0) {
          sponsorStrip.hidden = true;
          return;
        }
        sponsorLogos = cfg.logos.map(function (n) {
          return "/sponsors/" + encodeURIComponent(n);
        });
        var everySec = typeof cfg.intervalSec === "number" && cfg.intervalSec >= 3
          ? cfg.intervalSec
          : 12;
        sponsorIdx = 0;
        sponsorImgA.src = sponsorLogos[0];
        sponsorStrip.hidden = false;
        if (sponsorTimer) clearInterval(sponsorTimer);
        // A single logo has nothing to rotate to — show it and stop.
        if (sponsorLogos.length > 1) {
          sponsorTimer = setInterval(rotateSponsor, everySec * 1000);
        }
      })
      .catch(function () {
        // No server route / no sponsors configured: stay hidden. This is the
        // normal case for most users, not an error worth logging.
        sponsorStrip.hidden = true;
      });
  }

  function rotateSponsor() {
    sponsorIdx = (sponsorIdx + 1) % sponsorLogos.length;
    var incoming = sponsorShowingA ? sponsorImgB : sponsorImgA;
    var outgoing = sponsorShowingA ? sponsorImgA : sponsorImgB;
    incoming.src = sponsorLogos[sponsorIdx];
    incoming.classList.add("is-on");
    outgoing.classList.remove("is-on");
    sponsorShowingA = !sponsorShowingA;
  }

  /**
   * slotId → rank of `key` among same-class cars only, 1-based. Cars without
   * a usable value are left out rather than ranked last, so a car that joined
   * after the start has no grid slot instead of a made-up one.
   */
  function rankInClass(field, key, fmt) {
    var byClass = {};
    for (var i = 0; i < field.length; i++) {
      var v = field[i][key];
      if (!fmt.has(v) || v <= 0) continue;
      var k = field[i].carClass || "—";
      (byClass[k] = byClass[k] || []).push({ slot: field[i].slotId, v: v });
    }
    var out = {};
    for (var c in byClass) {
      byClass[c].sort(function (a, b) {
        return a.v - b.v;
      });
      for (var r = 0; r < byClass[c].length; r++) out[byClass[c][r].slot] = r + 1;
    }
    return out;
  }

  function update(frame, ctx) {
    var fmt = ctx.fmt;
    var now = Date.now();

    // RaceRoom ranked qualifying: the Leaderboard Challenge is the player and
    // their own ghost, and the race grid is the GLOBAL board — so that is what
    // the panel shows. Until the board has been fetched, the ordinary tower
    // (player + ghost) with a note under the session strip.
    var r3e = frame && frame.source === "r3e" ? frame.r3e || null : null;
    var inLc = !!(r3e && r3e.gameMode === "leaderboardChallenge");
    var board = inLc && r3e.qualiBoard && Array.isArray(r3e.qualiBoard.rows) ? r3e.qualiBoard : null;
    showBoardMode(!!board, inLc && !board);
    if (board) {
      setSession(frame.session, window.ApexOverlay.playerLapsCompleted(frame));
      if (!sessFastest.hidden) sessFastest.hidden = true;
      renderBoard(board, fmt);
      return;
    }

    // `full` is the field; `list` is what this tower draws. The two differ only
    // when the operator has capped the view — and everything that is a fact
    // about the RACE rather than about the panel (the purple lap, each class's
    // benchmark, how many cars are in a class) is still read from the full
    // field. A trimmed tower must not claim GT3 has three cars in it.
    var full = frame.standings || [];
    var list = selectField(full);
    var seen = new Set();
    // Intervals are only derived when the column is actually showing them — a
    // pass over the field every frame is cheap, but not free, and the default
    // view never reads it.
    var intervals = view && view.gap === "ahead" ? computeIntervals(full, fmt) : null;

    // The ± column is scored within the class, and from the FULL field — a
    // capped tower must not change anyone's score. The grid ranking is derived
    // (LMU publishes no per-class grid); the current ranking prefers the sim's
    // own classPosition in renderRow and this derived one is its fallback.
    var classRanks = {
      grid: rankInClass(full, "gridPosition", fmt),
      now: rankInClass(full, "position", fmt),
    };

    // The GAP heading says which of the two readings the column holds. Written
    // here rather than in init because the mode is a view setting read from the
    // URL, and this is the one place that already knows which way it went.
    var gapHead = intervals ? "INT" : "GAP";
    if (headGap && headGap.textContent !== gapHead) {
      headGap.textContent = gapHead;
      headGap.title = intervals
        ? "Interval to the car directly ahead"
        : "Gap to the class leader";
    }

    // …and how WIDE it is, which follows the same setting the cells read — and
    // whether it is there at all, with the other switchable columns. Here as
    // well as in init because the settings can change while the tower is
    // running (the Hub's card writes them live), and a column that only resized
    // on reload would read as the setting not having worked.
    applyElements();

    // The AVG column exists only while its setting says so: the CSS hides the
    // cells off `data-avg`, and the <col>'s width goes with them so the space
    // returns to the driver names the moment it is off.
    var avgOn = !!(view && view.avg === "on");
    var avgAttr = avgOn ? "on" : "off";
    if (rootEl && rootEl.getAttribute("data-avg") !== avgAttr) {
      rootEl.setAttribute("data-avg", avgAttr);
    }
    if (avgCol) {
      var avgWidth = avgOn ? (70 / BASE_PX).toFixed(3) + "em" : "0px";
      if (avgCol.style.width !== avgWidth) avgCol.style.width = avgWidth;
    }

    // The data-driven columns (see veCol). Decided from the FULL field, like
    // everything else that is a fact about the race rather than the panel.
    var cols = dataColumns(frame, full);
    setColumn("data-vecol", veCol, cols.ve, VE_PX);
    setColumn("data-ir", irCol, cols.ir, IR_PX);
    setColumn("data-irdelta", irdCol, cols.irdelta, IRD_PX);
    setColumn("data-rep", repCol, cols.rep, cols.repd ? REPD_PX : REP_PX);
    setColumn("data-dmg", dmgCol, cols.dmg, DMG_PX);
    setColumn("data-inc", incCol, cols.inc, INC_PX);
    labelRatingHeads(cols.r3e);
    var pill = cols.ir && !cols.r3e ? "on" : "off";
    if (rootEl && rootEl.getAttribute("data-irpill") !== pill) rootEl.setAttribute("data-irpill", pill);
    updateSof(cols.ir && !cols.r3e && frame.source === "iracing" ? sofOf(full) : null);
    fitNameColumn();

    setSession(frame.session, window.ApexOverlay.playerLapsCompleted(frame));

    // Fastest lap of the race and fastest lap per class. Both are always
    // derived: which one the banner and the purple actually mean is the
    // `fastest` setting, and the other still feeds the green benchmark below.
    // Class order here follows the field, so the banner lists classes in the
    // same order the tower groups them.
    var fastestSlot = -1;
    var fastestSec = Infinity;
    var fastestEntry = null;
    /** @type {Object<string, {sec: number, slot: number, entry: object}>} */
    var classFastest = {};
    /** @type {string[]} class keys, in leader order. */
    var classOrder = [];
    for (var f = 0; f < full.length; f++) {
      var ck = full[f].carClass || "—";
      if (!classFastest[ck]) {
        classFastest[ck] = null;
        classOrder.push(ck);
      }
      var b = full[f].bestLapSec;
      if (!fmt.has(b)) continue;
      if (b < fastestSec) {
        fastestSec = b;
        fastestSlot = full[f].slotId;
        fastestEntry = full[f];
      }
      if (!classFastest[ck] || b < classFastest[ck].sec) {
        classFastest[ck] = { sec: b, slot: full[f].slotId, entry: full[f] };
      }
    }
    // Tested against 'overall' rather than for 'class' so that a view arriving
    // without the field at all — an older config, a server that has not been
    // updated — lands on the default rather than silently on the other mode.
    var perClass = !view || view.fastest !== "overall";
    updateFastestBanner(perClass, classOrder, classFastest, fastestEntry, fastestSec, fmt);

    // Group entries by class, preserving position order within a class and
    // ordering the classes by their best (lowest) position.
    var order = [];
    var byClass = {};
    for (var i = 0; i < list.length; i++) {
      var key = list[i].carClass || "—";
      if (!byClass[key]) {
        byClass[key] = [];
        order.push(key);
      }
      byClass[key].push(list[i]);
    }

    // True class sizes, so a capped tower still says how big the class is.
    var classTotal = {};
    for (var t = 0; t < full.length; t++) {
      var tk = full[t].carClass || "—";
      classTotal[tk] = (classTotal[tk] || 0) + 1;
    }

    var seenGroups = new Set();
    var unnamedOnly = order.length === 1 && order[0] === "—";
    domCursor = 0;
    for (var g = 0; g < order.length; g++) {
      var cls = order[g];
      var members = byClass[cls];

      // Class subheader.
      var grp = groups.get(cls);
      if (!grp) {
        grp = createGroup();
        groups.set(cls, grp);
      }
      seenGroups.add(cls);
      // A field with no class names at all (iRacing AI races leave
      // CarClassShortName empty) has nothing to introduce: a "■ —" row would
      // only push the tower down a line. Its rows still sit in the one group.
      if (unnamedOnly) {
        if (grp.tr.parentNode) grp.tr.parentNode.removeChild(grp.tr);
        for (var um = 0; um < members.length; um++) {
          renderRow(members[um], fmt, now, perClass ? (classFastest[cls] ? classFastest[cls].slot : -1) : fastestSlot, -1, ctx, intervals, classRanks, cols);
          seen.add(members[um].slotId);
        }
        continue;
      }
      var col = classColor(cls);
      if (grp.cache.dot !== col) {
        grp.cache.dot = col;
        grp.dot.style.background = col;
        grp.tr.style.setProperty("--class-color", col);
      }
      set(grp, "label", grp.label, "textContent", classLabel(cls));
      var total = classTotal[cls] || members.length;
      var countText =
        members.length < total
          ? members.length + " OF " + total + " CARS"
          : total + (total === 1 ? " CAR" : " CARS");
      set(grp, "count", grp.count, "textContent", countText);
      placeNext(grp.tr);

      // Member rows. Which lap wears the purple is the `fastest` setting: the
      // one fastest lap in the race, or this class's. In per-class mode the
      // green benchmark is dropped rather than moved — it exists to surface the
      // class best when the purple cannot, and there the purple already is it.
      var clsFastestSlot = classFastest[cls] ? classFastest[cls].slot : -1;
      var purpleSlot = perClass ? clsFastestSlot : fastestSlot;
      var greenSlot = perClass ? -1 : clsFastestSlot;
      for (var m = 0; m < members.length; m++) {
        renderRow(members[m], fmt, now, purpleSlot, greenSlot, ctx, intervals, classRanks, cols);
        seen.add(members[m].slotId);
      }
    }

    // Drop rows for cars no longer in the field.
    rows.forEach(function (row, slot) {
      if (!seen.has(slot)) {
        if (row.tr.parentNode) row.tr.parentNode.removeChild(row.tr);
        rows.delete(slot);
        track.delete(slot);
      }
    });
    // Drop subheaders for classes no longer present.
    groups.forEach(function (grp, cls) {
      if (!seenGroups.has(cls)) {
        if (grp.tr.parentNode) grp.tr.parentNode.removeChild(grp.tr);
        groups.delete(cls);
      }
    });
  }

  /**
   * "#7 Mark Slater", or just the name when the car carries no number. Follows
   * the same name setting as the rows below it — the banner naming a driver one
   * way while their own row names them another would read as two different
   * people.
   */
  function holderName(entry) {
    var who = displayName(entry.driverName, view && view.names);
    return entry.carNumber && shown("num") ? "#" + entry.carNumber + " " + who : who;
  }

  /**
   * Fastest-lap banner. Persists once set — a fastest lap is a race fact, not a
   * transient state, so it stays visible after the holder pits or retires (which
   * is exactly when a viewer most wants to be reminded of it).
   *
   * By default it draws one line per class rather than one for the race: the
   * overall fastest lap in a multiclass field is always a Hypercar's, and it
   * tells the GT3 runner nothing about the race they are in. `fastest=overall`
   * collapses it back to the single lap. Lines are keyed by class and reconciled
   * in place, like every other repeated node in this tower, so a lap landing
   * somewhere down the field does not rebuild the banner.
   */
  function updateFastestBanner(perClass, classOrder, classFastest, entry, sec, fmt) {
    /** @type {Array<{key: string, label: string, color: string|null, entry: object, sec: number}>} */
    var lines = [];
    if (perClass) {
      for (var i = 0; i < classOrder.length; i++) {
        var cls = classOrder[i];
        var cf = classFastest[cls];
        if (!cf || !fmt.has(cf.sec)) continue;
        lines.push({
          key: cls,
          // no class name (iRacing AI races): the banner says what it is, not "—"
          label: cls === "—" ? "FASTEST LAP" : classLabel(cls),
          color: classColor(cls),
          entry: cf.entry,
          sec: cf.sec,
        });
      }
    } else if (entry && fmt.has(sec)) {
      lines.push({ key: "__overall", label: "FASTEST LAP", color: null, entry: entry, sec: sec });
    }

    if (!lines.length) {
      if (!sessFastest.hidden) sessFastest.hidden = true;
      return;
    }

    for (var n = 0; n < lines.length; n++) {
      var ln = lines[n];
      var el = fastestLines.get(ln.key);
      if (!el) {
        el = { div: document.createElement("div"), cache: {} };
        el.div.className = "standings__fastest-line";
        fastestLines.set(ln.key, el);
      }
      // A per-class line carries its class colour on the left bar and the label;
      // the overall line keeps the purple the banner has always been, which is
      // also what the purple lap in the tower is.
      if (el.cache.color !== ln.color) {
        el.cache.color = ln.color;
        if (ln.color) el.div.style.setProperty("--fastest-color", ln.color);
        else el.div.style.removeProperty("--fastest-color");
      }
      var txt = ln.label + " · " + holderName(ln.entry) + " · " + fmt.lapTime(ln.sec);
      if (el.cache.txt !== txt) {
        el.cache.txt = txt;
        el.div.textContent = txt;
      }
      // Positional insert keeps the order right when a class's leader changes,
      // without re-inserting (and re-laying-out) lines that have not moved.
      if (sessFastest.childNodes[n] !== el.div) {
        sessFastest.insertBefore(el.div, sessFastest.childNodes[n] || null);
      }
    }

    // Drop lines for classes that are no longer in the field — and, on a switch
    // between the two modes, the lines the other mode left behind.
    var keep = new Set();
    for (var k = 0; k < lines.length; k++) keep.add(lines[k].key);
    fastestLines.forEach(function (el, key) {
      if (keep.has(key)) return;
      if (el.div.parentNode) el.div.parentNode.removeChild(el.div);
      fastestLines.delete(key);
    });

    if (sessFastest.hidden) sessFastest.hidden = false;
  }

  /**
   * Which of the data-driven columns this frame draws.
   *
   *   ve       everywhere but iRacing. Tested on the source rather than on the
   *            data so an LMU field with no energy budget (a GT3-only race,
   *            the demo) keeps the column it has always drawn.
   *   ir       some row carries an iRating, and the operator has not said no.
   *   irdelta  some row carries a projected change — a race session — likewise;
   *            on iRacing also whenever `ir` is on, showing "–" with no change.
   *   lic      some row carries a licence, likewise. Not a column: a chip in
   *            the driver cell, so it needs no width of its own.
   */
  function dataColumns(frame, full) {
    var r3e = !!frame && frame.source === "r3e";
    var anyIr = false;
    var anyIrd = false;
    var anyLic = false;
    var anyFlag = false;
    var anyRep = false;
    var anyRepd = false;
    for (var i = 0; i < full.length; i++) {
      var e = full[i];
      if (r3e) {
        // RaceRoom reuses the same three toggles: `ir` its ranked rating,
        // `irdelta` the projected change, `lic` the reputation (a column
        // here, not a chip — it is a number, not a grade).
        if (typeof e.r3eRating === "number" && e.r3eRating > 0) anyIr = true;
        if (typeof e.r3eRatingDelta === "number" && isFinite(e.r3eRatingDelta)) anyIrd = true;
        if (typeof e.r3eReputation === "number" && isFinite(e.r3eReputation)) anyRep = true;
        if (typeof e.r3eReputationDelta === "number" && isFinite(e.r3eReputationDelta)) anyRepd = true;
        continue;
      }
      if (typeof e.iRating === "number" && e.iRating > 0) anyIr = true;
      if (typeof e.iRatingDelta === "number" && isFinite(e.iRatingDelta)) anyIrd = true;
      if (e.license && e.license.text) anyLic = true;
      if (e.country && e.country.code) anyFlag = true;
    }
    var repOn = anyRep && !(view && view.lic === "off");
    return {
      r3e: r3e,
      // Virtual energy is LMU's alone: no iRacing or RaceRoom car has a budget.
      // And the operator can switch it off on LMU too.
      ve: (!frame || (frame.source !== "iracing" && frame.source !== "r3e")) && shown("ve"),
      ir: anyIr && !(view && view.ir === "off"),
      // iRacing keeps IR± whenever there are ratings, so practice and
      // qualifying draw the whole pill with "–" (unchanged) in it: the column
      // no longer appears at the green flag and squeezes the names.
      irdelta: (r3e ? anyIrd : anyIrd || anyIr) && !(view && view.irdelta === "off"),
      lic: anyLic && !(view && view.lic === "off"),
      // Off unless the operator asked for it.
      flag: anyFlag && !!view && view.flag === "on",
      rep: repOn,
      repd: repOn && anyRepd,
      // Body damage is read off LMU's shared memory alone, and is off unless
      // the operator turned it on.
      dmg: !!(view && view.damage === "on") && (!frame || (frame.source !== "iracing" && frame.source !== "r3e")),
      // Incident points are iRacing's alone, off unless the operator turned
      // them on. Tested on the source, not the data: in an official race only
      // our own row has a count, and the column should not come and go with it.
      inc: !!(view && view.incidents === "on") && !!frame && frame.source === "iracing",
      incLimit: incidentLimitOf(frame),
    };
  }

  /**
   * The session's incident limit (`WeekendOptions.IncidentLimit`), or 0 for
   * none / unknown. Carried on the frame only while we drive our own car
   * (`frame.iracing`, else `frame.player.trackLimits`); spectating someone
   * else, the INC figures simply lose their colour.
   */
  function incidentLimitOf(frame) {
    if (!frame) return 0;
    var a = frame.iracing && frame.iracing.incidentLimit;
    if (typeof a === "number" && a > 0) return a;
    var tl = frame.player && frame.player.trackLimits;
    var b = tl && tl.pointsLimitEnforced && tl.pointsLimit;
    return typeof b === "number" && b > 0 ? b : 0;
  }

  /** IR / IR± on iRacing (and as the default), RTG / R± on RaceRoom. */
  function labelRatingHeads(r3e) {
    if (!headIr || !headIrd) return;
    var ir = r3e ? "RTG" : "IR";
    if (headIr.textContent === ir) return;
    headIr.textContent = ir;
    headIr.title = r3e ? "RaceRoom ranked rating" : "iRating";
    headIrd.textContent = r3e ? "R±" : "IR±";
    headIrd.title = r3e
      ? "Projected rating change if the race finished in this order"
      : "Projected iRating change if the race finished in this order";
  }

  /**
   * Open or collapse one column: the root attribute and its width. `offPx` is
   * what the column keeps while off — 0 for every column but the pit flag's,
   * which keeps its 8px right gutter (see applyElements).
   */
  function setColumn(attr, col, on, px, offPx) {
    var v = on ? "on" : "off";
    if (rootEl && rootEl.getAttribute(attr) !== v) rootEl.setAttribute(attr, v);
    if (!col) return;
    var w = on
      ? (px / BASE_PX).toFixed(3) + "em"
      : offPx
        ? (offPx / BASE_PX).toFixed(3) + "em"
        : "0px";
    if (col.style.width !== w) col.style.width = w;
  }

  /**
   * The narrowest the driver column may get, in px at the 12px base text (it
   * scales with the text like every column). Enough for the class square,
   * "#7", the brand badge and the DR/SR pair (~82px together) and about ten
   * letters of name after them.
   */
  var NAME_MIN_PX = 160;

  /**
   * Never let the fixed columns squeeze the driver name out.
   *
   * The table is `table-layout: fixed` and the name column is the one with no
   * width, so it gets whatever the panel has left over. Every other column is
   * sized in em, so it grows with the Text size, and iRacing adds AVG, IR and
   * IR± on top. At a big text size on iRacing the fixed columns alone were
   * wider than the panel: the name got 0-65px and every row showed only the
   * class square, the badges and an ellipsis (2026-12-10, 1.3.23-beta.2).
   *
   * So the panel's floor follows the columns that are actually open: their
   * widths plus {@link NAME_MIN_PX} for the name, at the current text size. A
   * wider panel still gives every spare pixel to the name; a narrower one
   * grows to the floor rather than starving it. On an OBS source narrower than
   * that the panel is cut at the right edge, as it always was below the old
   * fixed 474px floor (single.css), and the Overlays page says how wide to
   * make the source.
   */
  function fitNameColumn() {
    if (!towerTable || !rootEl || typeof towerTable.querySelectorAll !== "function") return;
    if (typeof window.getComputedStyle !== "function") return;
    var cols = towerTable.querySelectorAll("col");
    var basePx = NAME_MIN_PX;
    var key = "";
    for (var i = 0; i < cols.length; i++) {
      if (i === 2) continue; // the driver column itself
      var w = cols[i].style.width || "";
      key += w + ",";
      var n = parseFloat(w);
      if (!(n > 0)) continue;
      basePx += /em$/.test(w) ? n * BASE_PX : n;
    }
    var fontPx = parseFloat(window.getComputedStyle(towerTable).fontSize) || BASE_PX;
    key += fontPx;
    if (key === fittedKey) return;
    fittedKey = key;
    // The panel's own border and the body's side padding sit around the table.
    var body = towerTable.parentNode;
    var bodyCs = body && body !== rootEl ? window.getComputedStyle(body) : null;
    var chrome = 2 + (bodyCs ? (parseFloat(bodyCs.paddingLeft) || 0) + (parseFloat(bodyCs.paddingRight) || 0) : 0);
    var minPx = Math.ceil((basePx * fontPx) / BASE_PX + chrome);
    rootEl.style.minWidth = minPx + "px";
    rootEl.setAttribute("data-min-w", String(minPx));
    reportMinWidth(minPx);
  }

  /**
   * Tell the control panel how wide an OBS source this tower now needs, when
   * this page is its live preview (an iframe on the widget's Overlays page).
   * The panel grows the preview to fit and puts the number in its "Set the
   * source to" line, instead of the fixed catalogue width that was right only
   * at the standard text size with LMU's columns.
   *
   * Above 120% text the OBS page scales the whole mount (single.css), so the
   * floor is multiplied by that zoom; 12px is `.single-page`'s padding.
   */
  function reportMinWidth(minPx) {
    if (window.parent === window || typeof window.parent.postMessage !== "function") return;
    var laid = rootEl.offsetWidth || 0;
    var drawn = rootEl.getBoundingClientRect ? rootEl.getBoundingClientRect().width : laid;
    var zoom = laid > 0 && drawn > 0 ? drawn / laid : 1;
    try {
      window.parent.postMessage(
        { type: "apex:widget-min-width", id: "standings", w: Math.ceil(minPx * zoom + 12) },
        "*"
      );
    } catch (e) {
      /* the preview is a nicety */
    }
  }

  /** What the pit column keeps while switched off: its right gutter alone. */
  var PIT_GUTTER_PX = 8;

  /**
   * The operator's per-element switches, as columns (see ELEMENT_KEYS). The
   * in-cell marks — number, class square, badges — are not here: renderRow
   * simply does not draw them while off.
   *
   * The pit column keeps its 8px right gutter when off rather than going to 0:
   * that gutter is what stands the last number in the row off the panel edge,
   * in line with the class subheader's car count and the fastest-lap banner,
   * and without it a tower of names and VE ran its percentages into the edge.
   */
  function applyElements() {
    setColumn("data-place", posCol, shown("place"), POS_PX);
    setColumn("data-gained", deltaCol, shown("gained"), DELTA_PX);
    setColumn("data-gapcol", gapCol, shown("gapcol"), GAP_PX[clampDecimals(view && view.decimals)]);
    setColumn("data-last", lastCol, shown("last"), LAP_PX);
    setColumn("data-best", bestCol, shown("best"), LAP_PX);
    setColumn("data-pit", pitCol, shown("pit"), PIT_PX, PIT_GUTTER_PX);
    // Whether any column still stands before the driver cell. With POS and ±
    // both off the driver cell is the row's first, and the CSS gives it the
    // left inset the class subheader above it has (`data-lead="off"`), so the
    // name does not start under the player row's cyan edge bar.
    var lead = shown("place") || shown("gained") ? "on" : "off";
    if (rootEl && rootEl.getAttribute("data-lead") !== lead) rootEl.setAttribute("data-lead", lead);
  }

  /**
   * A projected iRating change as the chip writes it: "+23", "−41" (a real
   * minus, the width of the plus) or "0", and the state its colour follows.
   */
  function irDeltaText(d) {
    var n = Math.round(d);
    if (n > 0) return { text: "\u25B2" + n, state: "gain" };
    if (n < 0) return { text: "\u25BC" + -n, state: "loss" };
    return { text: "\u2013", state: "flat" };
  }

  /**
   * The value half's colour for an iRating: the owner's iRating colour scale
   * (2026-12-28 reference image), fifteen 200-wide bands from orange under
   * 1000 through amber, lime, cyan and the blues to violet, purple, the pinks
   * and red, dark red from 3600 up. Each entry is the band's floor.
   *
   * The band is chosen from the rating as the chip WRITES it (rounded to the
   * 100, irShort), so a figure is always one colour (owner, 2026-12-22): every
   * "1.2k" is lime, never lime for 1240 and amber for 1160. On the figures the
   * bands read 1.0k–1.1k amber, 1.2k–1.3k lime, 1.4k–1.5k cyan, and so on.
   *
   * Ink: near-black on the five light chips (orange to light blue — 7:1 and
   * better), white from 1800 up. Set per band rather than by a luminance
   * cut-off, which flipped the pinks back to black between two whites; every
   * white band clears 3.6:1, enough for the chip's bold figure.
   */
  var IR_DARK_INK = "#141821";
  var IR_TONES = [
    [0, "#ff7f00", IR_DARK_INK],
    [1000, "#ffc800", IR_DARK_INK],
    [1200, "#b8f000", IR_DARK_INK],
    [1400, "#00e5f5", IR_DARK_INK],
    [1600, "#18b4f5", IR_DARK_INK],
    [1800, "#1a6ff0", "#ffffff"],
    [2000, "#2a4cf0", "#ffffff"],
    [2200, "#5a3cf0", "#ffffff"],
    [2400, "#8a3cf0", "#ffffff"],
    [2600, "#b03cf0", "#ffffff"],
    [2800, "#e03cd8", "#ffffff"],
    [3000, "#f0309a", "#ffffff"],
    [3200, "#f0204a", "#ffffff"],
    [3400, "#e81820", "#ffffff"],
    [3600, "#c0101a", "#ffffff"],
  ];
  function irTone(ir) {
    // Under 1000 the chip writes the whole figure ("960"), so that is banded.
    var v = ir >= 1000 ? Math.round(ir / 100) * 100 : ir;
    var band = IR_TONES[0];
    for (var i = 0; i < IR_TONES.length; i++) {
      if (v >= IR_TONES[i][0]) band = IR_TONES[i];
    }
    return { bg: band[1], ink: band[2] };
  }

  /** Show or hide the header's SOF; `sof` null hides it. */
  function updateSof(sof) {
    if (!sofEl) return;
    var text = sof === null ? "" : "SOF " + sof;
    if (sofEl.textContent !== text) sofEl.textContent = text;
    if (sofEl.hidden !== !text) sofEl.hidden = !text;
  }

  /** An iRating as the pill writes it: "3.4k" from 1000 up, else whole. */
  function irShort(ir) {
    if (ir >= 1000) return (Math.round(ir / 100) / 10).toFixed(1) + "k";
    return String(Math.round(ir));
  }

  /**
   * Strength of field the way iRacing works it out:
   * 1600/ln2 · ln(N / Σ e^(−iR·ln2/1600)) over every rated driver. Null under
   * two rated drivers (a test session alone is not a field).
   */
  function sofOf(full) {
    var n = 0;
    var sum = 0;
    for (var i = 0; i < full.length; i++) {
      var r = full[i].iRating;
      if (typeof r !== "number" || !(r > 0)) continue;
      n++;
      sum += Math.exp((-r * Math.LN2) / 1600);
    }
    if (n < 2 || !(sum > 0)) return null;
    return Math.round((1600 / Math.LN2) * Math.log(n / sum));
  }

  /**
   * The licence chip's two halves (owner's mock 2026-12-20): the safety
   * rating on the class colour's dark shade, then the class letter on its
   * bright one — "2.42 | A". Pro ("PWC 4.99") reads P. Anything that doesn't
   * parse is written as it came.
   */
  function paintLicence(chip, text) {
    chip.textContent = "";
    if (!text) return;
    var m = /^\s*(PWC|[RDCBAP])\s*([0-9]+(?:\.[0-9]+)?)?/i.exec(text);
    if (!m) {
      chip.textContent = text;
      return;
    }
    var letter = m[1].toUpperCase() === "PWC" ? "P" : m[1].toUpperCase();
    var sr = document.createElement("span");
    sr.className = "lic__sr";
    sr.textContent = m[2] || "";
    var cls = document.createElement("span");
    cls.className = "lic__cls";
    cls.textContent = letter;
    chip.appendChild(sr);
    chip.appendChild(cls);
  }

  /**
   * The iRating, the projected change and the licence chip for one row. Only
   * touched while the column (or chip) is open, and cached like every other
   * cell, so an LMU frame costs a few boolean tests per row and nothing else.
   */
  function renderIRacing(row, e, cols) {
    // The same cells carry RaceRoom's ranked rating and its projection.
    var r3e = !!cols.r3e;
    if (cols.ir) {
      var rv = r3e ? e.r3eRating : e.iRating;
      var hasR = typeof rv === "number" && rv > 0;
      // iRacing: "3.4k", the full figure on the tooltip. RaceRoom: as before.
      var ir = hasR ? (r3e ? String(Math.round(rv)) : irShort(rv)) : "—";
      set(row, "ir", row.irVal, "textContent", ir);
      set(row, "irTitle", row.irTd, "title", hasR && !r3e ? "iRating " + Math.round(rv) : "");
      // iRacing: the value half takes its colour from the rating, so the
      // field reads strong-to-weak at a glance. One colour per 100 (irTone),
      // so a rating that drifts by a point does not repaint.
      var tone = hasR && !r3e ? irTone(rv) : null;
      var toneKey = tone ? tone.bg + tone.ink : "";
      if (row.cache.irTone !== toneKey) {
        row.cache.irTone = toneKey;
        if (tone) {
          row.irVal.style.setProperty("--ir-tone", tone.bg);
          row.irVal.style.setProperty("--ir-ink", tone.ink);
          row.irVal.setAttribute("data-tone", "on");
        } else {
          row.irVal.style.removeProperty("--ir-tone");
          row.irVal.style.removeProperty("--ir-ink");
          row.irVal.removeAttribute("data-tone");
        }
      }
    }
    if (cols.irdelta) {
      var dv = r3e ? e.r3eRatingDelta : e.iRatingDelta;
      var has = typeof dv === "number" && isFinite(dv);
      // iRacing always draws the whole pill: with no projection (practice,
      // qualifying, a race not yet scored) the change half says "–",
      // unchanged, rather than leaving a lone white box. RaceRoom keeps its
      // quiet text and closes the value half on its own.
      var d = has ? (r3e ? r3eDeltaText(dv) : irDeltaText(dv))
        : r3e ? { text: "", state: "none" } : { text: "\u2013", state: "flat" };
      set(row, "ird", row.irdChip, "textContent", d.text);
      var solo = has || !r3e ? "0" : "1";
      if (row.cache.irSolo !== solo) {
        row.cache.irSolo = solo;
        row.irTd.setAttribute("data-solo", solo);
      }
      if (row.cache.irdState !== d.state) {
        row.cache.irdState = d.state;
        row.irdChip.setAttribute("data-state", d.state);
      }
      set(row, "irdTitle", row.irdTd, "title",
        has
          ? (r3e ? "Rating " : "iRating ") + (d.state === "flat" && !r3e ? "unchanged" : d.text) + " if the race finished now"
          : r3e ? "" : "No iRating change in this session");
    }
    if (cols.rep) renderRep(row, e, cols);
    var lic = cols.lic && e.license && e.license.text ? e.license : null;
    var licText = lic ? String(lic.text) : "";
    if (row.cache.lic !== licText) {
      row.cache.lic = licText;
      paintLicence(row.licChip, licText);
      row.licChip.hidden = !licText;
      row.licChip.title = licText ? "Licence " + licText : "";
    }
    // Only the licence CLASS letter goes to CSS (data-lic); overlay.css paints
    // the two halves in that class's colours.
    var licCls = licText ? licClassOf(licText) : "";
    if (row.cache.licCls !== licCls) {
      row.cache.licCls = licCls;
      if (licCls) row.licChip.setAttribute("data-lic", licCls);
      else row.licChip.removeAttribute("data-lic");
    }
    paintFlag(row, cols.flag, e);
  }

  /**
   * The nationality flag: the country's flag (overlay/img/flags/, lipis/
   * flag-icons, MIT) drawn as the chip's background, the country's name on
   * the tooltip. While it is on, a row with no country keeps an invisible
   * one (`data-empty`) so its name starts at the same x as every other.
   */
  function paintFlag(row, on, e) {
    var c = e.country;
    // Only a well-formed file stem goes into the url(): "gb", "gb-eng".
    var flag = on && c && typeof c.flag === "string" && /^[a-z]{2}(-[a-z]{3})?$/.test(c.flag) ? c.flag : "";
    var state = !on ? "" : flag || "-";
    if (row.cache.flag === state) return;
    row.cache.flag = state;
    var el = row.flagChip;
    el.hidden = !on;
    if (flag) {
      el.style.setProperty("background-image", 'url("img/flags/' + flag + '.svg")');
      el.setAttribute("data-flag", flag);
      el.removeAttribute("data-empty");
      el.title = String(c.name || c.code || flag);
      el.setAttribute("aria-label", el.title);
    } else {
      el.style.removeProperty("background-image");
      el.removeAttribute("data-flag");
      if (on) el.setAttribute("data-empty", "1");
      else el.removeAttribute("data-empty");
      el.title = "";
      el.removeAttribute("aria-label");
    }
  }

  /** "B 1.41" → "b"; "PWC 4.99"/"P 4.99" (Pro) → "p"; anything else → "". */
  function licClassOf(text) {
    var c = String(text).trim().charAt(0).toLowerCase();
    return "rdcbap".indexOf(c) >= 0 && c ? c : "";
  }

  /* ---------------------------- Body damage ------------------------------ */

  /**
   * The DMG cell. A clean car is BLANK, not "0%" — thirty zeros would be
   * wallpaper and the eye should land on the cars that are hurt. No reading at
   * all is a dash. The percentage moves in 1/16 steps (the sim's dent levels,
   * see telemetry/fieldDamage.ts), so it is written as a whole number: a
   * decimal would claim a precision the source does not have. Amber for a
   * minor grade, red for major and up — the scale the Damage widget, the
   * engineer and the race log share.
   */
  function renderDamage(row, e) {
    var has = typeof e.bodyDamage === "number" && isFinite(e.bodyDamage) && e.bodyDamage >= 0;
    var pct = has ? Math.round(e.bodyDamage * 100) : 0;
    var detached = has && e.partDetached === true;
    var text = !has ? "—" : pct > 0 ? pct + "%" : "";
    set(row, "dmg", row.dmgText, "textContent", text);
    var g = e.bodyDamageGrade;
    var band = !has ? "none" : g === "major" || g === "critical" ? "heavy" : pct > 0 ? "light" : "clean";
    if (row.cache.dmgBand !== band) {
      row.cache.dmgBand = band;
      row.dmgTd.setAttribute("data-dmg", band);
    }
    if (row.cache.dmgPart !== detached) {
      row.cache.dmgPart = detached;
      row.dmgPart.hidden = !detached;
    }
    set(row, "dmgTitle", row.dmgTd, "title",
      !has
        ? "No damage reading for this car"
        : (pct > 0 ? "Body damage " + pct + "%" : "No body damage") +
          (detached ? ", and a part has come off" : "") +
          " (the game's dent levels: bodywork only, in steps of about 6%)");
  }

  /* --------------------------- Incident points --------------------------- */

  /**
   * The INC cell, written "4x" the way iRacing writes incidents.
   *
   * No `incidents` on the entry means iRacing did not publish this car's count
   * to us — while an official session is live that is every car but our own
   * (the session YAML sends -1 until the result is official). That is drawn BLANK, never as a zero: a column of 0x would
   * claim a clean field the data knows nothing about. A real 0 (ours, or a
   * session that does publish the field) is a dim "0x". Amber within
   * {@link INC_WARN_PTS} of the session's limit, red at or over it; no limit
   * (unknown, or an unlimited session), no colour.
   */
  function renderIncidents(row, e, limit) {
    var has = typeof e.incidents === "number" && isFinite(e.incidents) && e.incidents >= 0;
    var n = has ? Math.round(e.incidents) : 0;
    set(row, "inc", row.incText, "textContent", has ? n + "x" : "");
    var band = !has
      ? "hidden"
      : n === 0
        ? "zero"
        : limit > 0 && n >= limit
          ? "over"
          : limit > 0 && n >= limit - INC_WARN_PTS
            ? "near"
            : "some";
    if (row.cache.incBand !== band) {
      row.cache.incBand = band;
      row.incTd.setAttribute("data-inc", band);
    }
    set(row, "incTitle", row.incTd, "title",
      !has
        ? "iRacing does not publish this driver's incident points in this session"
        : n + "x incident points" + (limit > 0 ? " of a " + limit + "x limit" : ""));
  }

  /* ------------------------------ RaceRoom ------------------------------- */

  /**
   * A projected RaceRoom rating change: one decimal ("+2.3", "−11.0" with a
   * real minus, "0.0"), and the state its colour follows — the IR± chip's
   * states, so the tower reads the same on both sims.
   */
  function r3eDeltaText(d) {
    var n = Math.round(d * 10) / 10;
    if (n > 0) return { text: "+" + n.toFixed(1), state: "gain" };
    if (n < 0) return { text: "−" + (-n).toFixed(1), state: "loss" };
    return { text: "0.0", state: "flat" };
  }

  /** Reputation band: ≥85 good, 70–85 neutral, below 70 a warning. */
  function repBand(rep) {
    return rep >= 85 ? "good" : rep >= 70 ? "ok" : "warn";
  }

  /**
   * A projected reputation change. Reputation moves in fractions of a point,
   * so under one point it keeps two decimals ("+0.42") — at one decimal most
   * clean races would read "+0.0".
   */
  function repDeltaText(d) {
    var a = Math.abs(d);
    var t = a < 1 ? a.toFixed(2) : a.toFixed(1);
    if (Number(t) === 0) return { text: "0.00", state: "flat" };
    return d > 0 ? { text: "+" + t, state: "gain" } : { text: "−" + t, state: "loss" };
  }

  /** REP and, on our row, its projected change. */
  function renderRep(row, e, cols) {
    var has = typeof e.r3eReputation === "number" && isFinite(e.r3eReputation);
    set(row, "rep", row.repText, "textContent", has ? String(Math.round(e.r3eReputation)) : "—");
    var band = has ? repBand(e.r3eReputation) : "none";
    if (row.cache.repBand !== band) {
      row.cache.repBand = band;
      row.repTd.setAttribute("data-rep", band);
    }
    var hasD = cols.repd && typeof e.r3eReputationDelta === "number" && isFinite(e.r3eReputationDelta);
    var d = hasD ? repDeltaText(e.r3eReputationDelta) : { text: "", state: "none" };
    if (row.cache.repd !== d.text) {
      row.cache.repd = d.text;
      row.repDelta.textContent = d.text;
      row.repDelta.hidden = !d.text;
      row.repDelta.setAttribute("data-state", d.state);
    }
    set(row, "repTitle", row.repTd, "title",
      has
        ? "Reputation " + e.r3eReputation.toFixed(1) + (hasD ? " (" + d.text + " if the race finished now)" : "")
        : "");
  }

  /* -------------------- RaceRoom ranked qualifying board ------------------ */

  /**
   * The board lives in a table of its own (same classes, same type, same row
   * height as the tower) so the tower's keyed rows, class groups and colgroup
   * are untouched while it shows. Columns: POS · DIV · DRIVER · LAP · GAP ·
   * a split marker in the pit column's slot.
   */
  function initBoard(root) {
    boardNote = document.createElement("div");
    boardNote.className = "standings__board-note";
    boardNote.textContent = "Loading ranked board…";
    boardNote.hidden = true;
    // Under the session strip, above the tower.
    root.insertBefore(boardNote, mainTable);

    boardTable = document.createElement("table");
    boardTable.className = "standings__table standings__board";
    boardTable.hidden = true;
    var colgroup = document.createElement("colgroup");
    var widths = [32, 28, 0, 70, GAP_PX[3], 23];
    for (var c = 0; c < widths.length; c++) {
      var col = document.createElement("col");
      if (widths[c] > 0) col.style.width = (widths[c] / BASE_PX).toFixed(3) + "em";
      colgroup.appendChild(col);
    }
    boardTable.appendChild(colgroup);
    var thead = document.createElement("thead");
    var hr = document.createElement("tr");
    hr.className = "standings__headrow";
    var labels = ["POS", "DIV", "DRIVER", "LAP", "GAP", ""];
    var classes = ["pos", "delta", "driver", "best", "gap", "pit"];
    for (var i = 0; i < labels.length; i++) {
      var th = document.createElement("th");
      th.className = "standings__head standings__" + classes[i];
      th.scope = "col";
      th.textContent = labels[i];
      if (classes[i] === "delta") th.title = "Time-attack division";
      if (classes[i] === "gap") th.title = "Gap to P1 on the board";
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    boardTable.appendChild(thead);
    boardBody = document.createElement("tbody");
    boardTable.appendChild(boardBody);
    root.insertBefore(boardTable, mainTable.nextSibling || null);
  }

  /** Swap the tower for the board (and show the loading note) as needed. */
  function showBoardMode(on, loading) {
    if (boardTable && boardTable.hidden === on) boardTable.hidden = !on;
    if (mainTable && mainTable.hidden !== on) mainTable.hidden = on;
    if (boardNote && boardNote.hidden === loading) boardNote.hidden = !loading;
    if (!on) boardSig = "";
  }

  /**
   * The board's rows in draw order: the fetched rows (top ten + the player's
   * neighbourhood) plus a "this session" row at the rank the player's best lap
   * of THIS session would take — shown only when it beats their board time
   * (a board entry appears ~15 min after the lap, so until then this row is
   * the only place the improvement shows). `gap: true` items mark a jump in
   * rank between two blocks.
   */
  function boardItems(board) {
    var rows = board.rows.slice().sort(function (a, b) { return a.rank - b.rank; });
    var own = null;
    for (var i = 0; i < rows.length; i++) if (rows[i].isOwn) own = rows[i];
    var items = [];
    var sb = board.sessionBestMs;
    var pr = board.projectedRank;
    var pseudo = typeof sb === "number" && sb > 0 && typeof pr === "number" && pr > 0 &&
      (!own || sb < own.lapMs)
      ? { session: true, rank: pr, lapMs: sb, name: "This session" }
      : null;
    var placed = false;
    for (var r = 0; r < rows.length; r++) {
      if (pseudo && !placed && rows[r].rank >= pseudo.rank) {
        items.push(pseudo);
        placed = true;
      }
      items.push(rows[r]);
    }
    if (pseudo && !placed) items.push(pseudo);
    // Gap markers wherever the ranks jump. The session row takes the rank of
    // the row it would displace, so it and that row are contiguous.
    var out = [];
    var prevEff = 0;
    for (var k = 0; k < items.length; k++) {
      var it = items[k];
      if (k > 0 && it.rank > prevEff + 1) out.push({ gap: true });
      out.push(it);
      prevEff = it.session ? it.rank - 1 : it.rank;
    }
    return out;
  }

  function cell(cls, text) {
    var td = document.createElement("td");
    td.className = "standings__cell standings__" + cls;
    if (text !== undefined) td.textContent = text;
    return td;
  }

  /**
   * Draw the board. Rebuilt only when what it shows changed (the board is
   * fetched once a minute, the session best changes a few times a session),
   * so the 120 ms widget tick costs one string compare.
   */
  function renderBoard(board, fmt) {
    var items = boardItems(board);
    var dp = clampDecimals(view && view.decimals);
    var names = view && view.names;
    var sig = [board.total, dp, names].concat(items.map(function (it) {
      return it.gap ? "~" : (it.session ? "s" : "") + it.rank + ":" + it.lapMs + ":" + (it.isOwn ? 1 : 0) +
        (it.inSplit ? 1 : 0) + ":" + (it.division || "") + ":" + it.name;
    })).join("|");
    if (sig === boardSig) return;
    boardSig = sig;

    var p1 = null;
    for (var i = 0; i < board.rows.length; i++) if (board.rows[i].rank === 1) p1 = board.rows[i];

    while (boardBody.children.length) boardBody.removeChild(boardBody.children[0]);

    // Header: the class-group subheader's look — "RANKED QUALI · 847 DRIVERS".
    var grp = createGroup();
    grp.td = grp.tr.children[0];
    grp.td.colSpan = 6;
    grp.tr.className = "standings__grouprow standings__board-head";
    grp.label.textContent = "RANKED QUALI";
    var total = typeof board.total === "number" && board.total > 0 ? board.total : 0;
    grp.count.textContent = total ? total + (total === 1 ? " DRIVER" : " DRIVERS") : "";
    boardBody.appendChild(grp.tr);

    for (var k = 0; k < items.length; k++) {
      var it = items[k];
      var tr = document.createElement("tr");
      if (it.gap) {
        tr.className = "standings__row standings__board-gap";
        var gtd = cell("board-gapcell", "⋯");
        gtd.colSpan = 6;
        tr.appendChild(gtd);
        boardBody.appendChild(tr);
        continue;
      }
      var cls = "standings__row";
      if (it.isOwn) cls += " standings__row--player";
      if (it.session) cls += " standings__row--session";
      if (it.inSplit) cls += " standings__row--split";
      tr.className = cls;
      tr.appendChild(cell("pos", String(it.rank)));

      var divTd = cell("delta");
      if (it.division) {
        var chip = document.createElement("span");
        chip.className = "standings__div";
        chip.setAttribute("data-div", String(it.division).toLowerCase());
        chip.textContent = it.division;
        chip.title = "Division " + it.division;
        divTd.appendChild(chip);
      }
      tr.appendChild(divTd);

      var drv = cell("driver");
      var nm = document.createElement("span");
      nm.textContent = it.session ? it.name : displayName(it.name, names);
      drv.appendChild(nm);
      drv.title = it.session
        ? "Your best lap this session — where it would rank"
        : displayName(it.name) + (it.car ? " · " + it.car : "") + (it.country ? " · " + it.country : "");
      tr.appendChild(drv);

      tr.appendChild(cell("best", fmt.lapTime(it.lapMs / 1000)));

      var gapText = "—";
      if (p1 && !(it.rank === 1 && !it.session)) {
        var diff = (it.lapMs - p1.lapMs) / 1000;
        // Only the session row can be faster than P1: it would take the top spot.
        gapText = diff < 0 ? "−" + (-diff).toFixed(dp) : gapSec(diff, dp, fmt);
      }
      tr.appendChild(cell("gap", gapText));

      var pit = cell("pit");
      var flag = document.createElement("span");
      flag.className = "standings__splitflag" + (it.inSplit ? "" : " is-off");
      flag.textContent = "S";
      flag.title = "In your ranked split";
      pit.appendChild(flag);
      tr.appendChild(pit);

      boardBody.appendChild(tr);
    }
  }

  /**
   * `purpleSlot` is whichever car's BEST wears the purple in this group — the
   * race's fastest lap, or the class's, per the `fastest` setting. `greenSlot`
   * is the class benchmark, and is -1 when the purple already marks it.
   */
  function renderRow(e, fmt, now, purpleSlot, greenSlot, ctx, intervals, classRanks, cols) {
    var row = rows.get(e.slotId);
    if (!row) {
      row = createRow();
      rows.set(e.slotId, row);
    }

    // --- personal-best flash bookkeeping -------------------------------------
    var t = track.get(e.slotId);
    if (!t) {
      t = { laps: e.lapsCompleted, best: e.bestLapSec, flashUntil: 0 };
      track.set(e.slotId, t);
    } else if (e.lapsCompleted > t.laps) {
      // Completed a new lap: flash green if it set/matched a personal best.
      if (fmt.has(e.lastLapSec) && (!fmt.has(t.best) || e.lastLapSec <= t.best + 1e-6)) {
        t.flashUntil = now + PB_FLASH_MS;
        // The green hold and the bloom do different jobs and both are kept: the
        // bloom catches the eye at the instant the lap lands, the five-second
        // green says WHAT it was long enough to actually be read. Collapsing the
        // hold into the bloom's half-second would lose the second of those.
        if (ctx.critPulse) ctx.critPulse(row.lastTd);
      }
      t.laps = e.lapsCompleted;
    }
    if (fmt.has(e.bestLapSec)) t.best = e.bestLapSec;

    var isFastest = e.slotId === purpleSlot && fmt.has(e.bestLapSec);
    var flashing = now < t.flashUntil;

    // Player highlight (+ carries the fastest-lap purple accent on the row).
    var isPlayer = !!e.isPlayer;
    var cls = "standings__row";
    if (isPlayer) cls += " standings__row--player";
    if (isFastest) cls += " standings__row--fastest";
    set(row, "cls", row.tr, "className", cls);

    // Rows are grouped under a class subheader, so the number that belongs in
    // the position column is the position IN CLASS — that is what the driver is
    // actually racing for in a multiclass field. The overall position is kept on
    // the title attribute rather than dropped.
    var hasClassPos = fmt.has(e.classPosition) && e.classPosition > 0;
    set(row, "pos", row.posTd, "textContent",
      fmt.intVal(hasClassPos ? e.classPosition : e.position));
    set(row, "posTitle", row.posTd, "title",
      hasClassPos ? "P" + e.position + " overall" : "");

    // Positions gained/lost vs. the grid, scored IN CLASS: this used to be
    // `gridPosition - position`, both whole-field numbers, so a Hypercar
    // lapping through GT3 traffic showed ▲ for cars it was never racing. The
    // grid slot is the derived class ranking; the current slot is the sim's
    // own classPosition when it sends one, the derived ranking otherwise.
    var dTxt = "";
    var dState = "flat";
    var gridRank = classRanks ? classRanks.grid[e.slotId] : undefined;
    var nowRank = hasClassPos
      ? e.classPosition
      : classRanks && classRanks.now[e.slotId];
    if (gridRank !== undefined && nowRank !== undefined && nowRank > 0) {
      var d = gridRank - nowRank;
      if (d > 0) {
        dTxt = "▲" + d;
        dState = "gain";
      } else if (d < 0) {
        dTxt = "▼" + -d;
        dState = "loss";
      } else {
        dTxt = "•";
        dState = "flat";
      }
    }
    set(row, "delta", row.deltaTd, "textContent", dTxt);
    if (row.cache.dState !== dState) {
      row.cache.dState = dState;
      row.deltaTd.setAttribute("data-state", dState);
    }

    // No class square in the driver cell (removed 2026-12-29, owner): the
    // subheader above each group already names and colours the class.

    // Manufacturer badge. `hidden` is cleared on every src change — a previous
    // name's load error may have hidden the element, and the error handler only
    // fires for the file it belongs to. Switched off, it is drawn as a car
    // with no manufacturer: the same hidden image, the same cache.
    var manu = shown("brand") ? e.manufacturer || "" : "";
    if (row.cache.manu !== manu) {
      row.cache.manu = manu;
      if (manu) {
        row.badge.src = "/carbadges/" + encodeURIComponent(manu) + ".svg";
        row.badge.hidden = false;
      } else {
        row.badge.removeAttribute("src");
        row.badge.hidden = true;
      }
    }

    // The driver-rating plaque and the safety/profile badge ride EVERY name
    // style, not just `full`. They identify who the driver is — their rating and
    // reputation — which is exactly what an operator abbreviating the names is
    // still asking the tower to show; hiding them on `surname`/`forename` meant
    // the marks vanished the moment a name was shortened. The name itself is
    // abbreviated below (see displayName) to give the cell room; the CSS clips
    // whatever does not fit, so the marks and a shortened name coexist rather
    // than trade off. `full` draws exactly the row it always did.

    // The DR rank plaque, via the shared writer (see client.js). DR only in
    // the tower — see createRow for why the SR half of the rank pair lives in
    // the relative panel instead. The `ratings` switch takes it and the
    // profile badge below together: they are the two LMU rating marks, and an
    // operator clearing the cell for the name wants both gone.
    var ratingsOn = shown("ratings");
    ctx.applyRankBadge(
      row.drRank,
      row.cache,
      "drRank",
      "dr",
      ratingsOn ? e.driverRank : undefined
    );

    // Driver profile badge (the safety/reputation mark), same contract as the
    // brand badge above. The badge artwork ships with the overlay
    // (overlay/driverbadges/), so the src is a static file, not a proxy route.
    var srb = ratingsOn ? e.driverBadge || "" : "";
    if (row.cache.srb !== srb) {
      row.cache.srb = srb;
      if (srb) {
        row.srBadge.src = "/driverbadges/" + encodeURIComponent(srb) + ".svg";
        row.srBadge.title = ctx.driverBadgeLabel(srb);
        row.srBadge.hidden = false;
      } else {
        row.srBadge.removeAttribute("src");
        row.srBadge.hidden = true;
      }
    }

    var name = displayName(e.driverName, view && view.names);
    if (e.carNumber && shown("num")) name = "#" + e.carNumber + " " + name;
    set(row, "name", row.nameSpan, "textContent", name);
    // The title always carries the name IN FULL, whatever the cell draws — it is
    // what the abbreviation is hiding, and on the pages that have a cursor (the
    // browser source, OBS) hovering is how you get it back. Cut names get the
    // same service: they are drawn whole and clipped by the CSS. The in-game
    // layer never sees a hover and pays nothing for it but the attribute.
    var full = displayName(e.driverName);
    if (e.carNumber) full = "#" + e.carNumber + " " + full;
    set(row, "nameTitle", row.driverTd, "title", full);

    // Outstanding penalties (see createRow for where the badge sits).
    renderPenalty(row, e, ctx);

    // iRating, its projected change and the licence chip (iRacing only).
    renderIRacing(row, e, cols);

    // Pit state, flagged in the right-hand column (see createRow).
    var inPit = !!e.inPit;
    if (row.cache.inPit !== inPit) {
      row.cache.inPit = inPit;
      row.pitFlag.classList.toggle("is-off", !inPit);
    }

    // Virtual energy: % + a fill bar behind the number. Skipped while the
    // column is collapsed — an iRacing frame has no budget to draw.
    if (cols.ve) renderVe(row, e, fmt);

    // Body damage (LMU): only while its column is open.
    if (cols.dmg) renderDamage(row, e);

    // Incident points (iRacing): only while its column is open.
    if (cols.inc) renderIncidents(row, e, cols.incLimit);

    // GAP. Two readings, and which one is drawn is the operator's choice (the
    // Hub's standings card, or `?standings=gap=ahead`):
    //
    //   leader  cumulative to the leader OF THIS CLASS, matching the in-class
    //           position beside it — an overall gap under a class subheader
    //           reads as a contradiction (a GT3 P1 showing +2 laps). Falls back
    //           to the overall gap when the class is unknown.
    //   ahead   the interval to the car directly in front, which is what a
    //           driver is actually racing; the leader gap says nothing about
    //           whether the car ahead is coming back to you.
    //
    // Whichever is shown, the other goes on the title so nothing is lost.
    var dp = clampDecimals(view && view.decimals);
    var useClass = hasClassPos && fmt.has(e.gapToClassLeaderSec);
    var toLeader = gapCell(
      useClass ? e.classPosition === 1 : e.position === 1,
      lapsOf(useClass ? e.classLapsBehind : e.lapsBehind),
      useClass ? e.gapToClassLeaderSec : e.gapToLeaderSec,
      fmt,
      dp
    );
    var gapText = toLeader;
    var gapTitle =
      useClass && e.position !== 1
        ? "to race leader " +
          (e.lapsBehind > 0 ? "+" + e.lapsBehind + "L" : gapSec(e.gapToLeaderSec, dp, fmt))
        : "";
    if (intervals) {
      var iv = intervals[e.slotId];
      gapText = iv ? gapCell(iv.lead, iv.laps, iv.sec, fmt, dp) : "—";
      gapTitle = toLeader === "—" ? "" : "to " + (useClass ? "class leader " : "leader ") + toLeader;
    }
    set(row, "gap", row.gapTd, "textContent", gapText);
    set(row, "gapTitle", row.gapTd, "title", gapTitle);

    // BEST: purple for the fastest lap the `fastest` setting means (the race's,
    // or this class's), green for the fastest lap of this class where the purple
    // is the race's — the benchmark that is otherwise invisible in a multiclass
    // field, since only one car can hold an overall purple.
    set(row, "best", row.bestTd, "textContent", fmt.lapTime(e.bestLapSec));
    var bestState = !fmt.has(e.bestLapSec)
      ? ""
      : isFastest
        ? "fastest"
        : e.slotId === greenSlot
          ? "classbest"
          : "";
    if (row.cache.bestState !== bestState) {
      row.cache.bestState = bestState;
      row.bestTd.classList.toggle("lap-purple", bestState === "fastest");
      row.bestTd.classList.toggle("lap-green", bestState === "classbest");
    }

    // AVG: written only while the column is showing — an off column's cells are
    // display:none and writing them every lap would be pure waste.
    if (view && view.avg === "on") {
      set(row, "avg", row.avgTd, "textContent", fmt.lapTime(e.avg5Sec));
      // The heading says 5, and for the first minutes of a session — and after
      // every stop and every driver change — it is the mean of fewer. There is
      // no room for a marker in this column, so the count goes on the title.
      var n = e.avg5Laps;
      set(
        row,
        "avgTitle",
        row.avgTd,
        "title",
        typeof n === "number" && n > 0 && n < 5 ? "mean of " + n + " lap" + (n === 1 ? "" : "s") : ""
      );
      // Trend: green when the average came down (or held) on the lap just
      // completed, red when it went up. It moves once a lap, so the colour
      // holds until the next lap says otherwise. A window that shrank is a new
      // one (a driver swap empties it) — the old mean belongs to someone else,
      // so the first value after it is left uncoloured rather than compared.
      var a = e.avg5Sec;
      if (!fmt.has(a)) {
        row.cache.avgPrev = undefined;
        row.cache.avgPrevN = undefined;
        setAvgTrend(row, "");
      } else if (a !== row.cache.avgPrev) {
        var prev = row.cache.avgPrev;
        var prevN = row.cache.avgPrevN;
        var restarted = typeof n === "number" && typeof prevN === "number" && n < prevN;
        setAvgTrend(row, !fmt.has(prev) || restarted ? "" : a <= prev ? "better" : "worse");
        row.cache.avgPrev = a;
        row.cache.avgPrevN = n;
      }
    }

    set(row, "last", row.lastTd, "textContent", fmt.lapTime(e.lastLapSec));
    // Last-lap colour: a green flash for a freshly-set personal best, otherwise
    // the default text colour. The purple deliberately lives on BEST only — it
    // marks the fastest lap of the race, which is a *best* lap. Painting LAST
    // purple too (as this did before the BEST column existed) claimed the
    // holder's most recent lap was the fastest one, which it usually isn't.
    var lastState = flashing ? "pb" : "";
    if (row.cache.lastState !== lastState) {
      row.cache.lastState = lastState;
      row.lastTd.classList.toggle("lap-green", lastState === "pb");
    }

    // Reorder: keep the node in standings order — see placeNext for why this
    // must not be an unconditional appendChild.
    placeNext(row.tr);
  }

  /**
   * Show, update or clear one row's penalty badge. The text and its tooltip
   * come from the shared runtime (client.js `penaltyBadge`), which the relative
   * panel draws from too. Cached on the text, so a field with no penalties
   * (nearly every frame of every race) costs one string compare per row and no
   * DOM writes at all.
   */
  function renderPenalty(row, e, ctx) {
    var txt = view && view.pen === "off" ? "" : ctx.penaltyBadge(e);
    if (row.cache.pen === txt) return;
    row.cache.pen = txt;
    row.penChip.textContent = txt;
    row.penChip.hidden = !txt;
    row.penChip.title = txt ? ctx.penaltyBadgeTitle(e) : "";
    row.penChip.setAttribute("data-kind", txt ? e.penaltyKind || "unknown" : "");
  }

  /** Virtual energy: % + a fill bar behind the number. */
  function renderVe(row, e, fmt) {
    var hasVe = fmt.has(e.virtualEnergy) && e.virtualEnergy >= 0;
    var vePct = hasVe ? Math.round(e.virtualEnergy * 100) : -1;
    set(row, "veText", row.veText, "textContent", hasVe ? vePct + "%" : "—");
    if (row.cache.vePct !== vePct) {
      row.cache.vePct = vePct;
      row.veBar.style.width = hasVe ? Math.max(0, Math.min(100, vePct)) + "%" : "0%";
      // Colour the bar by remaining energy: healthy -> low -> critical.
      var veState = !hasVe ? "none" : vePct <= 15 ? "crit" : vePct <= 35 ? "low" : "ok";
      row.veTd.setAttribute("data-ve", veState);
    }
  }

  /** Paint the AVG cell green ("better"), red ("worse") or neither (""). */
  function setAvgTrend(row, trend) {
    if (row.cache.avgTrend === trend) return;
    row.cache.avgTrend = trend;
    row.avgTd.classList.toggle("lap-green", trend === "better");
    row.avgTd.classList.toggle("lap-red", trend === "worse");
  }

  /** Where the next group/row belongs in the tbody this update. */
  var domCursor = 0;

  /**
   * Put an element at the next tbody position, touching the DOM only when it
   * is not already there. `appendChild` on a node already in the tree is a
   * remove + insert — it dirties the table's layout even when nothing moved,
   * and race order is stable for most of a race, so the old unconditional
   * append was hundreds of layout-invalidating mutations a second saying
   * "stay where you are".
   */
  function placeNext(el) {
    if (tbody.childNodes[domCursor] !== el) {
      tbody.insertBefore(el, tbody.childNodes[domCursor] || null);
    }
    domCursor++;
  }

  window.ApexOverlay.registerWidget("standings", {
    throttleMs: 120,
    init: init,
    update: update,
  });
})();
