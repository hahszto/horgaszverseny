// Hungarian freshwater fish species, plus accent-insensitive search helpers.
// The species names themselves are user-facing, so they stay in Hungarian.

// Order matters: the most commonly caught species come first, because this is
// the initial chip order until all-time usage counts exist.
export const SPECIES = [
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

// Lowercases, strips accents and tidies whitespace.
// NFD decomposition also splits ő and ű into base letter + combining mark.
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

// True if any word in haystack starts with needle. Used for both species and
// angler names. Hyphens and punctuation count as word breaks; a multi-word
// query matches consecutive words. An empty query always matches, so the
// full list shows.
//   wordStartMatch('Kiss Béla', 'be')        -> true
//   wordStartMatch('Kiss Béla', 'iss')       -> false
//   wordStartMatch('Kiss Béla', 'kiss bé')   -> true
//   wordStartMatch('Petényi-márna', 'mar')   -> true
export function wordStartMatch(haystack, needle) {
  const words = (s) => normalize(normalize(s).replace(/[-.,;:()/]/g, ' '));
  const query = words(needle);
  if (!query) return true;
  return ` ${words(haystack)}`.includes(` ${query}`);
}
