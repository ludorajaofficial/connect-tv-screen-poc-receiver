import { RECEIVER_CONFIG } from './config.js';

/**
 * Single responsibility: Own RTCPeerConnection lifecycle, trickle ICE, stats polling, and <video> attachment.
 */
export class WebRtcReceiver {
  constructor(videoEl, signaling, telemetry) {
    this.videoEl = videoEl;
    this.signaling = signaling;
    this.telemetry = telemetry;
    this.pc = null;
    this.dataChannel = null;
    this.activeSenderId = null;
    this.pendingIceCandidates = [];
    this.statsTimer = null;
    this.lastBytesReceived = 0;
    this.lastStatsTimestampMs = 0;
    this.lastSenderStatsPushMs = 0;
  }

  async handleOffer(senderId, sdp, useStun) {
    this.stop('Replacing previous WebRTC session');
    this.activeSenderId = senderId;
    this.telemetry.setSender(senderId);
    this.telemetry.setIceMode(Boolean(useStun));

    const rtcConfig = {
      iceServers: useStun ? RECEIVER_CONFIG.defaultIceServers : [],
    };
    this.pc = new RTCPeerConnection(rtcConfig);
    this.bindPeerConnectionEvents();

    await this.pc.setRemoteDescription({ type: 'offer', sdp });
    await this.flushPendingIce();

    const answer = await this.pc.createAnswer();
    await this.pc.setLocalDescription(answer);

    this.signaling.send(senderId, {
      type: 'ANSWER',
      sdp: answer.sdp,
    });
    this.telemetry.appendEvent('Sent SDP ANSWER to phone');
    this.startStatsLoop();
  }

  async handleRemoteIceCandidate(candidatePayload) {
    if (!candidatePayload || !candidatePayload.candidate) {
      return;
    }
    const candidateInit = {
      sdpMid: candidatePayload.sdpMid,
      sdpMLineIndex: candidatePayload.sdpMLineIndex,
      candidate: candidatePayload.candidate,
    };

    if (!this.pc || !this.pc.remoteDescription) {
      this.pendingIceCandidates.push(candidateInit);
      return;
    }
    try {
      await this.pc.addIceCandidate(candidateInit);
    } catch (error) {
      this.telemetry.appendEvent(`addIceCandidate error: ${error.message}`);
    }
  }

  bindPeerConnectionEvents() {
    this.pc.onicecandidate = (event) => {
      if (!event.candidate || !this.activeSenderId) {
        return;
      }
      const raw = event.candidate.candidate;
      const isMdns = raw.includes('.local');
      this.telemetry.appendEvent(`TV ICE (${isMdns ? 'mDNS .local' : 'direct'}): ${raw.slice(0, 56)}`);
      this.signaling.send(this.activeSenderId, {
        type: 'ICE',
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex,
        candidate: raw,
      });
    };

    this.pc.oniceconnectionstatechange = () => {
      if (!this.pc) return;
      const state = this.pc.iceConnectionState;
      this.telemetry.setIceState(state);
      this.telemetry.appendEvent(`ICE state -> ${state}`);
      if (state === 'connected' || state === 'completed') {
        this.telemetry.setStatus('Mirroring Live');
      } else if (state === 'failed' || state === 'disconnected') {
        this.telemetry.setStatus(`ICE ${state}`);
      }
    };

    this.pc.ontrack = (event) => {
      const stream = event.streams && event.streams[0];
      if (!stream) return;
      this.videoEl.srcObject = stream;
      this.videoEl.play().catch((err) => {
        this.telemetry.appendEvent(`Video play error: ${err.message}`);
      });
      this.telemetry.appendEvent('Remote video track attached');
    };

    this.pc.ondatachannel = (event) => {
      const channel = event && event.channel;
      if (!channel) return;
      if (this.dataChannel && this.dataChannel !== channel) {
        this.cleanupDataChannel(this.dataChannel);
      }
      this.dataChannel = channel;
      this.telemetry.appendEvent(`DataChannel received: ${channel.label || 'unnamed'} (${channel.readyState})`);

      let openLogged = false;
      const logOpenOnce = () => {
        if (!openLogged && this.dataChannel === channel) {
          openLogged = true;
          this.telemetry.appendEvent(`DataChannel opened: ${channel.label || 'unnamed'}`);
        }
      };

      channel.onopen = () => {
        logOpenOnce();
      };

      channel.onclose = () => {
        if (this.dataChannel !== channel) return;
        this.telemetry.appendEvent(`DataChannel closed: ${channel.label || 'unnamed'}`);
        this.dataChannel = null;
      };

      channel.onmessage = (msgEvent) => {
        if (this.dataChannel !== channel) return;
        const payload = msgEvent ? msgEvent.data : null;
        if (typeof payload !== 'string' || !payload.startsWith('POC_WEBRTC_DIAG_PING:')) {
          return;
        }
        this.telemetry.appendEvent(`DC PING received: ${payload}`);
        if (channel.readyState !== 'open') {
          this.telemetry.appendEvent(`DC ECHO skipped (state=${channel.readyState})`);
          return;
        }
        const echoPayload = `POC_WEBRTC_DIAG_ECHO:${payload}`;
        try {
          channel.send(echoPayload);
          this.telemetry.appendEvent(`DC ECHO sent: ${echoPayload}`);
        } catch (error) {
          this.telemetry.appendEvent(`DC ECHO send failed: ${error.message}`);
        }
      };

      if (channel.readyState === 'open') {
        logOpenOnce();
      }
    };
  }

