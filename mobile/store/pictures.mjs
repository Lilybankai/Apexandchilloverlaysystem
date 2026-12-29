/** What the store pictures show and say. build.mjs takes the screens, frames.css lays them out. */

const open = (label) => `tap(${JSON.stringify(label)});await wait(700);`;
const ask = open('Ask the engineer') + ['Can we make it to the end', 'Are we catching', 'Is rain on'].map((q) => `tap(${JSON.stringify(q)});await wait(1500);`).join('');
const install = "[...document.querySelectorAll('[role=button],button')].find((x)=>x.innerText==='Send to PC').click();await wait(2500);";

/** name: [route, steps, piece]. No piece is the whole screen; a piece is the block around that text, 
 * at least `h` high and `w` of the screen wide, down to the block around `to`. */
export const PIECES = {
  pitwall: ['team'],
  confirmed: ['team', open('Call it') + open('Send to') + 'await wait(2500);', { text: 'Box in 3 laps', h: 90, w: 0.9 }],
  call: ['team', open('Call it'), { text: 'Call the stop', h: 380, w: 0.9 }],
  clock: ['team', open('Show on lock screen'), { text: ':', h: 90, size: 50 }],
  card: ['team', open('Show on lock screen'), { text: 'Energy la', h: 110, w: 0.6 }],
  end: ['team', ask, { text: 'Not without stopping', h: 90 }],
  ahead: ['team', ask, { text: 'Yes, you', h: 90 }],
  rain: ['team', ask, { text: '60% chance', h: 70, size: 18 }],
  next: ['', '', { text: "You're in next", h: 80, w: 0.7 }],
  stints: ['team/stints'],
  review: ['review'],
  sent: ['setups', install, { text: 'Stable long run', h: 110, w: 0.8 }],
  quali: ['setups', install, { text: 'Bahrain night quali', h: 110, w: 0.8 }],
  base: ['setups', install, { text: 'Round 4 base', h: 110, w: 0.8 }],
  table: ['compete/rivals', '', { text: 'Brandt', to: 'Okoro', h: 40, w: 0.85 }],
  versus: ['compete/rivals', '', { text: "You're quicker than", to: 'Bahrain', h: 40, w: 0.9 }],
};

/** Google asks for tablet pictures with no added words, so these are the screens as they are. */
export const TABLET = { 'pit-wall': ['team'], stints: ['team/stints'], engineer: ['team', ask], review: ['review'], rivals: ['compete/rivals'], home: [''] };

/** In the order they sell. `layout` is a class in frames.css; `shots` are drawn back to front. `ipad` says what the iPad set has instead. */
export const PICTURES = [
  { file: '1-pit-wall', layout: 'tall', words: 'Your team’s race,<br>live on your phone', shots: ['pitwall'], ipad: { words: 'Your team’s race,<br>live on your iPad' } },
  { file: '2-call-the-stop', layout: 'sheet', words: 'Call the stop.<br>Your driver hears it', shots: ['confirmed', 'call'] },
  { file: '3-lock-screen', layout: 'lock', words: 'Follow the race<br>without unlocking', shots: ['clock', 'card'], ipad: null },
  { file: '4-engineer', layout: 'answers', words: 'Ask the engineer.<br>Get the numbers', shots: ['end', 'ahead', 'rain'] },
  { file: '5-stints', layout: 'pulled', words: 'Know when<br>you’re in next', shots: ['stints', 'next'] },
  { file: '6-review', layout: 'hung', words: 'See which corner<br>costs you', shots: ['review'] },
  { file: '7-setups', layout: 'rows', words: 'Send a setup<br>to your PC', shots: ['base', 'quali', 'sent'], ipad: null },
  { file: '8-rivals', layout: 'split', words: 'Know who to<br>catch next', shots: ['table', 'versus'] },
];
