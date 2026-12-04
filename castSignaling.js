import { RECEIVER_CONFIG } from './config.js';

/**
 * Single responsibility: Manage Google Cast CAF v3 receiver context and custom JSON messaging.
 * Contains zero WebRTC or DOM rendering logic.
 */
export class CastSignaling {
  constructor(telemetry) {
    this.telemetry = telemetry;
    this.context = null;
    this.messageHandler = null;
    this.disconnectHandler = null;
  }

  onMessage(handler) {
    this.messageHandler = handler;
  }

  onSenderDisconnected(handler) {
    this.disconnectHandler = handler;
  }

  start() {
    if (!window.cast || !window.cast.framework) {
      throw new Error('Cast Receiver Framework SDK did not load.');
    }

    this.context = cast.framework.CastReceiverContext.getInstance();
    const options = new cast.framework.CastReceiverOptions();
    options.customNamespaces = {
      [RECEIVER_CONFIG.namespace]: cast.framework.system.MessageType.JSON,
    };
    // Prevent Cast framework from killing the WebRTC session while media plays in <video> rather than CAF PlayerManager.
    options.disableIdleTimeout = true;
    options.maxInactivity = RECEIVER_CONFIG.maxInactivitySec;

    this.context.addCustomMessageListener(RECEIVER_CONFIG.namespace, (event) => {
      if (this.messageHandler && event && event.data) {
        this.messageHandler(event.senderId, event.data);
      }
    });

    this.context.addEventListener(
      cast.framework.system.EventType.SENDER_DISCONNECTED,
      (event) => {
        this.telemetry.appendEvent(`Sender disconnected: ${event.senderId || 'unknown'}`);
        if (this.disconnectHandler) {
          this.disconnectHandler(event.senderId);
        }
      }
    );

    this.context.start(options);
    this.telemetry.setStatus('Cast Receiver Ready');
    this.telemetry.appendEvent('CastReceiverContext started');
  }

  send(senderId, payload) {
    if (!this.context || !senderId) {
      return;
    }
    try {
      this.context.sendCustomMessage(RECEIVER_CONFIG.namespace, senderId, payload);
    } catch (error) {
      this.telemetry.appendEvent(`Cast send failed: ${error.message}`);
    }
  }
}
