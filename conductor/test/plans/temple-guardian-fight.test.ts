// Priest in Peril's dog, fought on the server's clock. The temple has one for everybody, and its death counts for whoever did it the
// most damage (temple_guardian.rs2, npc_findhero): the bot can give the last blow to one that another player left hurt.
import { expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { resolveComponent } from '../../actions/press';
import plan from '../../plans/priest-in-peril';
import { FightDriver, type Foe } from '../fight-world';
import { withQuestJournal } from '../journal';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const QUEST = 'priestperil';
const ENTRY = resolveComponent(`questlist:${QUEST}`)!.componentId;
const AT = { x: 3405, z: 9902 };
const TOLD = 'There was an annoying dog below the temple, and he has asked me to kill it for him';
const KILLED = 'He asked me to kill it, which I did easily. I should tell King Roald';

/** The quest moves on once the dog's death is through (temple_guardian.rs2: a delay, the body gone, then the stage). */
const CREDIT_TICKS = 4;
/** Its journal goes by the kills that are the bot's. */
class Temple extends FightDriver {
    private reading = false;
    private wonAt: number | null = null;
    override state(): BotWorldState {
        const s = super.state();
        if (this.won.length > 0) this.wonAt ??= s.tick;
        const credited = this.wonAt !== null && s.tick >= this.wonAt + CREDIT_TICKS;
        return this.reading ? withQuestJournal(s, QUEST, [credited ? KILLED : TOLD]) : s;
    }
    override async nextTick() {
        await super.nextTick();
        return this.state();
    }
    override async send(a: BotAction) {
        if (a.type === 'closeModal') this.reading = false;
        if (a.type === 'clickComponent' && a.componentId === ENTRY) this.reading = true;
        return super.send(a);
    }
}

const dog = (index: number, more: Partial<Foe> = {}): Foe => ({
    index,
    combatLevel: 30,
    x: AT.x + 1,
    z: AT.z,
    hp: 45,
    hits: 3,
    ...more,
});
const LEFT_HURT = { hp: 15, before: 30 };

const play = async (foes: Foe[], bucket = false) => {
    const start = world()
        .player({ at: AT, combatLevel: 60 })
        .levels({ Attack: 50, Strength: 50, Defence: 50, Hitpoints: 50, Prayer: 43 }, 40)
        .equipment({ name: 'Rune scimitar', id: 1333 })
        .combatStyle(1)
        .quests({ [QUEST]: 'started' })
        .inv('Pot')
        .inv('Coins', 300);
    const driver = new Temple(bucket ? start.inv('Bucket', 1, { id: 1925 }) : start, AT, foes, {
        name: 'Temple guardian',
        life: { hp: 50, max: 50 },
        pack: Array<string>(5).fill('Lobster'),
        damage: 5,
    });
    await simulatePlan(plan, { driver, stops: [{ kind: 'ticks', ticks: 200 }] });
    return driver.won;
};

test('the dog that another player had the kill of is fought again', async () => {
    expect(await play([dog(7, LEFT_HURT), dog(8, { x: AT.x + 5 })])).toEqual([8]);
});

test('with the Bucket bought, a dog the journal has alive is still fought', async () => {
    expect(await play([dog(7)], true)).toEqual([7]);
});

test('a dog of its own is fought once', async () => {
    expect(await play([dog(7), dog(8, { x: AT.x + 5 })])).toEqual([7]);
});
