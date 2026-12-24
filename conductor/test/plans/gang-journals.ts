// The quest journals of Shield of Arrav and Heroes' Quest at each stage, on either side, as the game prints them
// (blackarmgang_journal.rs2, hero_journal.rs2).
const HEAD =
    "Achietties will let me into the Heroes' Guild if I can get: 1) An Entranan firebird feather. I should check if anyone important on Entrana knows where I can find an Entrana firebird. 2) A cooked lava eel. I should speak to a fishing expert.";
const NO_ARMBAND = `${HEAD} 3) A master thief's armband.`;

/** Heroes' Quest in the Phoenix Gang. */
export const HEROES = (() => {
    const JOINED = `${NO_ARMBAND} I worked with the Phoenix Gang when I was searching for the Shield of Arrav. I should visit their hideout, maybe they can help me.`;
    const SPOKE = `${JOINED} I spoke to Straven about the Master Thieves Armband.`;
    const TO_ALFONSE = `${SPOKE} He told me that I can get one by stealing Pete's Candlestick I should use the password he gave me at Brimhaven`;
    const PASSWORD = `${SPOKE} Then I told Alfonse the password 'Gherkin'.`;
    const TO_CHARLIE = `${PASSWORD} He said I should speak to Charlie round the back`;
    const DOOR = `${PASSWORD} Charlie told me about a secret door into Scarface Pete's hideout, but he couldn't find a way of getting through it.`;
    const TO_GRIP = `${DOOR} Maybe another player can help me get through this door?`;
    const RIVAL =
        'A rival gang member collected a candlestick for me after I killed Grip and got the Treasure Room key for them.';
    const GRIP_DEAD = `${DOOR} ${RIVAL} As soon as they have given me my candlestick I should head back to Varrock and give it to Straven for my reward`;
    const REWARDED = `${HEAD} 3) A master thief's armband - I now have one! I spoke to Straven about the Master Thieves Armband. Then I told Alfonse the password 'Gherkin'. Charlie told me about a secret door into Scarface Pete's hideout, but he couldn't find a way of getting through it. ${RIVAL} I gave Straven Scarface Pete's candlestick, and in reward he gave me a Master Thieves Armband to prove my skills.`;
    return { JOINED, TO_ALFONSE, TO_CHARLIE, TO_GRIP, GRIP_DEAD, REWARDED };
})();

/** Heroes' Quest in the Black Arm Gang. */
export const HEROES_PARTNER = (() => {
    const KATRINE = `${NO_ARMBAND} Katrine (the leader of the Black Arm Gang in south-west Varrock) can help me.`;
    const SPOKE = `${NO_ARMBAND} I spoke to Katrine about the master thief's armband. She told me I can get one by stealing one of Pete's candlesticks.`;
    const TO_GRUBOR = `${SPOKE} I should say the password she gave me at the Black Arm hideout in Brimhaven. It's located south-east of the Shrimp and Parrot.`;
    const LET_IN = `${SPOKE} I used the Black Arm password to enter the Brimhaven Black Arm hideout, south-east of the Shrimp and Parrot.`;
    const TROBERT = `${LET_IN} Trobert, the Brimhaven Black Arm leader, told me that the key to the treasure room is carried by Grip, Scarface Pete's head guard. He provided me with the ID papers of Grip's new deputy, a deserter from the Black Knight's Fortress.`;
    const TO_GARV = `${TROBERT} I need to disguise myself as Hartigen the Black Knight in order to get inside Scarface Pete's mansion.`;
    const PASSED = `${TROBERT} I managed to pass myself off as Hartigen the Black Knight and enter Scarface Pete's mansion.`;
    const TO_GRIP = `${PASSED} Now I need to present myself to Grip, the head guard.`;
    const PRESENTED = `${PASSED} I presented myself to Grip, who has the key to the treasure room.`;
    const DEPUTY = `${PRESENTED} I can move around the hideout, but now I need Grip's key  to get into the treasure room and get the candlestick. Maybe another player can help me discreetly defeat Grip?`;
    const LOOTED = `${PRESENTED} With the help of a Phoenix Gang member who killed Grip for me, I managed to get a candlestick from the chest in the treasure room of Scarface Pete's mansion. After rewarding the player who assisted me, I should take the Pete's candlestick to Katrine for my master thief's armband.`;
    const REWARDED = `${PRESENTED.replace("3) A master thief's armband.", "3) A master thief's armband - I now have one!")} With the help of a Phoenix Gang member who killed Grip for me, I managed to get a candlestick from the chest in the treasure room of Scarface Pete's mansion. I gave Scarface Pete's candlestick to Katrine, and in reward she gave me a master thief's armband.`;
    return { KATRINE, TO_GRUBOR, LET_IN, TO_GARV, TO_GRIP, DEPUTY, LOOTED, REWARDED };
})();

/** Shield of Arrav in the Phoenix Gang, the part the plan reads. */
export const ARRAV = (() => {
    const TOLD = 'He offered to let me join the Gang in return for killing Jonny the Beard';
    const JOINED = `${TOLD} I gave this Report to Straven and he allowed me to join the Phoenix Gang.`;
    return { TOLD, JOINED };
})();

/** Shield of Arrav in the Black Arm Gang. */
export const ARRAV_PARTNER = (() => {
    const KATRINE = 'He directed me to speak to Katrine in the gang HQ.';
    const ASKED = `He directed me to speak to Katrine in the Gang Headquarters. She offered to let me join the gang in return for stealing two Phoenix Crossbows from the Phoenix Gang.`;
    const SEEK = `${ASKED} I should seek help by asking a Fellow Adventurer to infiltrate the Phoenix Gang.`;
    const KEY = `${ASKED} With the help of a Fellow Adventurer, I was able to obtain a Key to the Phoenix Gang's Weapon Stash south east of the Blue Moon Inn. I should now be able to steal the Crossbows`;
    const BOWS = `${ASKED} With the help of a Fellow Adventurer, I was able to obtain these Crossbows. I should now return them to Katrine.`;
    const JOINED = `${ASKED} With the help of a Fellow Adventurer, I was able to obtain two Phoenix Crossbows. I gave them to Katrine and she allowed me to join the Black Arm Gang.`;
    return { KATRINE, ASKED, SEEK, KEY, BOWS, JOINED };
})();
