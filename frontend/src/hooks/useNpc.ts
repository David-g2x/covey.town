import { useEffect, useState } from 'react';
import { NpcModel } from '../types/CoveyTownSocket';
import useTownController from './useTownController';

/** The town's NPC, kept up to date with npcUpdated; undefined if the town has none */
export function useNpc(): NpcModel | undefined {
  const townController = useTownController();
  const [npc, setNpc] = useState<NpcModel | undefined>(townController.npc);
  useEffect(() => {
    setNpc(townController.npc);
    townController.addListener('npcUpdated', setNpc);
    return () => {
      townController.removeListener('npcUpdated', setNpc);
    };
  }, [townController]);
  return npc;
}

/** Whether our player is within chatting range of the NPC (npcProximityChange) */
export function useIsNearNpc(): boolean {
  const townController = useTownController();
  const [isNear, setIsNear] = useState(townController.isNearNpc);
  useEffect(() => {
    setIsNear(townController.isNearNpc);
    townController.addListener('npcProximityChange', setIsNear);
    return () => {
      townController.removeListener('npcProximityChange', setIsNear);
    };
  }, [townController]);
  return isNear;
}

/** Whether the chat window with the NPC is open (npcChatChanged) */
export function useNpcChatOpen(): boolean {
  const townController = useTownController();
  const [isOpen, setIsOpen] = useState(townController.npcChatOpen);
  useEffect(() => {
    setIsOpen(townController.npcChatOpen);
    townController.addListener('npcChatChanged', setIsOpen);
    return () => {
      townController.removeListener('npcChatChanged', setIsOpen);
    };
  }, [townController]);
  return isOpen;
}
