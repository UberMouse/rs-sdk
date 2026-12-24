// The items several legs of the route want by name, each with why no other of its kind does (lib/intents.ts, `exact`).
import { exact } from '@conductor/lib/intents';

export const EXCALIBUR = exact(
    'Excalibur',
    'only it kills the Black Knight Titan, and it frees Merlin; no shop sells it',
);
export const GHOSTSPEAK = exact(
    'Ghostspeak amulet',
    'the ghosts of Lumbridge and Mort Myre are understood with no other',
);
/** Worn from the Fight Arena to Holy Grail; the Wilderness laps in between bank it. */
export const EARLY_ARMOUR = exact(
    ['Khazard helmet', 'Khazard armour'],
    'what the Fight Arena leaves worn: nothing better is owned before Holy Grail',
);
export const CLIMBING_BOOTS = exact(
    'Climbing boots',
    'the rocks past Death Plateau want them worn, and Dunstan spikes them',
);
export const REDBERRY_PIE = exact('Redberry pie', 'Thurgo talks for no other');
export const PINEAPPLE_CHUNKS = exact('Pineapple chunks', "they go in the parrot's Alco-chunks");
export const DWELLBERRIES = exact('Dwellberries', "Alrena's gas mask (Plague City) is made with them");
export const BLURBERRY_SPECIAL = exact(
    'Blurberry special',
    "Harold's second drink (Death Plateau): after it he loses every throw",
);
export const BREAD = exact('Bread', "Tenzing's ten loaves and the one of Merlin's Crystal");
export const TROUT = exact('Trout', 'Tenzing takes ten of them, so nothing else may eat the last');
export const SWORDFISH = exact('Swordfish', 'the fish the Catherby legs leave in the pack');
/** All there is to eat before the first bank. */
export const TUTORIAL_FOOD = exact(['Shrimps', 'Bread'], 'what the tutorial leaves in the pack');
/** One slot each; the pickaxe is kept. */
export const TUTORIAL_GIFTS = exact(
    [
        'Bronze axe',
        'Tinderbox',
        'Small fishing net',
        'Shrimps',
        'Bucket',
        'Pot',
        'Bronze dagger',
        'Bronze sword',
        'Wooden shield',
        'Shortbow',
        'Bronze arrow',
        'Body rune',
    ],
    'what the tutorial leaves an account made for one skill no use for',
);
export const STALL_FOOD = exact(
    ['Bread', 'Cake', '2/3 cake', 'Slice of cake', 'Chocolate slice'],
    "what the Ardougne baker's stall gives",
);
export const MAGIC_SHORTBOW = exact('Magic shortbow', 'ranged-bow makes it, before the Ranged level that draws it');
export const STARTER_BOW = exact('Shortbow', 'Lowe sells it for the first Ranged levels');
export const IRON_ARROW = exact('Iron arrow', 'the best a Shortbow shoots, bought from Lowe');
export const STEEL_ARROW = exact('Steel arrow', 'fletched and bought for the Magic shortbow: the best Lowe has cheap');
export const MITHRIL_ARROW = exact('Mithril arrow', "fletched from Hickton's arrowtips");
export const YEW_LONGBOW = exact('Yew longbow', 'fletched to be alched');
export const IRON_PLATEBODY = exact('Iron platebody', 'smithed to be alched');
export const FLY_FISH = exact(['Trout', 'Salmon'], 'what the fly rod catches');
export const MITHRIL_SCIMITAR = exact('Mithril scimitar', 'the leg buys it for its price: Excalibur follows');
/** Zeke has one Mithril scimitar, back in 4,000 ticks: the next best he has does until Excalibur. */
export const EARLY_SCIMITARS = [
    MITHRIL_SCIMITAR,
    ...exact(['Steel scimitar', 'Iron scimitar'], 'what Zeke has left with the Mithril one sold'),
];
