import { normalizeGermanTranslit, normalizeSearchText } from './types-and-helpers';

export interface SearchTypoSuggestion {
  suggestedQuery: string;
  reason: 'typo_word' | 'catalog_fuzzy' | 'joined_words' | 'repeat_chars';
  confidence: number;
  changedTokens: Array<{ from: string; to: string }>;
}

export interface SearchTypoOptions {
  /** Decrypted local VIP catalog titles, collections, universes, or studios */
  candidateTitles?: Iterable<string>;
  /** Titles / person names / entity names actually returned for the raw query */
  matchedResultTitles?: Iterable<string>;
  /** Total hit count returned for the raw query (used to suppress noisy suggestions when hits are strong) */
  resultCount?: number;
}

// ============================================================================
// QWERTZ + QWERTY Keyboard Adjacency Graph (German & English layouts)
// ============================================================================
const KEYBOARD_NEIGHBORS: Record<string, string> = {
  q: 'wa',
  w: 'qeas',
  e: 'wrds',
  r: 'etfd',
  t: 'rzgyf',
  z: 'tughy',
  y: 'tughxzs',
  u: 'zijh',
  i: 'uokj',
  o: 'iplkö',
  p: 'oüöl',
  ü: 'pöä',
  a: 'qwsy',
  s: 'awedxy',
  d: 'serfcx',
  f: 'drtgvc',
  g: 'ftzhbv',
  h: 'gzujnb',
  j: 'huikmn',
  k: 'jiolm',
  l: 'kopö',
  ö: 'lpüä',
  ä: 'öü',
  x: 'ysdc',
  c: 'xdfv',
  v: 'cfgb',
  b: 'vghn',
  n: 'bhjm',
  m: 'njk',
};

function areKeysAdjacent(a: string, b: string): boolean {
  if (!a || !b || a === b) return false;
  const n = KEYBOARD_NEIGHBORS[a];
  return Boolean(n && n.includes(b));
}

function arePhoneticSimilar(a: string, b: string): boolean {
  if (a === b) return true;
  return (
    (a === 'c' && b === 'k') || (a === 'k' && b === 'c') ||
    (a === 'i' && b === 'y') || (a === 'y' && b === 'i') ||
    (a === 's' && b === 'z') || (a === 'z' && b === 's') ||
    (a === 'd' && b === 't') || (a === 't' && b === 'd') ||
    (a === 'f' && b === 'v') || (a === 'v' && b === 'f') ||
    (a === 'b' && b === 'p') || (a === 'p' && b === 'b') ||
    (a === 'g' && b === 'k') || (a === 'k' && b === 'g')
  );
}

// Reusable synchronous DP scratch rows to avoid allocating 3 Float64Arrays per catalog candidate
let dpRowCap = 128;
let dpRow0 = new Float64Array(dpRowCap);
let dpRow1 = new Float64Array(dpRowCap);
let dpRow2 = new Float64Array(dpRowCap);

function ensureDpRowCapacity(minLen: number): void {
  if (minLen <= dpRowCap) return;
  let nextCap = dpRowCap;
  while (nextCap < minLen) nextCap <<= 1;
  dpRowCap = nextCap;
  dpRow0 = new Float64Array(nextCap);
  dpRow1 = new Float64Array(nextCap);
  dpRow2 = new Float64Array(nextCap);
}

function weightedKeyboardEditDistanceNormalized(
  a: string,
  b: string,
  maxCost = 3.2
): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) * 0.55 > maxCost) return maxCost + 1;

  ensureDpRowCapacity(n + 1);
  let prevPrev = dpRow0;
  let prev = dpRow1;
  let curr = dpRow2;

  for (let j = 0; j <= n; j++) {
    prev[j] = j;
  }

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a[i - 1];
    const delCost = i > 1 && ca === a[i - 2] ? 0.55 : 1.0;
    const prevCa = i > 1 ? a[i - 2] : '';
    for (let j = 1; j <= n; j++) {
      const cb = b[j - 1];
      let subCost = 0;
      if (ca !== cb) {
        if (areKeysAdjacent(ca, cb)) {
          subCost = 0.55;
        } else if (arePhoneticSimilar(ca, cb)) {
          subCost = 0.7;
        } else {
          subCost = 1.0;
        }
      }
      const insCost = j > 1 && cb === b[j - 2] ? 0.55 : 1.0;

      const d1 = prev[j] + delCost;
      const d2 = curr[j - 1] + insCost;
      const d3 = prev[j - 1] + subCost;
      let best = d1 < d2 ? (d1 < d3 ? d1 : d3) : (d2 < d3 ? d2 : d3);

      if (i > 1 && j > 1 && ca === b[j - 2] && prevCa === cb) {
        const trans = prevPrev[j - 2] + 0.65;
        if (trans < best) best = trans;
      }

      curr[j] = best;
      if (best < rowMin) rowMin = best;
    }

    if (rowMin > maxCost) {
      return maxCost + 1;
    }
    const tmp = prevPrev;
    prevPrev = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[n];
}

/**
 * Keyboard- & transposition-aware Damerau-Levenshtein distance.
 * Lower cost for adjacent QWERTZ/QWERTY keys (0.55), transpositions (0.65),
 * and doubled letters (0.55) so real typos beat unrelated words.
 */
export function weightedKeyboardEditDistance(
  rawA: string,
  rawB: string,
  maxCost = 3.2
): number {
  return weightedKeyboardEditDistanceNormalized(
    normalizeSearchText(rawA),
    normalizeSearchText(rawB),
    maxCost
  );
}

// ============================================================================
// Context-Guarded Common Word & Franchise Typo Maps (DE + EN)
// ============================================================================

/** Tokens that legitimately accompany "vin" and must NEVER be rewritten to "von" */
const VIN_PROPER_NAME_NEIGHBORS = new Set([
  'diesel',
  'land',
  'cent',
  'ce',
  'ci',
  'da',
  'vinci',
  'vincent',
  'vince',
  'vinnie',
  'vintage',
  'vinyl',
  'san',
  'saint',
  'st',
  'du',
  'le',
  'la',
  'rouge',
  'blanc',
  'chaud',
]);

