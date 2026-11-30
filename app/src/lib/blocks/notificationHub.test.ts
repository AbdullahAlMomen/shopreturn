import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => {
  type Policy = { nextRetryDelayInMilliseconds: (ctx: { previousRetryCount: number }) => number | null };
  const state = {
    withUrlArgs: [] as unknown[][],
    reconnectPolicy: undefined as undefined | Policy,
    startResults: [] as Array<"ok" | "fail">,
    instance: undefined as undefined | FakeConnection
  };

  class FakeConnection {
    state = "Disconnected";
    startCalls = 0;
    rejectedNotDisconnected = 0;
    stopCalls = 0;
    closeHandlers: Array<(error?: Error) => void> = [];
    methods = new Map<string, (message: unknown) => void>();

    async start() {
      this.startCalls++;
      // Same rule as @microsoft/signalr: start() only works from Disconnected.
      if (this.state !== "Disconnected") {
        this.rejectedNotDisconnected++;
        throw new Error("Cannot start a HubConnection that is not in the 'Disconnected' state.");
      }
      this.state = "Connecting";
      await Promise.resolve();
      const result = state.startResults.shift() ?? "ok";
      if (result === "fail") {
        this.state = "Disconnected";
        throw new Error("connect failed");
      }
      this.state = "Connected";
    }

    async stop() {
      this.stopCalls++;
      if (this.state === "Disconnected") return;
      this.state = "Disconnected";
      for (const handler of this.closeHandlers) handler();
    }

    on(method: string, handler: (message: unknown) => void) {
      this.methods.set(method, handler);
    }

    onclose(handler: (error?: Error) => void) {
      this.closeHandlers.push(handler);
    }

    /** The server closed the connection without allowing a reconnect (for example, token expiry). */
    serverClose() {
      this.state = "Disconnected";
      for (const handler of this.closeHandlers) handler(new Error("closed"));
    }
  }

  class FakeBuilder {
    withUrl(...args: unknown[]) {
      state.withUrlArgs.push(args);
      return this;
    }
    withAutomaticReconnect(policy?: Policy) {
      state.reconnectPolicy = policy;
      return this;
    }
    build() {
      state.instance = new FakeConnection();
      return state.instance;
    }
  }

  return { state, FakeBuilder };
});

vi.mock("@microsoft/signalr", () => ({
  HubConnectionBuilder: fake.FakeBuilder,
  HttpTransportType: { WebSockets: 1, ServerSentEvents: 2, LongPolling: 4 },
  HubConnectionState: { Disconnected: "Disconnected", Connecting: "Connecting", Connected: "Connected", Reconnecting: "Reconnecting" }
}));

vi.mock("./config", () => ({
  blocksConfig: { apiUrl: "https://api.example.test/", xBlocksKey: "Tkey123" }
}));

import {
  connectNotificationHub,
  disconnectNotificationHub,
  notificationHubUrl,
  onLiveNotification,
  resetNotificationHubForTests,
  retryDelay
} from "./notificationHub";

const hub = () => fake.state.instance!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  fake.state.withUrlArgs = [];
  fake.state.reconnectPolicy = undefined;
  fake.state.startResults = [];
  fake.state.instance = undefined;
  resetNotificationHubForTests();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("notification hub (client connection guideline)", () => {
  it("Step 2/3: /logic/v4/notificationHub with x-blocks-key, skipNegotiation, WebSockets only, no token", async () => {
    await vi.runAllTimersAsync().then(() => undefined);
    const done = connectNotificationHub();
    await vi.advanceTimersByTimeAsync(0);
    await done;

    const [url, options] = fake.state.withUrlArgs[0] as [string, Record<string, unknown>];
    expect(url).toBe("https://api.example.test/logic/v4/notificationHub?x-blocks-key=Tkey123");
    expect(url).toBe(notificationHubUrl());
    expect(url).not.toContain("access_token");
    expect(options).toEqual({ skipNegotiation: true, transport: 1 });
    expect(hub().state).toBe("Connected");
  });

  it("Step 2: automatic reconnect never gives up", () => {
    void connectNotificationHub();
    const policy = fake.state.reconnectPolicy!;
    expect(policy).toBeDefined();
    for (const count of [0, 1, 2, 3, 4, 10, 1000]) {
      expect(policy.nextRetryDelayInMilliseconds({ previousRetryCount: count })).toBe(retryDelay(count));
    }
    expect(policy.nextRetryDelayInMilliseconds({ previousRetryCount: 1000 })).toBe(30000);
  });

  it("Step 4: retries a failed first start, then connects", async () => {
    fake.state.startResults = ["fail", "fail", "ok"];
    const done = connectNotificationHub();
    await vi.advanceTimersByTimeAsync(retryDelay(0) + retryDelay(1) + retryDelay(2));
    await done;

    expect(hub().startCalls).toBe(3);
    expect(hub().state).toBe("Connected");
  });

  it("Step 4: onclose restarts the connection while signed in", async () => {
    const done = connectNotificationHub();
    await vi.advanceTimersByTimeAsync(0);
    await done;

    hub().serverClose();
    await vi.advanceTimersByTimeAsync(0);

    expect(hub().startCalls).toBe(2);
    expect(hub().state).toBe("Connected");
  });

  it("Step 4: logout aborts first, so onclose doesn't restart", async () => {
    const done = connectNotificationHub();
    await vi.advanceTimersByTimeAsync(0);
    await done;

    await disconnectNotificationHub();
    await vi.advanceTimersByTimeAsync(5 * 60_000);

    expect(hub().stopCalls).toBe(1);
    expect(hub().startCalls).toBe(1);
    expect(hub().state).toBe("Disconnected");
  });

  it("Step 4: logout cancels pending start retries", async () => {
    fake.state.startResults = ["fail", "fail", "fail", "fail", "fail"];
    void connectNotificationHub();
    await vi.advanceTimersByTimeAsync(0);
    await disconnectNotificationHub();
    await vi.advanceTimersByTimeAsync(5 * 60_000);

    expect(hub().startCalls).toBe(1);
  });

  it("delivers live messages on the notifyMethod until unsubscribed", async () => {
    const done = connectNotificationHub();
    await vi.advanceTimersByTimeAsync(0);
    await done;
    const received: unknown[] = [];
    const unsubscribe = onLiveNotification((n) => received.push(n));

    hub().methods.get("shopreturn")!({ notificationId: "n1" });
    unsubscribe();
    hub().methods.get("shopreturn")!({ notificationId: "n2" });

    expect(received).toEqual([{ notificationId: "n1" }]);
  });

  // Not covered by the guideline: the same sign-in starts twice (React StrictMode runs
  // effects twice in development; two components; a status re-check).
  it("a second sign-in start while already connected leaves no endless retry loop", async () => {
    const first = connectNotificationHub();
    await vi.advanceTimersByTimeAsync(0);
    await first;
    expect(hub().state).toBe("Connected");

    void connectNotificationHub();
    await vi.advanceTimersByTimeAsync(5 * 60_000);

    expect(hub().state).toBe("Connected");
    expect(hub().rejectedNotDisconnected).toBe(0);
  });

  // Not covered by the guideline: onclose fires while a start retry loop is already running.
  it("onclose during a running start loop doesn't start a second loop", async () => {
    fake.state.startResults = ["fail"];
    const done = connectNotificationHub();
    await vi.advanceTimersByTimeAsync(0); // first attempt fails, loop now waits 2 s
    hub().serverClose(); // onclose fires during the wait
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await done;

    expect(hub().state).toBe("Connected");
    expect(hub().rejectedNotDisconnected).toBe(0);
  });
});
