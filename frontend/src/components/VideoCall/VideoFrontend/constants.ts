export const DEFAULT_VIDEO_CONSTRAINTS: MediaStreamConstraints['video'] = {
  width: 1280,
  height: 720,
  frameRate: 24,
};

// These are used to store the selected media devices in localStorage.
//
// The prefix changed when the video provider did, so a returning player's remembered camera,
// microphone and speaker are forgotten once; after that the new keys stick.
export const SELECTED_AUDIO_INPUT_KEY = 'CoveyTownVideo-selectedAudioInput';
export const SELECTED_AUDIO_OUTPUT_KEY = 'CoveyTownVideo-selectedAudioOutput';
export const SELECTED_VIDEO_INPUT_KEY = 'CoveyTownVideo-selectedVideoInput';