/** German words that strongly indicate "vin" in multi-word context is a typo for "von" */
const GERMAN_VON_PREV_WORDS = new Set([
  'herr', 'koenig', 'konig', 'prinz', 'prinzessin', 'kaiser', 'graf', 'ritter', 'fluch',
  'geist', 'geister', 'haus', 'stadt', 'land', 'insel', 'tal', 'berg', 'wald', 'fluss',
  'bruecke', 'brucke', 'schloss', 'burg', 'turm', 'palast', 'tempel', 'tor', 'garten',
  'tag', 'tage', 'nacht', 'naechte', 'nachte', 'welt', 'welten', 'kinder', 'sohn', 'tochter',
  'frau', 'frauen', 'mann', 'maenner', 'manner', 'maedchen', 'madchen', 'jungs', 'leute',
  'schatten', 'geheimnis', 'geheimnisse', 'rueckkehr', 'ruckkehr', 'rache', 'sturz',
  'aufstieg', 'ende', 'anfang', 'herz', 'herzen', 'blut', 'leben', 'tod', 'liebe', 'krieg',
  'frieden', 'reise', 'geschichte', 'geschichten', 'chroniken', 'chronik', 'erbe', 'gesetz',
  'stimme', 'spur', 'spuren', 'augen', 'traenen', 'tranen', 'tanz', 'lied', 'spiel', 'spiele',
  'flucht', 'jagd', 'macht', 'reich', 'feuer', 'eis', 'schnee', 'wind', 'sturm', 'sonne',
  'mond', 'sterne', 'himmel', 'hoelle', 'holle', 'engel', 'teufel', 'gott', 'goetter', 'gotter',
  'drachen', 'woelfe', 'wolfe', 'loewen', 'lowen', 'helden', 'legenden', 'legende', 'meister',
  'waechter', 'wachter', 'jaeger', 'jager', 'krieger', 'piraten', 'magier', 'hexen', 'monster',
  'vampire', 'zombies', 'menschen', 'tiere', 'strassen', 'strasse', 'fall', 'mord', 'tod',
  'abenteuer', 'traeume', 'traume', 'zeit', 'zeiten', 'zeitalter', 'stunde', 'sekunden',
  'minuten', 'jahre', 'sommer', 'winter', 'fruehling', 'herbst', 'farben', 'klang', 'licht',
  'dunkelheit', 'stille', 'angst', 'hoffnung', 'freiheit', 'wahrheit', 'luege', 'schuld',
  'opfer', 'zeuge', 'briefe', 'tagebuch', 'buch', 'buecher', 'bucher', 'seite', 'seiten',
  'weg', 'wege', 'pfad', 'grenze', 'kueste', 'kuste', 'meer', 'ozean', 'wueste', 'wuste',
  'dschungel', 'nebel', 'regen', 'donner', 'blitz', 'asche', 'staub', 'gold', 'silber',
  'eisen', 'stahl', 'glas', 'stein', 'holz', 'papier', 'tinte', 'blueten', 'rosen',
  'teil', 'kapitel', 'akt', 'band', 'reihe', 'werk', 'werke', 'kunst', 'musik', 'film',
  'serie', 'folge', 'staffel', 'welt', 'zauber', 'magie', 'fluch', 'segen', 'schwur',
  'pakt', 'bund', 'orden', 'clan', 'familie', 'dynastie', 'imperium', 'koenigreich', 'konigreich',
  'republik', 'allianz', 'armee', 'legion', 'garde', 'wache', 'polizei', 'kommissar',
  'detektiv', 'arzt', 'doktor', 'professor', 'lehrer', 'schueler', 'schuler', 'freund',
  'freunde', 'feind', 'feinde', 'bruder', 'brueder', 'bruder', 'schwester', 'vater', 'mutter',
  'eltern', 'onkel', 'tante', 'opa', 'oma', 'großvater', 'grossvater', 'grossmutter',
  'pate', 'koenigin', 'konigin', 'herzog', 'baron', 'fuerst', 'furst', 'narren', 'diebe',
  'moerder', 'morder', 'killer', 'agent', 'spion', 'soldat', 'soldaten', 'kapitaen', 'kapitan',
  'pilot', 'astronaut', 'forscher', 'entdecker', 'erfinder', 'kuenstler', 'kunstler', 'maler',
  'dichter', 'saenger', 'sanger', 'taenzer', 'tanzer', 'spieler', 'kaempfer', 'kampfer',
  'boxer', 'laeufer', 'laufer', 'fahrer', 'flieger', 'taucher', 'kletterer', 'wanderer',
  'fremde', 'fremder', 'verraeter', 'verrater', 'retter', 'erloeser', 'erloser', 'zerstoerer',
  'schoepfer', 'schopfer', 'herrscher', 'eroberer', 'befreier', 'verfolger', 'beschuetzer',
]);

