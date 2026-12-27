/** Everything that differs in colour between the looks. The layout and data are shared. */
'use strict';
const THEMES = {
  alien: {
    face: 'blades', splash: false,
    bg: '#050706', ink: '#f1f6ee', dim: '#86938a', faint: '#2a332d', rail: '#1d2520', railHot: '#5b7030',
    acid: '#c6ff3d', amber: '#ffb020', red: '#ff2f3f', gain: '#2ee67c', loss: '#ff5a66', cold: '#4aa8ff', cool: '#7fd0e8',
    rest: '#5d6961', neutral: '#8f9c93', numeral: '#b9c5bc',
    tile: '#0e1410', cell: '#141b16', deltaBg: '#141c16', deltaTick: '#3d4a41', stripOff: '#111713', tyreBg: '#121915',
    haze: ['#111a14', '#080c09'], onActive: '#1c1405', tcOn: '#ffb020', absOn: '#ffb020',
    strip: ['#c6ff3d', '#ffb020', '#ff2f3f'], shift: '#ff2f3f',
  },
  // Apex AIO logo pack palette plus the overlay's own status colours (overlay/css/theme.css).
  apex: {
    face: 'apex', splash: true,
    bg: '#070d16', ink: '#f4f6fb', dim: '#8b94a9', faint: '#26304a', rail: '#161f33', railHot: '#3f5fd0',
    acid: '#22d3ee', amber: '#ffb020', red: '#ff5470', gain: '#35d07f', loss: '#ff5470', cold: '#4f8bff', cool: '#22b8e8',
    rest: '#59627a', neutral: '#9aa4ba', numeral: '#b4bed2',
    tile: '#0e1626', cell: '#141d30', deltaBg: '#121b2e', deltaTick: '#38456a', stripOff: '#101828', tyreBg: '#121b2e',
    haze: ['#121c38', '#0a111f'], onActive: '#0a0b12', tcOn: '#ffd23e', absOn: '#3ec5ff',
    strip: ['#00c8ef', '#8b5cf6', '#ec4899'], shift: '#ff3fa0',
  },
};
/** The brand sweep, cyan to magenta. */
const BRAND = [[0, '#00c8ef'], [0.42, '#08a8f6'], [0.66, '#4975fa'], [0.84, '#8b2cf5'], [0.95, '#ec4899'], [1, '#ff3f8e']];
