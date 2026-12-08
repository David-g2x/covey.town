/* eslint-disable no-await-in-loop,@typescript-eslint/no-loop-func,no-restricted-syntax */
import { ChakraProvider } from '@chakra-ui/react';
import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, RenderResult, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { mock, mockClear, MockProxy, mockReset } from 'jest-mock-extended';
import { nanoid } from 'nanoid';
import { act } from 'react-dom/test-utils';
import * as TownController from '../../classes/TownController';
import { LoginController } from '../../contexts/LoginControllerContext';
import { CancelablePromise, Town, TownsService } from '../../generated/client';
import * as useLoginController from '../../hooks/useLoginController';
import { mockTownController } from '../../TestUtils';
import TownSelection from './TownSelection';
import { defaultNpcConfig } from '../Town/npc/npcDisplay';
import { NpcAppearanceID, NpcPersonality } from '../../types/CoveyTownSocket';

const mockConnect = jest.fn(() => Promise.resolve());

const mockToast = jest.fn();
jest.mock('../VideoCall/VideoFrontend/hooks/useVideoContext/useVideoContext.ts', () => ({
  __esModule: true, // this property makes it work
  default: () => ({ connect: mockConnect }),
}));
jest.mock('@chakra-ui/react', () => {
  const ui = jest.requireActual('@chakra-ui/react');
  const mockUseToast = () => mockToast;
  return {
    ...ui,
    useToast: mockUseToast,
  };
});
function toCancelablePromise<T>(p: T): CancelablePromise<T> {
  return new CancelablePromise(async resolve => {
    resolve(p);
  });
}
const listTowns = (suffix: string) =>
  toCancelablePromise(
    [
      {
        friendlyName: `town1${suffix}`,
        townID: `1${suffix}`,
        currentOccupancy: 0,
        maximumOccupancy: 1,
      },
      {
        friendlyName: `town2${suffix}`,
        townID: `2${suffix}`,
        currentOccupancy: 2,
        maximumOccupancy: 10,
      },
      {
        friendlyName: `town3${suffix}`,
        townID: `3${suffix}`,
        currentOccupancy: 1,
        maximumOccupancy: 1,
      },
      {
        friendlyName: `town4${suffix}`,
        townID: `4${suffix}`,
        currentOccupancy: 8,
        maximumOccupancy: 8,
      },
      {
        friendlyName: `town5${suffix}`,
        townID: `5${suffix}`,
        currentOccupancy: 9,
        maximumOccupancy: 5,
      },
      {
        friendlyName: `town6${suffix}`,
        townID: `6${suffix}`,
        currentOccupancy: 99,
        maximumOccupancy: 100,
      },
    ]
      .map(a => ({
        sort: Math.random(),
        value: a,
      }))
      .sort((a, b) => a.sort - b.sort)
      .map(a => a.value),
  );

export function wrappedTownSelection() {
  return (
    <ChakraProvider>
      <TownSelection />
    </ChakraProvider>
  );
}