const GERMAN_VON_NEXT_WORDS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einem', 'einer', 'eines',
  'allen', 'allem', 'aller', 'alles', 'oben', 'unten', 'innen', 'aussen', 'hinten', 'vorne',
  'gestern', 'heute', 'morgen', 'damals', 'frueher', 'spaeter', 'uebermorgen', 'vorgestern',
  'hier', 'dort', 'ueberall', 'nirgendwo', 'weit', 'nah', 'fern', 'drueben', 'nebenan',
  'berlin', 'paris', 'rom', 'london', 'wien', 'muenchen', 'munchen', 'hamburg', 'koeln', 'koln',
  'venedig', 'florenz', 'neapel', 'mailand', 'madrid', 'barcelona', 'prag', 'moskau', 'tokio',
  'peking', 'new', 'los', 'san', 'las', 'rio', 'kairo', 'athen', 'troja', 'sparta', 'babylon',
  'atlantis', 'narnia', 'oz', 'karibik', 'arnheim', 'stalingrad', 'normandie', 'england',
  'frankreich', 'deutschland', 'italien', 'spanien', 'russland', 'amerika', 'japan', 'china',
  'indien', 'afrika', 'europa', 'asien', 'australien', 'aegypten', 'agypten', 'griechenland',
  'scotland', 'schottland', 'irland', 'norwegen', 'schweden', 'island', 'polen', 'oesterreich',
  'schweiz', 'bayern', 'preussen', 'sachsen', 'tirol', 'sibiren', 'sibirien', 'alaska', 'texas',
  'kalifornien', 'hollywood', 'manhattan', 'brooklyn', 'chicago', 'miami', 'seattle', 'boston',
  'blut', 'feuer', 'eis', 'gold', 'silber', 'stein', 'glas', 'schatten', 'licht', 'nacht',
  'mord', 'tod', 'liebe', 'hass', 'angst', 'wut', 'zorn', 'rache', 'ehre', 'ruhm', 'macht',
  'gott', 'mensch', 'tier', 'welt', 'zeit', 'raum', 'geist', 'seele', 'herz', 'hand',
  'menschen', 'tieren', 'goettern', 'gottern', 'koenigen', 'konigen', 'drachen', 'woelfen',
  'engeln', 'teufeln', 'geistern', 'monstern', 'helden', 'legenden', 'traeumen', 'traumen',
  'sternen', 'welten', 'zeiten', 'farben', 'toenen', 'worten', 'bildern', 'zeichen',
]);

