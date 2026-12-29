/** Sample setups for the demo: the four in the design, and a few more so the filters have work to do. */
import type { MyLap, RawSetup, Recent } from './logic';

const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString();
const row = (id: string, name: string, ownerName: string, sessionType: string, tags: string[], age: number, x: Partial<RawSetup>): RawSetup => ({
  id, name, ownerName, sessionType, tags, createdAt: day(age), notes: '', trackFolder: 'Bahrain', trackName: 'Bahrain International Circuit', car: 'BMW M4 LMGT3', carClass: 'GT3',
  vehicleClass: 'BMW_M4_LMGT3 GT3 WEC2026', bestLapMs: null, bestLapOnSetup: false, downloads: 0, mine: false, downloaded: false, myStars: null, avgStars: null, ratingCount: 0,
  ratersBestMs: null, ratersBestOnSetupMs: null, fingerprint: null, ...x,
});
export const demoSetups = (): RawSetup[] => [
  row('d1', 'Stable long run', 'Varga', 'race', ['Stable & safe', 'Endurance'], 3, { avgStars: 4.8, ratingCount: 12, bestLapMs: 119840, bestLapOnSetup: true, downloads: 41, ratersBestMs: 119612, ratersBestOnSetupMs: 120104, notes: 'Built for the 6 hour. Looks after the rears past lap 20. Add one click of wing if the wind picks up.' }),
  row('d2', 'Bahrain night quali', 'Lindqvist', 'quali', ['Sharp turn-in', 'Hotlap'], 4, { avgStars: 4.5, ratingCount: 7, bestLapMs: 119212, bestLapOnSetup: true, downloads: 26, notes: 'Low fuel, cool track. Two laps and it is done.' }),
  row('d3', 'Round 4 base', 'Marsh', 'race', ['Stable & safe', 'Kerb-friendly'], 9, { bestLapMs: 120655, downloads: 3, downloaded: true }),
  row('d4', 'Safe wet', 'Okoro', 'race', ['Wet', 'High downforce'], 12, { bestLapMs: 131930, downloads: 1 }),
  row('d5', 'Sarthe low drag', 'Varga', 'race', ['Low drag', 'Endurance'], 30, { trackFolder: 'Lemans', trackName: 'Circuit de la Sarthe', avgStars: 4.2, ratingCount: 5, bestLapMs: 238410, downloads: 33 }),
  row('d6', 'Spa sprint', 'Okoro', 'race', ['Strong front end'], 21, { trackFolder: 'Spa', trackName: 'Circuit de Spa-Francorchamps', car: 'Porsche 911 GT3 R LMGT3', vehicleClass: 'GT3 Porsche_911_GT3_R_LMGT3 WEC2026', avgStars: 3.9, ratingCount: 4, bestLapMs: 137205, downloads: 12 }),
  row('d7', 'Oreca base', 'Lindqvist', '', ['Rotates on throttle'], 45, { trackFolder: 'Monza', trackName: 'Autodromo Nazionale Monza', car: 'Oreca 07', carClass: 'LMP2', vehicleClass: 'LMP2 Oreca_07 WEC2026', bestLapMs: 95880, downloads: 8 }),
  row('d8', 'My league setup', 'You', 'race', ['Stable & safe'], 6, { mine: true, bestLapMs: 120310, bestLapOnSetup: true, downloads: 2 }),
];
export const demoRecent: Recent = { track: 'Bahrain', cls: 'LMGT3' };
export const demoLaps: MyLap[] = [{ track: 'Bahrain International Circuit', cls: 'LMGT3', ms: 120310, condition: 'dry' }];

/** A cut-down game file. `k` moves a few settings so that no two are the same. */
export function demoFile(id: string): string {
  const k = Number(id.replace(/\D/g, '')) || 1;
  const wet = id === 'd4', quali = id === 'd2';
  const camber = (base: number) => { const s = base + (k % 3); return `CamberSetting=${s}//-${(s / 10 + 1).toFixed(1)} deg`; };
  const corner = (name: string, front: boolean) => `[${name}]
${camber(front ? 15 : 8)}
PressureSetting=0//${wet ? 145 : 135} kPa
SpringSetting=${front ? 5 + (k % 2) : 4}//${front ? 180 + 10 * (k % 2) : 160} N/mm
RideHeightSetting=${(front ? 10 : 20) + (wet ? 6 : 0)}//${(front ? 50 : 60) + (wet ? 6 : 0)} mm
PackerSetting=0//0 mm
SlowBumpSetting=${3 + (k % 2)}//${4 + (k % 2)}
FastBumpSetting=3//4
SlowReboundSetting=5//6
FastReboundSetting=4//5
CompoundSetting=${wet ? 1 : 0}//100% ${wet ? 'Wet' : 'Medium'}`;
  const wing = wet ? 9 : quali ? 4 : 6;
  return `[GENERAL]
FuelSetting=${quali ? 14 : 92}//${quali ? 16 : 94} L
[FRONTWING]
FWSetting=0//Standard
[REARWING]
RWSetting=${wing}//P${wing + 1}
[BODYAERO]
BrakeDuctSetting=${k % 2}//${k % 2 ? '25%' : 'Open'}
BrakeDuctRearSetting=0//Open
[SUSPENSION]
FrontAntiSwaySetting=${4 - (k % 2)}//P${5 - (k % 2)}
RearAntiSwaySetting=${quali ? 5 : 3}//P${quali ? 6 : 4}
FrontToeInSetting=12//-0.10 deg
RearToeInSetting=${20 + (k % 3)}//0.${10 + 2 * (k % 3)} deg
[CONTROLS]
SteerLockSetting=4//520 (13.0) deg
RearBrakeSetting=${18 + (k % 3)}//${(53 + 0.3 * (k % 3)).toFixed(1)}:${(47 - 0.3 * (k % 3)).toFixed(1)}
BrakePressureSetting=70//100%
TractionControlMapSetting=${wet ? 8 : 4}//${wet ? 8 : 4}
TCPowerCutMapSetting=5//5
TCSlipAngleMapSetting=4//4
AntilockBrakeSystemMapSetting=${wet ? 8 : 6}//${wet ? 8 : 6}
[ENGINE]
EngineMixtureSetting=0//Race
RegenerationMapSetting=0//N/A
[DRIVELINE]
FinalDriveSetting=0//Non-adjustable
DiffPreloadSetting=${8 + 2 * (k % 3)}//${60 + 10 * (k % 3)} Nm
${corner('FRONTLEFT', true)}
${corner('FRONTRIGHT', true)}
${corner('REARLEFT', false)}
${corner('REARRIGHT', false)}`;
}
