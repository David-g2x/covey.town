import { useEffect, useState } from 'react';
import { NpcModel } from '../types/CoveyTownSocket';
import useTownController from './useTownController';

type NpcChatInfo = Pick<NpcModel, 'id' | 'name' | 'appearance' | 'personality'>;

function chatInfo(npc: NpcModel | undefined): NpcChatInfo | undefined {
  if (!npc) return undefined;
  const { id, name, appearance, personality } = npc;
  return { id, name, appearance, personality };
}

/** Updates only when the NPC's identity or chat display data changes. */
export function useNpcChatInfo(): NpcChatInfo | undefined {
  const townController = useTownController();
  const [npc, setNpc] = useState<NpcChatInfo | undefined>(() => chatInfo(townController.npc));

  useEffect(() => {
    let current = chatInfo(townController.npc);
    setNpc(current);

    const onNpcUpdated = (next: NpcModel | undefined) => {
      if (
        current?.id === next?.id &&
        current?.name === next?.name &&
        current?.appearance === next?.appearance &&
        current?.personality === next?.personality
      ) {
        return;
      }
      current = chatInfo(next);
      setNpc(current);
    };

    townController.addListener('npcUpdated', onNpcUpdated);

    return () => {
      townController.removeListener('npcUpdated', onNpcUpdated);
    };
  }, [townController]);

  return npc;
}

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