/** High-precision unambiguous single-word typos (normalized token -> corrected token) */
const DIRECT_TOKEN_TYPOS: Record<string, string> = {
  // German function words & prepositions (unambiguous non-words)
  vob: 'von',
  vno: 'von',
  ovn: 'von',
  voin: 'von',
  zmu: 'zum',
  zru: 'zur',
  drr: 'der',
  dre: 'der',
  edr: 'der',
  derf: 'der',
  dert: 'der',
  dei: 'die',
  dke: 'die',
  ide: 'die',
  diee: 'die',
  dsa: 'das',
  daf: 'das',
  daz: 'das',
  udn: 'und',
  ubd: 'und',
  umd: 'und',
  nud: 'und',
  mti: 'mit',
  imt: 'mit',
  fgr: 'für',
  fue: 'für',
  afu: 'auf',
  uaf: 'auf',
  asu: 'aus',
  uas: 'aus',
  dme: 'dem',
  edm: 'dem',
  tiel: 'teil',
  stafel: 'staffel',
  stafell: 'staffel',
  fogle: 'folge',
  triologie: 'trilogie',
  dne: 'den',
  edn: 'den',
  dse: 'des',
  eds: 'des',
  eni: 'ein',
  ien: 'ein',
  eon: 'ein',
  iene: 'eine',
  eien: 'eine',
  eune: 'eine',
  eime: 'eine',
  eienr: 'einer',
  euner: 'einer',
  eienn: 'einen',
  eunen: 'einen',
  nciht: 'nicht',
  niht: 'nicht',
  nich: 'nicht',
  ncith: 'nicht',
  nicth: 'nicht',
  ncihts: 'nichts',
  nihts: 'nichts',
  nichs: 'nichts',
  ueber: 'über',
  ubre: 'über',
  uebr: 'über',
  gegn: 'gegen',
  ggeen: 'gegen',
  utner: 'unter',
  unetr: 'unter',
  untre: 'unter',
  zwichen: 'zwischen',
  zwishen: 'zwischen',
  zwishcen: 'zwischen',
  zwischne: 'zwischen',

  // German frequent movie/series title words
  zuruck: 'zurück',
  zurueck: 'zurück',
  zuruk: 'zurück',
  zurucck: 'zurück',
  koenig: 'könig',
  konig: 'könig',
  kongi: 'könig',
  knoig: 'könig',
  koenigin: 'königin',
  konigin: 'königin',
  kongin: 'königin',
  schoene: 'schöne',
  schoen: 'schön',
  schoenheit: 'schönheit',
  maedchen: 'mädchen',
  madchen: 'mädchen',
  madcehn: 'mädchen',
  strase: 'straße',
  strsse: 'straße',
  grose: 'große',
  grsose: 'große',
  lezte: 'letzte',
  letze: 'letzte',
  letzen: 'letzten',
  lezten: 'letzten',
  nahct: 'nacht',
  nchat: 'nacht',
  ncht: 'nacht',
  kreig: 'krieg',
  krig: 'krieg',
  kireg: 'krieg',
  stren: 'stern',
  strene: 'sterne',
  stene: 'sterne',
  wlet: 'welt',
  ewlt: 'welt',
  satdt: 'stadt',
  stdat: 'stadt',
  ttoe: 'tote',
  leibe: 'liebe',
  libe: 'liebe',
  lieeb: 'liebe',
  leebn: 'leben',
  geshcichte: 'geschichte',
  geschicte: 'geschichte',
  geschcihte: 'geschichte',
  gehemnis: 'geheimnis',
  geheimniss: 'geheimnis',
  gehiemnis: 'geheimnis',
  ruckkehr: 'rückkehr',
  rueckkehr: 'rückkehr',
  ruckker: 'rückkehr',
  ruckkher: 'rückkehr',
  shcatten: 'schatten',
  schaten: 'schatten',
  scahatten: 'schatten',
  waechter: 'wächter',
  wachter: 'wächter',
  wachtre: 'wächter',
  darchen: 'drachen',
  dracheh: 'drachen',
  dracenh: 'drachen',
  fulch: 'fluch',
  flcuh: 'fluch',
  fluhc: 'fluch',
  karbik: 'karibik',
  karibk: 'karibik',
  karibiik: 'karibik',
  kaibik: 'karibik',
  rnige: 'ringe',
  rige: 'ringe',
  rigne: 'ringe',
  rnig: 'ring',
  hrr: 'herr',
  hrer: 'herr',
  ehrr: 'herr',
  zuknft: 'zukunft',
  zukunf: 'zukunft',
  zukufnt: 'zukunft',
  vergangenhiet: 'vergangenheit',
  vergangeheit: 'vergangenheit',
  abenteur: 'abenteuer',
  abenteure: 'abenteuer',
  gefangenis: 'gefängnis',
  gefaengnis: 'gefängnis',
  gefangnis: 'gefängnis',
  koenigreich: 'königreich',
  konigreich: 'königreich',
  ueberleben: 'überleben',
  uberleben: 'überleben',
  ueberlebenden: 'überlebenden',
  fluechting: 'flüchtling',
  fluechtling: 'flüchtling',
  verrueckt: 'verrückt',
  verruckt: 'verrückt',
  verrueckte: 'verrückte',
  verruckte: 'verrückte',
  morder: 'mörder',
  moerder: 'mörder',
  himmelreich: 'himmelreich',
  hoelle: 'hölle',
  holle: 'hölle',
  kueste: 'küste',
  wueste: 'wüste',
  bruecke: 'brücke',
  brucke: 'brücke',
  brueder: 'brüder',
  bruder: 'bruder',
  loewen: 'löwen',
  woelfe: 'wölfe',
  goetter: 'götter',
  traeume: 'träume',
  traenen: 'tränen',
  jaeger: 'jäger',
  kaempfer: 'kämpfer',
  verraeter: 'verräter',
  schluessel: 'schlüssel',
  schlussel: 'schlüssel',
  spiegelbild: 'spiegelbild',
  weihnacten: 'weihnachten',
  weihanchten: 'weihnachten',
  weinachten: 'weihnachten',
  komodie: 'komödie',
  komoedie: 'komödie',
  fantasie: 'fantasy',
  thrilr: 'thriller',
  thriler: 'thriller',
  trhiller: 'thriller',
  horor: 'horror',
  hororr: 'horror',
  dokumenation: 'dokumentation',

  // English common words & major franchises/titles
  teh: 'the',
  hte: 'the',
  tge: 'the',
  thw: 'the',
  adn: 'and',
  nad: 'and',
  abd: 'and',
  fro: 'for',
  ofr: 'for',
  wiht: 'with',
  wtih: 'with',
  wthi: 'with',
  fomr: 'from',
  rfom: 'from',
  avnegers: 'avengers',
  avegners: 'avengers',
  avngers: 'avengers',
  avengrs: 'avengers',
  interstelar: 'interstellar',
  interstellr: 'interstellar',
  intestellar: 'interstellar',
  interstella: 'interstellar',
  incpetion: 'inception',
  incepiton: 'inception',
  inceptoin: 'inception',
  incepton: 'inception',
  opennheimer: 'oppenheimer',
  openheimer: 'oppenheimer',
  oppenhiemer: 'oppenheimer',
  oppenhemer: 'oppenheimer',
  matirx: 'matrix',
  martix: 'matrix',
  matrx: 'matrix',
  matrxi: 'matrix',
  batmn: 'batman',
  btaman: 'batman',
  bamtman: 'batman',
  batmam: 'batman',
  spidreman: 'spider-man',
  spiedrman: 'spider-man',
  spidermn: 'spider-man',
  spiederman: 'spider-man',
  supreman: 'superman',
  supermn: 'superman',
  suprman: 'superman',
  harrz: 'harry',
  hary: 'harry',
  harri: 'harry',
  poter: 'potter',
  pottr: 'potter',
  ptoter: 'potter',
  potte: 'potter',
  jurasic: 'jurassic',
  jurrasic: 'jurassic',
  jurassik: 'jurassic',
  jurssic: 'jurassic',
  trnasformers: 'transformers',
  transfromers: 'transformers',
  transormers: 'transformers',
  tranformers: 'transformers',
  terminatro: 'terminator',
  teminator: 'terminator',
  termintor: 'terminator',
  terminater: 'terminator',
  gladiatro: 'gladiator',
  galdiator: 'gladiator',
  gladiater: 'gladiator',
  titnaic: 'titanic',
  tittanic: 'titanic',
  titanik: 'titanic',
  titanc: 'titanic',
  avatra: 'avatar',
  avtar: 'avatar',
  avtaar: 'avatar',
  stanger: 'stranger',
  stranerg: 'stranger',
  stragnre: 'stranger',
  thigns: 'things',
  thnigs: 'things',
  tinghs: 'things',
  breking: 'breaking',
  braeking: 'breaking',
  breakng: 'breaking',
  thrnoes: 'thrones',
  thones: 'thrones',
  throns: 'thrones',
  mandalorain: 'mandalorian',
  mandaloran: 'mandalorian',
  mandolorian: 'mandalorian',
  witchr: 'witcher',
  witcehr: 'witcher',
  wichter: 'witcher',
  shrelock: 'sherlock',
  sherlok: 'sherlock',
  sherlck: 'sherlock',
  pirtaes: 'pirates',
  pirats: 'pirates',
  priates: 'pirates',
  caribean: 'caribbean',
  carribean: 'caribbean',
  carribbean: 'caribbean',
  caribian: 'caribbean',
  furios: 'furious',
  furiuos: 'furious',
  furous: 'furious',
  misison: 'mission',
  mision: 'mission',
  misson: 'mission',
  imposible: 'impossible',
  impossbile: 'impossible',
  impossibel: 'impossible',
  conjurnig: 'conjuring',
  conjuirng: 'conjuring',
  conuring: 'conjuring',
  deapool: 'deadpool',
  deadpol: 'deadpool',
  daedpool: 'deadpool',
  wolvernie: 'wolverine',
  wolveirne: 'wolverine',
  wolverin: 'wolverine',
  gaurdians: 'guardians',
  guardains: 'guardians',
  gardians: 'guardians',
  galxy: 'galaxy',
  galxay: 'galaxy',
  galayx: 'galaxy',
  sherk: 'shrek',
  minons: 'minions',
  mininos: 'minions',
  mniions: 'minions',
  pikahu: 'pikachu',
  pikacuh: 'pikachu',
  pokmon: 'pokémon',
  pockemon: 'pokémon',
  poekmon: 'pokémon',
  stsr: 'star',
  srat: 'star',
  wras: 'wars',
  warrs: 'wars',
  trke: 'trek',
  godfahter: 'godfather',
  godfater: 'godfather',
  shawshnak: 'shawshank',
  schindlre: 'schindler',
  pulpficiton: 'pulp fiction',
  fightculb: 'fight club',
  darkknigth: 'dark knight',
  knigth: 'knight',
  kngiht: 'knight',
  jokre: 'joker',
  jokr: 'joker',
  dneu: 'dune',
  baribe: 'barbie',
  barbei: 'barbie',
  wednseday: 'wednesday',
  wensday: 'wednesday',
  wendsday: 'wednesday',
  peakyblinders: 'peaky blinders',
  squidgame: 'squid game',
  moneyheist: 'money heist',
  hausdesgeldes: 'haus des geldes',
  chernoybl: 'chernobyl',
  tshernobyl: 'tschernobyl',
  tschernoybl: 'tschernobyl',
  simpsnos: 'simpsons',
  simpnsons: 'simpsons',
  futurmaa: 'futurama',
  rickandmorty: 'rick and morty',
  southprak: 'south park',
  familiguy: 'family guy',
  famiyl: 'family',
  freinds: 'friends',
  frends: 'friends',
  ofice: 'office',
  offcie: 'office',
  brookyln: 'brooklyn',
  broklyn: 'brooklyn',
  walkingdaed: 'walking dead',
  walknig: 'walking',
  daed: 'dead',
  lastofus: 'the last of us',
  fallotu: 'fallout',
  falout: 'fallout',
  arcnae: 'arcane',
  onepeice: 'one piece',
  narutoo: 'naruto',
  attak: 'attack',
  atack: 'attack',
  tittan: 'titan',
  demonslayer: 'demon slayer',
  jujutsukaisen: 'jujutsu kaisen',
  // Phonetic DE/EN cinema terms & franchises
  schrek: 'shrek',
  jurasik: 'jurassic',
  scify: 'sci-fi',
  sifi: 'sci-fi',
  akzion: 'action',
  anmie: 'anime',
  fantastishe: 'fantastische',
  phantastishe: 'phantastische',
  rine: 'ringe',
  xmen: 'x-men',
  antman: 'ant-man',
  aquamann: 'aquaman',
  batmen: 'batman',
  lowen: 'löwen',
  schone: 'schöne',
  gefahrten: 'gefährten',
  vermachtnis: 'vermächtnis',
  traume: 'träume',
  // Popular actor & director name typos
  dicapro: 'dicaprio',
  decaprio: 'dicaprio',
  dicapreo: 'dicaprio',
  tarentino: 'tarantino',
  tarantno: 'tarantino',
  schwarzeneger: 'schwarzenegger',
  schwartzenegger: 'schwarzenegger',
  stalone: 'stallone',
  stallon: 'stallone',
  keano: 'keanu',
  reves: 'reeves',
  johanson: 'johansson',
  spilberg: 'spielberg',
  speilberg: 'spielberg',
  scorcese: 'scorsese',
  scorses: 'scorsese',
  nolen: 'nolan',
  villneuve: 'villeneuve',
  vileneuve: 'villeneuve',
  eastwod: 'eastwood',
  johny: 'johnny',
  cruse: 'cruise',
  chalame: 'chalamet',
  pacno: 'pacino',
};

