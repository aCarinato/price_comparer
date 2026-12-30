import config from "./config.json";

// Defined by WXT for every extension target. Plain Node tests use the local defaults.
declare const __RICAMBI_ORIGINS__: string[];

export const CHROME_EXTENSION_ID = config.extensionId;
export const EXTENSION_PUBLIC_KEY = config.publicKey;
export const EXTENSION_ALLOWED_APP_ORIGINS = Object.freeze(
  typeof __RICAMBI_ORIGINS__ === "undefined" ? config.allowedAppOrigins : __RICAMBI_ORIGINS__,
);
export const EXTENSION_PROTOCOL_VERSION = config.protocolVersion;
export const EXTENSION_MAX_MESSAGE_BYTES = config.maxMessageBytes;
export const EXTENSION_HANDSHAKE_TIMEOUT_MS = config.handshakeTimeoutMs;
