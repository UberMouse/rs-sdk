import type { Crossing, Tile } from '../types';

/** A placement (spawn cluster or placed loc) no tile on land is used from, given no row: its trigger, npc or loc config (or, for a zone, its bounds), tile. */
export interface Miss {
    trigger: string;
    config: string;
    tile: Tile;
}

/** A landing off walkable land, left out of its row; with `to`, one on a blocked tile, landed beside on `to`. */
export interface OffLand extends Miss {
    landing: Tile;
    to?: Tile[];
}

/** What a crossing source derives: its rows, the placements given none and the landings left out. */
export interface CrossingDerivation {
    crossings: Crossing[];
    unstood: Miss[];
    offLand: OffLand[];
}