/** Joined multi-word phrases frequently typed without spaces */
const JOINED_QUERY_SPLITS: Record<string, string> = {
  starwars: 'Star Wars',
  startrek: 'Star Trek',
  herrderringe: 'Herr der Ringe',
  derherrderringe: 'Der Herr der Ringe',
  harrypotter: 'Harry Potter',
  fluchderkaribik: 'Fluch der Karibik',
  breakingbad: 'Breaking Bad',
  gameofthrones: 'Game of Thrones',
  fastandfurious: 'Fast and Furious',
  fastfurious: 'Fast & Furious',
  ironman: 'Iron Man',
  spiderman: 'Spider-Man',
  captainamerica: 'Captain America',
  blackpanther: 'Black Panther',
  doctorstrange: 'Doctor Strange',
  darkknight: 'The Dark Knight',
  thedarkknight: 'The Dark Knight',
  strangerthings: 'Stranger Things',
  bettercallsaul: 'Better Call Saul',
  jurassicpark: 'Jurassic Park',
  jurassicworld: 'Jurassic World',
  missionimpossible: 'Mission: Impossible',
  jamesbond: 'James Bond',
  johnwick: 'John Wick',
  indianajones: 'Indiana Jones',
  backtothefuture: 'Back to the Future',
  zurueckindiezukunft: 'Zurück in die Zukunft',
  zuruckindiezukunft: 'Zurück in die Zukunft',
  toystory: 'Toy Story',
  findingnemo: 'Findet Nemo',
  findetnemo: 'Findet Nemo',
  koenigderloewen: 'Der König der Löwen',
  konigderlowen: 'Der König der Löwen',
  dieeiskoenigin: 'Die Eiskönigin',
  dieeiskonigin: 'Die Eiskönigin',
  planetderaffen: 'Planet der Affen',
  hungerGames: 'Die Tribute von Panem',
  hungergames: 'Hunger Games',
  tributevonpanem: 'Die Tribute von Panem',
  houseofthedragon: 'House of the Dragon',
  themandalorian: 'The Mandalorian',
  thewitcher: 'The Witcher',
  thewalkingdead: 'The Walking Dead',
  thebigbangtheory: 'The Big Bang Theory',
  bigbangtheory: 'Big Bang Theory',
  howimetyourmother: 'How I Met Your Mother',
  modernfamily: 'Modern Family',
  prisonbreak: 'Prison Break',
  blackmirror: 'Black Mirror',
  topgun: 'Top Gun',
  pulpfiction: 'Pulp Fiction',
  fightclub: 'Fight Club',
  forrestgump: 'Forrest Gump',
  thegodfather: 'The Godfather',
  derpate: 'Der Pate',
  lordoftherings: 'Lord of the Rings',
  thelordoftherings: 'The Lord of the Rings',
  theboys: 'The Boys',
  tedlasso: 'Ted Lasso',
  attackontitan: 'Attack on Titan',
  deathnote: 'Death Note',
  dragonball: 'Dragon Ball',
  onepiece: 'One Piece',
  vinlandsaga: 'Vinland Saga',
  xmen: 'X-Men',
  antman: 'Ant-Man',
  vindiesel: 'Vin Diesel',
  dicaprio: 'DiCaprio',
};

