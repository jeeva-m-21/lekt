"use client";

import { useEffect, useRef } from "react";
import { getApiBaseUrl, getDeviceId } from "./api";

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

export function useSyncStream({
  enabled = true,
  onDelta,
}: UseSyncStreamOptions): void {
  const onDeltaRef = useRef(onDelta);
  onDeltaRef.current = onDelta;

  useEffect(() => {
    if (!enabled) return;
    if (typeof window === "undefined" || typeof EventSource === "undefined") {
      return;
    }

    const deviceId = getDeviceId();
    const streamUrl = `${getApiBaseUrl()}/v1/sync/stream?device_id=${encodeURIComponent(
      deviceId
    )}`;

    let source: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let retryDelayMs = MIN_RECONNECT_MS;
    let disposed = false;

    // Skip the echo of this device's own writes.
    const isOwnEvent = (p: SyncStreamEventPayload) =>
      (p.source_device_id ?? p.device_id) === deviceId;

    const handleDeltaData = (rawData: string) => {
      let payload: SyncStreamEventPayload = {};
      try {
        if (rawData) {
          payload = JSON.parse(rawData) as SyncStreamEventPayload;
        }
      } catch {
        payload = {};
      }
      if (isOwnEvent(payload)) {
        return;
      }
      onDeltaRef.current(payload);
    };

    const connect = () => {
      if (disposed) return;

      try {
        source = new EventSource(streamUrl);
      } catch {
        return;
      }

      source.onopen = () => {
        retryDelayMs = MIN_RECONNECT_MS;
      };

      source.addEventListener("delta_available", (event) => {
        const message = event as MessageEvent<string>;
        handleDeltaData(message.data ?? "");
      });

      source.onmessage = (event) => {
        try {
          const parsed = JSON.parse(
            (event as MessageEvent<string>).data ?? "{}"
          ) as SyncStreamEventPayload;
          if (
            parsed.type === "delta_available" ||
            parsed.event === "delta_available"
          ) {
            if (isOwnEvent(parsed)) {
              return;
            }
            onDeltaRef.current(parsed);
          }
        } catch {
          // Ignore keepalive or non-JSON comments
        }
      };

      source.onerror = () => {
        source?.close();
        source = null;
        if (disposed) return;
        const delay = retryDelayMs;
        retryDelayMs = Math.min(retryDelayMs * 2, MAX_RECONNECT_MS);
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      source?.close();
    };
  }, [enabled]);
}
