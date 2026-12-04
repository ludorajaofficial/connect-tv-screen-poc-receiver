/**
 * Single responsibility: Render diagnostic HUD fields and rolling events on the TV screen.
 * Contains zero Cast SDK or WebRTC logic.
 */
export class TelemetryView {
  constructor(doc = document) {
    this.receiverStateEl = doc.getElementById('receiverState');
    this.senderIdEl = doc.getElementById('senderId');
    this.iceModeEl = doc.getElementById('iceMode');
    this.iceStateEl = doc.getElementById('iceState');
    this.selectedPairEl = doc.getElementById('selectedPair');
    this.mediaStatsEl = doc.getElementById('mediaStats');
    this.tvClockEl = doc.getElementById('tvClock');
    this.eventLogEl = doc.getElementById('eventLog');
    this.maxEvents = 6;
    this.startClock();
  }

  startClock() {
    const update = () => {
      const now = new Date();
      this.tvClockEl.textContent = now.toISOString().slice(11, 23);
    };
    update();
    this.clockTimer = setInterval(update, 100);
  }

  setStatus(text) {
    this.receiverStateEl.textContent = text;
  }

  setSender(senderId) {
    this.senderIdEl.textContent = senderId || '—';
  }

  setIceMode(useStun) {
    this.iceModeEl.textContent = useStun ? 'STUN ON (Google STUN)' : 'STUN OFF (Local Host Only)';
  }

  setIceState(state) {
    this.iceStateEl.textContent = state;
  }

  setSelectedPair(pairText) {
    this.selectedPairEl.textContent = pairText || '—';
  }

  setMediaStats(statsText) {
    this.mediaStatsEl.textContent = statsText || '—';
  }

  appendEvent(message) {
    const stamp = new Date().toISOString().slice(11, 19);
    const li = document.createElement('li');
    li.textContent = `[${stamp}] ${message}`;
    this.eventLogEl.appendChild(li);
    while (this.eventLogEl.children.length > this.maxEvents) {
      this.eventLogEl.removeChild(this.eventLogEl.firstChild);
    }
    console.log(`[PoC-TV] ${message}`);
  }

  resetSession() {
    this.setIceState('closed');
    this.setSelectedPair('—');
    this.setMediaStats('—');
  }
}