const DR_PROPER_NAME_NEXT = new Set([
  'house', 'strange', 'who', 'no', 'jekyll', 'zhivago', 'dolittle', 'dre',
  'pepper', 'evil', 'doom', 'octavius', 'octopus', 'strangelove', 'caligari',
  'faustus', 'seuss', 'snuggles', 'sleep', 'death', 'stone', 'mabuse',
  'watson', 'kildare', 'livingstone', 'michaela', 'quinn', 'lecter', 'banner',
  'cox', 'phil', 'oz', 'horrible', 'j', 'k', 'l', 'm', 'x',
]);

const DI_PROPER_NAME_NEXT = new Set([
  'caprio', 'maria', 'stefano', 'natale', 'lorenzo', 'giorgio', 'carlo',
  'luca', 'matteo', 'marco', 'sica', 'donato', 'paolo', 'pietro', 'giovanni',
  'fiori', 'roma', 'venezia', 'milano', 'napoli',
]);

/** Context-guarded short words: only rewrite if context matches AND no exact hit */
function resolveContextGuardedWordTypo(
  tokensNorm: string[],
  index: number,
  hasStrongOriginalHit: boolean
): string | null {
  const tok = tokensNorm[index];
  const prev = index > 0 ? tokensNorm[index - 1] : '';
  const next = index + 1 < tokensNorm.length ? tokensNorm[index + 1] : '';

  if (tok === 'vin') {
    if (hasStrongOriginalHit) return null;
    if (VIN_PROPER_NAME_NEIGHBORS.has(prev) || VIN_PROPER_NAME_NEIGHBORS.has(next)) {
      return null;
    }
    // Single word "vin" alone could be the start of typing "Vin Diesel" or "Vinland" -> do NOT rewrite!
    if (tokensNorm.length < 2) return null;
    // Strong German context before or after "vin" -> "von"
    if (GERMAN_VON_PREV_WORDS.has(prev) || GERMAN_VON_NEXT_WORDS.has(next)) {
      return 'von';
    }
    // Multi-word German-looking phrase (3+ words or German article present elsewhere)
    const hasGermanSignal = tokensNorm.some((t, i) =>
      i !== index &&
      (t === 'der' || t === 'die' || t === 'das' || t === 'den' || t === 'dem' || t === 'des' ||
        t === 'ein' || t === 'eine' || t === 'im' || t === 'am' || t === 'zum' || t === 'zur' ||
        t === 'und' || t === 'mit' || t === 'fuer' || t === 'fur' || t === 'aus' || t === 'auf' ||
        GERMAN_VON_PREV_WORDS.has(t) || GERMAN_VON_NEXT_WORDS.has(t))
    );
    if (hasGermanSignal) {
      return 'von';
    }
    // If user typed "X vin Y" with 3+ tokens and neither neighbor is a Vin-name, very likely "von"
    if (tokensNorm.length >= 3 && index > 0 && index < tokensNorm.length - 1) {
      return 'von';
    }
    return null;
  }

  if (tok === 'fer') {
    if (hasStrongOriginalHit || tokensNorm.length < 2) return null;
    if (next === 'rari' || next === 'nando' || next === 'dinand' || prev === 'san') return null;
    if (index === 0 || GERMAN_VON_PREV_WORDS.has(next) || GERMAN_VON_NEXT_WORDS.has(next)) {
      return 'der';
    }
    return null;
  }

  if (tok === 'doe') {
    if (hasStrongOriginalHit || tokensNorm.length < 2) return null;
    if (prev === 'john' || prev === 'jane' || next === 'john' || next === 'jane') return null;
    if (GERMAN_VON_PREV_WORDS.has(next)) {
      return 'die';
    }
    return null;
  }

  if (tok === 'dr') {
    if (hasStrongOriginalHit || tokensNorm.length < 3 || index === 0 || index === tokensNorm.length - 1) {
      return null;
    }
    if (DR_PROPER_NAME_NEXT.has(next)) return null;
    if (GERMAN_VON_PREV_WORDS.has(prev) || GERMAN_VON_NEXT_WORDS.has(next)) {
      return 'der';
    }
    return null;
  }

  if (tok === 'di') {
    if (hasStrongOriginalHit || tokensNorm.length < 3 || index === tokensNorm.length - 1) {
      return null;
    }
    if (DI_PROPER_NAME_NEXT.has(next) || prev === 'leonardo' || prev === 'vincenzo' || prev === 'vittorio') {
      return null;
    }
    if (
      prev === 'in' || prev === 'fuer' || prev === 'fur' || prev === 'ueber' || prev === 'uber' ||
      prev === 'durch' || prev === 'gegen' || prev === 'um' || prev === 'und' ||
      GERMAN_VON_PREV_WORDS.has(prev) || GERMAN_VON_PREV_WORDS.has(next) || GERMAN_VON_NEXT_WORDS.has(next)
    ) {
      return 'die';
    }
    return null;
  }

  if (tok === 'fo' || tok === 'ov') {
    if (hasStrongOriginalHit || tokensNorm.length < 3 || index === 0 || index === tokensNorm.length - 1) {
      return null;
    }
    if (next === 'the' || next === 'a' || next === 'an' || prev === 'lord' || prev === 'game' || prev === 'house' || prev === 'guardians' || prev === 'pirates' || prev === 'planet') {
      return 'of';
    }
    return null;
  }

  return null;
}

