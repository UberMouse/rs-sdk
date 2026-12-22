// The fresh Iron Man's iron ore: iron-ore-bank-khazard with the rune pickaxe it has just bought, to the ore the
// superheating to Magic and Smithing 99 still needs from where the account stands.
import { ironOreKhazard } from '@conductor/plans/iron-ore-bank-khazard';
import { oreNeed } from '@conductor/plans/lib/ironman';

export default ironOreKhazard(
    'iron-ore-ironman',
    'Mine iron at Port Khazard and bank it at Yanille: the ore still to superheat to Magic and Smithing 99',
    v => (v.bank('Iron ore') ?? 0) >= oreNeed(v),
    ['Rune pickaxe', 'Adamant pickaxe'],
);
