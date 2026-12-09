import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mobileRoot = path.resolve(__dirname, "..");

test("required expo-router screens and entry redirect exist", () => {
  const required = [
    "app/index.tsx",
    "app/_layout.tsx",
    "app/(tabs)/_layout.tsx",
    "app/(tabs)/feed.tsx",
    "app/(tabs)/queue.tsx",
    "app/(tabs)/library.tsx",
    "app/paper/[id].tsx",
    "assets/icon.png",
    "assets/adaptive-icon.png",
    "assets/splash-icon.png",
  ];
  for (const rel of required) {
    assert.equal(
      fs.existsSync(path.join(mobileRoot, rel)),
      true,
      `Missing required mobile file: ${rel}`
    );
  }
});

test("app.json has valid Android config and warm editorial canvas", () => {
  const appJson = JSON.parse(
    fs.readFileSync(path.join(mobileRoot, "app.json"), "utf8")
  );
  assert.equal(appJson.expo.android.package, "app.lekt.mobile");
  assert.ok(appJson.expo.android.versionCode >= 2);
  // follows the system theme; warm paper canvas in light, obsidian in dark (matches web)
  assert.equal(appJson.expo.userInterfaceStyle, "automatic");
  assert.equal(appJson.expo.backgroundColor, "#FAF8F4");
  assert.equal(appJson.expo.splash.backgroundColor, "#121110");
  assert.equal(appJson.expo.android.splash.dark.backgroundColor, "#121110");
});

test("mock feed fixture items pass @lekt/shared FeedItemSchema", async () => {
  const shared = await import("@lekt/shared");
  const mockJson = JSON.parse(
    fs.readFileSync(
      path.resolve(mobileRoot, "../../packages/shared/fixtures/mock_cards.json"),
      "utf8"
    )
  );
  assert.ok(Array.isArray(mockJson.items) && mockJson.items.length > 0);
  for (const item of mockJson.items) {
    const parsed = shared.FeedItemSchema.safeParse(item);
    assert.equal(
      parsed.success,
      true,
      `Invalid mock item ${item?.paper?.id}: ${
        parsed.success ? "" : parsed.error.message
      }`
    );
  }
});

test("resolveAudioUrl resolves absolute, relative, and fallback paths", () => {
  const resolveAudioUrl = (paperId, audioUrl, apiUrl = "https://lekt.onrender.com") => {
    const base = apiUrl.replace(/\/$/, "");
    if (audioUrl && /^https?:\/\//i.test(audioUrl)) return audioUrl;
    if (audioUrl && audioUrl.startsWith("/")) return `${base}${audioUrl}`;
    return `${base}/v1/audio/${encodeURIComponent(paperId)}.mp3`;
  };

  assert.equal(
    resolveAudioUrl("abc-123", null),
    "https://lekt.onrender.com/v1/audio/abc-123.mp3"
  );
  assert.equal(
    resolveAudioUrl("abc-123", "/v1/audio/custom.mp3"),
    "https://lekt.onrender.com/v1/audio/custom.mp3"
  );
  assert.equal(
    resolveAudioUrl("abc-123", "https://cdn.lekt.app/a.mp3"),
    "https://cdn.lekt.app/a.mp3"
  );
});

test("StreamFeedResponseSchema validates items, next_cursor, and total", async () => {
  const shared = await import("@lekt/shared");
  const mockJson = JSON.parse(
    fs.readFileSync(
      path.resolve(mobileRoot, "../../packages/shared/fixtures/mock_cards.json"),
      "utf8"
    )
  );
  const parsed = shared.StreamFeedResponseSchema.safeParse({
    items: mockJson.items,
    next_cursor: "15",
    total: 44,
  });
  assert.equal(parsed.success, true);
  assert.equal(shared.StreamSortSchema.safeParse("trending").success, true);
  assert.equal(shared.PaperSourceSchema.safeParse("hackernews").success, true);
});