function preserveTokenCase(original: string, replacement: string): string {
  if (!original || !replacement) return replacement;
  if (original.length > 1 && original === original.toUpperCase() && /[A-ZÄÖÜ]/.test(original)) {
    return replacement.toUpperCase();
  }
  const first = original[0];
  if (first && first === first.toUpperCase() && first !== first.toLowerCase()) {
    return replacement[0].toUpperCase() + replacement.slice(1);
  }
  return replacement;
}

function collapseExcessiveRepeats(token: string): string {
  // Collapse 3+ identical consecutive letters (e.g. "batmannnn" -> "batman", "shreeek" -> "shrek")
  // Never collapse digits (e.g. "2000", "300")
  return token.replace(/([a-zA-ZäöüßÄÖÜ])\1{2,}/g, '$1');
}

function isQueryStronglyMatchedByResults(
  rawQueryNorm: string,
  queryTokens: string[],
  matchedResultTitles?: Iterable<string>
): boolean {
  if (!matchedResultTitles || !rawQueryNorm) return false;
  const qTranslit = normalizeGermanTranslit(rawQueryNorm);
  for (const rawTitle of matchedResultTitles) {
    const tNorm = normalizeSearchText(rawTitle);
    if (!tNorm) continue;
    if (tNorm === rawQueryNorm || tNorm.includes(rawQueryNorm)) {
      return true;
    }
    const tTranslit = normalizeGermanTranslit(rawTitle);
    if (qTranslit && (tTranslit === qTranslit || tTranslit.includes(qTranslit))) {
      return true;
    }
    if (queryTokens.length >= 2) {
      const titleTokens = tNorm.split(/[^a-z0-9]+/).filter(Boolean);
      const allMatched = queryTokens.every((qt) =>
        titleTokens.some((tt) => tt === qt || (qt.length >= 3 && tt.startsWith(qt)))
      );
      if (allMatched) return true;
    }
  }
  return false;
}

function extractTrailingYearSuffix(rawQuery: string): { core: string; yearSuffix: string } {
  const m = rawQuery.match(/^(.*?)\s*(\(?\b(?:19|20)\d{2}\)?)\s*$/);
  if (m && m[1] && m[1].trim().length >= 3) {
    return { core: m[1].trim(), yearSuffix: ' ' + m[2].trim() };
  }
  return { core: rawQuery, yearSuffix: '' };
}

/**
 * Computes a high-confidence typo-correction suggestion ("Meintest du …?") for Live Search,
 * Mini-App Search, and Bot Search, while guarding against false positives (e.g. "Vin Diesel",
 * "Vinland Saga", years, episode codes, short 1-2 char queries).
 */
