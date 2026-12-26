"use client";

import { useEffect, useRef } from "react";
import { getApiBaseUrl, getDeviceId } from "./api";
import { authHeaders, ensureGuestToken } from "./auth";

export interface SyncStreamEventPayload {
  type?: string;
  event?: string;
  device_id?: string;
  /** What the API actually sends (app/services/sync_bus.py). */
  source_device_id?: string | null;
  server_ts?: string;
  ts?: string;
}

export interface UseSyncStreamOptions {
  enabled?: boolean;
  onDelta: (payload: SyncStreamEventPayload) => void;
}

const MIN_RECONNECT_MS = 2000;
const MAX_RECONNECT_MS = 30000;
const SESSION_EVENT = "lekt-session-change";

/** Parse one SSE frame ("event: x\ndata: {...}") into its event name and data. */
export function parseSseFrame(frame: string): { event: string; data: string } {
  let event = "message";
  const data: string[] = [];
  for (const line of frame.split("\n")) {
    if (line.startsWith(":")) continue; // comment / keepalive
    const idx = line.indexOf(":");
    const field = idx === -1 ? line : line.slice(0, idx);
    const value = idx === -1 ? "" : line.slice(idx + 1).replace(/^ /, "");
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
  }
  return { event, data: data.join("\n") };
}

/**
 * Live "something changed on another device" notifications from /v1/sync/stream.
 *
 * Uses fetch + a streamed body instead of EventSource: EventSource can't send an Authorization
 * header, so every stream was served as the shared anonymous user (signed-in users never got their
 * own updates). Reconnects with backoff, and again whenever the session changes.
 */
export function useSyncStream({ enabled = true, onDelta }: UseSyncStreamOptions): void {
  const onDeltaRef = useRef(onDelta);
  onDeltaRef.current = onDelta;

  useEffect(() => {
    if (!enabled || typeof window === "undefined" || typeof fetch === "undefined") return;

    const deviceId = getDeviceId();
    const streamUrl = `${getApiBaseUrl()}/v1/sync/stream?device_id=${encodeURIComponent(deviceId)}`;
    let controller: AbortController | null = null;
    let reconnectTimer: number | null = null;
    let retryDelayMs = MIN_RECONNECT_MS;
    let disposed = false;

    const handleFrame = (frame: string) => {
      const { event, data } = parseSseFrame(frame);
      if (!data) return;
      let payload: SyncStreamEventPayload;
      try {
        payload = JSON.parse(data) as SyncStreamEventPayload;
      } catch {
        return;
      }
      const isDelta =
        event === "delta_available" ||
        payload.type === "delta_available" ||
        payload.event === "delta_available";
      // Skip the echo of this device's own writes.
      if (!isDelta || (payload.source_device_id ?? payload.device_id) === deviceId) return;
      onDeltaRef.current(payload);
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      const delay = retryDelayMs;
      retryDelayMs = Math.min(retryDelayMs * 2, MAX_RECONNECT_MS);
      reconnectTimer = window.setTimeout(() => void connect(), delay);
    };

    const connect = async () => {
      if (disposed) return;
      await ensureGuestToken();
      const headers = authHeaders();
      if (!headers.Authorization) {
        // No identity of our own (dev API without JWT_SECRET, or offline): nothing to listen for.
        scheduleReconnect();
        return;
      }
      const myController = new AbortController();
      controller = myController;
      try {
        const res = await fetch(streamUrl, {
          headers: { Accept: "text/event-stream", ...headers },
          signal: myController.signal,
          cache: "no-store",
        });
        if (!res.ok || !res.body) throw new Error(`sync stream ${res.status}`);
        retryDelayMs = MIN_RECONNECT_MS;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
          let sep = buffer.indexOf("\n\n");
          while (sep !== -1) {
            handleFrame(buffer.slice(0, sep));
            buffer = buffer.slice(sep + 2);
            sep = buffer.indexOf("\n\n");
          }
        }
      } catch {
        if (disposed || myController.signal.aborted) return;
      }
      if (disposed || myController.signal.aborted) return;
      scheduleReconnect();
    };

    const restart = () => {
      controller?.abort();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      retryDelayMs = MIN_RECONNECT_MS;
      void connect();
    };

    void connect();
    window.addEventListener(SESSION_EVENT, restart);

    return () => {
      disposed = true;
      window.removeEventListener(SESSION_EVENT, restart);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      controller?.abort();
    };
  }, [enabled]);
}
