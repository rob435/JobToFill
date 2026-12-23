/*
 * JobToFill — country and region data used to match <select> options such as
 * "US" / "USA" / "United States of America" or "CA" / "California".
 */
(function (root) {
  'use strict';
  const JTF = (root.JTF = root.JTF || {});

  // [ISO 3166-1 alpha-2, alpha-3, English name, ...aliases]
  // prettier-ignore
  const COUNTRIES = [
    ['AF', 'AFG', 'Afghanistan'], ['AX', 'ALA', 'Åland Islands', 'Aland Islands'], ['AL', 'ALB', 'Albania'],
    ['DZ', 'DZA', 'Algeria'], ['AS', 'ASM', 'American Samoa'], ['AD', 'AND', 'Andorra'], ['AO', 'AGO', 'Angola'],
    ['AI', 'AIA', 'Anguilla'], ['AQ', 'ATA', 'Antarctica'], ['AG', 'ATG', 'Antigua and Barbuda'],
    ['AR', 'ARG', 'Argentina'], ['AM', 'ARM', 'Armenia'], ['AW', 'ABW', 'Aruba'], ['AU', 'AUS', 'Australia'],
    ['AT', 'AUT', 'Austria', 'Österreich'], ['AZ', 'AZE', 'Azerbaijan'], ['BS', 'BHS', 'Bahamas', 'The Bahamas'],
    ['BH', 'BHR', 'Bahrain'], ['BD', 'BGD', 'Bangladesh'], ['BB', 'BRB', 'Barbados'], ['BY', 'BLR', 'Belarus'],
    ['BE', 'BEL', 'Belgium'], ['BZ', 'BLZ', 'Belize'], ['BJ', 'BEN', 'Benin'], ['BM', 'BMU', 'Bermuda'],
    ['BT', 'BTN', 'Bhutan'], ['BO', 'BOL', 'Bolivia', 'Bolivia, Plurinational State of'],
    ['BQ', 'BES', 'Bonaire, Sint Eustatius and Saba', 'Caribbean Netherlands'],
    ['BA', 'BIH', 'Bosnia and Herzegovina'], ['BW', 'BWA', 'Botswana'], ['BV', 'BVT', 'Bouvet Island'],
    ['BR', 'BRA', 'Brazil', 'Brasil'], ['IO', 'IOT', 'British Indian Ocean Territory'],
    ['BN', 'BRN', 'Brunei', 'Brunei Darussalam'], ['BG', 'BGR', 'Bulgaria'], ['BF', 'BFA', 'Burkina Faso'],
    ['BI', 'BDI', 'Burundi'], ['CV', 'CPV', 'Cabo Verde', 'Cape Verde'], ['KH', 'KHM', 'Cambodia'],
    ['CM', 'CMR', 'Cameroon'], ['CA', 'CAN', 'Canada'], ['KY', 'CYM', 'Cayman Islands'],
    ['CF', 'CAF', 'Central African Republic'], ['TD', 'TCD', 'Chad'], ['CL', 'CHL', 'Chile'],
    ['CN', 'CHN', 'China', "People's Republic of China", 'PRC'], ['CX', 'CXR', 'Christmas Island'],
    ['CC', 'CCK', 'Cocos (Keeling) Islands'], ['CO', 'COL', 'Colombia'], ['KM', 'COM', 'Comoros'],
    ['CG', 'COG', 'Congo', 'Republic of the Congo', 'Congo-Brazzaville'],
    ['CD', 'COD', 'Democratic Republic of the Congo', 'Congo, Democratic Republic of the', 'DR Congo', 'DRC', 'Congo-Kinshasa'],
    ['CK', 'COK', 'Cook Islands'], ['CR', 'CRI', 'Costa Rica'], ['CI', 'CIV', "Côte d'Ivoire", 'Ivory Coast', "Cote d'Ivoire"],
    ['HR', 'HRV', 'Croatia'], ['CU', 'CUB', 'Cuba'], ['CW', 'CUW', 'Curaçao', 'Curacao'], ['CY', 'CYP', 'Cyprus'],
    ['CZ', 'CZE', 'Czechia', 'Czech Republic'], ['DK', 'DNK', 'Denmark'], ['DJ', 'DJI', 'Djibouti'],
    ['DM', 'DMA', 'Dominica'], ['DO', 'DOM', 'Dominican Republic'], ['EC', 'ECU', 'Ecuador'], ['EG', 'EGY', 'Egypt'],
    ['SV', 'SLV', 'El Salvador'], ['GQ', 'GNQ', 'Equatorial Guinea'], ['ER', 'ERI', 'Eritrea'],
    ['EE', 'EST', 'Estonia'], ['SZ', 'SWZ', 'Eswatini', 'Swaziland'], ['ET', 'ETH', 'Ethiopia'],
    ['FK', 'FLK', 'Falkland Islands', 'Falkland Islands (Malvinas)'], ['FO', 'FRO', 'Faroe Islands'], ['FJ', 'FJI', 'Fiji'],
    ['FI', 'FIN', 'Finland'], ['FR', 'FRA', 'France'], ['GF', 'GUF', 'French Guiana'], ['PF', 'PYF', 'French Polynesia'],
    ['TF', 'ATF', 'French Southern Territories'], ['GA', 'GAB', 'Gabon'], ['GM', 'GMB', 'Gambia', 'The Gambia'],
    ['GE', 'GEO', 'Georgia'], ['DE', 'DEU', 'Germany', 'Deutschland'], ['GH', 'GHA', 'Ghana'], ['GI', 'GIB', 'Gibraltar'],
    ['GR', 'GRC', 'Greece'], ['GL', 'GRL', 'Greenland'], ['GD', 'GRD', 'Grenada'], ['GP', 'GLP', 'Guadeloupe'],
    ['GU', 'GUM', 'Guam'], ['GT', 'GTM', 'Guatemala'], ['GG', 'GGY', 'Guernsey'], ['GN', 'GIN', 'Guinea'],
    ['GW', 'GNB', 'Guinea-Bissau'], ['GY', 'GUY', 'Guyana'], ['HT', 'HTI', 'Haiti'],
    ['HM', 'HMD', 'Heard Island and McDonald Islands'], ['VA', 'VAT', 'Holy See', 'Vatican City'],
    ['HN', 'HND', 'Honduras'], ['HK', 'HKG', 'Hong Kong'], ['HU', 'HUN', 'Hungary'], ['IS', 'ISL', 'Iceland'],
    ['IN', 'IND', 'India'], ['ID', 'IDN', 'Indonesia'], ['IR', 'IRN', 'Iran', 'Iran, Islamic Republic of'],
    ['IQ', 'IRQ', 'Iraq'], ['IE', 'IRL', 'Ireland', 'Republic of Ireland'], ['IM', 'IMN', 'Isle of Man'],
    ['IL', 'ISR', 'Israel'], ['IT', 'ITA', 'Italy', 'Italia'], ['JM', 'JAM', 'Jamaica'], ['JP', 'JPN', 'Japan'],
    ['JE', 'JEY', 'Jersey'], ['JO', 'JOR', 'Jordan'], ['KZ', 'KAZ', 'Kazakhstan'], ['KE', 'KEN', 'Kenya'],
    ['KI', 'KIR', 'Kiribati'], ['KP', 'PRK', 'North Korea', "Korea, Democratic People's Republic of"],
    ['KR', 'KOR', 'South Korea', 'Korea, Republic of', 'Republic of Korea', 'Korea'], ['KW', 'KWT', 'Kuwait'],
    ['KG', 'KGZ', 'Kyrgyzstan'], ['LA', 'LAO', 'Laos', "Lao People's Democratic Republic"], ['LV', 'LVA', 'Latvia'],
    ['LB', 'LBN', 'Lebanon'], ['LS', 'LSO', 'Lesotho'], ['LR', 'LBR', 'Liberia'], ['LY', 'LBY', 'Libya'],
    ['LI', 'LIE', 'Liechtenstein'], ['LT', 'LTU', 'Lithuania'], ['LU', 'LUX', 'Luxembourg'], ['MO', 'MAC', 'Macao', 'Macau'],
    ['MG', 'MDG', 'Madagascar'], ['MW', 'MWI', 'Malawi'], ['MY', 'MYS', 'Malaysia'], ['MV', 'MDV', 'Maldives'],
    ['ML', 'MLI', 'Mali'], ['MT', 'MLT', 'Malta'], ['MH', 'MHL', 'Marshall Islands'], ['MQ', 'MTQ', 'Martinique'],
    ['MR', 'MRT', 'Mauritania'], ['MU', 'MUS', 'Mauritius'], ['YT', 'MYT', 'Mayotte'], ['MX', 'MEX', 'Mexico', 'México'],
    ['FM', 'FSM', 'Micronesia', 'Micronesia, Federated States of'], ['MD', 'MDA', 'Moldova', 'Moldova, Republic of'],
    ['MC', 'MCO', 'Monaco'], ['MN', 'MNG', 'Mongolia'], ['ME', 'MNE', 'Montenegro'], ['MS', 'MSR', 'Montserrat'],
    ['MA', 'MAR', 'Morocco'], ['MZ', 'MOZ', 'Mozambique'], ['MM', 'MMR', 'Myanmar', 'Burma'], ['NA', 'NAM', 'Namibia'],
    ['NR', 'NRU', 'Nauru'], ['NP', 'NPL', 'Nepal'], ['NL', 'NLD', 'Netherlands', 'The Netherlands', 'Holland'],
    ['NC', 'NCL', 'New Caledonia'], ['NZ', 'NZL', 'New Zealand'], ['NI', 'NIC', 'Nicaragua'], ['NE', 'NER', 'Niger'],
    ['NG', 'NGA', 'Nigeria'], ['NU', 'NIU', 'Niue'], ['NF', 'NFK', 'Norfolk Island'], ['MK', 'MKD', 'North Macedonia', 'Macedonia'],
    ['MP', 'MNP', 'Northern Mariana Islands'], ['NO', 'NOR', 'Norway'], ['OM', 'OMN', 'Oman'], ['PK', 'PAK', 'Pakistan'],
    ['PW', 'PLW', 'Palau'], ['PS', 'PSE', 'Palestine', 'State of Palestine'], ['PA', 'PAN', 'Panama'],
    ['PG', 'PNG', 'Papua New Guinea'], ['PY', 'PRY', 'Paraguay'], ['PE', 'PER', 'Peru'], ['PH', 'PHL', 'Philippines'],
    ['PN', 'PCN', 'Pitcairn'], ['PL', 'POL', 'Poland', 'Polska'], ['PT', 'PRT', 'Portugal'], ['PR', 'PRI', 'Puerto Rico'],
    ['QA', 'QAT', 'Qatar'], ['RE', 'REU', 'Réunion', 'Reunion'], ['RO', 'ROU', 'Romania'],
    ['RU', 'RUS', 'Russia', 'Russian Federation'], ['RW', 'RWA', 'Rwanda'], ['BL', 'BLM', 'Saint Barthélemy'],
    ['SH', 'SHN', 'Saint Helena, Ascension and Tristan da Cunha', 'Saint Helena'], ['KN', 'KNA', 'Saint Kitts and Nevis'],
    ['LC', 'LCA', 'Saint Lucia'], ['MF', 'MAF', 'Saint Martin'], ['PM', 'SPM', 'Saint Pierre and Miquelon'],
    ['VC', 'VCT', 'Saint Vincent and the Grenadines'], ['WS', 'WSM', 'Samoa'], ['SM', 'SMR', 'San Marino'],
    ['ST', 'STP', 'Sao Tome and Principe'], ['SA', 'SAU', 'Saudi Arabia'], ['SN', 'SEN', 'Senegal'], ['RS', 'SRB', 'Serbia'],
    ['SC', 'SYC', 'Seychelles'], ['SL', 'SLE', 'Sierra Leone'], ['SG', 'SGP', 'Singapore'], ['SX', 'SXM', 'Sint Maarten'],
    ['SK', 'SVK', 'Slovakia'], ['SI', 'SVN', 'Slovenia'], ['SB', 'SLB', 'Solomon Islands'], ['SO', 'SOM', 'Somalia'],
    ['ZA', 'ZAF', 'South Africa'], ['GS', 'SGS', 'South Georgia and the South Sandwich Islands'], ['SS', 'SSD', 'South Sudan'],
    ['ES', 'ESP', 'Spain', 'España'], ['LK', 'LKA', 'Sri Lanka'], ['SD', 'SDN', 'Sudan'], ['SR', 'SUR', 'Suriname'],
    ['SJ', 'SJM', 'Svalbard and Jan Mayen'], ['SE', 'SWE', 'Sweden'], ['CH', 'CHE', 'Switzerland', 'Schweiz', 'Suisse'],
    ['SY', 'SYR', 'Syria', 'Syrian Arab Republic'], ['TW', 'TWN', 'Taiwan'], ['TJ', 'TJK', 'Tajikistan'],
    ['TZ', 'TZA', 'Tanzania', 'Tanzania, United Republic of'], ['TH', 'THA', 'Thailand'], ['TL', 'TLS', 'Timor-Leste', 'East Timor'],
    ['TG', 'TGO', 'Togo'], ['TK', 'TKL', 'Tokelau'], ['TO', 'TON', 'Tonga'], ['TT', 'TTO', 'Trinidad and Tobago'],
    ['TN', 'TUN', 'Tunisia'], ['TR', 'TUR', 'Turkey', 'Türkiye', 'Turkiye'], ['TM', 'TKM', 'Turkmenistan'],
    ['TC', 'TCA', 'Turks and Caicos Islands'], ['TV', 'TUV', 'Tuvalu'], ['UG', 'UGA', 'Uganda'], ['UA', 'UKR', 'Ukraine'],
    ['AE', 'ARE', 'United Arab Emirates', 'UAE'],
    ['GB', 'GBR', 'United Kingdom', 'UK', 'U.K.', 'Great Britain', 'Britain', 'England', 'Scotland', 'Wales', 'Northern Ireland',
      'United Kingdom of Great Britain and Northern Ireland'],
    ['US', 'USA', 'United States', 'United States of America', 'U.S.', 'U.S.A.', 'America'],
    ['UM', 'UMI', 'United States Minor Outlying Islands'], ['UY', 'URY', 'Uruguay'], ['UZ', 'UZB', 'Uzbekistan'],
    ['VU', 'VUT', 'Vanuatu'], ['VE', 'VEN', 'Venezuela', 'Venezuela, Bolivarian Republic of'], ['VN', 'VNM', 'Vietnam', 'Viet Nam'],
    ['VG', 'VGB', 'British Virgin Islands', 'Virgin Islands, British'], ['VI', 'VIR', 'U.S. Virgin Islands', 'Virgin Islands, U.S.'],
    ['WF', 'WLF', 'Wallis and Futuna'], ['EH', 'ESH', 'Western Sahara'], ['YE', 'YEM', 'Yemen'], ['ZM', 'ZMB', 'Zambia'],
    ['ZW', 'ZWE', 'Zimbabwe'], ['XK', 'XKX', 'Kosovo'],
  ];

  // [code, name, ...aliases] keyed by ISO alpha-2 country code.
  // prettier-ignore
  const REGIONS = {
    US: [
      ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'], ['CA', 'California'], ['CO', 'Colorado'],
      ['CT', 'Connecticut'], ['DE', 'Delaware'], ['DC', 'District of Columbia', 'Washington DC', 'Washington D.C.'],
      ['FL', 'Florida'], ['GA', 'Georgia'], ['HI', 'Hawaii'], ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'],
      ['IA', 'Iowa'], ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'], ['MD', 'Maryland'],
      ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'], ['MS', 'Mississippi'], ['MO', 'Missouri'],
      ['MT', 'Montana'], ['NE', 'Nebraska'], ['NV', 'Nevada'], ['NH', 'New Hampshire'], ['NJ', 'New Jersey'],
      ['NM', 'New Mexico'], ['NY', 'New York'], ['NC', 'North Carolina'], ['ND', 'North Dakota'], ['OH', 'Ohio'],
      ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'], ['SC', 'South Carolina'],
      ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'], ['UT', 'Utah'], ['VT', 'Vermont'], ['VA', 'Virginia'],
      ['WA', 'Washington'], ['WV', 'West Virginia'], ['WI', 'Wisconsin'], ['WY', 'Wyoming'], ['PR', 'Puerto Rico'],
      ['GU', 'Guam'], ['VI', 'U.S. Virgin Islands', 'Virgin Islands'], ['AS', 'American Samoa'],
      ['MP', 'Northern Mariana Islands'], ['AA', 'Armed Forces Americas'], ['AE', 'Armed Forces Europe'],
      ['AP', 'Armed Forces Pacific'],
    ],
    CA: [
      ['AB', 'Alberta'], ['BC', 'British Columbia'], ['MB', 'Manitoba'], ['NB', 'New Brunswick'],
      ['NL', 'Newfoundland and Labrador', 'Newfoundland'], ['NS', 'Nova Scotia'], ['NT', 'Northwest Territories'],
      ['NU', 'Nunavut'], ['ON', 'Ontario'], ['PE', 'Prince Edward Island'], ['QC', 'Quebec', 'Québec'],
      ['SK', 'Saskatchewan'], ['YT', 'Yukon'],
    ],
    AU: [
      ['ACT', 'Australian Capital Territory'], ['NSW', 'New South Wales'], ['NT', 'Northern Territory'],
      ['QLD', 'Queensland'], ['SA', 'South Australia'], ['TAS', 'Tasmania'], ['VIC', 'Victoria'], ['WA', 'Western Australia'],
    ],
  };

  // Nationalities, so "British" finds the United Kingdom in a list of countries.
  const DEMONYMS =
    'GB:British,English,Scottish,Welsh,Northern Irish;US:American;IE:Irish;FR:French;DE:German;ES:Spanish;IT:Italian;' +
    'PT:Portuguese;NL:Dutch;BE:Belgian;CH:Swiss;AT:Austrian;SE:Swedish;NO:Norwegian;DK:Danish;FI:Finnish;IS:Icelandic;' +
    'PL:Polish;CZ:Czech;SK:Slovak;HU:Hungarian;RO:Romanian;BG:Bulgarian;GR:Greek;CY:Cypriot;MT:Maltese;HR:Croatian;' +
    'SI:Slovenian;RS:Serbian;AL:Albanian;UA:Ukrainian;RU:Russian;LT:Lithuanian;LV:Latvian;EE:Estonian;LU:Luxembourgish;' +
    'TR:Turkish;IL:Israeli;LB:Lebanese;JO:Jordanian;SA:Saudi,Saudi Arabian;AE:Emirati;QA:Qatari;EG:Egyptian;MA:Moroccan;' +
    'NG:Nigerian;GH:Ghanaian;KE:Kenyan;ZA:South African;ET:Ethiopian;UG:Ugandan;ZW:Zimbabwean;IN:Indian;PK:Pakistani;' +
    'BD:Bangladeshi;LK:Sri Lankan;NP:Nepalese,Nepali;CN:Chinese;HK:Hongkonger;TW:Taiwanese;JP:Japanese;' +
    'KR:South Korean,Korean;SG:Singaporean;MY:Malaysian;ID:Indonesian;TH:Thai;VN:Vietnamese;PH:Filipino;' +
    'AU:Australian;NZ:New Zealander;CA:Canadian;MX:Mexican;BR:Brazilian;AR:Argentine,Argentinian;CL:Chilean;' +
    'CO:Colombian;PE:Peruvian;IR:Iranian;GE:Georgian;AM:Armenian;JM:Jamaican;CU:Cuban;SY:Syrian;KP:North Korean;' +
    'BY:Belarusian;VE:Venezuelan;IQ:Iraqi;AF:Afghan;SD:Sudanese;MM:Burmese;YE:Yemeni;LY:Libyan';

  // International dialling codes (ITU), so a "Country/Region Code" list gets the right "United Kingdom (+44)".
  // prettier-ignore
  const DIAL =
    'AF93 AX358 AL355 DZ213 AS1 AD376 AO244 AI1 AQ672 AG1 AR54 AM374 AW297 AU61 AT43 AZ994 BS1 BH973 BD880 BB1 BY375 ' +
    'BE32 BZ501 BJ229 BM1 BT975 BO591 BQ599 BA387 BW267 BV47 BR55 IO246 BN673 BG359 BF226 BI257 CV238 KH855 CM237 CA1 ' +
    'KY1 CF236 TD235 CL56 CN86 CX61 CC61 CO57 KM269 CG242 CD243 CK682 CR506 CI225 HR385 CU53 CW599 CY357 CZ420 DK45 ' +
    'DJ253 DM1 DO1 EC593 EG20 SV503 GQ240 ER291 EE372 SZ268 ET251 FK500 FO298 FJ679 FI358 FR33 GF594 PF689 TF262 GA241 ' +
    'GM220 GE995 DE49 GH233 GI350 GR30 GL299 GD1 GP590 GU1 GT502 GG44 GN224 GW245 GY592 HT509 HM672 VA39 HN504 HK852 ' +
    'HU36 IS354 IN91 ID62 IR98 IQ964 IE353 IM44 IL972 IT39 JM1 JP81 JE44 JO962 KZ7 KE254 KI686 KP850 KR82 KW965 KG996 ' +
    'LA856 LV371 LB961 LS266 LR231 LY218 LI423 LT370 LU352 MO853 MG261 MW265 MY60 MV960 ML223 MT356 MH692 MQ596 MR222 ' +
    'MU230 YT262 MX52 FM691 MD373 MC377 MN976 ME382 MS1 MA212 MZ258 MM95 NA264 NR674 NP977 NL31 NC687 NZ64 NI505 NE227 ' +
    'NG234 NU683 NF672 MK389 MP1 NO47 OM968 PK92 PW680 PS970 PA507 PG675 PY595 PE51 PH63 PN64 PL48 PT351 PR1 QA974 ' +
    'RE262 RO40 RU7 RW250 BL590 SH290 KN1 LC1 MF590 PM508 VC1 WS685 SM378 ST239 SA966 SN221 RS381 SC248 SL232 SG65 SX1 ' +
    'SK421 SI386 SB677 SO252 ZA27 GS500 SS211 ES34 LK94 SD249 SR597 SJ47 SE46 CH41 SY963 TW886 TJ992 TZ255 TH66 TL670 ' +
    'TG228 TK690 TO676 TT1 TN216 TR90 TM993 TC1 TV688 UG256 UA380 AE971 GB44 US1 UM1 UY598 UZ998 VU678 VE58 VN84 VG1 ' +
    'VI1 WF681 EH212 YE967 ZM260 ZW263 XK383';
  // The country a shared code stands for when nothing else says: +1 is the US, not Canada; +44 the UK, not Jersey.
  const DIAL_HOME = 'US RU GB NO AU IT FI RE GP CW MA NF FK NZ'.split(' ');

  const norm = (s) => JTF.util.normalize(s);

  let dialIndex = null;
  function dials() {
    if (dialIndex) return dialIndex;
    dialIndex = { byCountry: new Map(), byCode: new Map() };
    for (const entry of DIAL.split(' ')) {
      const iso2 = entry.slice(0, 2);
      const code = entry.slice(2);
      dialIndex.byCountry.set(iso2, code);
      if (!dialIndex.byCode.has(code)) dialIndex.byCode.set(code, []);
      dialIndex.byCode.get(code).push(iso2);
    }
    return dialIndex;
  }

  /** The dialling code of a country (name, alias or code), without the "+": "United Kingdom" -> "44". */
  function dialCode(country) {
    const row = findCountry(country);
    return (row && dials().byCountry.get(row[0])) || '';
  }

  /** The country (ISO alpha-2) a dialling code stands for on its own: "1" -> "US", "44" -> "GB". */
  function countryOfDial(code) {
    const list = dials().byCode.get(String(code || '').replace(/\D/g, '')) || [];
    return list.find((c) => DIAL_HOME.includes(c)) || list[0] || '';
  }

  // Where the 0 a number starts with at home is part of it, and so dialled after the country code too: Italy, San
  // Marino and the Vatican ("+39 06 6988 3145"), Côte d'Ivoire and the Republic of the Congo.
  const ZERO_KEPT = new Set(['39', '378', '379', '225', '242']);

  /**
   * A number written the way it is dialled at home, as it goes after its country code: the trunk 0 is left out
   * ("07700 900123" after +44 is "7700 900123", "(0)20 7946 0958" is "20 7946 0958"). A mask such as
   * "+{44} 0000 000000" takes "+44 07700 900123" as "+44 0770 090012".
   */
  function afterCode(number, code) {
    const n = String(number || '').trim();
    if (ZERO_KEPT.has(String(code || '').replace(/\D/g, '')) || !/^\(?0\)?\s*[1-9]/.test(n)) return n;
    return n.replace(/^\(?0\)?\s*/, '');
  }

  /** "+44 7700 900123" or "0044 7700…" -> { code: "44", national: "7700 900123" }; null for a national number. */
  function splitPhone(number) {
    const m = String(number || '')
      .trim()
      .match(/^(?:\+|00)\s*(\d[\d\s().-]*)$/);
    if (!m) return null;
    const digits = m[1].replace(/\D/g, '');
    for (let n = 3; n >= 1; n--) {
      const code = digits.slice(0, n);
      if (!dials().byCode.has(code)) continue;
      // Drop the code (and what separates it) from the number as written.
      let seen = 0;
      let i = 0;
      const rest = m[1];
      while (i < rest.length && seen < n) if (/\d/.test(rest[i++])) seen++;
      // "+44 (0)7700 900123": the trunk zero in brackets is not dialled from abroad.
      const national = rest
        .slice(i)
        .replace(/^[\s.-]*\(0\)/, '')
        .replace(/^[\s().-]+/, '')
        .trim();
      return { code, national };
    }
    return null;
  }

  let countryIndex = null;
  function index() {
    if (countryIndex) return countryIndex;
    countryIndex = new Map();
    for (const row of COUNTRIES) {
      for (const key of row) countryIndex.set(norm(key), row);
    }
    const byCode = new Map(COUNTRIES.map((row) => [row[0], row]));
    for (const entry of DEMONYMS.split(';')) {
      const [code, names] = entry.split(':');
      for (const name of names.split(','))
        if (!countryIndex.has(norm(name))) countryIndex.set(norm(name), byCode.get(code));
    }
    return countryIndex;
  }

  function demonyms(iso2) {
    const entry = DEMONYMS.split(';').find((e) => e.startsWith(iso2 + ':'));
    return entry ? entry.slice(3).split(',') : [];
  }

  /** Look up a country by code, name or alias. Returns the data row or null. */
  function findCountry(value) {
    if (!value) return null;
    return index().get(norm(value)) || null;
  }

  /** All the ways a <select> might spell the given country, best first. */
  function countryCandidates(value) {
    const row = findCountry(value);
    if (!row) return value ? [String(value)] : [];
    const [iso2, iso3, name, ...aliases] = row;
    const out = [String(value), name, ...aliases, iso2, iso3];
    return [...new Set(out)];
  }

  function findRegion(value, country) {
    if (!value) return null;
    const key = norm(value);
    const row = findCountry(country);
    const tables = row && REGIONS[row[0]] ? [REGIONS[row[0]]] : Object.values(REGIONS);
    for (const table of tables) {
      for (const region of table) {
        if (region.some((r) => norm(r) === key)) return region;
      }
    }
    return null;
  }

  // Codes two countries use: "WA" is Washington, but Western Australia after Perth; "NT" the Northern Territory after
  // Darwin.
  const AU_TOWNS = {
    wa: /^(perth|fremantle|joondalup|mandurah|rockingham|bunbury|geraldton|kalgoorlie|broome|albany)$/,
    nt: /^(darwin|alice springs|palmerston|katherine)$/,
  };
  const australianRegion = (value, town) => !!AU_TOWNS[norm(value)] && AU_TOWNS[norm(value)].test(norm(town));

  /**
   * The country (ISO alpha-2) whose state or province this is: "MA" or "Massachusetts" -> "US", "Ontario" -> "CA";
   * "WA" -> "US", except after an Australian town (`town`: "Perth, WA").
   */
  function regionCountry(value, town) {
    const key = norm(value);
    if (!key) return null;
    if (australianRegion(value, town)) return 'AU';
    for (const [code, table] of Object.entries(REGIONS))
      if (table.some((region) => region.some((r) => norm(r) === key))) return code;
    return null;
  }

  function regionCandidates(value, country) {
    const region = findRegion(value, country);
    if (!region) return value ? [String(value)] : [];
    const [code, name, ...aliases] = region;
    return [...new Set([String(value), name, ...aliases, code])];
  }

  // EU and EEA members (plus Switzerland): "EU / EEA citizen", "European citizen".
  const EUROPEAN = new Set(
    'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO CH'.split(' '),
  );

  /**
   * Every nationality of a dual national ("British, Irish", "British and Iranian", "British / Iranian") as country
   * rows; one row when the whole text is a country ("Trinidad and Tobago").
   */
  function nationalities(value) {
    const rows = [];
    for (const part of String(value || '').split(/\s*[,;/&+]\s*/)) {
      const whole = findCountry(part.trim());
      if (whole) rows.push(whole);
      else for (const w of part.split(/\s+(?:and|or)\s+/i)) rows.push(findCountry(w.trim()));
    }
    return [...new Map(rows.filter(Boolean).map((row) => [row[0], row])).values()];
  }

  // Hypersonica's "…candidates must hold citizenship of an EU or NATO member state."
  const NATO = new Set(
    'AL BE BG CA HR CZ DK EE FI FR DE GR HU IS IT LV LT LU ME NL MK NO PL PT RO SK SI ES SE TR GB US'.split(' '),
  );

  /** The words a list of citizenship options may use for a nationality (or two): names, demonyms, "EU", "NATO". */
  function citizenWords(value) {
    const rows = nationalities(value);
    const words = rows.length === 1 ? countryCandidates(value) : [];
    for (const row of rows) {
      words.push(...row.slice(2), row[0], row[1], ...demonyms(row[0]));
      if (EUROPEAN.has(row[0])) words.push('EU', 'EEA', 'European', 'European Union');
      if (NATO.has(row[0])) words.push('NATO');
    }
    return [...new Set(words.map(norm).filter(Boolean))];
  }

  // Under comprehensive US sanctions (OFAC; export-control country groups E:1 and E:2), as forms list them, and the
  // occupied regions of Ukraine they add ("…or the Crimea, Donetsk, Luhansk, Zaporizhzhia, or Kherson regions").
  const SANCTIONED = ['CU', 'IR', 'KP', 'SY'];
  // prettier-ignore
  const OCCUPIED = [
    ['Crimea', /\bcrim(ea|ean|ia)\b|\bkrym\b|\bsevastopol\b|\bsimferopol\b/],
    ['Donetsk', /\bdonet[sz]k\b|\bdnr\b/],
    ['Luhansk', /\blu[hg]ansk\b|\blnr\b/],
    ['Zaporizhzhia', /\bzapor[io]z?h/],
    ['Kherson', /\bkherson\b/],
  ];
  // What sanctions questions ask about beyond those (Russia and Belarus, Venezuela, other OFAC programmes): living in
  // one, or holding its nationality, leaves "none of the above" and its follow-up for you.
  const SANCTIONS_WATCH = new Set([...SANCTIONED, ...'RU BY VE MM SD SS IQ LY SO YE ZW NI LB ML CF CD'.split(' ')]);

  /** The occupied regions of Ukraine a (normalised) text names: ["Crimea", "Donetsk"]. */
  function occupiedRegions(text) {
    const t = norm(text);
    return OCCUPIED.filter(([, re]) => re.test(t)).map(([name]) => name);
  }

  let nameIndex = null;
  /** Country names and aliases a sentence can name (not codes or demonyms, which read as ordinary words). */
  function names() {
    if (nameIndex) return nameIndex;
    nameIndex = [];
    for (const row of COUNTRIES)
      for (const key of row.slice(2)) {
        const n = norm(key);
        if (n.length >= 4) nameIndex.push([' ' + n + ' ', row[0]]);
      }
    // "UK", "U.S.", "USA", "the US" (never "us" on its own), "the EU", "EEA".
    nameIndex.push(
      [' uk ', 'GB'],
      [' u k ', 'GB'],
      [' usa ', 'US'],
      [' u s ', 'US'],
      [' u s a ', 'US'],
      [' the us ', 'US'],
      // "US work authorization", "US citizen", "US-based": the country, not the pronoun.
      ...[
        'work',
        'employment',
        'visa',
        'citizen',
        'citizenship',
        'based',
        'person',
        'green card',
        'passport',
        'national',
        'permanent',
      ].map((w) => [` us ${w}`, 'US']),
      [' eu ', 'EU'],
      [' eea ', 'EU'],
      [' european union ', 'EU'],
      [' european economic area ', 'EU'],
    );
    return nameIndex;
  }

  /**
   * The countries a question names ("…authorized to work in the United States?", "in the UK", "anywhere in the EU"),
   * as ISO codes ('EU' for the EU / EEA). "New Jersey" or "New Mexico" are places in the US, not other countries.
   */
  function countriesNamed(text) {
    const t = ' ' + norm(text) + ' ';
    const out = [];
    for (const [key, code] of names()) {
      const at = t.indexOf(key);
      if (at < 0 || out.includes(code)) continue;
      if (/ new $/.test(t.slice(Math.max(0, at - 4), at + 1))) continue;
      out.push(code);
    }
    return out;
  }

  /** The countries a sentence names by name or nationality: "Are you a British citizen?", "Do you hold US citizenship?" */
  function nationalitiesNamed(text) {
    const t = ' ' + norm(text) + ' ';
    const out = new Set(countriesNamed(text));
    for (const entry of DEMONYMS.split(';')) {
      const [code, names] = entry.split(':');
      if (names.split(',').some((n) => t.includes(' ' + norm(n) + ' '))) out.add(code);
    }
    return [...out];
  }

  // Visas and immigration words that name their country ("H-1B", "Skilled Worker visa", "Blue Card"); "TN" alone
  // only as a whole option.
  const VISA_WORDS = [
    [
      'US',
      /\bh ?1 ?b\d?\b|\bh ?4\b|\b(stem )?opt\b(?! (in|out)\b)|\bcpt\b|\b[fjlo] ?1\b|\be ?3\b|\btn (visa|status)\b|^tn$|\bgreen card\b|\buscis\b|\bead\b|\bi ?9\b|\be ?verify\b|\blawful permanent resident\b/,
    ],
    [
      'GB',
      /\bskilled worker\b|\btier ?[245]\b|\bgraduate (route|visa)\b|\bhigh potential individual\b|\bbrp\b|\bbiometric residence permit\b|\bshare code\b|\b(pre )?settled status\b|\bindefinite leave to remain\b|\bilt?r\b|\beu settlement scheme\b|\bukvi\b|\bcertificate of sponsorship\b|\bglobal talent visa\b|\byouth mobility\b/,
    ],
    ['EU', /\bblue card\b/],
    ['IE', /\bstamp (1g|4)\b|\bcritical skills (employment )?permit\b/],
    ['CA', /\bpgwp\b|\blmia\b/],
    ['AU', /\bsubclass \d{3}\b|\btss visa\b/],
    ['SG', /\bemployment pass\b|\bs pass\b|\bentrepass\b/],
  ];

  /** The countries a sentence's visa words imply: "(e.g. H-1B, OPT)" is about the US, "Tier 4" about the UK. */
  function visaCountries(text) {
    const t = norm(text);
    return VISA_WORDS.filter(([, re]) => re.test(t)).map(([code]) => code);
  }

  // Cities employers name ("our London office", "New York, NY"), each with the places around it within a daily
  // commute: [ISO country, region (UK nation, US state…), city, ...the rest of its metro area].
  // prettier-ignore
  const METROS = [
    ['GB', 'England', 'London', 'Greater London', 'City of London', 'Canary Wharf', 'Westminster', 'Croydon', 'Camden',
      'Islington', 'Hackney', 'Southwark', 'Lambeth', 'Wandsworth', 'Stratford', 'Wimbledon', 'Ealing', 'Harrow', 'Barnet',
      'Bromley', 'Hammersmith', 'Kensington', 'Shoreditch', 'Richmond upon Thames', 'Kingston upon Thames'],
    ['GB', 'England', 'Manchester', 'Greater Manchester', 'Salford', 'Stockport', 'Trafford', 'Oldham', 'Bolton'],
    ['GB', 'England', 'Birmingham', 'Solihull', 'Wolverhampton'], ['GB', 'England', 'Leeds', 'Bradford', 'Wakefield'],
    ['GB', 'England', 'Bristol', 'Bath'], ['GB', 'England', 'Newcastle', 'Newcastle upon Tyne', 'Gateshead'],
    ['GB', 'England', 'Liverpool'], ['GB', 'England', 'Sheffield'], ['GB', 'England', 'Nottingham'],
    ['GB', 'England', 'Leicester'], ['GB', 'England', 'Coventry'], ['GB', 'England', 'Cambridge'],
    ['GB', 'England', 'Oxford'], ['GB', 'England', 'Reading'], ['GB', 'England', 'Cheltenham', 'Gloucester'],
    ['GB', 'England', 'Southampton'], ['GB', 'England', 'Brighton'], ['GB', 'England', 'Milton Keynes'],
    ['GB', 'England', 'York'], ['GB', 'Scotland', 'Glasgow', 'Paisley', 'East Kilbride', 'Clydebank'],
    ['GB', 'Scotland', 'Edinburgh', 'Leith'], ['GB', 'Scotland', 'Aberdeen'], ['GB', 'Scotland', 'Dundee'],
    ['GB', 'Wales', 'Cardiff'], ['GB', 'Wales', 'Swansea'], ['GB', 'Northern Ireland', 'Belfast'],
    ['US', 'NY', 'New York', 'New York City', 'NYC', 'Manhattan', 'Brooklyn', 'Queens', 'Bronx', 'Staten Island',
      'Jersey City', 'Hoboken', 'Newark', 'Stamford', 'Greenwich', 'Rowayton', 'Norwalk', 'White Plains', 'Westchester',
      'Long Island'],
    ['US', 'IL', 'Chicago', 'Evanston'],
    ['US', 'CA', 'San Francisco', 'SF', 'the Bay Area', 'SF Bay Area', 'San Francisco Bay Area', 'Silicon Valley', 'Oakland',
      'Berkeley', 'San Jose', 'Palo Alto', 'Mountain View', 'Menlo Park', 'Sunnyvale', 'Redwood City', 'San Mateo',
      'Cupertino', 'Santa Clara'],
    ['US', 'CA', 'Los Angeles', 'LA', 'Santa Monica', 'Pasadena', 'Culver City', 'El Segundo', 'Torrance', 'Hawthorne',
      'Long Beach', 'Burbank', 'Playa Vista'],
    ['US', 'MA', 'Boston', 'Cambridge', 'Somerville', 'Waltham'], ['US', 'WA', 'Seattle', 'Bellevue', 'Redmond', 'Kirkland'],
    ['US', 'TX', 'Austin'], ['US', 'TX', 'Houston'], ['US', 'TX', 'Dallas', 'Fort Worth', 'Plano', 'Irving'],
    ['US', 'FL', 'Miami', 'Miami Beach', 'Fort Lauderdale'], ['US', 'FL', 'Jupiter', 'West Palm Beach', 'Palm Beach'],
    ['US', 'DC', 'Washington DC', 'Washington D.C.', 'Arlington', 'Alexandria', 'Bethesda', 'McLean', 'Reston'],
    ['US', 'PA', 'Philadelphia'], ['US', 'PA', 'Pittsburgh'], ['US', 'GA', 'Atlanta'], ['US', 'CO', 'Denver', 'Boulder'],
    ['US', 'UT', 'Salt Lake City'], ['US', 'MN', 'Minneapolis', 'Saint Paul', 'St Paul'], ['US', 'NC', 'Charlotte'],
    ['US', 'NC', 'Raleigh', 'Durham', 'Chapel Hill'], ['US', 'AZ', 'Phoenix', 'Scottsdale', 'Tempe'],
    ['US', 'CA', 'San Diego'], ['US', 'NJ', 'Princeton'], ['US', 'MI', 'Detroit'], ['US', 'MD', 'Baltimore'],
    ['US', 'TN', 'Nashville'], ['US', 'OH', 'Columbus'], ['US', 'MO', 'St Louis', 'Saint Louis'],
    ['IE', '', 'Dublin'], ['IE', '', 'Cork'], ['FR', '', 'Paris', 'La Défense'], ['NL', '', 'Amsterdam'],
    ['DE', '', 'Berlin'], ['DE', '', 'Frankfurt', 'Frankfurt am Main'], ['DE', '', 'Munich', 'München'],
    ['DE', '', 'Hamburg'], ['CH', '', 'Zurich', 'Zürich'], ['CH', '', 'Geneva', 'Genève'], ['ES', '', 'Madrid'],
    ['ES', '', 'Barcelona'], ['IT', '', 'Milan', 'Milano'], ['IT', '', 'Rome'], ['SE', '', 'Stockholm'],
    ['DK', '', 'Copenhagen'], ['BE', '', 'Brussels'], ['PL', '', 'Warsaw'], ['AT', '', 'Vienna'], ['PT', '', 'Lisbon'],
    ['NO', '', 'Oslo'], ['FI', '', 'Helsinki'], ['CZ', '', 'Prague'], ['JP', '', 'Tokyo'], ['KR', '', 'Seoul'],
    ['CN', '', 'Shanghai'], ['CN', '', 'Beijing'], ['CN', '', 'Shenzhen'], ['AU', 'NSW', 'Sydney'],
    ['AU', 'VIC', 'Melbourne'], ['CA', 'ON', 'Toronto'], ['CA', 'QC', 'Montreal', 'Montréal'], ['CA', 'BC', 'Vancouver'],
    ['IN', '', 'Bangalore', 'Bengaluru'], ['IN', '', 'Mumbai'], ['IN', '', 'Hyderabad'], ['IN', '', 'Gurgaon', 'Gurugram'],
    ['IN', '', 'New Delhi', 'Delhi'], ['AE', '', 'Dubai'], ['AE', '', 'Abu Dhabi'], ['IL', '', 'Tel Aviv'],
    ['BR', '', 'São Paulo'],
  ];
  const UK_NATIONS = ['England', 'Scotland', 'Wales', 'Northern Ireland'];
  // The UK's postcode areas outside England, and the districts of those that cross a border (Chester's CH5–CH8 and
  // Shrewsbury's SY15–SY25 are in Wales, Berwick's TD15 in England).
  const SCOTTISH_AREAS = new Set('AB DD DG EH FK G HS IV KA KW KY ML PA PH TD ZE'.split(' '));
  const WELSH_AREAS = new Set('CF LD LL NP SA'.split(' '));
  const CROWN_AREAS = new Set('GY JE IM'.split(' '));

  /** The UK nation a postcode is in ("PA34 4LN" is in Scotland), or '' when it isn't a UK postcode. */
  function ukNation(postcode) {
    const m = String(postcode || '')
      .toUpperCase()
      .replace(/\s+/g, '')
      .match(/^([A-Z]{1,2})(\d{1,2})[A-Z]?\d[A-Z]{2}$/);
    if (!m) return '';
    const [, area, digits] = m;
    const district = +digits;
    if (CROWN_AREAS.has(area)) return '';
    if (area === 'BT') return 'Northern Ireland';
    if (area === 'TD' && district === 15) return 'England';
    if (SCOTTISH_AREAS.has(area)) return 'Scotland';
    if (WELSH_AREAS.has(area) || (area === 'CH' && district >= 5 && district <= 8)) return 'Wales';
    if (area === 'SY' && district >= 15 && district <= 25) return 'Wales';
    return 'England';
  }

  let placeIndex = null;
  /** [name, [place…]] for every city, metro area and region a sentence can name, longest name first. */
  function places() {
    if (placeIndex) return placeIndex;
    const byName = new Map();
    const add = (name, place) => byName.set(norm(name), [...(byName.get(norm(name)) || []), place]);
    for (const [country, region, ...names] of METROS)
      for (const n of names) add(n, { type: 'metro', country, region, metro: norm(names[0]) });
    for (const n of UK_NATIONS) add(n, { type: 'region', country: 'GB', region: n });
    for (const [country, table] of Object.entries(REGIONS))
      for (const [code, name] of table)
        if (!/^Armed Forces/.test(name)) add(name, { type: 'region', country, region: code });
    placeIndex = [...byName].sort((a, b) => b[0].length - a[0].length);
    return placeIndex;
  }

  /**
   * The places a sentence names, as { type: metro | region | country, country, region, metro }: "our London office"
   * (London's metro area), "based in Scotland" (a UK nation), "anywhere in the UK"; "Cambridge" both Cambridges. A
   * longer name wins: "New York" is never York, nor "Northern Ireland" Ireland.
   */
  function placesNamed(text) {
    let t = ' ' + norm(text) + ' ';
    const out = [];
    for (const [key, list] of places()) {
      if (!t.includes(' ' + key + ' ')) continue;
      out.push(...list);
      // Every time it's named: "New York, New York" is never York.
      for (let at = t.indexOf(' ' + key + ' '); at >= 0; at = t.indexOf(' ' + key + ' '))
        t = t.slice(0, at + 1) + ' '.repeat(key.length) + t.slice(at + 1 + key.length);
    }
    for (const country of countriesNamed(t)) out.push({ type: 'country', country });
    return out;
  }

  /** A location line's parts: "Hebron, KY", "London / Dallas, TX", "Remote - US". */
  const locationParts = (location) =>
    String(location || '')
      .split(/[,;/|()\n]|\s[-–—]\s/)
      .map((part) => part.trim())
      .filter(Boolean);

  // Offices as much as states: "London, NY" and "London, Washington" name two places.
  const OFFICE_TOO = /^(ny|new york|dc|washington|la)$/;

  /**
   * The American or Canadian state a town is given with ("Hebron, KY", "London, Ontario", "Perth, WA" in Australia), as
   * { country, region }, or null: a country's code after one of its towns ("Berlin, DE", "Mumbai, IN", "Toronto, CA").
   */
  function stateAfter(part, town, whole) {
    if (australianRegion(part, town)) return { country: 'AU', region: norm(part).toUpperCase() };
    if (!town || findCountry(town) || OFFICE_TOO.test(norm(part))) return null;
    const row = findCountry(part);
    for (const country of ['US', 'CA']) {
      const coded = /^[A-Z]{2}$/.test(part);
      const region = REGIONS[country].find((r) => (coded ? r[0] === part : norm(r[1]) === norm(part)));
      if (!region || /^Armed Forces/.test(region[1])) continue;
      // "Tbilisi, Georgia" is the country; "KA, IN" after Bangalore India.
      if (row && (!coded || whole.some((pl) => pl.country === row[0]))) return null;
      return { country, region: region[0] };
    }
    return null;
  }

  /** A location line read: { places, left }, the places it names and the parts that are no town's state. */
  function readLocation(location) {
    const whole = placesNamed(location);
    const places = [];
    const left = [];
    let town = '';
    for (const part of locationParts(location)) {
      const state = stateAfter(part, town, whole);
      town = state ? '' : part;
      if (!state) {
        left.push(part);
        continue;
      }
      const there = placesNamed(left.pop()).filter((p) => p.country === state.country && p.region === state.region);
      places.push(...there, { type: 'region', ...state });
    }
    return places.length ? { places: [...placesNamed(left.join(', ')), ...places], left } : { places: whole, left };
  }

  /**
   * The places a job's location line names (as placesNamed), a town given with its state being that state's alone:
   * "Birmingham, AL" is never England's, "Manchester, NH" and "Dublin, CA" neither, "Cambridge, MA" is by Boston.
   */
  const placesIn = (location) => readLocation(location).places;

  /** The countries a job's location names: "New York, NY" and "Remote - US" the US, "London" the UK. */
  function countriesIn(location) {
    const { places: named, left } = readLocation(location);
    const out = new Set(named.map((p) => p.country));
    for (const s of left) {
      const state = /^[A-Z]{2}$/.test(s) && REGIONS.US.some((r) => r[0] === s && !/^Armed Forces/.test(r[1]));
      const row = /^[A-Z]{2,3}$/.test(s) ? findCountry(s) : null;
      // "Remote - CA" is California; "Berlin, DE" and "Mumbai, IN" are countries.
      if (state && (out.has('US') || !row || !named.length)) out.add('US');
      else if (row) out.add(row[0]);
    }
    return [...out];
  }

  /** Where a profile's address is: { country, region, metro } (ISO code, UK nation or state code, metro area). */
  function whereIs(address) {
    const a = address || {};
    const row = findCountry(a.country);
    let country = row ? row[0] : '';
    const city = norm(a.city);
    // "Croydon" is in London's metro area; "Greenwich" in the UK is not the one in Connecticut.
    const fits = (p) => p.type === 'metro' && (!country || p.country === country);
    const named = city ? places().find(([key]) => key === city) : null;
    const metro = (named && named[1].find(fits)) || (city && placesNamed(a.city).find(fits)) || null;
    if (!country && metro) country = metro.country;
    const state = findRegion(a.state, a.country);
    const nation = UK_NATIONS.find((n) => norm(n) === norm(a.state));
    let region = metro ? metro.region : '';
    if (country === 'GB' && nation) region = nation;
    // A town the map of metro areas doesn't know ("Oban"): its postcode says which nation.
    else if (country === 'GB' && !region) region = ukNation(a.postalCode);
    else if (state && REGIONS[country] && REGIONS[country].includes(state)) region = state[0];
    return { country, region, metro: metro ? metro.metro : '' };
  }

  /**
   * Is someone at `home` (whereIs) in `place` (placesNamed)? true, false, or null when it can't be told (a town that
   * isn't listed might still be in London's metro area; a UK address without a nation might be in Scotland).
   */
  function within(place, home) {
    if (!home || !home.country) return null;
    if (place.country === 'EU') return EUROPEAN.has(home.country);
    if (place.country !== home.country) return false;
    if (place.type === 'country') return true;
    if (place.type === 'region') return home.region ? home.region === place.region : null;
    return home.metro ? home.metro === place.metro : null;
  }

  /**
   * Where someone with the right to work in `countries` (ISO codes) may work: the EU / EEA and Switzerland's free
   * movement, and the UK and Ireland's Common Travel Area.
   */
  function workRights(countries) {
    const out = new Set();
    for (const c of countries || []) {
      out.add(c);
      if (EUROPEAN.has(c)) {
        for (const e of EUROPEAN) out.add(e);
        out.add('EU');
      }
      if (c === 'GB') out.add('IE');
      if (c === 'IE') out.add('GB');
    }
    return out;
  }

  const geo = {
    COUNTRIES,
    countriesNamed,
    nationalitiesNamed,
    visaCountries,
    placesIn,
    placesNamed,
    countriesIn,
    whereIs,
    ukNation,
    within,
    workRights,
    REGIONS,
    findCountry,
    countryCandidates,
    demonyms,
    nationalities,
    citizenWords,
    SANCTIONED,
    OCCUPIED,
    SANCTIONS_WATCH,
    occupiedRegions,
    findRegion,
    regionCountry,
    regionCandidates,
    dialCode,
    countryOfDial,
    splitPhone,
    afterCode,
  };
  JTF.geo = geo;
  if (typeof module === 'object' && module.exports) module.exports = geo;
})(typeof globalThis !== 'undefined' ? globalThis : this);
