/**
 * Hosting and signaling configuration kept separate from receiver logic.
 * Update only if you change the custom Cast namespace or STUN test server.
 */
export const RECEIVER_CONFIG = {
  namespace: 'urn:x-cast:com.connecttv.screen.webrtc',
  defaultIceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
  maxInactivitySec: 3600,
  statsIntervalMs: 1000,
  senderStatsIntervalMs: 2000,
};
