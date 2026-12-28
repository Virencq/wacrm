import { describe, expect, it, vi } from 'vitest';
import { acquireCallMicrophone } from './call-microphone';

describe('browser call microphone', () => {
  const stream = {} as MediaStream;
  it('uses enhanced default audio without a device ID', async () => {
    const getUserMedia = vi.fn().mockResolvedValue(stream);
    expect(await acquireCallMicrophone({ getUserMedia })).toBe(stream);
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
  });
  it.each(['NotFoundError', 'NotReadableError', 'OverconstrainedError', 'AbortError'])(
    'retries basic audio on %s', async name => {
      const getUserMedia = vi.fn().mockRejectedValueOnce({ name }).mockResolvedValueOnce(stream);
      expect(await acquireCallMicrophone({ getUserMedia })).toBe(stream);
      expect(getUserMedia).toHaveBeenNthCalledWith(2, { audio: true, video: false });
    }
  );
  it('does not retry a denied permission', async () => {
    const getUserMedia = vi.fn().mockRejectedValue({ name: 'NotAllowedError' });
    await expect(acquireCallMicrophone({ getUserMedia })).rejects.toThrow('Microphone access is blocked');
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });
  it('reports a missing microphone after a failed retry', async () => {
    const getUserMedia = vi.fn().mockRejectedValue({ name: 'NotFoundError' });
    await expect(acquireCallMicrophone({ getUserMedia })).rejects.toThrow('No microphone found');
    expect(getUserMedia).toHaveBeenCalledTimes(2);
  });
});
