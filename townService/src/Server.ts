import Express from 'express';
import * as http from 'http';
import CORS from 'cors';
import { AddressInfo } from 'net';
import swaggerUi from 'swagger-ui-express';
import fs from 'fs/promises';
import { Server as SocketServer } from 'socket.io';
import { RegisterRoutes } from '../generated/routes';
import errorHandler from './lib/errorHandler';
import TownsStore from './lib/TownsStore';
import { ClientToServerEvents, ServerToClientEvents } from './types/CoveyTownSocket';
import { TownsController } from './town/TownsController';
import { defaultNpcWaypoints } from './town/NpcPatrol';
import { parseNpcAppearance } from './town/NpcConfig';
import { logError } from './Utils';
import createLLMRouter from './llm/LLMRouter';

// Create the server instances
const app = Express();
app.use(CORS());
const server = http.createServer(app);
const socketServer = new SocketServer<ClientToServerEvents, ServerToClientEvents>(server, {
  cors: { origin: '*' },
});

// Initialize the towns store with a factory that creates a broadcast emitter for a town
TownsStore.initializeTownsStore((townID: string) => socketServer.to(townID));

// Connect the socket server to the TownsController. We use here the same pattern as tsoa
// (the library that we use for REST), which creates a new controller instance for each request
socketServer.on('connection', socket => {
  new TownsController().joinTown(socket);
});

// Set the default content-type to JSON
app.use(Express.json());

// Add a /docs endpoint that will display swagger auto-generated documentation
app.use('/docs', swaggerUi.serve, async (_req: Express.Request, res: Express.Response) => {
  const swaggerSpec = await fs.readFile('../shared/generated/swagger.json', 'utf-8');
  return res.send(swaggerUi.generateHTML(JSON.parse(swaggerSpec)));
});

// Register the streaming LLM routes (plain Express, since tsoa cannot stream responses)
app.use('/llm', createLLMRouter());

// Register the TownsController routes with the express server
RegisterRoutes(app);

// Add a middleware for Express to handle errors
app.use(errorHandler);

// Start the configured server, defaulting to port 8081 if $PORT is not set
server.listen(process.env.PORT || 8081, () => {
  const address = server.address() as AddressInfo;
  // eslint-disable-next-line no-console
  console.log(`Listening on ${address.port}`);
  if (process.env.DEMO_TOWN_ID) {
    // Development only: NPC_DEMO_APPEARANCE picks the demo guide's character model, for checking
    // each model's sprites. Unset, the demo town gets the default guide.
    const rawAppearance =
      process.env.NODE_ENV === 'development' ? process.env.NPC_DEMO_APPEARANCE : undefined;
    const appearance = parseNpcAppearance(rawAppearance);
    if (rawAppearance && !appearance) {
      // eslint-disable-next-line no-console
      console.warn(
        `Ignoring NPC_DEMO_APPEARANCE="${rawAppearance}": not a character model ID. ` +
          'The demo town gets the default guide.',
      );
    }
    TownsStore.getInstance()
      .createTown(
        process.env.DEMO_TOWN_ID,
        false,
        undefined,
        appearance ? { appearance } : undefined,
      )
      .then(town => {
        if (process.env.NODE_ENV === 'development' && process.env.NPC_PATROL_DEMO === 'true') {
          // Temporary development NPC for testing the server patrol.
          // The town's resolved configuration supplies the guide's public settings.
          town.initializeNpc({
            id: 'town-guide',
            location: {
              ...defaultNpcWaypoints[0],
              rotation: 'front',
              moving: false,
            },
            state: 'patrolling',
          });
          town.startNpcPatrol();
        }
      })
      .catch(logError);
  }
});
