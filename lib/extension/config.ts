import config from "./config.json";

export const CHROME_EXTENSION_ID = config.extensionId;
export const EXTENSION_PUBLIC_KEY = config.publicKey;
export const EXTENSION_ALLOWED_APP_ORIGINS = Object.freeze([
  ...config.allowedAppOrigins,
]) as readonly string[];
export const EXTENSION_PROTOCOL_VERSION = config.protocolVersion;
export const EXTENSION_MAX_MESSAGE_BYTES = config.maxMessageBytes;
export const EXTENSION_HANDSHAKE_TIMEOUT_MS = config.handshakeTimeoutMs;
