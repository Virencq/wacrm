/** Acquire the default microphone before creating a billable call session. */
type Capture = Pick<MediaDevices, 'getUserMedia'>;

function errorName(error: unknown): string {
  return error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
}

const retryable = new Set(['NotFoundError', 'DevicesNotFoundError', 'OverconstrainedError',
  'ConstraintNotSatisfiedError', 'NotReadableError', 'TrackStartError', 'AbortError']);

export function microphoneError(error: unknown): Error {
  switch (errorName(error)) {
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return new Error('No microphone found on this device. Connect or enable a microphone, then retry.');
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return new Error('Microphone access is blocked. Allow microphone access for this site in your browser and device settings, then retry.');
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return new Error('Could not open the microphone. Close other apps using it, reconnect the headset if needed, then retry.');
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return new Error('The microphone does not support the requested audio settings. Select another microphone, then retry.');
    default:
      return error instanceof Error ? error : new Error('Microphone unavailable. Check your device and browser settings.');
  }
}

export async function acquireCallMicrophone(devices: Capture): Promise<MediaStream> {
  try {
    return await devices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
  } catch (error) {
    if (!retryable.has(errorName(error))) throw microphoneError(error);
    // Some audio drivers and mobile browsers cannot initialize optional audio
    // processing constraints. Retry only the default input, with no device ID.
    try {
      return await devices.getUserMedia({ audio: true, video: false });
    } catch (retryError) {
      throw microphoneError(retryError);
    }
  }
}
