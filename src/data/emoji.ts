// A picture for each thing in the card's picture view (Mimi, Dec 4): an emoji that's already in its name, else one
// that fits a word in its name, else its category's, else nothing (the card shows its first letter instead).

// words that say the most, wherever they are in the name ("Christmas lights" is Christmas, not a bulb)
const STRONG: Record<string, string> = {
  christmas: '🎄', xmas: '🎄', halloween: '🎃', easter: '🐣', birthday: '🎂', disco: '🪩', vacuum: '🧹', picnic: '🧺',
  yoga: '🧘', bike: '🚲', bicycle: '🚲', camping: '⛺', baby: '🍼', dog: '🐕', cat: '🐈',
};
// the rest: the last word that fits wins ("winter boots" is boots)
const WORDS: Record<string, string> = {
  boot: '🥾', welly: '👢', wellies: '👢', shoe: '👟', sneaker: '👟', trainer: '👟', sandal: '🩴', flipflop: '🩴', slipper: '🥿', heel: '👠',
  sock: '🧦', tights: '🧦', umbrella: '☂️', bag: '👜', handbag: '👜', backpack: '🎒', rucksack: '🎒', suitcase: '🧳', luggage: '🧳',
  bulb: '💡', lamp: '💡', light: '💡', torch: '🔦', flashlight: '🔦', battery: '🔋', batteries: '🔋', charger: '🔌', cable: '🔌', plug: '🔌',
  tea: '🍵', coffee: '☕', mug: '☕', cup: '☕', glass: '🥛', plate: '🍽️', cutlery: '🍴', knife: '🔪', pan: '🍳', pot: '🍲', jar: '🫙',
  wine: '🍷', beer: '🍺', bottle: '🍾', pasta: '🍝', rice: '🍚', flour: '🌾', spice: '🧂', salt: '🧂', sugar: '🧂', baking: '🧁', chocolate: '🍫',
  game: '🎲', dice: '🎲', puzzle: '🧩', card: '🃏', toy: '🧸', teddy: '🧸', lego: '🧱', ball: '⚽', football: '⚽', racket: '🎾', tennis: '🎾',
  plaster: '🩹', bandage: '🩹', medicine: '💊', pill: '💊', tablet: '💊', thermometer: '🌡️', toothbrush: '🪥', toothpaste: '🪥',
  dryer: '💨', hairdryer: '💨', brush: '🪮', comb: '🪮', razor: '🪒', soap: '🧼', shampoo: '🧴', cream: '🧴', sunscreen: '🧴', lotion: '🧴',
  perfume: '🧴', makeup: '💄', lipstick: '💄', nail: '💅', towel: '🛁', sponge: '🧽', bucket: '🪣', broom: '🧹', mop: '🧹', cloth: '🧽',
  glasses: '👓', sunglasses: '🕶️', jacket: '🧥', coat: '🧥', scarf: '🧣', glove: '🧤', mitten: '🧤', hat: '👒', cap: '🧢', beanie: '🧢',
  shirt: '👕', tshirt: '👕', top: '👕', jumper: '🧶', sweater: '🧶', dress: '👗', skirt: '👗', jeans: '👖', trousers: '👖', pants: '👖',
  shorts: '🩳', swimsuit: '🩱', bikini: '👙', clothes: '👕', underwear: '🩲', pyjamas: '👕', tie: '👔', suit: '👔',
  album: '📔', photo: '🖼️', frame: '🖼️', picture: '🖼️', book: '📚', notebook: '📓', diary: '📔', paper: '📄', document: '📄', paperwork: '📄',
  file: '🗂️', folder: '🗂️', passport: '🛂', letter: '✉️', envelope: '✉️', stamp: '✉️', receipt: '🧾', bill: '🧾', map: '🗺️',
  pen: '🖊️', pencil: '✏️', marker: '🖍️', crayon: '🖍️', scissors: '✂️', tape: '📏', ruler: '📏', glue: '🧴', paint: '🎨', canvas: '🎨',
  tool: '🔧', tools: '🔧', spanner: '🔧', wrench: '🔧', hammer: '🔨', screwdriver: '🪛', drill: '🪛', saw: '🪚', screw: '🔩', bolt: '🔩',
  ladder: '🪜', key: '🔑', lock: '🔒', candle: '🕯️', gift: '🎁', present: '🎁', wrapping: '🎁', ribbon: '🎀', balloon: '🎈', decoration: '🎄',
  laptop: '💻', computer: '💻', phone: '📱', camera: '📷', headphones: '🎧', speaker: '🔊', remote: '📺', tv: '📺', console: '🎮', controller: '🎮',
  guitar: '🎸', piano: '🎹', drum: '🥁', ski: '🎿', snowboard: '🏂', skate: '⛸️', helmet: '⛑️', tent: '⛺', sleepingbag: '🛏️', pump: '🚲',
  pillow: '🛏️', bedding: '🛏️', duvet: '🛏️', sheet: '🛏️', blanket: '🛏️', mat: '🧘', rug: '🧶', curtain: '🪟',
  plant: '🪴', seed: '🌱', flower: '🌷', tulip: '🌷', vase: '🏺', watering: '🚿', hose: '🚿', shovel: '🪏', spade: '🪏', rake: '🪏', garden: '🌱',
  thread: '🧵', sewing: '🧵', needle: '🪡', wool: '🧶', yarn: '🧶', knitting: '🧶', button: '🪡',
  box: '📦', crate: '📦', basket: '🧺', hanger: '🪝', hook: '🪝', bin: '🗑️', coin: '🪙', money: '💶', wallet: '👛', purse: '👛', jewellery: '💍',
  jewelry: '💍', ring: '💍', necklace: '📿', watch: '⌚', clock: '⏰', alarm: '⏰', calendar: '📅', fan: '🌀', heater: '🔥', iron: '👔',
};
const CATEGORY: Record<string, string> = {
  clothes: '👕', tools: '🔧', seasonal: '🎄', kitchen: '🍳', bathroom: '🛁', paperwork: '📄', sport: '⚽', fun: '🎲',
};
// an emoji in the name itself (flags, and ones joined up like 👩‍🍳, count as one)
const IN_NAME = /\p{Regional_Indicator}{2}|\p{Extended_Pictographic}️?(?:‍\p{Extended_Pictographic}️?)*/u;
// "boots" → boot, "toothbrushes" → toothbrush, "batteries" → battery
const forms = (w: string) => [w, w.replace(/ies$/, 'y'), w.replace(/es$/, ''), w.replace(/s$/, '')];
const look = (map: Record<string, string>, w: string) => { for (const f of forms(w)) if (map[f]) return map[f]; return null; };

export function pictureFor(name: string, category: string | null | undefined): string | null {
  const own = name.match(IN_NAME);
  if (own) return own[0];
  const words = name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(/[^a-z]+/).filter(Boolean);
  for (const w of words) { const e = look(STRONG, w); if (e) return e; }
  const joined = words.join('');   // "hair dryer" → hairdryer, "t shirt" → tshirt
  for (let i = words.length - 1; i >= 0; i--) {
    const pair = i > 0 ? look(WORDS, words[i - 1] + words[i]) : null;
    const e = pair ?? look(WORDS, words[i]);
    if (e) return e;
  }
  return look(WORDS, joined) ?? (category ? CATEGORY[category.toLowerCase()] ?? null : null);
}
