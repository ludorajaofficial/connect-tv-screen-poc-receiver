import { TelemetryView } from './telemetryView.js';
import { CastSignaling } from './castSignaling.js';
import { WebRtcReceiver } from './webrtcReceiver.js';

const videoEl = document.getElementById('remoteVideo');
const telemetry = new TelemetryView(document);
const signaling = new CastSignaling(telemetry);
const webrtc = new WebRtcReceiver(videoEl, signaling, telemetry);

signaling.onMessage(async (senderId, data) => {
  try {
    switch (data.type) {
      case 'OFFER':
        telemetry.appendEvent(`Received OFFER (useStun=${Boolean(data.useStun)})`);
        await webrtc.handleOffer(senderId, data.sdp, Boolean(data.useStun));
        break;
      case 'ICE':
        await webrtc.handleRemoteIceCandidate(data);
        break;
      case 'STOP':
        telemetry.appendEvent(`Received STOP: ${data.reason || 'user'}`);
        webrtc.stop(data.reason || 'sender stop');
        break;
      case 'PING':
        signaling.send(senderId, { type: 'PONG', ts: Date.now() });
        break;
      default:
        telemetry.appendEvent(`Unknown msg type: ${data.type}`);
    }
  } catch (error) {
    telemetry.appendEvent(`Signaling error: ${error.message}`);
  }
});

signaling.onSenderDisconnected(() => {
  webrtc.stop('sender disconnected');
});

try {
  signaling.start();
} catch (error) {
  telemetry.setStatus('Receiver Init Error');
  telemetry.appendEvent(error.message);
}
