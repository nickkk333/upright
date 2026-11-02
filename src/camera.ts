import { CAMERA_STREAM_URL } from './config';

/** Remote streams own a peer connection that must be closed together with the tracks. */
const peers = new WeakMap<MediaStream, RTCPeerConnection>();

/** True when the page is configured to consume the camera streamed by the NAS. */
export function usingRemoteCamera(): boolean {
  return CAMERA_STREAM_URL !== '';
}

/**
 * Opens the camera. By default this is the browser's own webcam via getUserMedia;
 * when a stream URL is configured (see public/config.js) it plays that stream instead,
 * which lets a NAS pass through a USB camera over WebRTC.
 */
export async function openCamera(): Promise<MediaStream> {
  if (CAMERA_STREAM_URL) return openRemoteCamera(CAMERA_STREAM_URL);
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('This browser does not support camera access (getUserMedia).');
  }
  return navigator.mediaDevices.getUserMedia({
    video: {
      width: { ideal: 640 },
      height: { ideal: 480 },
      facingMode: 'user',
    },
    audio: false,
  });
}

/** Releases the camera and, for a network stream, the underlying peer connection. */
export function closeCamera(stream: MediaStream | null): void {
  if (!stream) return;
  peers.get(stream)?.close();
  peers.delete(stream);
  for (const track of stream.getTracks()) track.stop();
}

/**
 * go2rtc (and compatible servers) answer a WebRTC offer with an SDP answer. The
 * resulting track is wrapped in a MediaStream so the rest of the app is unchanged.
 */
async function openRemoteCamera(url: string): Promise<MediaStream> {
  if (typeof RTCPeerConnection === 'undefined') {
    throw new Error('This browser does not support WebRTC.');
  }

  const pc = new RTCPeerConnection();
  const stream = new MediaStream();
  peers.set(stream, pc);

  let trackPromise: Promise<MediaStreamTrack> | null = null;
  try {
    pc.addTransceiver('video', { direction: 'recvonly' });

    trackPromise = new Promise<MediaStreamTrack>((resolve, reject) => {
      const timeout = window.setTimeout(
        () => reject(new Error('Timed out waiting for the network camera video.')),
        15000,
      );
      const fail = (message: string): void => {
        window.clearTimeout(timeout);
        reject(new Error(message));
      };
      pc.ontrack = (event) => {
        if (event.track.kind !== 'video') return;
        window.clearTimeout(timeout);
        resolve(event.track);
      };
      pc.onconnectionstatechange = () => {
        // "disconnected" can recover on its own; the timeout covers a stuck connection.
        if (pc.connectionState === 'failed') fail('The WebRTC connection to the camera failed.');
      };
    });

    await pc.setLocalDescription(await pc.createOffer());
    // WHEP signaling here is not trickle ICE, so include the host candidates.
    await waitForIceGathering(pc);
    const offer = pc.localDescription;
    if (!offer) throw new Error('Could not create a WebRTC offer.');

    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/sdp' },
      body: offer.sdp,
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 200).trim();
      throw new Error(`Camera stream returned HTTP ${response.status}${detail ? `: ${detail}` : ''}.`);
    }

    const answer = await response.text();
    if (!answer.includes('v=0')) {
      throw new Error(`Camera stream did not return an SDP answer: ${answer.slice(0, 200).trim()}`);
    }
    await pc.setRemoteDescription({ type: 'answer', sdp: answer });

    stream.addTrack(await trackPromise);
    return stream;
  } catch (error) {
    trackPromise?.catch(() => undefined);
    pc.close();
    peers.delete(stream);
    throw error;
  }
}

/** Resolves when ICE gathering finishes, or after a short cap so startup never stalls. */
function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 1500): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    let timeout = 0;
    const done = (): void => {
      window.clearTimeout(timeout);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = (): void => {
      if (pc.iceGatheringState === 'complete') done();
    };
    timeout = window.setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', check);
    if (pc.iceGatheringState === 'complete') done();
  });
}

/** Keeps the screen awake while monitoring. Best effort: unsupported browsers just skip it. */
export async function requestWakeLock(): Promise<void> {
  try {
    await navigator.wakeLock?.request('screen');
  } catch {
    // Wake lock is optional; denied or unsupported is fine.
  }
}
