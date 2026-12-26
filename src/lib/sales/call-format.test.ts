import { describe, expect, it } from 'vitest';
import { formatCallTime, formatCallDuration } from './call-format';

describe('call display', () => {
  it('uses India time across date boundaries', () => {
    const text = formatCallTime('2026-12-26T20:00:00Z');
    expect(text).toContain('27 Dec 2026');
    expect(text).toContain('01:30');
    expect(text).toContain('IST');
  });
  it('handles missing times and durations', () => {
    expect(formatCallTime('invalid')).toBe('Time unavailable');
    expect(formatCallDuration(null)).toBe('Duration unavailable');
    expect(formatCallDuration(0)).toBe('Duration unavailable');
    expect(formatCallDuration(3665)).toBe('1h 1m 5s');
    expect(formatCallDuration(28)).toBe('28s');
  });
});
