/** Design tokens, taken from the "Apex AIO companion app concept" design. */
export const colors = {
  bg: '#060a12',
  panel: '#0c111c',
  raised: '#161d2c',
  line: '#232c40',
  lineStrong: '#313850',
  text: '#f4f6fb',
  text2: '#c3cad9',
  muted: '#9aa4b8',
  faint: '#66708a',
  cyan: '#26bbf4',
  onCyan: '#04121c',
  violet: '#8b5cf6',
  violetText: '#b388ff',
  green: '#35d07f',
  amber: '#ffb020',
  amberBg: '#2b2110',
  red: '#ff5470',
  gradient: ['#1b78b8', '#6a2fd6'] as const,
} as const;

/** Barlow for words, Barlow Semi Condensed for numbers and headings. */
export const fonts = {
  body: 'Barlow_400Regular',
  medium: 'Barlow_500Medium',
  semi: 'Barlow_600SemiBold',
  num: 'BarlowSemiCondensed_600SemiBold',
  display: 'BarlowSemiCondensed_700Bold',
} as const;

export const radius = { sm: 6, md: 10, lg: 20 } as const;
export const gutter = 20;