describe('Town Selection', () => {
  let mockTownsService: MockProxy<TownsService>;
  let useLoginControllerSpy: jest.SpyInstance<LoginController, []>;
  let mockLoginController: MockProxy<LoginController>;
  let coveyTownControllerConstructorSpy: jest.SpyInstance<
    TownController.default,
    [TownController.ConnectionProperties]
  >;
  let mockedTownController: MockProxy<TownController.default>;
  const expectedProviderVideoToken = nanoid();
  // Agora needs the App ID, channel and uid alongside the token, and all three come from the
  // controller. Giving the mock real values means the assertions below actually pin that.
  const expectedProviderVideoAppId = nanoid();
  const expectedVideoChannel = nanoid();
  const expectedVideoUid = nanoid();

  beforeAll(() => {
    mockTownsService = mock<TownsService>();
    useLoginControllerSpy = jest.spyOn(useLoginController, 'default');
    mockLoginController = mock<LoginController>();
    mockLoginController.townsService = mockTownsService;

    mockedTownController = mockTownController({
      providerVideoToken: expectedProviderVideoToken,
      providerVideoAppId: expectedProviderVideoAppId,
      townID: expectedVideoChannel,
      userID: expectedVideoUid,
    });

    coveyTownControllerConstructorSpy = jest.spyOn(TownController, 'default');
  });
  beforeEach(() => {
    jest.useFakeTimers();
    mockReset(mockTownsService);
    mockClear(useLoginControllerSpy);
    mockClear(mockLoginController);
    mockClear(mockedTownController);
    mockClear(coveyTownControllerConstructorSpy);
    useLoginControllerSpy.mockReturnValue(mockLoginController);
    coveyTownControllerConstructorSpy.mockReturnValue(mockedTownController);
    mockedTownController.connect.mockReturnValue(Promise.resolve());
  });
  describe('Listing public towns', () => {
    it('is called when rendering (hopefully by a useeffect, this will be checked manually)', async () => {
      jest.useRealTimers();
      mockTownsService.listTowns.mockImplementation(() => listTowns(nanoid()));
      const renderData = render(wrappedTownSelection());
      await waitFor(
        () => {
          expect(mockTownsService.listTowns).toHaveBeenCalledTimes(1);
        },
        { timeout: 200 },
      );
      renderData.unmount();
    });
    it('updates every 2000 msec', async () => {
      mockTownsService.listTowns.mockImplementation(() => listTowns(nanoid()));
      const renderData = render(wrappedTownSelection());
      await waitFor(() => {
        expect(mockTownsService.listTowns).toBeCalledTimes(1);
      });
      jest.advanceTimersByTime(2000);
      await waitFor(() => {
        expect(mockTownsService.listTowns).toBeCalledTimes(2);
      });
      jest.advanceTimersByTime(1000);
      await waitFor(() => {
        expect(mockTownsService.listTowns).toBeCalledTimes(2);
      });
      renderData.unmount();
    });
    it('stops updating when unmounted', async () => {
      mockTownsService.listTowns.mockImplementation(() => listTowns(nanoid()));
      const renderData = render(wrappedTownSelection());
      await waitFor(() => {
        expect(mockTownsService.listTowns).toBeCalledTimes(1);
      });
      jest.advanceTimersByTime(2000);
      await waitFor(() => {
        expect(mockTownsService.listTowns).toBeCalledTimes(2);
      });
      renderData.unmount();
      jest.advanceTimersByTime(10000);
      await waitFor(() => {
        expect(mockTownsService.listTowns).toBeCalledTimes(2);
      });
    });
    it('updates the page with all towns stored in currentPublicTowns', async () => {
      const suffix1 = nanoid();
      const suffix2 = nanoid();
      const expectedTowns1 = await listTowns(suffix1);
      const expectedTowns2 = await listTowns(suffix2);
      mockTownsService.listTowns.mockImplementation(() => listTowns(suffix1));
      const renderData = render(wrappedTownSelection());
      await waitFor(() => {
        expectedTowns1.map(town =>
          expect(renderData.getByText(town.friendlyName)).toBeInTheDocument(),
        );
      });
      mockTownsService.listTowns.mockImplementation(() => listTowns(suffix2));
      jest.advanceTimersByTime(2000);
      await waitFor(() => {
        expectedTowns2.forEach(town =>
          expect(renderData.getByText(town.friendlyName)).toBeInTheDocument(),
        );
        expectedTowns1.forEach(town =>
          expect(renderData.queryByText(town.friendlyName)).not.toBeInTheDocument(),
        );
      });
    });
    it('does not include the hardcoded demo in the listing', async () => {
      const suffix = nanoid();
      const expectedTowns1 = await listTowns(suffix);
      mockTownsService.listTowns.mockImplementation(() => listTowns(suffix));
      const renderData = render(wrappedTownSelection());
      await waitFor(() => {
        expectedTowns1.map(town =>
          expect(renderData.getByText(town.friendlyName)).toBeInTheDocument(),
        );
      });
      expect(renderData.queryByText('demoTownName')).not.toBeInTheDocument();
    });
    it('sorts towns by occupancy descending', async () => {
      const suffix1 = nanoid();
      const suffix2 = nanoid();
      let expectedTowns1 = await listTowns(suffix1);
      expectedTowns1 = expectedTowns1.sort((a, b) => b.currentOccupancy - a.currentOccupancy);

      let expectedTowns2 = await listTowns(suffix2);
      expectedTowns2 = expectedTowns2.sort((a, b) => b.currentOccupancy - a.currentOccupancy);

      mockTownsService.listTowns.mockImplementation(() => listTowns(suffix1));
      const renderData = render(wrappedTownSelection());
      await waitFor(() => {
        expectedTowns1.map(town =>
          expect(renderData.getByText(town.friendlyName)).toBeInTheDocument(),
        );
      });
      // All towns are in doc, now make sure they are sorted by occupancy
      let rows = renderData.getAllByRole('row');
      for (let i = 1; i < rows.length; i += 1) {
        // off-by-one for the header row
        const existing = within(rows[i]).getByText(expectedTowns1[i - 1].friendlyName);
        expect(existing).toBeInTheDocument();
        for (let j = 0; j < expectedTowns1.length; j += 1) {
          if (j !== i - 1) {
            expect(
              within(rows[i]).queryByText(expectedTowns1[j].friendlyName),
            ).not.toBeInTheDocument();
          }
        }
      }
      // Now, do that all again to make sure it sorts EVERY run
      mockTownsService.listTowns.mockImplementation(() => listTowns(suffix2));
      jest.advanceTimersByTime(2000);
      await waitFor(() =>
        expectedTowns2.map(town =>
          expect(renderData.getByText(town.friendlyName)).toBeInTheDocument(),
        ),
      );

      // All towns are in doc, now make sure they are sorted by occupancy
      rows = renderData.getAllByRole('row');
      for (let i = 1; i < rows.length; i += 1) {
        // off-by-one for the header row
        // console.log(rows[i]);
        const existing = within(rows[i]).getByText(expectedTowns2[i - 1].friendlyName);
        expect(existing).toBeInTheDocument();
        for (let j = 0; j < expectedTowns2.length; j += 1) {
          if (j !== i - 1) {
            expect(
              within(rows[i]).queryByText(expectedTowns2[j].friendlyName),
            ).not.toBeInTheDocument();
          }
        }
      }
    });
    it('represents each row in the table as specified', async () => {
      const suffix1 = nanoid();
      let expectedTowns = await listTowns(suffix1);
      expectedTowns = expectedTowns.sort((a, b) => b.currentOccupancy - a.currentOccupancy);
      mockTownsService.listTowns.mockImplementation(() => listTowns(suffix1));
      const renderData = render(wrappedTownSelection());
      await waitFor(() => {
        expectedTowns.forEach(town =>
          expect(renderData.getByText(town.friendlyName)).toBeInTheDocument(),
        );
      });
      const rows = renderData.getAllByRole('row');
      expectedTowns.forEach(town => {
        const row = rows.find(each => within(each).queryByText(town.townID));
        if (row) {
          const cells = within(row).queryAllByRole('cell');
          // Cell order: friendlyName, TownID, occupancy/join + button
          expect(cells.length).toBe(3);
          expect(within(cells[0]).queryByText(town.friendlyName)).toBeInTheDocument();
          expect(within(cells[1]).queryByText(town.townID)).toBeInTheDocument();
          expect(
            within(cells[2]).queryByText(`${town.currentOccupancy}/${town.maximumOccupancy}`),
          ).toBeInTheDocument();
        } else {
          fail(`Could not find row for town ${town.townID}`);
        }
      });
    });
  });

  describe('Creating and joining towns', () => {
    let renderData: RenderResult<typeof import('@testing-library/dom/types/queries')>;
    let townIDToJoinField: HTMLInputElement;
    let userNameField: HTMLInputElement;
    let joinTownByIDButton: HTMLElement;
    let expectedTowns: Town[];
    let newTownNameField: HTMLInputElement;
    let newTownIsPublicCheckbox: HTMLInputElement;
    let newTownButton: HTMLElement;

    beforeEach(async () => {
      jest.useFakeTimers();
      mockConnect.mockReset();
      mockToast.mockReset();

      const suffix = nanoid();
      expectedTowns = await listTowns(suffix);
      mockTownsService.listTowns.mockImplementation(() => listTowns(suffix));
      renderData = render(wrappedTownSelection());
      await waitFor(() => expect(renderData.getByText(`town1${suffix}`)).toBeInTheDocument());
      townIDToJoinField = renderData.getByPlaceholderText(
        'ID of town to join, or select from list',
      ) as HTMLInputElement;
      userNameField = renderData.getByPlaceholderText('Your name') as HTMLInputElement;
      joinTownByIDButton = renderData.getByTestId('joinTownByIDButton');
      newTownIsPublicCheckbox = renderData.getByLabelText('Publicly Listed') as HTMLInputElement;
      newTownNameField = renderData.getByPlaceholderText('New Town Name') as HTMLInputElement;
      newTownButton = renderData.getByTestId('newTownButton');
    });
    describe('Joining existing towns', () => {
      describe('Joining an existing town by ID', () => {
        const joinTownWithOptions = async (params: { coveyTownID: string; userName: string }) => {
          fireEvent.change(userNameField, { target: { value: params.userName } });
          await waitFor(() => {
            expect(userNameField.value).toBe(params.userName);
          });
          fireEvent.change(townIDToJoinField, { target: { value: params.coveyTownID } });
          await waitFor(() => expect(townIDToJoinField.value).toBe(params.coveyTownID));
          userEvent.click(joinTownByIDButton);
        };

        it('includes a connect button, which creates a new TownController and connects with the entered username and coveyTownID', async () => {
          const coveyTownID = nanoid();
          const userName = nanoid();

          await joinTownWithOptions({
            coveyTownID,
            userName,
          });

          // Check for call sequence
          await waitFor(() =>
            expect(coveyTownControllerConstructorSpy).toBeCalledWith({
              userName,
              townID: coveyTownID,
              loginController: mockLoginController,
            }),
          );
          await waitFor(() => expect(mockedTownController.connect).toBeCalled());
          await waitFor(() =>
            expect(mockConnect).toBeCalledWith(expectedProviderVideoToken, {
              appId: expectedProviderVideoAppId,
              channel: expectedVideoChannel,
              uid: expectedVideoUid,
              // Agora rechecks the token for the whole session, so the join also carries the way
              // to get a new one.
              renewToken: expect.any(Function),
            }),
          );
          await waitFor(() =>
            expect(mockLoginController.setTownController).toBeCalledWith(mockedTownController),
          );
        });
        // Video that cannot work must not stop anyone entering a town. Asserting on the App ID
        // threw into handleJoin's catch, so the player got "Unable to connect to Towns Service"
        // and setTownController never ran -- while newController.connect() had already put them in
        // the town on the server, so every attempt left an orphaned socket behind.
        describe('when the townsService cannot support video', () => {
          async function joinWith(controller: MockProxy<TownController.default>) {
            controller.connect.mockReturnValue(Promise.resolve());
            coveyTownControllerConstructorSpy.mockReturnValue(controller);
            await joinTownWithOptions({ coveyTownID: nanoid(), userName: nanoid() });
          }

          /**
           * A controller whose townsService sent no video App ID.
           *
           * The undefined has to be spelled out: `mock<TownController>()` auto-stubs every
           * property, so an App ID left unset reads back as a jest mock *function* -- truthy --
           * and `mockTownController` skips falsy values rather than defining them. Without this
           * these tests take the video path and pass for the wrong reason; measured, not assumed.
           */
          function controllerWithoutAppId() {
            const controller = mockTownController({
              providerVideoToken: expectedProviderVideoToken,
              townID: expectedVideoChannel,
              userID: expectedVideoUid,
            });
            Object.defineProperty(controller, 'providerVideoAppId', { value: undefined });
            return controller;
          }

          it('still joins the town when no video App ID was sent', async () => {
            // The normal state for anyone running locally without Agora credentials:
            // AgoraVideo.publicAppId returns undefined, so Town.videoAppId is undefined.
            const withoutAppId = controllerWithoutAppId();
            await joinWith(withoutAppId);

            await waitFor(() =>
              expect(mockLoginController.setTownController).toBeCalledWith(withoutAppId),
            );
          });

          it('does not try to join an Agora channel it has no App ID for', async () => {
            const withoutAppId = controllerWithoutAppId();
            await joinWith(withoutAppId);

            await waitFor(() =>
              expect(mockLoginController.setTownController).toBeCalledWith(withoutAppId),
            );
            expect(mockConnect).not.toBeCalled();
          });

          it('shows no connection error when video is simply unconfigured', async () => {
            const withoutAppId = controllerWithoutAppId();
            await joinWith(withoutAppId);

            await waitFor(() =>
              expect(mockLoginController.setTownController).toBeCalledWith(withoutAppId),
            );
            expect(mockToast).not.toBeCalledWith(
              expect.objectContaining({ title: 'Unable to connect to Towns Service' }),
            );
          });

          it("still joins the town when the token is the 'missing' sentinel", async () => {
            // getTokenForTown logs and returns the string 'missing' rather than throwing when
            // credentials are absent, so the token is truthy and passes the assert above it.
            // Handing that to Agora would just fail the join with a confusing error.
            const missingToken = mockTownController({
              providerVideoToken: 'missing',
              providerVideoAppId: expectedProviderVideoAppId,
              townID: expectedVideoChannel,
              userID: expectedVideoUid,
            });
            await joinWith(missingToken);

            await waitFor(() =>
              expect(mockLoginController.setTownController).toBeCalledWith(missingToken),
            );
            expect(mockConnect).not.toBeCalled();
          });
        });
        it('displays an error toast "Unable to join town" if the username is empty', async () => {
          const coveyTownID = nanoid();
          await joinTownWithOptions({
            coveyTownID,
            userName: '',
          });
          await waitFor(() =>
            expect(mockToast).toBeCalledWith({
              description: 'Please select a username',
              title: 'Unable to join town',
              status: 'error',
            }),
          );
        });
        it('displays an error toast "Unable to join town" if the TownID is empty', async () => {
          const userName = nanoid();
          await joinTownWithOptions({
            coveyTownID: '',
            userName,
          });
          await waitFor(() =>
            expect(mockToast).toBeCalledWith({
              description: 'Please enter a town ID',
              title: 'Unable to join town',
              status: 'error',
            }),
          );
        });

        it('displays an error toast "Unable to connect to Towns Service" if an error occurs', async () => {
          const coveyTownID = nanoid();
          const userName = nanoid();
          const errorMessage = `Err${nanoid()}`;

          // Configure mocks
          mockedTownController.connect.mockRejectedValue(new Error(errorMessage));

          await joinTownWithOptions({
            coveyTownID,
            userName,
          });

          // Check for call sequence
          await waitFor(() =>
            expect(mockToast).toBeCalledWith({
              description: `Error: ${errorMessage}`,
              title: 'Unable to connect to Towns Service',
              status: 'error',
            }),
          );
        });
      });
      describe('Joining an existing town from public town table', () => {
        it('includes a connect button in each row, which calls Video.setup, doLogin, and connect with the entered username and coveyTownID corresponding to that town', async () => {
          const rows = renderData.getAllByRole('row');
          for (const town of expectedTowns) {
            if (town.currentOccupancy < town.maximumOccupancy) {
              mockClear(mockedTownController);
              mockClear(mockLoginController);
              mockClear(coveyTownControllerConstructorSpy);
              mockConnect.mockClear();
              const row = rows.find(each => within(each).queryByText(town.townID));
              if (row) {
                const button = within(row).getByRole('button');
                const username = nanoid();
                act(() => {
                  fireEvent.change(userNameField, { target: { value: username } });
                });
                await waitFor(() => {
                  expect(userNameField.value).toBe(username);
                });
                act(() => {
                  fireEvent.click(button);
                });
                // userEvent.click(button);

                await waitFor(() =>
                  expect(coveyTownControllerConstructorSpy).toBeCalledWith({
                    userName: username,
                    townID: town.townID,
                    loginController: mockLoginController,
                  }),
                );

                await waitFor(() => expect(mockedTownController.connect).toBeCalled());
                await waitFor(() =>
                  expect(mockConnect).toBeCalledWith(expectedProviderVideoToken, {
                    appId: expectedProviderVideoAppId,
                    channel: expectedVideoChannel,
                    uid: expectedVideoUid,
                    renewToken: expect.any(Function),
                  }),
                );
                await waitFor(() =>
                  expect(mockLoginController.setTownController).toBeCalledWith(
                    mockedTownController,
                  ),
                );
              } else {
                fail(`Could not find row for town ${town.townID}`);
              }
            }
          }
        });
        it('disables the connect button if town is at or over capacity', async () => {
          const rows = renderData.getAllByRole('row');
          for (const town of expectedTowns) {
            if (town.currentOccupancy >= town.maximumOccupancy) {
              const row = rows.find(each => within(each).queryByText(town.townID));
              if (row) {
                const button = within(row).getByRole('button');
                const username = nanoid();
                act(() => {
                  fireEvent.change(userNameField, { target: { value: username } });
                });
                await waitFor(() => {
                  expect(userNameField.value).toBe(username);
                });
                act(() => {
                  fireEvent.click(button);
                });
                await waitFor(() => expect(coveyTownControllerConstructorSpy).not.toBeCalled());
              } else {
                fail(`Could not find row for town ${town.townID}`);
              }
            }
          }
        });
      });
    });
    describe('Creating a new town', () => {
      const createTownWithOptions = async (params: {
        townName: string;
        userName: string;
        togglePublicBox?: boolean;
        townID?: string;
        roomPassword?: string;
        errorMessage?: string;
        npc?: {
          toggleOff?: boolean;
          name?: string;
          appearance?: NpcAppearanceID;
          personality?: NpcPersonality;
        };
      }) => {
        fireEvent.change(userNameField, { target: { value: params.userName } });
        await waitFor(() => {
          expect(userNameField.value).toBe(params.userName);
        });
        fireEvent.change(newTownNameField, { target: { value: params.townName } });
        await waitFor(() => expect(newTownNameField.value).toBe(params.townName));
        if (params.togglePublicBox) {
          fireEvent.click(newTownIsPublicCheckbox);
          await waitFor(() => expect(newTownIsPublicCheckbox.checked).toBe(false));
        }
        if (params.npc) {
          const { toggleOff, name, appearance, personality } = params.npc;
          if (name !== undefined) {
            const npcNameField = renderData.getByLabelText(
              'AI Town Guide Name',
            ) as HTMLInputElement;
            fireEvent.change(npcNameField, { target: { value: name } });
            await waitFor(() => expect(npcNameField.value).toBe(name));
          }
          if (appearance) {
            const card = renderData.getByTestId(`npcModel-${appearance}`) as HTMLInputElement;
            fireEvent.click(card);
            await waitFor(() => expect(card.checked).toBe(true));
          }
          if (personality) {
            const select = renderData.getByLabelText('Personality Type') as HTMLSelectElement;
            fireEvent.change(select, { target: { value: personality } });
            await waitFor(() => expect(select.value).toBe(personality));
          }
          if (toggleOff) {
            const toggle = renderData.getByLabelText(/Customize AI Town Guide/) as HTMLInputElement;
            fireEvent.click(toggle);
            await waitFor(() => expect(toggle.checked).toBe(false));
          }
        }
        mockTownsService.createTown.mockClear();
        if (params.townID && params.roomPassword) {
          mockTownsService.createTown.mockReturnValue(
            toCancelablePromise({
              townID: params.townID,
              townUpdatePassword: params.roomPassword,
            }),
          );
        } else if (params.errorMessage) {
          mockTownsService.createTown.mockRejectedValue(new Error(params.errorMessage));
        } else {
          fail('Invalid config');
        }
        userEvent.click(newTownButton);
      };
      describe('when clicking create', () => {
        describe('with invalid values', () => {
          it('displays an error toast "Unable to create town" if the username is empty', async () => {
            await createTownWithOptions({
              userName: '',
              townName: nanoid(),
              errorMessage: 'FAIL',
            });
            await waitFor(() =>
              expect(mockToast).toBeCalledWith({
                title: 'Unable to create town',
                description: 'Please select a username before creating a town',
                status: 'error',
              }),
            );
          });
          it('displays an error toast "Unable to create town" if the newTownName is empty', async () => {
            await createTownWithOptions({
              townName: '',
              userName: nanoid(),
              errorMessage: 'FAIL',
            });
            await waitFor(() =>
              expect(mockToast).toBeCalledWith({
                title: 'Unable to create town',
                description: 'Please enter a town name',
                status: 'error',
              }),
            );
          });
        });
        describe('with valid values', () => {
          it('calls createTown on the apiClient with the provided values (public town)', async () => {
            const townID = nanoid();
            const roomPassword = nanoid();
            const townName = nanoid();
            await createTownWithOptions({
              townName,
              userName: nanoid(),
              townID,
              roomPassword,
            });
            await waitFor(() =>
              expect(mockTownsService.createTown).toBeCalledWith({
                friendlyName: townName,
                isPubliclyListed: true,
                npcConfig: defaultNpcConfig,
              }),
            );
          });

          it('calls createTown on the apiClient with the provided values (not public town)', async () => {
            const townID = nanoid();
            const roomPassword = nanoid();
            const townName = nanoid();
            await createTownWithOptions({
              townName,
              userName: nanoid(),
              townID,
              roomPassword,
              togglePublicBox: true,
            });
            await waitFor(() =>
              expect(mockTownsService.createTown).toBeCalledWith({
                friendlyName: townName,
                isPubliclyListed: false,
                npcConfig: defaultNpcConfig,
              }),
            );
          });

          it('displays a toast "Town newTownName is ready to go!" when successful', async () => {
            const townID = nanoid();
            const roomPassword = nanoid();
            const townName = nanoid();
            await createTownWithOptions({
              townName,
              userName: nanoid(),
              townID,
              roomPassword,
              togglePublicBox: true,
            });
            await waitFor(() =>
              expect(mockTownsService.createTown).toBeCalledWith({
                friendlyName: townName,
                isPubliclyListed: false,
                npcConfig: defaultNpcConfig,
              }),
            );
            await waitFor(() =>
              expect(mockToast).toBeCalledWith(
                expect.objectContaining({
                  title: `Town ${townName} is ready to go!`,
                  status: 'success',
                  isClosable: true,
                  duration: null,
                }),
              ),
            );
          });
          it('after success, creates a new TownController and connects with the entered username and newly generated townID', async () => {
            const townID = nanoid();
            const roomPassword = nanoid();
            const userName = nanoid();
            const townName = nanoid();

            // Create town
            await createTownWithOptions({
              townName,
              userName,
              townID,
              roomPassword,
              togglePublicBox: true,
            });

            // Check for call sequence
            await waitFor(() =>
              expect(coveyTownControllerConstructorSpy).toBeCalledWith({
                userName,
                townID: townID,
                loginController: mockLoginController,
              }),
            );
            await waitFor(() => expect(mockedTownController.connect).toBeCalled());
            await waitFor(() =>
              expect(mockConnect).toBeCalledWith(expectedProviderVideoToken, {
                appId: expectedProviderVideoAppId,
                channel: expectedVideoChannel,
                uid: expectedVideoUid,
                renewToken: expect.any(Function),
              }),
            );
            await waitFor(() =>
              expect(mockLoginController.setTownController).toBeCalledWith(mockedTownController),
            );
          });
          it('displays an error toast "Unable to connect to Towns Service" if an error occurs in createTown', async () => {
            const errorMessage = `Oops#${nanoid()}`;
            const townName = nanoid();
            await createTownWithOptions({
              townName,
              userName: nanoid(),
              errorMessage,
            });
            await waitFor(() =>
              expect(mockTownsService.createTown).toBeCalledWith({
                friendlyName: townName,
                isPubliclyListed: true,
                npcConfig: defaultNpcConfig,
              }),
            );
            await waitFor(() =>
              expect(mockToast).toBeCalledWith({
                title: 'Unable to connect to Towns Service',
                status: 'error',
                description: `Error: ${errorMessage}`,
              }),
            );
          });
        });
        describe('with AI Town Guide options', () => {
          it('sends the chosen name, character model and personality as npcConfig', async () => {
            const townName = nanoid();
            await createTownWithOptions({
              townName,
              userName: nanoid(),
              townID: nanoid(),
              roomPassword: nanoid(),
              npc: {
                name: '  Guide Bot  ',
                appearance: 'cozy-guide-male',
                personality: 'calm-mentor',
              },
            });
            await waitFor(() =>
              expect(mockTownsService.createTown).toBeCalledWith({
                friendlyName: townName,
                isPubliclyListed: true,
                npcConfig: {
                  name: 'Guide Bot',
                  appearance: 'cozy-guide-male',
                  personality: 'calm-mentor',
                },
              }),
            );
          });
          it('leaves npcConfig out when "Customize AI Town Guide" is unchecked', async () => {
            const townName = nanoid();
            await createTownWithOptions({
              townName,
              userName: nanoid(),
              townID: nanoid(),
              roomPassword: nanoid(),
              npc: { name: 'Ignored', toggleOff: true },
            });
            await waitFor(() =>
              expect(mockTownsService.createTown).toBeCalledWith({
                friendlyName: townName,
                isPubliclyListed: true,
              }),
            );
          });
          it('displays an error toast and does not create the town if the guide name is blank', async () => {
            await createTownWithOptions({
              townName: nanoid(),
              userName: nanoid(),
              errorMessage: 'FAIL',
              npc: { name: '   ' },
            });
            await waitFor(() =>
              expect(mockToast).toBeCalledWith({
                title: 'Unable to create town',
                description: 'Please enter a name for your AI Town Guide',
                status: 'error',
              }),
            );
            expect(mockTownsService.createTown).not.toBeCalled();
          });
        });
      });
    });
  });
});
