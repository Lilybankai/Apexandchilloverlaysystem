/**
 * @file src/telemetry/iracing/irCountry.ts
 * @module telemetry/iracing/irCountry
 *
 * A driver's country for the standings / relative nationality chip (owner's
 * ask, 2026-12: "nationality flags on iRacing standings and relatives as an
 * option").
 *
 * ## Where it comes from
 * The session YAML's `DriverInfo.Drivers[]` carries `FlairName` / `FlairID` —
 * the flag the driver chose for their profile since iRacing replaced clubs
 * with flairs — and the older `ClubName` / `ClubID`. Flairs are almost all
 * countries, written out in English ("United Kingdom", "Germany"); a few are
 * not (no flair at all, or a non-country one) and get no chip. Clubs were
 * mostly REGIONS ("UK and I", "DE-AT-CH", "Benelux", US areas), so a club is
 * used only when its name is itself a country ("Italy", "Brazil", "Japan").
 * The FlairID → country table is iRacing's data API (`/data/lookup/flairs`),
 * which this app has no access to — so the name is what is matched.
 *
 * Our committed fixtures are anonymised (FlairName "Flair", ClubName "None"),
 * so the exact spellings iRacing uses still want a live check; matching is
 * forgiving (case, accents, "&"/"and", a leading "The", the common variants
 * in {@link ALIASES}) and anything unmatched simply shows no chip.
 *
 * ## What it gives
 * The flag file the overlay draws (`flag`: overlay/img/flags/<flag>.svg —
 * the ISO alpha-2 code, or gb-eng / gb-wls / gb-sct / gb-nir for the UK home
 * nations iRacing offers as flairs; the artwork is lipis/flag-icons v7.10.0,
 * MIT, 4x3, LICENSE alongside), a three-letter code ("GBR", "DEU", "ENG";
 * ISO alpha-3 otherwise) for text and alt use, the ISO alpha-2, and the name
 * as the sim wrote it, for the flag's tooltip.
 */

export interface IrCountry {
  /** Three-letter code the chip shows, e.g. `"GBR"`. */
  code: string;
  /** ISO 3166-1 alpha-2, lower case (`"gb"`); `"gb"` for the home nations too. */
  iso2: string;
  /** Flag file stem in overlay/img/flags/: `"gb"`, `"de"`, `"gb-eng"`… */
  flag: string;
  /** The country as the sim named it (`FlairName` / `ClubName`). */
  name: string;
}

/** ISO 3166-1 alpha-2 → alpha-3, every officially assigned code plus Kosovo. */
const ISO3 = Object.fromEntries(
  (
    'AD:AND AE:ARE AF:AFG AG:ATG AI:AIA AL:ALB AM:ARM AO:AGO AQ:ATA AR:ARG AS:ASM AT:AUT AU:AUS AW:ABW AX:ALA ' +
    'AZ:AZE BA:BIH BB:BRB BD:BGD BE:BEL BF:BFA BG:BGR BH:BHR BI:BDI BJ:BEN BL:BLM BM:BMU BN:BRN BO:BOL BQ:BES ' +
    'BR:BRA BS:BHS BT:BTN BV:BVT BW:BWA BY:BLR BZ:BLZ CA:CAN CC:CCK CD:COD CF:CAF CG:COG CH:CHE CI:CIV CK:COK ' +
    'CL:CHL CM:CMR CN:CHN CO:COL CR:CRI CU:CUB CV:CPV CW:CUW CX:CXR CY:CYP CZ:CZE DE:DEU DJ:DJI DK:DNK DM:DMA ' +
    'DO:DOM DZ:DZA EC:ECU EE:EST EG:EGY EH:ESH ER:ERI ES:ESP ET:ETH FI:FIN FJ:FJI FK:FLK FM:FSM FO:FRO FR:FRA ' +
    'GA:GAB GB:GBR GD:GRD GE:GEO GF:GUF GG:GGY GH:GHA GI:GIB GL:GRL GM:GMB GN:GIN GP:GLP GQ:GNQ GR:GRC GS:SGS ' +
    'GT:GTM GU:GUM GW:GNB GY:GUY HK:HKG HM:HMD HN:HND HR:HRV HT:HTI HU:HUN ID:IDN IE:IRL IL:ISR IM:IMN IN:IND ' +
    'IO:IOT IQ:IRQ IR:IRN IS:ISL IT:ITA JE:JEY JM:JAM JO:JOR JP:JPN KE:KEN KG:KGZ KH:KHM KI:KIR KM:COM KN:KNA ' +
    'KP:PRK KR:KOR KW:KWT KY:CYM KZ:KAZ LA:LAO LB:LBN LC:LCA LI:LIE LK:LKA LR:LBR LS:LSO LT:LTU LU:LUX LV:LVA ' +
    'LY:LBY MA:MAR MC:MCO MD:MDA ME:MNE MF:MAF MG:MDG MH:MHL MK:MKD ML:MLI MM:MMR MN:MNG MO:MAC MP:MNP MQ:MTQ ' +
    'MR:MRT MS:MSR MT:MLT MU:MUS MV:MDV MW:MWI MX:MEX MY:MYS MZ:MOZ NA:NAM NC:NCL NE:NER NF:NFK NG:NGA NI:NIC ' +
    'NL:NLD NO:NOR NP:NPL NR:NRU NU:NIU NZ:NZL OM:OMN PA:PAN PE:PER PF:PYF PG:PNG PH:PHL PK:PAK PL:POL PM:SPM ' +
    'PN:PCN PR:PRI PS:PSE PT:PRT PW:PLW PY:PRY QA:QAT RE:REU RO:ROU RS:SRB RU:RUS RW:RWA SA:SAU SB:SLB SC:SYC ' +
    'SD:SDN SE:SWE SG:SGP SH:SHN SI:SVN SJ:SJM SK:SVK SL:SLE SM:SMR SN:SEN SO:SOM SR:SUR SS:SSD ST:STP SV:SLV ' +
    'SX:SXM SY:SYR SZ:SWZ TC:TCA TD:TCD TF:ATF TG:TGO TH:THA TJ:TJK TK:TKL TL:TLS TM:TKM TN:TUN TO:TON TR:TUR ' +
    'TT:TTO TV:TUV TW:TWN TZ:TZA UA:UKR UG:UGA UM:UMI US:USA UY:URY UZ:UZB VA:VAT VC:VCT VE:VEN VG:VGB VI:VIR ' +
    'VN:VNM VU:VUT WF:WLF WS:WSM XK:XKX YE:YEM YT:MYT ZA:ZAF ZM:ZMB ZW:ZWE'
  )
    .split(' ')
    .map((p) => p.split(':') as [string, string]),
);

