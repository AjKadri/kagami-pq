/**
 * The whole hosted demo in one Node process: gateway, log, monitor and relay.
 * Only the gateway is meant to be reached from outside (through the web
 * server's TLS); all four listen on loopback.
 */
const env = process.env;
env.PORT ??= "8790";
env.LOG_PORT ??= "8791";
env.MONITOR_PORT ??= "8792";
env.RELAY_PORT ??= "8793";
env.LOG_URL ??= `http://127.0.0.1:${env.LOG_PORT}`;
env.MONITOR_URL ??= `http://127.0.0.1:${env.MONITOR_PORT}`;
env.RELAY_URL ??= `http://127.0.0.1:${env.RELAY_PORT}`;
// Written by the separate anchor job; this process only reads it.
env.ANCHOR_DIR ??= "/var/lib/kagami-anchor";
// There is no default for these: a wrong path could start a second log with a new key.
for (const name of ["LOG_KEY_PATH", "LOG_DATA_DIR", "MONITOR_DATA_DIR", "ACCOUNTS_PATH", "RELAY_KILL_FILE", "WEB_ROOT"]) {
  if (!env[name]) throw new Error(`${name} is not set`);
}

// The log's start-up waits until it has caught up, so it goes last.
await import("../services/gateway/src/main.js");
await import("../services/monitor/src/main.js");
await import("../services/relay/src/main.js");
await import("../services/log/src/main.js");

export {};
