# Covey.Town

Covey.Town provides a virtual meeting space where different groups of people can have simultaneous video calls, allowing participants to drift between different conversations, just like in real life.
Covey.Town was built for Northeastern's [Spring 2021 software engineering course](https://neu-se.github.io/CS4530-CS5500-Spring-2021/), and is designed to be reused across semesters.
You can view our reference deployment of the app at [app.covey.town](https://app.covey.town/), and our project showcase ([Fall 2022](https://neu-se.github.io/CS4530-Fall-2022/assignments/project-showcase), [Spring 2022](https://neu-se.github.io/CS4530-Spring-2022/assignments/project-showcase), [Spring 2021](https://neu-se.github.io/CS4530-CS5500-Spring-2021/project-showcase)) highlight select student projects.

![Covey.Town Architecture](docs/covey-town-architecture.png)

The figure above depicts the high-level architecture of Covey.Town.
The frontend client (in the `frontend` directory of this repository) uses the [PhaserJS Game Library](https://phaser.io) to create a 2D game interface, using tilemaps and sprites.
The frontend implements video chat using the [Agora Video SDK for Web](https://docs.agora.io/en/video-calling/overview/product-overview). No Twilio package is a dependency of either half of this repository any more. The UI, however, is still derived from [Twilio's React Starter App](https://github.com/twilio/twilio-video-app-react) — its chat window, theme, layout, device dialogs and pre-join screen live in `frontend/src/components/VideoCall/VideoFrontend` and are reused under the Apache License 2.0, whose copyright notice is kept at `VideoFrontend/LICENSE`. Those components are written against the interfaces in `frontend/src/components/VideoCall/videoTypes.ts`, which `Agora/agoraAdapter.ts` implements. See [docs/agora-migration.md](docs/agora-migration.md).

A backend service (in the `townService` directory) implements the application logic: tracking which "towns" are available to be joined, and the state of each of those towns.

## Running this app locally

Running the application locally entails running both the backend service and a frontend.

### Setting up the backend

To run the backend, you will need an [Agora](https://www.agora.io/) account. Agora provides new
accounts with 10,000 free minutes per month, which is more than enough to get started.
To create an account and configure your local environment:

1. Go to [Agora](https://www.agora.io/) and create an account, then create a project in the Agora
   Console.
2. In the project's settings, enable **App Certificate** (the server mints a token per player, so
   the project must not be in "App ID only" mode).
3. Create a `.env` file in the `townService` directory, setting the values as follows:

| Config Value              | Description                                                |
| ------------------------- | ---------------------------------------------------------- |
| `AGORA_APP_ID`            | The project's App ID, from the Agora Console.              |
| `AGORA_APP_CERTIFICATE`   | The project's App Certificate. This is a secret.           |

Both are 32 hex characters. `.env` is gitignored: never commit either value, and put them in
GitHub Actions secrets rather than in a workflow file.

To confirm Agora accepts what the server mints, run `npm run agora:check` in `townService`. It
checks the credentials, mints a real token, and prints the App ID, channel, UID and token to paste
into [Agora's web demo](https://webdemo.agora.io/basicVideoCall/index.html); joining there proves
the server half end to end.

Agora is the only video provider. There is no `VIDEO_PROVIDER` switch and no Twilio fallback:
the Twilio contract ended on 7 December, so a fallback to it could not have worked, and the
packages, the client and the credentials are all gone. If you have `VIDEO_PROVIDER=twilio` or any
`TWILIO_*` variables left in a `.env` from before, they are ignored — delete them.

Without `AGORA_APP_ID` and `AGORA_APP_CERTIFICATE` the server still runs and towns still work:
`getTokenForTown` logs and returns `'missing'`, and the frontend joins the town without video
rather than failing the join. That is what lets CI and the e2e suite run with no credentials at
all.

### Starting the backend

Once your backend is configured, you can start it by running `npm start` in the `townService` directory (the first time you run it, you will also need to run `npm install`).
The backend will automatically restart if you change any of the files in the `townService/src` directory.

### Configuring the frontend

Create a `.env` file in the `frontend` directory, with the line: `NEXT_PUBLIC_TOWNS_SERVICE_URL=http://localhost:8081` (if you deploy the towns service to another location, put that location here instead)

For ease of debugging, you might also set the environmental variable `NEXT_PUBLIC_TOWN_DEV_MODE=true`. When set to `true`, the frontend will
automatically connect to the town with the friendly name "DEBUG_TOWN" (creating one if needed), and will *not* render the video overlay. This is useful if you want to quickly test changes to the frontend (reloading the page and re-acquiring video devices can be much slower than re-loading without video).

### Running the frontend

In the `frontend` directory, run `npm start` (again, you'll need to run `npm install` the very first time). After several moments (or minutes, depending on the speed of your machine), a browser will open with the frontend running locally.
The frontend will automatically re-compile and reload in your browser if you change any files in the `frontend/src` directory.