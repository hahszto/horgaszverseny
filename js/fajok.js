// Magyarországi édesvízi halfajok és az ékezetfüggetlen keresés segédfüggvényei.

// A sorrend számít: a leggyakrabban fogott fajok állnak elöl, mert ez adja a
// gombok kezdeti sorrendjét, amíg nincs használati statisztika.
export const FAJOK = [
  'ponty',
  'tükörponty',
  'pikkelyes ponty',
  'nyurgaponty',
  'amur',
  'busa',
  'ezüstkárász',
  'kárász',
  'compó',
  'dévérkeszeg',
  'karikakeszeg',
  'laposkeszeg',
  'bagolykeszeg',
  'bodorka',
  'vörösszárnyú keszeg',
  'jászkeszeg',
  'szélhajtó küsz',
  'garda',
  'domolykó',
  'márna',
  'paduc',
  'szilvaorrú keszeg',
  'harcsa',
  'törpeharcsa',
  'csuka',
  'süllő',
  'kősüllő',
  'balin',
  'sügér',
  'naphal',
  'pisztrángsügér',
  'menyhal',
  'angolna',
  'szivárványos pisztráng',
  'sebes pisztráng',
  'kecsege',
  'tok',
  'amurgéb',
  'razbóra',
  'kínai razbóra',
  'folyami géb',
  'vágó durbincs',
  'selymes durbincs',
  'kurta baing',
  'szivárványos ökle',
  'fenékjáró küllő',
  'vágócsík',
  'réti csík',
  'kövi csík',
  'sujtásos küsz',

  // Ritkábban előforduló, idegenhonos vagy védett fajok.
  // (Védett halat vissza kell engedni, de a listában a pontos rögzítés miatt szerepel.)
  'koi ponty',
  'aranyhal',
  'fehér busa',
  'pettyes busa',
  'fekete amur',
  'afrikai harcsa',
  'fekete törpeharcsa',
  'leánykoncér',
  'nyúldomolykó',
  'fürge cselle',
  'Petényi-márna',
  'halványfoltú küllő',
  'felpillantó küllő',
  'homoki küllő',
  'törpecsík',
  'széles durbincs',
  'magyar bucó',
  'német bucó',
  'feketeszájú géb',
  'Kessler-géb',
  'csupasztorkú géb',
  'tarka géb',
  'botos kölönte',
  'cifra kölönte',
  'tüskés pikó',
  'lápi póc',
  'pénzes pér',
  'dunai galóca',
  'lénai tok',
  'vágótok',
  'sőregtok',
  'simatok',
  'viza',
  'lapátorrú tok',

  // Mindig a lista végén marad.
  'egyéb',
];

// Kisbetűsít, leszedi az ékezeteket, és rendbe teszi a szóközöket.
// Az NFD felbontás az ő és ű betűket is alapbetűre + ékezetjelre bontja.
//   normalize('Süllő')          -> 'sullo'
//   normalize('SÜLLŐ')          -> 'sullo'
//   normalize('  Tűz   Őr ')    -> 'tuz or'
export function normalize(str) {
  return String(str ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Igaz, ha a haystack valamelyik szava a needle-lel kezdődik. Halfajokra és
// horgászok nevére is használható. A kötőjel és az írásjel is szóhatár,
// a többszavas keresés egymást követő szavakra illeszkedik.
// Üres keresőkifejezésre mindig igaz (ilyenkor a teljes lista látszik).
//   szoKezdoEgyezes('Kiss Béla', 'be')        -> true
//   szoKezdoEgyezes('Kiss Béla', 'iss')       -> false
//   szoKezdoEgyezes('Kiss Béla', 'kiss bé')   -> true
//   szoKezdoEgyezes('Petényi-márna', 'mar')   -> true
export function szoKezdoEgyezes(haystack, needle) {
  const szavakra = (s) => normalize(normalize(s).replace(/[-.,;:()/]/g, ' '));
  const keresett = szavakra(needle);
  if (!keresett) return true;
  return ` ${szavakra(haystack)}`.includes(` ${keresett}`);
}
