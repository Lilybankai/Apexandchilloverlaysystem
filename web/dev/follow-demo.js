/**
 * follow-demo.js — a believable race for follow.html?demo=1, with no network.
 * Answers in the exact shape guest_follow does. Spa, thinned from data/trackmaps.
 * Harmless to ship: nothing links to it but the phone app's demo.
 */
(function () {
  'use strict';
  /** [x, z, x, z ...] in metres, evenly round the lap. */
  const PTS = [-234,744,-244,759,-259,782,-270,798,-285,819,-300,842,-312,860,-324,879,-337,899,-347,914,-357,932,-358,954,-350,966,-333,969,-306,964,-283,955,-262,944,-246,936,-225,924,-203,911,-183,899,-163,886,-143,872,-122,858,-104,844,-87,830,-71,817,-52,799,-36,783,-20,767,-4,749,13,729,27,714,44,695,53,685,81,651,116,606,134,587,152,571,168,557,185,541,201,526,215,513,229,497,242,479,251,459,257,439,260,417,264,394,270,372,279,352,288,336,300,318,314,299,328,282,344,264,360,248,376,233,393,215,403,203,417,186,430,167,444,145,454,126,462,106,471,85,479,62,485,46,493,23,499,6,507,-15,514,-38,522,-60,528,-80,535,-101,543,-126,548,-141,555,-163,562,-183,569,-203,577,-228,585,-253,591,-270,601,-297,606,-312,614,-335,622,-357,630,-380,637,-401,646,-427,653,-448,661,-473,666,-487,674,-512,682,-535,688,-556,694,-576,700,-601,700,-623,694,-646,681,-666,669,-678,658,-694,651,-717,652,-741,658,-764,666,-786,673,-811,672,-831,667,-851,656,-871,642,-888,623,-904,602,-920,584,-933,564,-947,543,-962,529,-972,511,-986,491,-1001,471,-1017,453,-1031,435,-1043,415,-1054,394,-1058,370,-1052,355,-1042,346,-1024,346,-1000,356,-978,373,-960,391,-947,413,-935,434,-925,449,-916,467,-901,479,-878,482,-858,479,-834,472,-809,464,-788,456,-765,449,-748,441,-723,434,-703,427,-679,420,-656,414,-633,409,-609,404,-587,399,-563,395,-544,391,-524,385,-499,380,-475,375,-453,369,-429,359,-407,347,-387,336,-374,319,-360,298,-347,275,-339,250,-334,226,-334,201,-336,179,-342,163,-348,140,-361,121,-375,103,-394,90,-410,77,-431,66,-452,57,-475,48,-503,44,-516,38,-538,31,-561,24,-585,17,-608,9,-632,2,-654,-5,-675,-12,-693,-20,-713,-32,-735,-47,-754,-65,-767,-89,-774,-110,-775,-133,-769,-150,-761,-171,-753,-194,-751,-217,-754,-238,-763,-257,-777,-273,-796,-286,-816,-298,-838,-307,-855,-317,-877,-326,-898,-337,-920,-349,-939,-364,-956,-384,-966,-408,-968,-428,-964,-448,-955,-469,-941,-490,-927,-509,-913,-526,-898,-542,-878,-553,-857,-559,-840,-563,-818,-563,-794,-560,-768,-554,-747,-545,-724,-535,-702,-524,-681,-512,-661,-500,-645,-484,-624,-469,-607,-454,-591,-436,-573,-418,-556,-400,-540,-382,-524,-369,-513,-348,-497,-328,-483,-312,-474,-291,-462,-269,-450,-244,-437,-226,-427,-208,-417,-190,-405,-169,-391,-150,-377,-130,-360,-117,-347,-98,-326,-84,-310,-69,-286,-60,-271,-49,-249,-40,-229,-30,-206,-21,-184,-12,-162,-7,-143,0,-116,3,-97,5,-72,5,-51,2,-25,-2,-6,-10,22,-17,43,-27,66,-32,77,-44,100,-55,121,-66,144,-77,166,-86,188,-94,209,-101,235,-106,255,-109,273,-113,296,-117,320,-121,345,-125,367,-128,391,-131,414,-130,436,-123,452,-107,464,-87,469,-76,482,-79,504,-91,528,-104,548,-117,569,-127,584,-140,604,-154,626,-168,645,-180,664,-194,684,-208,705,-221,725];
  const N = PTS.length / 2;

  // Slow where the track bends, quick where it does not: seconds spent in each step.
  const cost = Array.from({ length: N }, (_, i) => {
    const p = (k) => [PTS[(((i + k) % N) + N) % N * 2], PTS[(((i + k) % N) + N) % N * 2 + 1]];
    const [a, b, c] = [p(-3), p(0), p(3)];
    const turn = Math.abs(Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]));
    return 1 + 2.6 * Math.min(1.2, Math.min(turn, 2 * Math.PI - turn));
  });
  // Braking and picking up speed take time too.
  const soft = cost.map((_, i) => { let s = 0; for (let k = -4; k <= 4; k++) s += cost[(i + k + N) % N]; return s; });
  const total = soft.reduce((a, b) => a + b, 0);
  const upTo = soft.reduce((a, c) => { a.push(a[a.length - 1] + c / total); return a; }, [0]);
  /** Part of the lap's time to part of its distance. */
  function where(t) {
    const x = ((t % 1) + 1) % 1;
    let i = 0;
    while (i < N - 1 && upTo[i + 1] < x) i++;
    return (i + (x - upTo[i]) / (upTo[i + 1] - upTo[i])) / N;
  }

  const LAP = 139.4;
  const OPENED = Date.now();
  // Seconds ahead of the car now, and seconds a lap it loses to us.
  const FIELD = [[912, -9], [871, -9], [804, -8.6], [41.2, -0.1], [18.4, 0.1], [3.8, 0.9], [0, 0], [-11.2, 0.6], [-14.9, 0.2], [-38.6, 0.3], [-61.3, 0.4]];

  function car(state, t) {
    const lap = t / LAP;
    const at = 83.42 + lap;
    const ahead = Math.max(0.4, 3.8 - 0.9 * lap);
    const still = state === 'grid';
    return {
      track: 'Spa-Francorchamps', type: state === 'practice' ? 'practice' : 'race', started: !still, left_sec: 9952 - t, laps_left: null,
      number: '46', class: 'LMGT3', pos: 7, class_pos: 4, class_of: 8, laps: still ? 0 : Math.floor(at), last_sec: still ? null : state === 'best' ? 138.6 : 139.4, best_sec: still ? null : 138.6,
      ahead: state === 'practice' ? null : { sec: state === 'fight' ? 0.7 : Math.round(ahead * 10) / 10 },
      behind: state === 'practice' ? null : { sec: Math.round((11.2 + 0.6 * lap) * 10) / 10 },
      in_pit: state === 'pits', finished: false, surface: 'dry', raining: false, air_c: 17, map: 'demo-spa',
      cars: FIELD.map(([gap, loss], i) => {
        const c = { f: still ? (1 - i * 0.004) % 1 : where(at + (gap - loss * lap) / LAP) };
        if (i === 6) c.me = true;
        return c;
      }),
    };
  }

  window.ApexFollowDemo = {
    async read(state, map) {
      const quiet = state === 'lost' ? 40 : 0;
      const t = state === 'lost' ? 0 : (Date.now() - OPENED) / 1000 + 6;
      const base = { v: 1, driver: 'Carl', until: new Date(OPENED + 6 * 36e5).toISOString(), age: null, car: null, map: null };
      if (state === 'ended') return { v: 1, state: 'ended' };
      if (state === 'waiting') return { ...base, state: 'waiting' };
      if (state === 'away') return { ...base, state: 'waiting', age: 1300 };
      const c = car(state, t);
      if (state === 'handed') return { ...base, state: 'handed_over', age: 95, car: c };
      if (state === 'finished') return { ...base, state: 'finished', age: 30, car: { ...c, finished: true, class_pos: 3, pos: 6, laps: 154 } };
      return { ...base, state: 'live', age: 1 + quiet + (state === 'lost' ? (Date.now() - OPENED) / 1000 : 0), car: c, map: map === 'demo-spa' ? null : { rev: 'demo-spa', pts: PTS } };
    },
  };
})();