/** The UK's home nations — flairs of their own, with no ISO alpha-3. */
const HOME_NATIONS: Record<string, { code: string; flag: string }> = {
  england: { code: 'ENG', flag: 'gb-eng' },
  scotland: { code: 'SCO', flag: 'gb-sct' },
  wales: { code: 'WAL', flag: 'gb-wls' },
  'northern ireland': { code: 'NIR', flag: 'gb-nir' },
};

/**
 * Spellings that are not ICU's English region name (normalised, see
 * {@link norm}) → alpha-2. Older and official forms, and the short ones.
 */
const ALIASES: Record<string, string> = {
  usa: 'US',
  'united states of america': 'US',
  us: 'US',
  uk: 'GB',
  'great britain': 'GB',
  britain: 'GB',
  'united kingdom of great britain and northern ireland': 'GB',
  'czech republic': 'CZ',
  turkey: 'TR',
  turkiye: 'TR',
  'korea republic of': 'KR',
  'republic of korea': 'KR',
  korea: 'KR',
  'korea south': 'KR',
  'korea democratic peoples republic of': 'KP',
  'russian federation': 'RU',
  'ivory coast': 'CI',
  'cote divoire': 'CI',
  macedonia: 'MK',
  'macedonia the former yugoslav republic of': 'MK',
  'republic of north macedonia': 'MK',
  'viet nam': 'VN',
  'iran islamic republic of': 'IR',
  'moldova republic of': 'MD',
  'republic of moldova': 'MD',
  'bolivia plurinational state of': 'BO',
  'venezuela bolivarian republic of': 'VE',
  'tanzania united republic of': 'TZ',
  'syrian arab republic': 'SY',
  'lao peoples democratic republic': 'LA',
  'brunei darussalam': 'BN',
  'palestine state of': 'PS',
  palestine: 'PS',
  'holy see': 'VA',
  'vatican city': 'VA',
  'taiwan province of china': 'TW',
  'chinese taipei': 'TW',
  'hong kong sar china': 'HK',
  'macao sar china': 'MO',
  macau: 'MO',
  swaziland: 'SZ',
  'cape verde': 'CV',
  'east timor': 'TL',
  burma: 'MM',
  'the netherlands': 'NL',
  holland: 'NL',
  'bosnia herzegovina': 'BA',
  'bosnia': 'BA',
  'trinidad tobago': 'TT',
  'congo democratic republic of the': 'CD',
  'democratic republic of the congo': 'CD',
  'congo kinshasa': 'CD',
  'congo brazzaville': 'CG',
  'republic of the congo': 'CG',
  'micronesia federated states of': 'FM',
  'st kitts and nevis': 'KN',
  'st lucia': 'LC',
  'st vincent and the grenadines': 'VC',
  'sao tome and principe': 'ST',
  'falkland islands malvinas': 'FK',
  'virgin islands british': 'VG',
  'virgin islands us': 'VI',
  'curacao': 'CW',
  'reunion': 'RE',
  'aland islands': 'AX',
  'saint barthelemy': 'BL',
};

/** Lower case, no accents or punctuation, "&" as "and", no leading "the". */
function norm(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the /, '');
}

let byName: Map<string, string> | null = null;
/** Normalised English name → alpha-2, built once from ICU plus the aliases. */
function names(): Map<string, string> {
  if (byName) return byName;
  const m = new Map<string, string>();
  try {
    const dn = new Intl.DisplayNames(['en'], { type: 'region' });
    for (const iso2 of Object.keys(ISO3)) {
      const n = dn.of(iso2);
      if (n && n !== iso2) m.set(norm(n), iso2);
    }
  } catch {
    /* no ICU region names: the aliases still work */
  }
  for (const [k, v] of Object.entries(ALIASES)) m.set(norm(k), v);
  byName = m;
  return m;
}

/** A country from one name, or undefined when it is not one we know. */
export function countryFromName(raw: string): IrCountry | undefined {
  const name = (raw || '').trim();
  if (!name) return undefined;
  const key = norm(name);
  if (!key) return undefined;
  const home = HOME_NATIONS[key];
  if (home) return { code: home.code, iso2: 'gb', flag: home.flag, name };
  const iso2 = names().get(key);
  const iso3 = iso2 ? ISO3[iso2] : undefined;
  return iso2 && iso3 ? { code: iso3, iso2: iso2.toLowerCase(), flag: iso2.toLowerCase(), name } : undefined;
}

/**
 * The driver's country: their flair, else a club whose name is a country.
 * Undefined when neither names one (no flair, a non-country flair, a regional
 * club, an anonymised fixture).
 */
export function irCountryOf(flairName: string, clubName: string): IrCountry | undefined {
  return countryFromName(flairName) ?? countryFromName(clubName);
}
