import { HttpTransportType, HubConnectionBuilder, HubConnectionState } from "@microsoft/signalr";
import type { HubConnection } from "@microsoft/signalr";
import { blocksConfig } from "./config";

// Live notifications from the Blocks NotificationHub, per the client connection guideline:
// - skipNegotiation + WebSockets only, so nothing has to reach the same Logic instance twice;
// - no accessTokenFactory: the hub reads the session from IAM's httpOnly cookie;
// - automatic reconnect never gives up, the first start is retried, and onclose
//   restarts the connection, all until logout aborts the sign-in's signal.

/** The notification configuration's notifyMethod: the hub method live messages arrive on. */
export const NOTIFY_METHOD = "shopreturn";

export const RETRY_DELAYS_MS = [0, 2000, 5000, 10000, 30000];

export const retryDelay = (attempt: number): number =>
  RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] ?? 30000;

export type LiveNotification = {
  notificationId?: string;
  configurationName?: string;
  responseKey?: string;
  responseValue?: string;
  denormalizedPayload?: string;
};

type Listener = (notification: LiveNotification) => void;

let connection: HubConnection | undefined;
let controller: AbortController | undefined;
const listeners = new Set<Listener>();

export function notificationHubUrl(): string {
  const base = blocksConfig.apiUrl.replace(/\/+$/, "");
  return `${base}/logic/v4/notificationHub?x-blocks-key=${encodeURIComponent(blocksConfig.xBlocksKey)}`;
}

function getConnection(): HubConnection {
  if (connection) return connection;

  connection = new HubConnectionBuilder()
    .withUrl(notificationHubUrl(), {
      skipNegotiation: true,
      transport: HttpTransportType.WebSockets
    })
    .withAutomaticReconnect({
      nextRetryDelayInMilliseconds: ({ previousRetryCount }) => retryDelay(previousRetryCount)
    })
    .build();

  connection.on(NOTIFY_METHOD, (message: LiveNotification) => {
    for (const listener of listeners) {
      try {
        listener(message);
      } catch (error) {
        console.error("[NotificationHub] listener failed", error);
      }
    }
  });

  // Registered once. Restarts with the current sign-in's signal unless it was aborted.
  connection.onclose(() => {
    const signal = controller?.signal;
    if (signal && !signal.aborted) void startNotificationHub(signal);
  });

  return connection;
}

export async function startNotificationHub(signal: AbortSignal): Promise<void> {
  const hub = getConnection();
  for (let attempt = 0; !signal.aborted; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, retryDelay(attempt)));
    if (signal.aborted) return;
    // Already connected (automatic reconnect or another start got there first).
    if (hub.state === HubConnectionState.Connected) return;
    // start() only works from Disconnected; let a connect or reconnect in progress finish.
    if (hub.state !== HubConnectionState.Disconnected) continue;
    try {
      await hub.start();
      return;
    } catch (error) {
      console.warn("[NotificationHub] start failed, retrying", error);
    }
  }
}

/** On sign-in: a new AbortController for this sign-in, then start. */
export function connectNotificationHub(): Promise<void> {
  controller?.abort();
  controller = new AbortController();
  return startNotificationHub(controller.signal);
}

/** On logout: abort first (so onclose doesn't restart), then stop. */
export async function disconnectNotificationHub(): Promise<void> {
  controller?.abort();
  controller = undefined;
  if (connection) await connection.stop();
}

/** Subscribes to live notifications; returns the unsubscribe function. */
export function onLiveNotification(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test-only: drops the singleton so each test builds a fresh connection. */
export function resetNotificationHubForTests(): void {
  controller?.abort();
  connection = undefined;
  controller = undefined;
  listeners.clear();
}