  async flushPendingIce() {
    while (this.pendingIceCandidates.length > 0 && this.pc) {
      const candidate = this.pendingIceCandidates.shift();
      await this.pc.addIceCandidate(candidate);
    }
  }

  startStatsLoop() {
    this.lastBytesReceived = 0;
    this.lastStatsTimestampMs = 0;
    this.statsTimer = setInterval(() => this.collectStats(), RECEIVER_CONFIG.statsIntervalMs);
  }

  async collectStats() {
    if (!this.pc) return;
    try {
      const stats = await this.pc.getStats();
      let inboundVideo = null;
      let activePair = null;
      const localCandidates = new Map();
      const remoteCandidates = new Map();

      stats.forEach((report) => {
        if (report.type === 'local-candidate') localCandidates.set(report.id, report);
        if (report.type === 'remote-candidate') remoteCandidates.set(report.id, report);
        if (report.type === 'inbound-rtp' && report.kind === 'video') inboundVideo = report;
        if (report.type === 'candidate-pair' && report.nominated && report.state === 'succeeded') {
          activePair = report;
        }
      });

      let pairSummary = 'negotiating…';
      if (activePair) {
        const local = localCandidates.get(activePair.localCandidateId);
        const remote = remoteCandidates.get(activePair.remoteCandidateId);
        const lDesc = local ? `${local.candidateType}:${local.address || local.ip || '?'}` : '?';
        const rDesc = remote ? `${remote.candidateType}:${remote.address || remote.ip || '?'}` : '?';
        pairSummary = `TV(${lDesc}) <-> Phone(${rDesc})`;
        this.telemetry.setSelectedPair(pairSummary);
      }

      if (inboundVideo) {
        const now = performance.now();
        let kbps = 0;
        if (this.lastStatsTimestampMs > 0 && now > this.lastStatsTimestampMs) {
          const deltaBytes = Math.max(0, inboundVideo.bytesReceived - this.lastBytesReceived);
          const deltaSec = (now - this.lastStatsTimestampMs) / 1000;
          kbps = Math.round((deltaBytes * 8) / (deltaSec * 1000));
        }
        this.lastBytesReceived = inboundVideo.bytesReceived;
        this.lastStatsTimestampMs = now;

        const w = inboundVideo.frameWidth || 0;
        const h = inboundVideo.frameHeight || 0;
        const fps = Math.round(inboundVideo.framesPerSecond || 0);
        const mediaText = `${w}x${h} @ ${fps}fps | ${kbps} kbps`;
        this.telemetry.setMediaStats(mediaText);

        const wallNow = Date.now();
        if (wallNow - this.lastSenderStatsPushMs >= RECEIVER_CONFIG.senderStatsIntervalMs) {
          this.lastSenderStatsPushMs = wallNow;
          this.signaling.send(this.activeSenderId, {
            type: 'RECEIVER_STATS',
            summary: `${mediaText} | ${pairSummary}`,
          });
        }
      }
    } catch (error) {
      this.telemetry.appendEvent(`Stats error: ${error.message}`);
    }
  }

  cleanupDataChannel(channel) {
    if (!channel) return;
    channel.onopen = null;
    channel.onmessage = null;
    channel.onclose = null;
    try {
      if (channel.readyState !== 'closed') {
        channel.close();
      }
    } catch (_err) {
      // Ignore close errors on already-closing/closed channels.
    }
  }

  stop(reason = 'Stopped') {
    if (this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
    this.pendingIceCandidates = [];
    this.cleanupDataChannel(this.dataChannel);
    this.dataChannel = null;
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.oniceconnectionstatechange = null;
      this.pc.ontrack = null;
      this.pc.ondatachannel = null;
      this.pc.close();
      this.pc = null;
      this.telemetry.appendEvent(`WebRTC closed (${reason})`);
    }
    if (this.videoEl.srcObject) {
      this.videoEl.srcObject.getTracks().forEach((track) => track.stop());
      this.videoEl.srcObject = null;
    }
    this.activeSenderId = null;
    this.telemetry.resetSession();
    this.telemetry.setStatus('Cast Receiver Ready');
  }
}
