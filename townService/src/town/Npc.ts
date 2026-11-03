import { NpcActivityState, NpcConfig, NpcModel, PlayerLocation } from '../types/CoveyTownSocket';

/** Stores and manages one NPC's server-side runtime state. */
export default class Npc {
  private readonly _id: string;

  private _location: PlayerLocation;

  private _state: NpcActivityState;

  constructor(model: Pick<NpcModel, 'id' | 'location' | 'state'>) {
    this._id = model.id;
    this._location = { ...model.location };
    this._state = model.state;
  }

  /** Updates the NPC's location and behavior using server-calculated data. */
  public updateMovement(location: PlayerLocation, state: NpcActivityState): void {
    this._location = { ...location };
    this._state = state;
  }

  /** Selects only NpcModel fields and copies location to protect the stored runtime state. */
  public toModel(config: NpcConfig): NpcModel {
    return {
      id: this._id,
      name: config.name,
      appearance: config.appearance,
      personality: config.personality,
      location: { ...this._location },
      state: this._state,
    };
  }
}
