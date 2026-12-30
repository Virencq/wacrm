'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { SalesActivity } from './owner-performance';
import { ChevronDown, RefreshCw, PhoneOff, Copy, Ellipsis, Mic, MicOff, Phone, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { acquireCallMicrophone } from '@/lib/sales/call-microphone';
import { Button } from '@/components/ui/button';
import { formatCallTime, formatCallDuration } from '@/lib/sales/call-format';
import { signedInRunLink } from '@/lib/sales/run-link';
import { createClient } from '@/lib/supabase/client';
import { rupees } from '@/lib/quotations/pricing';
import { leadCard, type LeadCustomerContext, type QuotationState, type LastIssuedQuote, type LatestCall } from '@/lib/sales/lead-card';

const tabs = {
  all: 'All',
  due: 'Due / overdue',
  today: 'Later today',
  unscheduled: 'No date',
  hot: 'Hot',
  warm: 'Warm',
  cold: 'Cold',
  unrated: 'Not rated',
  new: 'New today',
  overdue: 'Overdue',
  quoted: 'Quotation follow-up',
  approval: 'Quote attention',
};
const colors = {
  hot: 'border border-rose-400/50 bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-100',
  warm: 'border border-amber-400/50 bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100',
  cold: 'border border-sky-400/50 bg-sky-100 text-sky-900 dark:bg-sky-900/60 dark:text-sky-100',
  unrated: 'border border-border bg-muted text-foreground',
};
export type LeadFilter = keyof typeof tabs;
export type Lead = {
  id: string;
  title: string;
  contact_name: string | null;
  company: string | null;
  phone: string | null;
  phone_opted_out_at: string | null;
  stage: string | null;
  follow_up_at: string | null;
  agentsos_link: string | null;
  updated_at: string;
  last_note: string | null;
  enquiry_notes?: string | null;
  customer_context?: LeadCustomerContext | null;
  quotation_state?: QuotationState | null;
  last_issued_quote?: LastIssuedQuote | null;
  latest_call?: LatestCall | null;
  last_follow_up_at?: string | null;
  lead_temperature: 'hot' | 'warm' | 'cold' | null;
  bucket: number;
};
export type PersonalQueue = {
  open: number;
  completed: number;
  queue_total: number;
  queue: Lead[];
} & Record<'due' | 'today' | 'unscheduled' | 'hot' | 'warm' | 'cold' | 'unrated', number>
  & Partial<Record<'new' | 'overdue' | 'quoted' | 'approval', number>>
  & { target?: { daily_followups: number; daily_won_inr: number } | null; won_today_inr?: number };

type PhoneCapabilities = {
  browserAudio: boolean;
  browserHangup: boolean;
  singleLegBrowser: boolean;
  registeredPhone: boolean;
};

const browserCallProgress: Record<string, number> = {
  session_created: 0, connecting: 1, requested: 2, ringing: 3, answered: 4, connected: 5,
};

export function advancesBrowserCall(current: string, next: string): boolean {
  return Object.hasOwn(browserCallProgress, next) &&
    browserCallProgress[next] > (browserCallProgress[current] ?? -1);
}

export function browserFailureLabel(cause: unknown): string {
  switch (cause) {
    case 'WEBRTC_CONNECT_TIMEOUT': return 'Call failed · audio network connection timed out. Try another Wi-Fi network or mobile data.';
    case 'BROWSER_DISCONNECTED': return 'Call failed · browser audio disconnected.';
    case 'BROWSER_SIGNALING_ERROR': return 'Call failed · audio signaling error.';
    case 'INVALID_PROVIDER': return 'Call failed · calling provider configuration is invalid.';
    case 'STREAM_DISCONNECTED': return 'Call failed · call audio stream disconnected.';
    default: return typeof cause === 'string' && /^PROVIDER_\d{3}$/.test(cause)
      ? 'Call failed · calling provider rejected the request (' + cause.slice(9) + ').'
      : 'Call failed';
  }
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

async function readCallResponse(response: Response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Calling service returned an unexpected response (HTTP ${response.status}). Refresh and check the server.`);
  }
}

export function CallPanel({
  id,
  name,
  phone,
  employeeName,
  close,
  onCallEnded,
  nextLead,
  onDialNext,
}: {
  id: string;
  name: string;
  phone: string;
  employeeName?: string | null;
  close: () => void;
  onCallEnded?: () => void;
  nextLead?: { id: string; name: string; phone: string } | null;
  onDialNext?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [runId, setRunId] = useState<number | null>(null);
  const [activeMode, setActiveMode] = useState<'browser' | 'sip' | 'recovery' | null>(null);
  const [status, setStatus] = useState('');
  const [minimized, setMinimized] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [callFinished, setCallFinished] = useState(false);
  const [muted, setMuted] = useState(false);
  const [showKeypad, setShowKeypad] = useState(false);
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [caps, setCaps] = useState<PhoneCapabilities | null>(null);
  const [phoneMode, setPhoneMode] = useState<'checking' | 'browser' | 'sip' | 'unavailable' | 'unknown'>('checking');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ringbackRef = useRef<AudioContext | null>(null);
  const ringbackNodes = useRef<OscillatorNode[]>([]);
  const ringbackGain = useRef<GainNode | null>(null);
  const ringbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function stopRingback() {
    if (ringbackTimer.current) clearTimeout(ringbackTimer.current);
    ringbackTimer.current = null;
    for (const node of ringbackNodes.current) {
      try { node.stop(); } catch { /* already stopped */ }
      node.disconnect();
    }
    ringbackNodes.current = [];
    ringbackGain.current?.disconnect();
    ringbackGain.current = null;
  }

  function updateRingback(state: string) {
    if (state !== 'ringing') { stopRingback(); return; }
    const ctx = ringbackRef.current;
    if (!ctx || ctx.state === 'closed' || ringbackNodes.current.length) return;
    try {
      const gain = ctx.createGain();
      // Local output only: never connected to the microphone or peer connection.
      gain.gain.value = 0;
      gain.connect(ctx.destination);
      ringbackGain.current = gain;
      const tone = ctx.createOscillator();
      tone.frequency.value = 425;
      tone.connect(gain);
      ringbackNodes.current = [tone];
      const now = ctx.currentTime;
      // Never imply that ringing continues indefinitely if a callback is lost.
      for (let i = 0; i < 8; i++) {
        const t = now + i * 4;
        gain.gain.setValueAtTime(0.10, t);
        gain.gain.setValueAtTime(0, t + 0.4);
        gain.gain.setValueAtTime(0.10, t + 0.6);
        gain.gain.setValueAtTime(0, t + 1);
      }
      tone.start();
      tone.stop(now + 32);
      ringbackTimer.current = setTimeout(() => {
        stopRingback();
        setStatus('Ringing confirmation delayed · check call status or hang up.');
      }, 32000);
    } catch { stopRingback(); }
  }
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const endedFiredRef = useRef(false);
  const endObservedRef = useRef(false);
  const [ending, setEnding] = useState(false);
  const browserProgressRef = useRef('');
  const [statusWarning, setStatusWarning] = useState(false);
  const [audioLost, setAudioLost] = useState(false);

  function observeCallEnd(finalStatus: string, cause?: unknown) {
    endObservedRef.current = true;
    setEnding(true);
    setAudioLost(false);
    setUncertain(false);
    cleanupBrowserMedia();
    setStatus((finalStatus === 'no_answer' ? 'Customer did not answer' : finalStatus === 'failed' ? browserFailureLabel(cause) : 'Call ended') + ' · saving call details…');
  }

  function fireCallEndedOnce() {
    setCallFinished(true);
    if (!endedFiredRef.current) {
      endedFiredRef.current = true;
      onCallEnded?.();
    }
  }

  function releaseWakeLock() {
    if (wakeLockRef.current) {
      void wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
  }

  function acquireWakeLock() {
    try {
      const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
      if (!nav.wakeLock || wakeLockRef.current) return;
      void nav.wakeLock.request('screen').then(sentinel => {
        if (streamRef.current) wakeLockRef.current = sentinel;
        else void sentinel.release().catch(() => {});
      }).catch(() => {});
    } catch {
      // Wake Lock not supported; ignore safely.
    }
  }

  function cleanupBrowserMedia() {
    stopRingback();
    const ringback = ringbackRef.current;
    ringbackRef.current = null;
    if (ringback) void ringback.close().catch(() => {});
    releaseWakeLock();
    if (wsRef.current) {
      try { wsRef.current.close(); } catch { /* ignore */ }
      wsRef.current = null;
    }
    if (pcRef.current) {
      try { pcRef.current.close(); } catch { /* ignore */ }
      pcRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try { track.stop(); } catch { /* ignore */ }
      }
      streamRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.srcObject = null;
    }
    setConnectedAt(null);
    setElapsed(0);
    setMuted(false);
    setShowKeypad(false);
  }

  useEffect(() => {
    return () => {
      cleanupBrowserMedia();
    };
  }, []);

  useEffect(() => {
    if (connectedAt === null) return;
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - connectedAt) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [connectedAt]);

  useEffect(() => {
    let active = true;
    fetch('/api/sales/softphone/capabilities', { cache: 'no-store' })
      .then(async res => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Calling service unavailable');
        return data;
      })
      .then(data => {
        if (!active) return;
        const nextCaps: PhoneCapabilities = {
          browserAudio: data.browserAudio === true,
          browserHangup: data.browserHangup === true,
          singleLegBrowser: data.singleLegBrowser === true,
          registeredPhone: data.registeredPhone === true,
        };
        setCaps(nextCaps);
        if (nextCaps.browserAudio) setPhoneMode('browser');
        else if (nextCaps.registeredPhone) setPhoneMode('sip');
        else setPhoneMode('unavailable');
      })
      .catch(error => {
        if (active) {
          setPhoneMode('unknown');
          setStatus(error instanceof Error ? error.message : 'Calling service unavailable');
        }
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (runId === null || activeMode === null) return;
    let stopped = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    async function poll() {
      try {
        const res = await fetch('/api/sales/softphone/status?runId=' + runId, { cache: 'no-store' });
        if (!res.ok) throw new Error();
        const result = await res.json();
        if (stopped) return;
        failures = 0;
        setStatusWarning(false);
        const labels: Record<string, string> = {
          session_created: 'Preparing call…',
          requested: activeMode === 'browser' ? 'Dialing customer…' : 'Request accepted · waiting for phone to ring',
          ringing: 'Customer phone ringing…',
          answered: 'Answered · bridging audio…',
          connected: 'Connected',
          connecting: 'Connecting audio…',
          employee_ringing: 'Employee phone ringing',
          employee_answered: 'Employee answered · customer dialing requested',
          completed: 'Call ended',
          no_answer: activeMode === 'browser' ? 'Customer did not answer' : 'No answer',
          failed: browserFailureLabel(result.hangup_cause),
          expired: 'Call expired',
        };
        if (activeMode === 'browser' && result.transport_ended && !result.completed) observeCallEnd(result.status, result.hangup_cause);
        const advanced = activeMode === 'browser' && advancesBrowserCall(browserProgressRef.current, result.status);
        if (advanced && !endObservedRef.current && !result.completed) {
          browserProgressRef.current = result.status;
          updateRingback(result.status);
          if (result.status === 'answered' || result.status === 'connected') setConnectedAt(prev => prev ?? Date.now());
        }
        if (result.completed || (!endObservedRef.current && (activeMode !== 'browser' || advanced || !wsRef.current))) setStatus(
          (activeMode === 'recovery' && !result.completed ? 'Previous call is still active. End it before dialing again.' : (labels[result.status] || 'Call status pending')) +
            (result.completed && result.hangup_cause === 'REMOTE_HANGUP' ? ' · Remote audio ended' :
              result.completed && ['USER_HANGUP', 'USER_CANCEL'].includes(result.hangup_cause) && employeeName ? ' · Ended by ' + employeeName : '') +
            (activeMode === 'sip' && !result.completed && result.status === 'requested' && Date.now() - started > 45000
              ? ' · No ringing confirmation. Check Plivo call logs and SIP registration.'
              : '')
        );
        if (result.completed) {
          setStatusWarning(false);
          setAudioLost(false);
          cleanupBrowserMedia();
          setEnding(false);
          setUncertain(false);
          setRunId(null);
          setActiveMode(null);
          if (activeMode !== 'recovery') fireCallEndedOnce();
          return;
        }
      } catch {
        if (!stopped) {
          if (++failures >= 2) setStatusWarning(true);
          if (!endObservedRef.current && (activeMode !== 'browser' || !wsRef.current)) setStatus('Status unavailable · retrying');
        }
      }
      if (!stopped && Date.now() - started < 36 * 60 * 1000) timer = setTimeout(poll, endObservedRef.current ? 1000 : 3000);
      else if (!stopped) {
        stopRingback();
        setStatus('Status tracking expired. Verify the call history before dialing again.');
        setEnding(false);
        setUncertain(true);
        setRunId(null);
        setActiveMode(null);
      }
    }
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [runId, activeMode]);

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    if (streamRef.current) {
      for (const track of streamRef.current.getAudioTracks()) {
        track.enabled = !next;
      }
    }
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'mute', muted: next }));
    }
  }

  function sendDtmf(digit: string) {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'dtmf', digit }));
    }
  }

  async function hangup() {
    if (busy || runId === null || ending) return;
    stopRingback();
    const ringback = ringbackRef.current;
    ringbackRef.current = null;
    if (ringback) void ringback.close().catch(() => {});
    setBusy(true);
    try {
      if (activeMode === 'browser' && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'hangup' }));
      }
      const response = await fetch('/api/sales/softphone/hangup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId }),
      });
      const result = await readCallResponse(response);
      if (!response.ok) throw new Error(result.error || 'Hangup not confirmed');
      if (result.completed) {
        setAudioLost(false);
        cleanupBrowserMedia();
        setEnding(false);
        setUncertain(false);
        setRunId(null);
        setActiveMode(null);
        setStatus(activeMode === 'recovery' ? 'Previous call ended. You can dial now.' : 'Call ended');
        if (activeMode !== 'recovery') fireCallEndedOnce();
      } else if (!endObservedRef.current) {
        if (activeMode === 'browser') {
          setAudioLost(true);
          cleanupBrowserMedia();
        }
        setStatus('Hangup requested · waiting for confirmation…');
        toast.success('Hangup requested. Waiting for provider confirmation.');
      }
    } catch (error) {
      if (activeMode === 'browser' && !endObservedRef.current) {
        setAudioLost(true);
        cleanupBrowserMedia();
        setStatus('Hangup unconfirmed · checking call status…');
      }
      if (!endObservedRef.current) toast.error(error instanceof Error ? error.message : 'Hangup not confirmed');
    } finally {
      setBusy(false);
    }
  }

  async function callBrowser() {
    if (busy || runId !== null || uncertain || !caps?.browserAudio) return;
    endedFiredRef.current = false;
    endObservedRef.current = false;
    browserProgressRef.current = '';
    // Unlock browser audio during the user's click, before any network await.
    try {
      if (typeof AudioContext !== 'undefined') {
        const ctx = new AudioContext();
        ringbackRef.current = ctx;
        void ctx.resume().catch(() => {});
      }
    } catch { /* ringback is optional; calling must still work */ }
    setAudioLost(false);
    setStatusWarning(false);
    setEnding(false);
    setCallFinished(false);
    setBusy(true);
    setStatus('Requesting microphone…');
    let createdRunId: number | null = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
        throw new Error('This browser does not support WebRTC calling.');
      }
      const localStream = await acquireCallMicrophone(navigator.mediaDevices);
      streamRef.current = localStream;
      acquireWakeLock();

      setStatus('Authorizing call…');
      const response = await fetch('/api/sales/softphone/browser', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dealId: id }),
      });
      const session = await readCallResponse(response);
      if (response.status === 409 && Number.isSafeInteger(session.activeRunId) && session.activeRunId > 0) {
        cleanupBrowserMedia();
        setRunId(session.activeRunId);
        setActiveMode('recovery');
        setStatus('Previous call is still active. End it before dialing again.');
        return;
      }
      if (!response.ok) throw new Error(session.error || 'Browser calling unavailable');
      if (!Number.isSafeInteger(session.runId) || typeof session.sessionToken !== 'string' || typeof session.wsUrl !== 'string') {
        throw new Error('Invalid browser call session');
      }
      createdRunId = session.runId;
      setRunId(session.runId);
      setActiveMode('browser');
      setStatus('Connecting audio…');

      const pc = new RTCPeerConnection({
        iceServers: Array.isArray(session.iceServers) ? session.iceServers : [],
        iceTransportPolicy: session.iceTransportPolicy === 'relay' ? 'relay' : 'all',
      });
      pcRef.current = pc;

      for (const track of localStream.getAudioTracks()) {
        pc.addTrack(track, localStream);
      }
      pc.ontrack = (event) => {
        if (audioRef.current && event.streams[0]) {
          audioRef.current.srcObject = event.streams[0];
          void audioRef.current.play().catch(() => {});
        }
      };

      const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: false });
      await pc.setLocalDescription(offer);

      // Open signaling while ICE candidates are gathered.
      const ws = new WebSocket(session.wsUrl);
      wsRef.current = ws;

      await new Promise<void>((resolve) => {
        if (pc.iceGatheringState === 'complete') { resolve(); return; }
        const timeout = setTimeout(resolve, 4000);
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === 'complete') {
            clearTimeout(timeout);
            resolve();
          }
        };
      });

      const sendOffer = () => {
        ws.send(JSON.stringify({
          type: 'offer',
          sdp: pc.localDescription?.sdp || offer.sdp,
          token: session.sessionToken,
        }));
      };
      if (ws.readyState === WebSocket.OPEN) sendOffer();
      else ws.onopen = sendOffer;

      ws.onmessage = async (event) => {
        if (wsRef.current !== ws) return;
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === 'answer' && typeof msg.sdp === 'string') {
            await pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
          } else if (msg.type === 'state') {
            const labels: Record<string, string> = {
              connecting: 'Connecting audio…',
              requested: 'Dialing customer…',
              ringing: 'Customer phone ringing…',
              answered: 'Answered · bridging audio…',
              connected: 'Connected',
              uncertain: 'Call request uncertain · verify before redialing',
              completed: 'Call ended',
              no_answer: 'Customer did not answer',
              failed: browserFailureLabel(msg.hangup_cause),
            };
            if (!msg.completed && advancesBrowserCall(browserProgressRef.current, msg.status)) {
              browserProgressRef.current = msg.status;
              updateRingback(msg.status);
              setStatus(labels[msg.status] || 'Checking call status…');
            } else if (msg.status === 'uncertain' && !msg.completed) {
              stopRingback();
              setStatus(labels.uncertain);
            }
            if (msg.status === 'connected' || msg.status === 'answered') {
              setConnectedAt(prev => prev ?? Date.now());
            }
            if (msg.status === 'uncertain') {
              setUncertain(true);
            }
            if (msg.completed) {
              observeCallEnd(msg.status, msg.hangup_cause);
              // Keep the run ID until the authenticated status API confirms completion.
            }
          } else if (msg.type === 'error') {
            toast.error(String(msg.error || 'Calling error'));
            setStatus(String(msg.error || 'Calling error'));
            setAudioLost(true);
            cleanupBrowserMedia();
            // Poll the run until the backend confirms completion or allow hangup.
          }
        } catch {
          // ignore malformed control frame
        }
      };

      ws.onerror = () => {
        if (wsRef.current !== ws || endObservedRef.current) return;
        setAudioLost(true);
        cleanupBrowserMedia();
        setStatus('Audio connection error · checking call status…');
        toast.error('Could not connect audio gateway.');
      };

      ws.onclose = () => {
        if (pcRef.current === pc && !endObservedRef.current) {
          setAudioLost(true);
          cleanupBrowserMedia();
          setStatus('Audio disconnected · checking call status…');
        }
      };
    } catch (error) {
      cleanupBrowserMedia();
      if (createdRunId !== null) {
        void fetch('/api/sales/softphone/hangup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ runId: createdRunId }),
        }).catch(() => {});
      }
      setRunId(null);
      setActiveMode(null);
      const message = error instanceof Error ? error.message : 'Browser call unavailable';
      setStatus(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }

  async function callSip() {
    if (busy || runId !== null || uncertain || !caps?.registeredPhone) return;
    endedFiredRef.current = false;
    endObservedRef.current = false;
    setEnding(false);
    setCallFinished(false);
    setBusy(true);
    try {
      const response = await fetch('/api/sales/softphone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dealId: id }),
      });
      const result = await readCallResponse(response);
      if (!response.ok) throw new Error(result.error || 'Call unavailable');
      if (!Number.isSafeInteger(result.runId)) {
        setUncertain(true);
        throw new Error('Call reference unavailable. Verify your phone before retrying.');
      }
      setRunId(result.runId);
      setActiveMode('sip');
      setStatus('Request accepted · waiting for phone to ring');
      toast.success('Call requested. Answer your registered phone.');
    } catch (error) {
      setUncertain(true);
      toast.error(error instanceof Error ? error.message : 'Call unavailable');
    } finally {
      setBusy(false);
    }
  }

  const inCall = runId !== null;
  const isBrowserActive = inCall && activeMode === 'browser' && !ending && !audioLost;
  const canClose = !busy && (!inCall || ending || (activeMode === 'browser' && audioLost));

  function closePanel() {
    if (!canClose) return;
    if (ending) {
      // The server owns finalization; dismissing the panel must not cancel it.
      fireCallEndedOnce();
    } else if (inCall && activeMode === 'browser' && audioLost) {
      // Audio is gone, but provider completion may be unconfirmed. Request
      // hangup and let the server's existing active-call guard protect redial.
      void fetch('/api/sales/softphone/hangup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId }),
        keepalive: true,
      }).catch(() => {});
      toast.warning('Audio disconnected. Hangup confirmation pending; check call history before retrying.');
    }
    cleanupBrowserMedia();
    close();
  }

  return (
    <section
      aria-label="Sales phone"
      className="fixed bottom-4 right-4 z-50 w-[calc(100%-2rem)] max-w-sm rounded-xl border bg-popover text-popover-foreground p-4 shadow-xl"
    >
      <audio ref={audioRef} autoPlay playsInline className="sr-only" />
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Sales Phone</h2>
        <div className="flex items-center gap-1">
          {minimized && isBrowserActive && (
            <Button size="sm" variant={muted ? 'secondary' : 'outline'} aria-label={muted ? 'Unmute' : 'Mute'} onClick={toggleMute}>
              {muted ? <MicOff className="size-3.5" /> : <Mic className="size-3.5" />}
            </Button>
          )}
          {minimized && inCall && !ending && (
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => void hangup()}>
              {activeMode === 'recovery' ? 'End previous call' : 'Hang up'}
            </Button>
          )}
          <Button size="sm" variant="ghost" aria-expanded={!minimized} onClick={() => setMinimized(v => !v)}>
            {minimized ? 'Expand' : 'Minimize'}
          </Button>
          <Button size="sm" variant="ghost" disabled={!canClose} onClick={closePanel}>
            Close
          </Button>
        </div>
      </div>
      <p className="mt-2 break-words font-medium">{name}</p>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm tabular-nums">{phone}</p>
        {connectedAt !== null && (
          <span className="text-xs font-mono text-emerald-700 dark:text-emerald-300 tabular-nums">
            {formatTimer(elapsed)}
          </span>
        )}
      </div>
      {employeeName?.trim() && <p className="mt-1 text-xs text-muted-foreground">Calling as {employeeName}</p>}
      {status && <p role="status" className="mt-2 text-sm">{status}</p>}
      {inCall && statusWarning && <p role="alert" className="text-xs text-muted-foreground">Call status connection unavailable · retrying automatically.</p>}
      {inCall && audioLost && !ending && <p role="alert" className="text-xs text-muted-foreground">Audio disconnected. End the call or close this panel to request hangup. Call completion is not yet confirmed.</p>}
      {!minimized && (
        <div className="mt-3 space-y-3">
          {phoneMode === 'checking' && <p role="status" className="text-xs">Checking calling service…</p>}
          {phoneMode === 'browser' && !callFinished && !ending && (
            <p className="text-xs text-muted-foreground">
              Keep this tab open during the call. Recording and transcription are automatic.
            </p>
          )}
          {phoneMode === 'sip' && (
            <p className="text-xs text-muted-foreground">
              Browser calling is unavailable. Your registered phone is available.
            </p>
          )}
          {phoneMode === 'unavailable' && (
            <p role="alert" className="text-sm">Calling mode is not enabled on the server.</p>
          )}
          {phoneMode === 'unknown' && (
            <p className="text-xs">Calling service configuration could not be verified. Contact your administrator before placing a call.</p>
          )}
          {uncertain && (
            <p role="alert" className="text-sm">Check your phone and call history before closing and retrying. A request may already have been accepted.</p>
          )}

          {!inCall && caps?.browserAudio && (
            <Button
              className="w-full"
              disabled={busy || uncertain}
              onClick={() => void callBrowser()}
            >
              <Phone className="mr-2 size-4" />
              {busy ? 'Starting…' : callFinished ? 'Call again' : 'Call customer'}
            </Button>
          )}

          {!inCall && !caps?.browserAudio && caps?.registeredPhone && (
            <Button
              className="w-full"
              disabled={busy || uncertain}
              onClick={() => void callSip()}
            >
              {busy ? 'Requesting…' : 'Call via registered phone'}
            </Button>
          )}

          {callFinished && !inCall && <p className="text-xs text-muted-foreground">Recording and transcription are processed automatically.</p>}
          {!inCall && callFinished && nextLead && onDialNext && (
            <Button
              className="w-full"
              variant="outline"
              onClick={onDialNext}
            >
              <Phone className="mr-2 size-4" />
              Call next customer: {nextLead.name}
            </Button>
          )}

          {isBrowserActive && (
            <div className="space-y-2">
              <div className="flex gap-2">
                <Button size="sm" variant={muted ? 'secondary' : 'outline'} className="flex-1" onClick={toggleMute}>
                  {muted ? <MicOff className="mr-1.5 size-4" /> : <Mic className="mr-1.5 size-4" />}
                  {muted ? 'Unmute' : 'Mute'}
                </Button>
                <Button size="sm" variant="outline" className="flex-1" onClick={() => setShowKeypad(v => !v)}>
                  {showKeypad ? 'Hide keypad' : 'Keypad'}
                </Button>
              </div>
              {showKeypad && (
                <div className="grid grid-cols-3 gap-1.5" aria-label="DTMF keypad">
                  {['1','2','3','4','5','6','7','8','9','*','0','#'].map(d => (
                    <Button key={d} size="sm" variant="outline" onClick={() => sendDtmf(d)}>
                      {d}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          )}

          {inCall && !ending && (
            <Button className="w-full" variant="destructive" disabled={busy} onClick={() => void hangup()}>
              {activeMode === 'recovery' ? 'End previous call' : 'Hang up'}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

function ChatButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function open() {
    setBusy(true);
    try {
      const { data, error } = await createClient().rpc('open_sales_chat', { p_deal: id });
      if (error || !data) throw new Error();
      router.push('/inbox?c=' + encodeURIComponent(data as string));
    } catch {
      toast.error('Chat unavailable. Check the assignment with the owner.');
    } finally {
      setBusy(false);
    }
  }
  return <Button size="sm" variant="outline" disabled={busy} onClick={() => void open()}>WhatsApp</Button>;
}

function Temperature({ lead, refresh }: { lead: Lead; refresh: () => void }) {
  const [saving, setSaving] = useState(false);
  async function change(value: string) {
    setSaving(true);
    try {
      const { error } = await createClient()
        .from('deals')
        .update({ lead_temperature: value === 'unrated' ? null : value })
        .eq('id', lead.id)
        .eq('status', 'open')
        .eq('updated_at', lead.updated_at)
        .select('id')
        .single();
      if (error) throw error;
      toast.success('Lead rating updated');
    } catch {
      toast.error('Could not update rating. Check the latest lead details.');
    } finally {
      setSaving(false);
      refresh();
    }
  }
  return (
    <label
      className={`relative inline-flex shrink-0 items-center rounded-full text-xs font-semibold ${colors[lead.lead_temperature ?? 'unrated']}`}
    >
      <select
        disabled={saving}
        aria-label={`Lead rating for ${leadCard(lead).heading}`}
        value={lead.lead_temperature ?? 'unrated'}
        onChange={(e) => void change(e.target.value)}
        className="cursor-pointer appearance-none rounded-full bg-transparent py-1.5 pr-7 pl-3 focus-visible:ring-2"
      >
        {(['unrated', 'hot', 'warm', 'cold'] as const).map((k) => (
          <option className="bg-background text-foreground" key={k} value={k}>
            {tabs[k]}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute right-2 size-3"
      />
    </label>
  );
}

export function MyLeads({
  data,
  error,
  busy,
  filter,
  choose,
  refresh,
  edit,
  action,
  offset,
  page,
  name,
  pageSize,
  version,
  query,
  onSearch,
  heading = "Today's work",
}: {
  data: PersonalQueue | null;
  error: boolean;
  busy: boolean;
  filter: LeadFilter;
  choose: (k: LeadFilter) => void;
  refresh: () => void;
  edit: (lead: Lead) => void;
  action: (lead: Lead, kind: 'complete' | 'reschedule') => void;
  offset: number;
  page: (n: number) => void;
  name?: string | null;
  pageSize: number;
  version: number;
  query: string;
  onSearch: (query: string) => void;
  heading?: string;
}) {
  const [dialTarget, setDialTarget] = useState<{ id: string; name: string; phone: string } | null>(null);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const postCallTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => postCallTimers.current.forEach(clearTimeout), []);
  function refreshAfterCall() {
    refreshRef.current();
    postCallTimers.current.forEach(clearTimeout);
    // Recording, STT and CRM delivery finish asynchronously after hangup.
    postCallTimers.current = [5000, 15000, 30000, 60000, 120000].map(delay =>
      setTimeout(() => refreshRef.current(), delay));
  }
  const list = data?.queue ?? [];
  const normalizedQuery = query.trim().toLowerCase();
  // The server searches the complete authorized queue before taking a page.
  const visibleList = list;
  const nextCallableLead = dialTarget
    ? list.find((l) => l.id !== dialTarget.id && !l.phone_opted_out_at && !!leadCard(l).phone) ?? null
    : null;
  const nextLeadTarget = nextCallableLead
    ? {
        id: nextCallableLead.id,
        name: nextCallableLead.company || nextCallableLead.contact_name || leadCard(nextCallableLead).heading,
        phone: leadCard(nextCallableLead).phone!,
      }
    : null;
  const newFilters = (['new', 'overdue', 'quoted', 'approval'] as const).filter(key => typeof data?.[key] === 'number');
  return (
    <div className="w-full space-y-3">
      {dialTarget && (
        <CallPanel
          key={dialTarget.id}
          {...dialTarget}
          employeeName={name}
          close={() => setDialTarget(null)}
          // AgentsOS saves the call asynchronously. Refresh only; the employee
          // can choose Record outcome or Schedule follow-up when needed.
          onCallEnded={refreshAfterCall}
          nextLead={nextLeadTarget}
          onDialNext={nextLeadTarget ? () => setDialTarget(nextLeadTarget) : undefined}
        />
      )}
      <h2 className="text-lg font-semibold">{heading}{name ? ' · ' + name : ''}</h2>
      {(error || !data) && <Button variant="outline" size="sm" onClick={refresh} disabled={busy}>Refresh</Button>}
      {error && !data ? (
        <p role="alert">
          Your leads could not load. Refresh or contact your administrator.
        </p>
      ) : !data ? (
        <p role="status">Loading your leads…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="Work summary">
            {([
              ['New enquiries today', data.new ?? data.open, typeof data.new === 'number' ? 'new' : 'all', typeof data.new === 'number' ? 'New enquiries today' : 'Open leads'],
              ['Hot leads', data.hot, 'hot', 'Hot leads'],
              ['Overdue (before today)', data.overdue ?? data.due, typeof data.overdue === 'number' ? 'overdue' : 'due', typeof data.overdue === 'number' ? 'Overdue (before today)' : 'Due / overdue'],
              ['Completed today', data.completed, null, 'Completed today'],
            ] as const).map(([id, count, key, label]) => (
              <div key={id} className="rounded-lg border bg-card px-3 py-2">
                <p className="text-xs text-muted-foreground">{label}</p>
                {key ? (
                  <button type="button" className={`text-xl font-semibold tabular-nums hover:underline ${(key === 'due' || key === 'overdue') && count ? 'text-destructive' : ''}`} onClick={() => choose(key)} aria-label={`${label}: ${count}`}>{count}</button>
                ) : <p className="text-xl font-semibold tabular-nums">{count}</p>}
              </div>
            ))}
          </div>
          <details className="rounded-lg border bg-card p-3"><summary className="cursor-pointer text-sm font-medium">More work queues</summary><div className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-sm" aria-label="Work queues">
            {([
              ['Due now / overdue', data.due, 'due'],
              ['Callbacks later today', data.today, 'today'],
              ['Quoted leads', data.quoted, 'quoted'],
              ['Quotes needing attention', data.approval, 'approval'],
            ] as const).filter(([, count]) => typeof count === 'number').map(([label, count, key]) => (
              <button key={key} type="button" onClick={() => choose(key)}
                aria-pressed={filter === key}
                className={`rounded-md border px-2.5 py-1.5 text-left hover:bg-muted ${filter === key ? 'border-primary text-primary' : 'border-border'}`}>
                {label} <strong className="tabular-nums">{count}</strong>
              </button>
            ))}
          </div>
          </details>
          {data.target && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border px-3 py-2 text-sm" aria-label="My daily targets">
              <span className="font-medium">My daily targets</span>
              <span>Follow-ups: <strong>{data.completed} / {data.target.daily_followups}</strong></span>
              {typeof data.won_today_inr === 'number' && <span>Won deal value: <strong>{rupees(data.won_today_inr * 100)} / {rupees(data.target.daily_won_inr * 100)}</strong></span>}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">My leads <span className="text-muted-foreground text-xs font-normal">({data.open} open)</span></h2>
            <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search aria-hidden className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
              <input
                type="search"
                aria-label="Search assigned leads"
                value={query}
                onChange={(e) => onSearch(e.target.value)}
                maxLength={200}
                placeholder="Search name, company, phone…"
                className="w-56 max-w-full rounded-md border bg-background py-2 pr-8 pl-8 text-sm focus-visible:ring-2"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => onSearch('')}
                  className="text-muted-foreground hover:text-foreground absolute top-1/2 right-2 -translate-y-1/2"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            <Button variant="outline" size="sm" onClick={refresh} disabled={busy} aria-label="Refresh leads"><RefreshCw className="size-4" /></Button>
            <select aria-label="Filter leads" value={filter} onChange={(e) => choose(e.target.value as LeadFilter)}
              className="max-w-full rounded-md border bg-background px-3 py-2 text-sm">
              <option value="all">All ({data.open})</option>
              <optgroup label="Today's work">
                {(['due', 'today', 'unscheduled', ...newFilters] as const).map(k =>
                  <option key={k} value={k}>{tabs[k]} ({data[k]})</option>
                )}
              </optgroup>
              <optgroup label="Lead rating">
                {(['hot', 'warm', 'cold', 'unrated'] as const).map(k =>
                  <option key={k} value={k}>{tabs[k]} ({data[k]})</option>
                )}
              </optgroup>
            </select>
            </div>
          </div>
          <div className="text-muted-foreground flex flex-wrap justify-between gap-2 text-xs">
            <span>{normalizedQuery && !busy && !error ? `${data.queue_total} matching lead${data.queue_total === 1 ? '' : 's'} · ${filter === 'all' ? 'All assigned leads' : tabs[filter]}` : 'Due first · Scheduled callbacks in time order · IST'}</span>
            <details>
              <summary className="cursor-pointer">Lead rating guide</summary>
              <p className="mt-2 max-w-xs leading-5">Hot — ready for a quote or decision. Warm — interested, still comparing. Cold — no current plan. Leave new enquiries unrated until you know.</p>
            </details>
          </div>
          {busy ? (
            <p role="status">Updating leads…</p>
          ) : error ? (
            <p role="alert">{normalizedQuery ? 'Search unavailable. Apply migration 094 or clear the search and refresh.' : 'Your leads could not load. Refresh or contact your administrator.'}</p>
          ) : visibleList.length === 0 ? (
            <div className="bg-muted/40 rounded-xl p-6 text-center">
              <p>
                {normalizedQuery
                  ? `No assigned leads match “${query.trim()}” in ${filter === 'all' ? 'All leads' : tabs[filter]}.`
                  : !data.open
                    ? 'No open leads assigned to you.'
                    : filter === 'due'
                      ? 'You’re caught up. No follow-ups due now.'
                      : 'No leads in this view.'}
              </p>
              {normalizedQuery ? (
                <Button variant="link" onClick={() => onSearch('')}>
                  Clear search
                </Button>
              ) : (filter !== 'all' || offset > 0) && (
                <Button variant="link" onClick={() => choose('all')}>
                  Show all leads
                </Button>
              )}
            </div>
          ) : (
            <ol className="divide-border border-border bg-card divide-y rounded-xl border">
              {visibleList.map((item, index) => {
                const call = signedInRunLink(item.agentsos_link);
                const istDay = (ms: number) => new Date(ms + 330 * 60_000).toISOString().slice(0, 10);
                const dueMs = item.follow_up_at ? Date.parse(item.follow_up_at) : NaN;
                const overdue = item.bucket === 0 && Number.isFinite(dueMs) && istDay(dueMs) < istDay(Date.now());
                const time = item.follow_up_at
                  ? new Date(item.follow_up_at).toLocaleString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                      day: 'numeric',
                      month: 'short',
                      hour: 'numeric',
                      minute: '2-digit',
                    })
                  : null;
                const card = leadCard(item);
                return (
                  <li key={item.id} className="px-3 py-3 sm:px-4">
                    <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(17rem,20rem)] lg:items-start">
                      <div className="min-w-0 space-y-1">
                        {index === 0 && !normalizedQuery && offset === 0 && filter === 'all' && item.bucket !== 3 && <p className="text-primary dark:text-violet-300 text-xs font-medium">Next recommended lead</p>}
                        <div>
                          {card.useEnquiryHeadline && <p className="text-muted-foreground text-xs">Recorded enquiry · confirm requirement</p>}
                          <button type="button" className="text-foreground block max-w-full text-left text-base font-semibold leading-snug break-words hover:underline focus-visible:ring-2" onClick={() => edit(item)}>{card.heading}</button>
                        </div>
                        <div className="text-sm flex flex-wrap items-center gap-x-2 gap-y-1 break-words" aria-label="Customer and location">
                          {card.people.length ? card.people.map((part, i) => <span key={part} className={i === 0 ? 'font-medium text-foreground' : 'text-muted-foreground'}>{i > 0 && <span aria-hidden className="pr-2">·</span>}{part}</span>) : <span className="text-muted-foreground">Customer details pending</span>}
                          {item.phone_opted_out_at ? (
                            <span className="flex items-center gap-1 text-destructive"><PhoneOff className="size-4" /> Do not call · opted out</span>
                          ) : card.phone && (
                            <button type="button" className="text-muted-foreground inline-flex items-center gap-1.5 tabular-nums hover:underline"
                              aria-label={`Copy ${card.phone}`}
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(card.phone!);
                                  toast.success('Phone number copied');
                                } catch {
                                  toast.error('Select and copy the number manually.');
                                }
                              }}>
                              <span aria-hidden>·</span> {card.phone} <Copy className="size-3.5" />
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                          {card.missingCustomer.length > 0 && <span className="font-medium text-amber-800 dark:text-amber-300">{card.missingCustomer.join(" & ")} to confirm</span>}
                          {item.stage && <span className="font-medium text-muted-foreground">{item.stage}</span>}
                          {card.quote && <span className={item.quotation_state === 'issued' ? 'font-medium text-emerald-700 dark:text-emerald-300' : 'font-medium text-muted-foreground'}>{card.quote}</span>}
                          {card.staleDays !== null && card.staleDays >= 3 && (
                            <span className="rounded-full border border-amber-400/50 bg-amber-100 px-2 py-0.5 font-medium text-amber-900 dark:bg-amber-900/50 dark:text-amber-200">
                              {card.staleDays}d quiet
                            </span>
                          )}
                        </div>
                        {card.ownerInstruction && <p className="border-primary/40 border-l-2 pl-3 text-sm leading-relaxed break-words"><span className="font-medium">Owner instruction: </span>{card.ownerInstruction}</p>}
                        {card.preview && <p className="border-primary/30 border-l-2 pl-3 text-sm leading-relaxed break-words"><span className="font-medium">Enquiry: </span>{card.preview}</p>}
                        {card.callSummary && card.callSummary !== card.preview && <p className="text-sm break-words"><span className="font-medium">Latest recorded call: </span>{card.callSummary}</p>}
                        {item.latest_call ? (
                          <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-md bg-muted/50 px-3 py-2 text-xs">
                            <span><span className="text-muted-foreground">Call time </span><strong>{formatCallTime(item.latest_call.at)}</strong></span>
                            <span><span className="text-muted-foreground">Duration </span><strong>{formatCallDuration(item.latest_call.duration_seconds)}</strong></span>
                            {item.latest_call.status && <span className="capitalize">{item.latest_call.status.replaceAll('_', ' ')}</span>}
                          </div>
                        ) : card.recordedAt && <p className="text-xs text-muted-foreground">Last activity · {formatCallTime(card.recordedAt)}</p>}
                        {card.quoteTotal !== null && (
                          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm">
                            <span>
                              <span className="text-muted-foreground">Last issued quote (before GST): </span>
                              <strong>{rupees(card.quoteTotal)}</strong>
                            </span>
                            <span className="text-muted-foreground text-xs">
                              (~{rupees(Math.round(card.quoteTotal * 1.18))} est. incl. 18% GST)
                            </span>
                            {card.quoteValidTill && <span className="text-muted-foreground">· Valid until {card.quoteValidTill}</span>}
                            {card.quoteExpiry && (
                              <span
                                className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                                  card.quoteExpiry.tone === 'expired'
                                    ? 'border border-rose-400/50 bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-100'
                                    : 'border border-amber-400/50 bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100'
                                }`}
                              >
                                {card.quoteExpiry.label}
                              </span>
                            )}
                          </p>
                        )}
                        {item.last_note && <p className="text-sm break-words leading-relaxed"><span className="text-muted-foreground font-medium">Last follow-up: </span>{item.last_note}</p>}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                          {card.fullNotes && <details className="group max-w-full">
                            <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Full enquiry notes</summary>
                            <p className="mt-1 whitespace-pre-wrap break-words text-sm">{card.fullNotes}</p>
                          </details>}
                          {call && <>
                            <a className="text-primary dark:text-violet-300 underline" href={`/api/agentos/media?deal=${encodeURIComponent(item.id)}&artifact=recording`} target="_blank" rel="noopener noreferrer">Recording</a>
                            <a className="text-primary dark:text-violet-300 underline" href={`/api/agentos/media?deal=${encodeURIComponent(item.id)}&artifact=transcript`} target="_blank" rel="noopener noreferrer">Transcript</a>
                          </>}
                        </div>
                      </div>
                      <div className="min-w-0 space-y-2 lg:border-l lg:pl-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-muted-foreground text-xs">Next follow-up</p>
                            <p className={`text-sm font-semibold ${item.bucket === 0 ? 'text-rose-700 dark:text-rose-300' : 'text-foreground'}`}>
                              {item.bucket === 0 ? (overdue ? 'Overdue · ' : 'Due now · ') : item.bucket === 1 ? 'Today · ' : ''}
                              {time ?? 'Not scheduled'}
                            </p>
                          </div>
                          <Temperature lead={item} refresh={refresh} />
                        </div>
                        <div className="text-sm"><p className="text-xs text-muted-foreground">Recommended next action</p><p className="font-medium">{card.nextAction}</p></div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Button size="sm" onClick={() => action(item, time ? 'complete' : 'reschedule')}>
                            {time ? 'Record outcome' : 'Schedule follow-up'}
                          </Button>
                          <div className="flex flex-wrap items-center gap-2">
                            {card.phone && !item.phone_opted_out_at && <Button size="sm" variant="outline" disabled={dialTarget !== null} onClick={() => setDialTarget({ id: item.id, name: item.company || item.contact_name || card.heading, phone: card.phone! })}>Call</Button>}
                            <ChatButton id={item.id} />
                            <Link className="inline-flex h-8 items-center rounded-md border px-3 text-sm font-medium hover:bg-muted" href={'/quotations?deal=' + item.id}>Quotation</Link>
                            <details className="relative">
                              <summary aria-label="More lead actions" className="list-none cursor-pointer rounded-md border p-2 hover:bg-muted"><Ellipsis className="size-4" /></summary>
                              <div className="absolute right-0 z-20 mt-1 flex min-w-40 flex-col items-stretch gap-1 rounded-md border bg-popover p-2 text-popover-foreground shadow-lg">
                                {time && <Button size="sm" variant="ghost" className="justify-start" onClick={() => action(item, 'reschedule')}>Reschedule</Button>}
                                <Button size="sm" variant="ghost" className="justify-start" onClick={() => edit(item)}>Deal details</Button>
                                {call && <a href={call} target="_blank" rel="noopener noreferrer" className="px-3 py-2 text-sm underline">Open in AgentOS</a>}
                              </div>
                            </details>
                          </div>
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {!error && (data.queue_total > pageSize || offset > 0) && (
            <div className="flex items-center justify-between text-sm">
              <Button
                variant="outline"
                disabled={!offset || busy}
                onClick={() => page(offset - pageSize)}
              >
                Previous
              </Button>
              {offset + 1}–{Math.min(offset + pageSize, data.queue_total)} of{' '}
              {data.queue_total}
              <Button
                variant="outline"
                disabled={offset + pageSize >= data.queue_total || busy}
                onClick={() => page(offset + pageSize)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
      <details className="rounded-lg border bg-card p-3">
        <summary className="cursor-pointer text-sm font-medium">More sales activity</summary>
        <div className="pt-3"><SalesActivity personal refreshVersion={version} /></div>
      </details>
    </div>
  );
}
