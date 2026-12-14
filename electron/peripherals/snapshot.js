'use strict';
/**
 * TelemetryFrame (the app's own WS feed, same shape for LMU / iRacing /
 * RaceRoom) -> the small snapshot the LED engine reads.
 *
 *  onTrack     at the wheel, not demo, not a replay, not in menus/garage
 *  rpm/maxRpm  player.rpm / player.maxRpm (UNKNOWN -1 -> 0 = dark bar)
 *  pitLimiter  player.pit.limiterOn === true
 *  blueFlag    the sim's blue flag for us, or a car we must yield to now
 *              (relative[].yieldTo: the same rule the relative widget uses)
 *  yellowFlag  local yellow for us, or a yellow in the sector we're in
 *  finishedAt  when player.finished went true (chequered shows briefly)
 *  upshiftAt   when the gear last went up (forward to a higher forward gear),
 *              cleared once the revs stop falling (they climb again in the
 *              new gear), on any other gear change, or after
 *              UPSHIFT_DARK_MS; 0 = not shifting
 */

const YELLOWS = new Set(['yellow', 'doubleYellow']);
const UPSHIFT_DARK_MS = 500; // same as ledEngine's

function createSnapshotter(now = () => Date.now()) {
  let finishedAt = 0;
  let wasFinished = false;
  let lastGear = null;
  let lastRpm = 0;
  let upshiftAt = 0;
  return function toSnapshot(frame) {
    if (!frame || typeof frame !== 'object' || frame.connected === false) {
      lastGear = null; upshiftAt = 0;
      return { onTrack: false, rpm: 0, maxRpm: 0, pitLimiter: false, blueFlag: false, yellowFlag: false, finishedAt: 0, upshiftAt: 0 };
    }
    const session = frame.session || {};
    const player = frame.player || {};
    const flags = player.flags || {};
    const onTrack = session.onTrack !== false && session.replay !== true;

    const finished = player.finished === true;
    if (finished && !wasFinished) finishedAt = now();
    if (!finished) finishedAt = 0;
    wasFinished = finished;

    const sector = player.lap && player.lap.sector;
    const sectorYellow = Array.isArray(session.sectorFlags) && sector >= 1 && sector <= 3 && YELLOWS.has(session.sectorFlags[sector - 1]);
    const yieldNow = Array.isArray(frame.relative) && frame.relative.some((r) => r && r.yieldTo === true);

    const rpm = player.rpm > 0 ? player.rpm : 0;
    const maxRpm = player.maxRpm > 0 ? player.maxRpm : 0;
    const gear = Number.isInteger(player.gear) ? player.gear : null;
    const at = now();
    if (!onTrack || gear == null) upshiftAt = 0;
    else if (lastGear != null && gear !== lastGear) upshiftAt = lastGear >= 1 && gear > lastGear ? at : 0;
    else if (upshiftAt) {
      const climbing = rpm > lastRpm + Math.max(20, maxRpm * 0.002); // bottomed out: the new gear is pulling
      if (climbing || at - upshiftAt >= UPSHIFT_DARK_MS) upshiftAt = 0;
    }
    lastGear = onTrack ? gear : null;
    lastRpm = rpm;

    return {
      onTrack,
      rpm,
      maxRpm,
      pitLimiter: !!(player.pit && player.pit.limiterOn === true),
      blueFlag: flags.blue === true || yieldNow,
      yellowFlag: flags.localYellow === true || sectorYellow,
      finishedAt,
      upshiftAt,
    };
  };
}

module.exports = { createSnapshotter };