export function suggestSearchTypoCorrection(
  rawQuery: string,
  options: SearchTypoOptions = {}
): SearchTypoSuggestion | null {
  const cleaned = String(rawQuery || '').trim().replace(/\s+/g, ' ');
  if (cleaned.length < 3 || cleaned.length > 96) return null;

  // Never suggest corrections for pure numbers, years, or episode codes (S01E02)
  if (/^\(?\d{1,4}\)?$/.test(cleaned)) return null;
  if (/^s\d{1,2}\s*e\d{1,3}$/i.test(cleaned)) return null;

  const { core, yearSuffix } = extractTrailingYearSuffix(cleaned);
  const coreNorm = normalizeSearchText(core);
  if (coreNorm.length < 3) return null;

  const rawTokens = core.split(/\s+/).filter(Boolean);
  const normTokens = rawTokens.map((t) => normalizeSearchText(t).replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''));
  const nonEmptyNormTokens = normTokens.filter(Boolean);
  if (nonEmptyNormTokens.length === 0) return null;

  const hasStrongOriginalHit = isQueryStronglyMatchedByResults(
    coreNorm,
    nonEmptyNormTokens,
    options.matchedResultTitles
  );
  const resultCount = typeof options.resultCount === 'number' ? options.resultCount : 0;

  // If the exact raw query already matched a returned title/person/collection cleanly, stay quiet!
  if (hasStrongOriginalHit) {
    return null;
  }

  // 1. Joined multi-word query without spaces (e.g. "starwars", "herrderringe", "harrypotter")
  if (rawTokens.length === 1) {
    const compactKey = coreNorm.replace(/[^a-z0-9]/g, '');
    const joinedFix = JOINED_QUERY_SPLITS[compactKey];
    if (joinedFix && normalizeSearchText(joinedFix) !== coreNorm) {
      return {
        suggestedQuery: joinedFix + yearSuffix,
        reason: 'joined_words',
        confidence: 0.94,
        changedTokens: [{ from: core, to: joinedFix }],
      };
    }
  }

  // 2. Token-level typo dictionary + context-guarded words (e.g. "vin" -> "von") + 3+ repeated letters
  let hasTokenFix = false;
  let hasRepeatFix = false;
  const changedTokens: Array<{ from: string; to: string }> = [];
  const fixedTokens = rawTokens.map((origTok, idx) => {
    const leadPunct = origTok.match(/^[^a-zA-Z0-9äöüßÄÖÜ]+/)?.[0] || '';
    const trailPunct = origTok.match(/[^a-zA-Z0-9äöüßÄÖÜ]+$/)?.[0] || '';
    const innerOrig = origTok.slice(leadPunct.length, origTok.length - trailPunct.length);
    if (!innerOrig || /^\d+$/.test(innerOrig)) return origTok;

    const innerNorm = normalizeSearchText(innerOrig);
    const collapsed = collapseExcessiveRepeats(innerOrig);
    const collapsedNorm = normalizeSearchText(collapsed);

    // Check direct dictionary on raw normalized token or repeat-collapsed token
    const directFix = DIRECT_TOKEN_TYPOS[innerNorm] || DIRECT_TOKEN_TYPOS[collapsedNorm];
    if (directFix && directFix.toLowerCase() !== innerOrig.toLowerCase()) {
      hasTokenFix = true;
      const styled = preserveTokenCase(innerOrig, directFix);
      changedTokens.push({ from: innerOrig, to: styled });
      return leadPunct + styled + trailPunct;
    }

    // Check context-guarded short-word typos ("vin" -> "von", "fer" -> "der", "doe" -> "die", "fo" -> "of")
    const ctxFix = resolveContextGuardedWordTypo(normTokens, idx, hasStrongOriginalHit);
    if (ctxFix && normalizeSearchText(ctxFix) !== innerNorm) {
      hasTokenFix = true;
      const styled = preserveTokenCase(innerOrig, ctxFix);
      changedTokens.push({ from: innerOrig, to: styled });
      return leadPunct + styled + trailPunct;
    }

    // Check 3+ repeated characters (e.g. "batmannn" -> "batman")
    if (collapsedNorm !== innerNorm && collapsedNorm.length >= 3) {
      hasRepeatFix = true;
      changedTokens.push({ from: innerOrig, to: collapsed });
      return leadPunct + collapsed + trailPunct;
    }

    return origTok;
  });

  const tokenFixedQuery = fixedTokens.join(' ').trim();
  const tokenFixedNorm = normalizeSearchText(tokenFixedQuery);

  // 3. Dynamic Catalog / Franchise Fuzzy Match (using QWERTZ/QWERTY weighted Damerau-Levenshtein)
  // Run against candidateTitles when available — can beat or refine token-level fixes!
  let bestCatalogMatch: { title: string; score: number } | null = null;
  if (options.candidateTitles && resultCount <= 3) {
    const probeCore = tokenFixedNorm || coreNorm;
    const probeTranslit = normalizeGermanTranslit(probeCore);
    const probeLen = probeCore.length;
    const maxAllowedCost = probeLen <= 4 ? 0.9 : probeLen <= 7 ? 1.55 : probeLen <= 12 ? 2.15 : 2.75;
    const maxLenDiff = Math.max(3, Math.ceil(probeLen * 0.45));
    const minSharedChars = Math.max(2, Math.floor(probeLen * 0.55));
    const minScore = probeLen <= 4 ? 0.8 : probeLen <= 7 ? 0.74 : 0.7;
    const probeSet = new Set(probeCore);
    const seenNormTitles = new Set<string>();
    const hasGermanUmlautRe = /[äöüßÄÖÜẞ]/;
    let scanned = 0;

    for (const rawCand of options.candidateTitles) {
      if (scanned >= 4500) break;
      const candStr = String(rawCand || '').trim();
      if (!candStr || candStr.length < 3) continue;
      const candNorm = normalizeSearchText(candStr);
      if (!candNorm || candNorm === coreNorm || seenNormTitles.has(candNorm)) continue;
      seenNormTitles.add(candNorm);
      scanned++;

      // Fast length filter before DP matrix
      const lenDiff = Math.abs(candNorm.length - probeLen);
      if (lenDiff > maxLenDiff) {
        // Also allow matching title prefix before colon (e.g. "Der Herr der Ringe: Die Gefährten")
        const colonIdx = candStr.indexOf(':');
        if (colonIdx < 3) continue;
        const prefixStr = candStr.slice(0, colonIdx).trim();
        const prefixNorm = normalizeSearchText(prefixStr);
        if (!prefixNorm || prefixNorm === coreNorm || Math.abs(prefixNorm.length - probeLen) > 3) continue;
        const distPrefix = weightedKeyboardEditDistanceNormalized(probeCore, prefixNorm, maxAllowedCost);
        if (distPrefix <= maxAllowedCost) {
          const normRatio = 1 - distPrefix / Math.max(probeLen, prefixNorm.length);
          if (normRatio >= 0.72 && (!bestCatalogMatch || normRatio > bestCatalogMatch.score)) {
            bestCatalogMatch = { title: prefixStr, score: normRatio };
          }
        }
        continue;
      }

      // Direct exact transliteration match (e.g. "koenig der loewen" -> "König der Löwen")
      const candTranslit = hasGermanUmlautRe.test(candStr) ? normalizeGermanTranslit(candStr) : candNorm;
      if (candTranslit === probeTranslit && candNorm !== coreNorm) {
        bestCatalogMatch = { title: candStr, score: 0.99 };
        break;
      }

      // Quick character overlap prefilter to keep 4000+ catalog scans < 2ms
      let sharedChars = 0;
      for (let i = 0; i < candNorm.length; i++) {
        if (probeSet.has(candNorm[i])) sharedChars++;
      }
      if (sharedChars < minSharedChars) continue;

      const dist = weightedKeyboardEditDistanceNormalized(probeCore, candNorm, maxAllowedCost);
      if (dist <= maxAllowedCost) {
        const score = 1 - dist / Math.max(probeLen, candNorm.length);
        // Require stronger match for short words so "vin" never fuzzy-matches random 3-letter titles
        if (score >= minScore && (!bestCatalogMatch || score > bestCatalogMatch.score)) {
          bestCatalogMatch = { title: candStr, score };
        }
      }
    }
  }

  // Prefer high-confidence catalog title match when user typed a misspelled title present in catalog
  if (bestCatalogMatch && bestCatalogMatch.score >= 0.78) {
    // If token fix already produced the exact same normalized query as the catalog title, return clean catalog casing!
    return {
      suggestedQuery: bestCatalogMatch.title + yearSuffix,
      reason: 'catalog_fuzzy',
      confidence: Math.min(0.99, Number(bestCatalogMatch.score.toFixed(3))),
      changedTokens: changedTokens.length > 0 ? changedTokens : [{ from: core, to: bestCatalogMatch.title }],
    };
  }

  if ((hasTokenFix || hasRepeatFix) && tokenFixedNorm && tokenFixedNorm !== coreNorm) {
    return {
      suggestedQuery: tokenFixedQuery + yearSuffix,
      reason: hasTokenFix ? 'typo_word' : 'repeat_chars',
      confidence: hasTokenFix ? 0.9 : 0.84,
      changedTokens,
    };
  }

  if (bestCatalogMatch) {
    return {
      suggestedQuery: bestCatalogMatch.title + yearSuffix,
      reason: 'catalog_fuzzy',
      confidence: Number(bestCatalogMatch.score.toFixed(3)),
      changedTokens: [{ from: core, to: bestCatalogMatch.title }],
    };
  }

  return null;
}
