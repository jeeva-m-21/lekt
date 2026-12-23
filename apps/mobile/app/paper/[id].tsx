import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Linking,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  Code2,
  ExternalLink,
  FileText,
  FolderPlus,
  Headphones,
  Heart,
  Pause,
  Play,
  Share2,
  TrendingUp,
  Type,
  X,
} from "lucide-react-native";
import type { FeedItem } from "@lekt/shared";
import { SaveSheet } from "../../src/components/SaveSheet";
import { useAudioPlayer } from "../../src/lib/audioPlayer";
import {
  fetchMobilePaperById,
  formatAge,
  getInitialMockFeed,
  peekPaper,
} from "../../src/lib/feedData";
import { debouncedKvSet, kvGet, kvSet } from "../../src/lib/kv";
import { useLibrary } from "../../src/lib/libraryStore";
import { formatDisplayMath, formatInlineMath } from "../../src/lib/mathText";
import { getBookmarkedCards } from "../../src/lib/offlineStore";
import {
  glossarySegments,
  parsePaperDoc,
  type DocFigure,
  type GlossaryTerm,
} from "../../src/lib/paperDoc";
import { FONTS, useLektTheme, type LektPalette } from "../../src/lib/theme";
import { categoryLabel } from "../../src/lib/topics";

type Scale = "S" | "M" | "L";
type Face = "serif" | "sans";
interface ReaderPrefs {
  scale: Scale;
  face: Face;
  view: "compact" | "original";
}

const SCALES: Record<Scale, { size: number; line: number }> = {
  S: { size: 15, line: 23.5 },
  M: { size: 16.5, line: 26.5 },
  L: { size: 18.5, line: 30 },
};
const DEFAULT_PREFS: ReaderPrefs = { scale: "M", face: "serif", view: "compact" };
const savePosition = debouncedKvSet<number>(500);

function fmt(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Inline-math + first-use glossary text. `used` is shared across the whole document render. */
function RichText({
  text,
  style,
  glossary,
  used,
  colors,
  onTerm,
}: {
  text: string;
  style: object | object[];
  glossary: GlossaryTerm[];
  used: Set<string>;
  colors: LektPalette;
  onTerm: (t: GlossaryTerm) => void;
}) {
  const segs = glossarySegments(text, glossary, used);
  return (
    <Text style={style}>
      {segs.map((seg, i) =>
        seg.term ? (
          <Text
            key={i}
            onPress={() => onTerm(seg.term!)}
            style={{
              color: colors.accentFocus,
              textDecorationLine: "underline",
              textDecorationStyle: "dotted",
              textDecorationColor: colors.accentFocus,
            }}
            accessibilityRole="button"
            accessibilityHint="Shows a definition"
          >
            {formatInlineMath(seg.text)}
          </Text>
        ) : (
          <Text key={i}>{formatInlineMath(seg.text)}</Text>
        )
      )}
    </Text>
  );
}

function FigureCard({
  fig,
  colors,
  onOpen,
  showReason,
}: {
  fig: DocFigure;
  colors: LektPalette;
  onOpen: (f: DocFigure) => void;
  showReason?: boolean;
}) {
  const [ratio, setRatio] = useState(1.6);
  const [failed, setFailed] = useState(false);
  return (
    <Pressable
      onPress={() => onOpen(fig)}
      style={[styles.figure, { borderColor: colors.borderSubtle, backgroundColor: colors.bgSurface }]}
      accessibilityLabel={`Figure: ${fig.caption ?? fig.label ?? ""}. Tap to zoom`}
    >
      {/* archival frame: figures are drawn for white paper, so keep them on paper in dark mode */}
      <View style={[styles.figureFrame, { backgroundColor: colors.figureFrame }]}>
        {failed ? (
          <Text style={[styles.figureCaption, { color: "#57534E", padding: 16, textAlign: "center" }]}>
            Figure unavailable offline
          </Text>
        ) : (
          // expo-image: renders the SVG figures ar5iv serves (RN Image can't on Android) and disk-caches
          <Image
            source={{ uri: fig.url }}
            style={{ width: "100%", aspectRatio: ratio }}
            contentFit="contain"
            cachePolicy="disk"
            transition={150}
            recyclingKey={fig.url}
            onLoad={(e) => {
              const { width: w, height: h } = e.source;
              if (w > 0 && h > 0) setRatio(Math.max(0.6, Math.min(3, w / h)));
            }}
            onError={() => setFailed(true)}
            accessibilityIgnoresInvertColors
          />
        )}
      </View>
      {fig.caption || fig.label ? (
        <Text style={[styles.figureCaption, { color: colors.textSecondary }]} numberOfLines={4}>
          {fig.label ? (
            <Text style={{ fontFamily: FONTS.bodySemi, color: colors.textPrimary }}>{fig.label} </Text>
          ) : null}
          {formatInlineMath(fig.caption ?? "")}
        </Text>
      ) : null}
      {showReason && fig.reason ? (
        <Text style={[styles.figureReason, { color: colors.accentFocus }]}>Why it matters · {fig.reason}</Text>
      ) : null}
    </Pressable>
  );
}

/**
 * Remount per paper: navigating paper -> paper (deep link, related link) reuses the route's
 * component, which would otherwise carry over the old item, scroll offset and restore flag
 * (and save the old offset under the new paper's id).
 */
export default function PaperReaderRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const paperId = typeof id === "string" ? id : "";
  return <PaperReaderScreen key={paperId} paperId={paperId} />;
}

function PaperReaderScreen({ paperId }: { paperId: string }) {
  const router = useRouter();
  const { colors, mode, toggleTheme } = useLektTheme();
  const audio = useAudioPlayer();
  const library = useLibrary();

  const [item, setItem] = useState<FeedItem | null>(() => peekPaper(paperId));
  const [loading, setLoading] = useState(true);
  const [prefs, setPrefs] = useState<ReaderPrefs>(DEFAULT_PREFS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [authorsOpen, setAuthorsOpen] = useState(false);
  const [zoomFig, setZoomFig] = useState<DocFigure | null>(null);
  const [term, setTerm] = useState<GlossaryTerm | null>(null);
  const [recallOpen, setRecallOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);

  const scrollRef = useRef<ScrollView>(null);
  const restoredRef = useRef(false);
  const savedOffset = useRef(0);
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    void kvGet<ReaderPrefs>("reader.prefs", DEFAULT_PREFS).then((p) => setPrefs({ ...DEFAULT_PREFS, ...p }));
    void kvGet<number>(`pos:${paperId}`, 0).then((y) => {
      savedOffset.current = y;
    });
  }, [paperId]);

  const updatePrefs = (patch: Partial<ReaderPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      void kvSet("reader.prefs", next);
      return next;
    });
  };

  useEffect(() => {
    let active = true;
    void (async () => {
      if (!peekPaper(paperId)) {
        const local =
          (await getBookmarkedCards()).find((c) => c.paper.id === paperId) ??
          library.savedPapers[paperId] ??
          getInitialMockFeed().find((m) => m.paper.id === paperId) ??
          null;
        if (active && local) setItem((cur) => cur ?? local);
      }
      const remote = await fetchMobilePaperById(paperId);
      if (!active) return;
      if (remote) {
        setItem(remote);
        library.seedFromFeed([remote]);
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paperId]);

  const doc = useMemo(() => parsePaperDoc(item?.card.full_document), [item]);

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      const scrollable = contentSize.height - layoutMeasurement.height;
      if (scrollable > 0) progress.setValue(Math.min(1, Math.max(0, contentOffset.y / scrollable)));
      if (restoredRef.current) savePosition(`pos:${paperId}`, Math.round(contentOffset.y));
    },
    [paperId, progress]
  );

  const onContentSize = useCallback(
    (_w: number, h: number) => {
      // restore once the structured document (not just the header) has laid out
      if (restoredRef.current || !doc) return;
      if (savedOffset.current > 0 && h > savedOffset.current) {
        scrollRef.current?.scrollTo({ y: savedOffset.current, animated: false });
      }
      restoredRef.current = true;
    },
    [doc]
  );

  if (!item) {
    return (
      <SafeAreaView style={[styles.center, { backgroundColor: colors.bgCanvas }]}>
        {loading ? (
          <>
            <ActivityIndicator color={colors.accentSignal} />
            <Text style={[styles.centerText, { color: colors.textSecondary }]}>Opening paper…</Text>
          </>
        ) : (
          <>
            <Text style={[styles.centerTitle, { color: colors.textPrimary }]}>Paper not available</Text>
            <Text style={[styles.centerText, { color: colors.textSecondary }]}>
              It may have been removed, or you're offline and it isn't in your queue.
            </Text>
            <Pressable onPress={() => router.back()} style={[styles.primaryBtn, { backgroundColor: colors.textPrimary }]}>
              <Text style={[styles.primaryBtnText, { color: colors.bgCanvas }]}>Back</Text>
            </Pressable>
          </>
        )}
      </SafeAreaView>
    );
  }

  const { paper, card } = item;
  const typo = SCALES[prefs.scale];
  const bodyFont = prefs.face === "serif" ? FONTS.display : FONTS.body;
  const body = [
    styles.body,
    { color: colors.textSecondary, fontSize: typo.size, lineHeight: typo.line, fontFamily: bodyFont },
  ];
  const liked = Boolean(library.likedIds[paper.id]);
  const bookmarked = Boolean(library.bookmarkedIds[paper.id]);
  const saved = library.isPaperSaved(paper.id);
  const isThisAudio = audio.activePaperId === paper.id;
  const playing = isThisAudio && audio.isPlaying;
  const glossary = doc?.glossary ?? [];
  const used = new Set<string>(); // first-use tracking, rebuilt each render top-to-bottom
  const authorNames = paper.authors.map((a) => a.name);
  const shownAuthors = authorsOpen ? authorNames : authorNames.slice(0, 3);
  const arxivUrl = paper.arxiv_id ? `https://arxiv.org/abs/${paper.arxiv_id}` : null;
  const shownKeyFigure =
    card.key_figure_url && !doc?.sections.some((s) => s.compactFigures.some((f) => f.url === card.key_figure_url));

  const progressWidth = progress.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] });

  return (
    <SafeAreaView style={[styles.container, { backgroundColor: colors.bgCanvas }]} edges={["top"]}>
      {/* Top bar */}
      <View style={[styles.topBar, { borderBottomColor: colors.borderSubtle }]}>
        <Pressable onPress={() => router.back()} style={styles.iconBtn} accessibilityLabel="Back" hitSlop={6}>
          <ArrowLeft size={20} color={colors.textPrimary} />
        </Pressable>
        {doc ? (
          <View style={[styles.viewToggle, { backgroundColor: colors.bgElevated }]}>
            {(["compact", "original"] as const).map((v) => {
              const active = prefs.view === v;
              return (
                <Pressable
                  key={v}
                  onPress={() => updatePrefs({ view: v })}
                  style={[styles.viewBtn, active && { backgroundColor: colors.bgSurface }]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                >
                  <Text style={[styles.viewText, { color: active ? colors.textPrimary : colors.textMuted }]}>
                    {v === "compact" ? "Compact" : "Original"}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <View style={{ flex: 1 }} />
        )}
        <View style={styles.topRight}>
          <Pressable onPress={() => setSettingsOpen(true)} style={styles.iconBtn} accessibilityLabel="Reading settings" hitSlop={6}>
            <Type size={19} color={colors.textPrimary} />
          </Pressable>
          <Pressable
            onPress={() =>
              void Share.share({
                message: `${paper.title}\n${arxivUrl ?? paper.oa_pdf_url ?? ""}`,
                title: paper.title,
              })
            }
            style={styles.iconBtn}
            accessibilityLabel="Share paper"
            hitSlop={6}
          >
            <Share2 size={18} color={colors.textPrimary} />
          </Pressable>
        </View>
      </View>
      <View style={[styles.progressTrack, { backgroundColor: colors.borderSubtle }]}>
        <Animated.View style={[styles.progressFill, { backgroundColor: colors.accentSignal, width: progressWidth }]} />
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.content}
        onScroll={onScroll}
        scrollEventThrottle={32}
        onContentSizeChange={onContentSize}
      >
        <Text style={[styles.meta, { color: colors.textMuted }]}>
          <Text style={{ color: colors.textSecondary, fontFamily: FONTS.bodySemi }}>
            {categoryLabel(paper.categories[0])}
          </Text>
          {"  ·  "}
          {formatAge(paper.published_at)}
          {paper.read_time_minutes ? `  ·  ${paper.read_time_minutes} min read` : ""}
          {paper.citation_count > 0 ? `  ·  ${paper.citation_count} citations` : ""}
          {card.verification_status === "summary" ? "  ·  Abstract only" : ""}
        </Text>

        <Text style={[styles.title, { color: colors.textPrimary }]}>{paper.title}</Text>

        <Text style={[styles.authors, { color: colors.textSecondary }]}>
          {shownAuthors.join(", ")}
          {authorNames.length > 3 ? (
            <Text
              onPress={() => setAuthorsOpen((v) => !v)}
              style={{ color: colors.accentFocus, fontFamily: FONTS.bodySemi }}
            >
              {authorsOpen ? "  Show less" : `  +${authorNames.length - 3} more`}
            </Text>
          ) : null}
        </Text>

        {paper.upvotes > 0 ? (
          <View style={[styles.trendRow]}>
            <TrendingUp size={13} color={colors.accentSignal} />
            <Text style={[styles.trendText, { color: colors.accentSignal }]}>
              {paper.sources.includes("hackernews")
                ? `${paper.upvotes} points on Hacker News`
                : paper.sources.includes("huggingface")
                  ? `${paper.upvotes} upvotes on Hugging Face Daily Papers`
                  : `${paper.upvotes} community upvotes`}
            </Text>
          </View>
        ) : null}

        {/* Actions */}
        <View style={styles.actions}>
          <Pressable
            onPress={() => void audio.togglePlay(paper.id, card.audio_url, card.audio_duration_sec, paper.title)}
            style={[styles.listenBtn, { backgroundColor: colors.textPrimary }]}
          >
            {isThisAudio && audio.isLoading ? (
              <ActivityIndicator size="small" color={colors.bgCanvas} />
            ) : playing ? (
              <Pause size={14} color={colors.bgCanvas} fill={colors.bgCanvas} />
            ) : (
              <Play size={14} color={colors.bgCanvas} fill={colors.bgCanvas} />
            )}
            <Text style={[styles.listenText, { color: colors.bgCanvas }]}>
              {isThisAudio
                ? `${fmt(audio.positionMs)} / ${fmt(audio.durationMs || card.audio_duration_sec * 1000)}`
                : `Listen · ${Math.round(card.audio_duration_sec)}s`}
            </Text>
            {!isThisAudio ? <Headphones size={14} color={colors.bgCanvas} /> : null}
          </Pressable>
          <View style={{ flex: 1 }} />
          <Pressable onPress={() => library.toggleLike(item)} hitSlop={8} style={styles.iconBtn} accessibilityLabel="Like">
            <Heart size={19} color={liked ? colors.semanticWarn : colors.textMuted} fill={liked ? colors.semanticWarn : "transparent"} />
          </Pressable>
          <Pressable
            onPress={() => library.toggleBookmark(item)}
            hitSlop={8}
            style={styles.iconBtn}
            accessibilityLabel={bookmarked ? "Remove from queue" : "Add to queue"}
          >
            <Bookmark size={19} color={bookmarked ? colors.accentSignal : colors.textMuted} fill={bookmarked ? colors.accentSignal : "transparent"} />
          </Pressable>
          <Pressable onPress={() => setSaveOpen(true)} hitSlop={8} style={styles.iconBtn} accessibilityLabel="Save to collection">
            {saved ? <CheckCircle2 size={19} color={colors.semanticPass} /> : <FolderPlus size={19} color={colors.textMuted} />}
          </Pressable>
        </View>

        <View style={styles.links}>
          {arxivUrl ? (
            <Pressable onPress={() => void Linking.openURL(arxivUrl)} style={[styles.linkChip, { borderColor: colors.borderStrong }]}>
              <ExternalLink size={13} color={colors.textSecondary} />
              <Text style={[styles.linkText, { color: colors.textSecondary }]}>arXiv</Text>
            </Pressable>
          ) : null}
          {paper.oa_pdf_url ? (
            <Pressable onPress={() => void Linking.openURL(paper.oa_pdf_url!)} style={[styles.linkChip, { borderColor: colors.borderStrong }]}>
              <FileText size={13} color={colors.textSecondary} />
              <Text style={[styles.linkText, { color: colors.textSecondary }]}>PDF</Text>
            </Pressable>
          ) : null}
          {paper.code_url ? (
            <Pressable onPress={() => void Linking.openURL(paper.code_url!)} style={[styles.linkChip, { borderColor: colors.borderStrong }]}>
              <Code2 size={13} color={colors.textSecondary} />
              <Text style={[styles.linkText, { color: colors.textSecondary }]}>Code</Text>
            </Pressable>
          ) : null}
        </View>

        {/* TL;DR */}
        <View style={[styles.tldr, { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }]}>
          <Text style={[styles.kicker, { color: colors.accentSignal }]}>THE SHORT VERSION</Text>
          <RichText
            text={card.hook.text}
            style={[styles.tldrText, { color: colors.textPrimary, fontFamily: bodyFont }]}
            glossary={glossary}
            used={used}
            colors={colors}
            onTerm={setTerm}
          />
        </View>

        {shownKeyFigure ? (
          <FigureCard
            fig={{ id: "key", label: null, url: card.key_figure_url!, caption: card.key_figure_caption ?? null, reason: null }}
            colors={colors}
            onOpen={setZoomFig}
          />
        ) : null}

        {/* Document */}
        {doc ? (
          doc.sections
            .filter(
              (sec) =>
                sec.compactLead ||
                sec.compactBullets.length > 0 ||
                sec.compactFigures.length > 0 ||
                sec.blocks.length > 0
            )
            .map((sec) => (
            <View key={sec.id} style={styles.section}>
              <Text style={[styles.sectionNo, { color: colors.textMuted }]}>
                {sec.number ? `§ ${sec.number}` : "§"}
              </Text>
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>{sec.heading}</Text>
              {prefs.view === "compact" && (sec.compactLead || sec.compactBullets.length) ? (
                <>
                  {sec.compactLead ? (
                    <RichText
                      text={sec.compactLead}
                      style={[styles.lead, { color: colors.textPrimary, fontFamily: bodyFont }]}
                      glossary={glossary}
                      used={used}
                      colors={colors}
                      onTerm={setTerm}
                    />
                  ) : null}
                  {sec.compactBullets.map((b, i) => (
                    <View key={i} style={styles.point}>
                      <View style={[styles.pointRule, { backgroundColor: colors.borderStrong }]} />
                      <View style={{ flex: 1 }}>
                        {b.lead ? (
                          <Text style={[styles.pointLead, { color: colors.textPrimary }]}>{formatInlineMath(b.lead)}</Text>
                        ) : null}
                        <RichText text={b.text} style={body} glossary={glossary} used={used} colors={colors} onTerm={setTerm} />
                      </View>
                    </View>
                  ))}
                  {sec.compactFigures.map((f) => (
                    <FigureCard key={f.id} fig={f} colors={colors} onOpen={setZoomFig} showReason />
                  ))}
                </>
              ) : (
                sec.blocks.map((b, i) =>
                  b.type === "paragraph" ? (
                    <RichText key={i} text={b.text} style={[body, styles.para]} glossary={glossary} used={used} colors={colors} onTerm={setTerm} />
                  ) : b.type === "equation" ? (
                    <ScrollView
                      key={i}
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      style={[styles.equation, { backgroundColor: colors.bgSurface, borderLeftColor: colors.accentSignal }]}
                      contentContainerStyle={styles.equationInner}
                    >
                      <Text style={[styles.equationText, { color: colors.textPrimary }]}>{formatDisplayMath(b.latex)}</Text>
                    </ScrollView>
                  ) : (
                    <FigureCard key={i} fig={b.figure} colors={colors} onOpen={setZoomFig} />
                  )
                )
              )}
            </View>
          ))
        ) : (
          (
            [
              ["Problem", card.problem],
              ["Method", card.method],
              ["Results", card.results],
              ["Caveats", card.limitations],
            ] as const
          )
            .filter(([, layer]) => layer.bullets.length > 0)
            .map(([label, layer]) => (
            <View key={label} style={styles.section}>
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>{label}</Text>
              {layer.bullets.map((b, i) => (
                <View key={i} style={styles.point}>
                  <View style={[styles.pointRule, { backgroundColor: colors.borderStrong }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.pointLead, { color: colors.textPrimary }]}>{formatInlineMath(b.lead)}</Text>
                    <Text style={body}>{formatInlineMath(b.text)}</Text>
                  </View>
                </View>
              ))}
            </View>
          ))
        )}

        {loading && !doc ? (
          <View style={styles.loadingDoc}>
            <ActivityIndicator size="small" color={colors.textMuted} />
            <Text style={[styles.loadingDocText, { color: colors.textMuted }]}>Loading the full paper…</Text>
          </View>
        ) : null}

        {doc?.recall ? (
          <View style={[styles.recall, { backgroundColor: colors.bgElevated }]}>
            <Text style={[styles.kicker, { color: colors.accentFocus }]}>CHECK YOURSELF</Text>
            <Text style={[styles.recallQ, { color: colors.textPrimary }]}>{formatInlineMath(doc.recall.prompt)}</Text>
            {doc.recall.answer ? (
              recallOpen ? (
                <Text style={[body, { marginTop: 8 }]}>{formatInlineMath(doc.recall.answer)}</Text>
              ) : (
                <Pressable onPress={() => setRecallOpen(true)} style={[styles.revealBtn, { borderColor: colors.borderStrong }]}>
                  <Text style={[styles.linkText, { color: colors.textPrimary }]}>Reveal answer</Text>
                </Pressable>
              )
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      {/* Glossary definition sheet */}
      <Modal visible={term !== null} transparent animationType="fade" onRequestClose={() => setTerm(null)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setTerm(null)}>
          <Pressable style={[styles.sheet, { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }]}>
            <Text style={[styles.kicker, { color: colors.accentFocus }]}>DEFINITION</Text>
            <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>{term?.term}</Text>
            <Text style={[styles.sheetBody, { color: colors.textSecondary }]}>{formatInlineMath(term?.definition ?? "")}</Text>
            {term?.inPaper ? (
              <>
                <Text style={[styles.kicker, { color: colors.textMuted, marginTop: 14 }]}>IN THIS PAPER</Text>
                <Text style={[styles.sheetBody, { color: colors.textSecondary }]}>{formatInlineMath(term.inPaper)}</Text>
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Reading settings */}
      <Modal visible={settingsOpen} transparent animationType="fade" onRequestClose={() => setSettingsOpen(false)}>
        <Pressable style={styles.sheetBackdrop} onPress={() => setSettingsOpen(false)}>
          <Pressable style={[styles.sheet, { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }]}>
            <Text style={[styles.kicker, { color: colors.textMuted }]}>TEXT SIZE</Text>
            <View style={styles.optRow}>
              {(["S", "M", "L"] as const).map((s) => (
                <Pressable
                  key={s}
                  onPress={() => updatePrefs({ scale: s })}
                  style={[styles.opt, { borderColor: prefs.scale === s ? colors.textPrimary : colors.borderStrong }]}
                >
                  <Text style={{ fontFamily: FONTS.display, fontSize: s === "S" ? 14 : s === "M" ? 17 : 21, color: colors.textPrimary }}>Aa</Text>
                </Pressable>
              ))}
            </View>
            <Text style={[styles.kicker, { color: colors.textMuted, marginTop: 16 }]}>TYPEFACE</Text>
            <View style={styles.optRow}>
              {(["serif", "sans"] as const).map((f) => (
                <Pressable
                  key={f}
                  onPress={() => updatePrefs({ face: f })}
                  style={[styles.opt, { borderColor: prefs.face === f ? colors.textPrimary : colors.borderStrong }]}
                >
                  <Text style={{ fontFamily: f === "serif" ? FONTS.display : FONTS.body, fontSize: 15, color: colors.textPrimary }}>
                    {f === "serif" ? "Serif" : "Sans"}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={[styles.kicker, { color: colors.textMuted, marginTop: 16 }]}>THEME</Text>
            <View style={styles.optRow}>
              <Pressable onPress={toggleTheme} style={[styles.opt, { borderColor: colors.borderStrong }]}>
                <Text style={{ fontFamily: FONTS.bodySemi, fontSize: 14, color: colors.textPrimary }}>
                  {mode === "dark" ? "Switch to light" : "Switch to dark"}
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Figure zoom */}
      <Modal visible={zoomFig !== null} transparent animationType="fade" onRequestClose={() => setZoomFig(null)}>
        <View style={styles.zoomBackdrop}>
          <Pressable onPress={() => setZoomFig(null)} style={styles.zoomClose} accessibilityLabel="Close figure" hitSlop={10}>
            <X size={24} color="#FFFFFF" />
          </Pressable>
          <ScrollView
            maximumZoomScale={4}
            minimumZoomScale={1}
            centerContent
            contentContainerStyle={styles.zoomContent}
          >
            {zoomFig ? (
              <View style={{ backgroundColor: "#FAF8F4", borderRadius: 8, padding: 8 }}>
                <Image source={{ uri: zoomFig.url }} style={styles.zoomImg} contentFit="contain" cachePolicy="disk" />
              </View>
            ) : null}
          </ScrollView>
          {zoomFig?.caption ? (
            <Text style={styles.zoomCaption} numberOfLines={5}>
              {formatInlineMath(zoomFig.caption)}
            </Text>
          ) : null}
        </View>
      </Modal>

      <SaveSheet
        visible={saveOpen}
        paperTitle={paper.title}
        collections={library.collections}
        initialCollectionIds={library.paperCollections[paper.id] ?? []}
        onAddCollection={library.addCollection}
        onSave={(ids) => library.setPaperCollectionsForId(item, ids)}
        onClose={() => setSaveOpen(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 10 },
  centerTitle: { fontFamily: FONTS.displayBold, fontSize: 21 },
  centerText: { fontFamily: FONTS.body, fontSize: 14, textAlign: "center", lineHeight: 21 },
  primaryBtn: { marginTop: 8, paddingHorizontal: 18, paddingVertical: 10, borderRadius: 11 },
  primaryBtnText: { fontFamily: FONTS.bodySemi, fontSize: 14 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  topRight: { flexDirection: "row", alignItems: "center" },
  iconBtn: { width: 38, height: 38, alignItems: "center", justifyContent: "center", borderRadius: 11 },
  viewToggle: { flex: 1, flexDirection: "row", borderRadius: 10, padding: 3, marginHorizontal: 4 },
  viewBtn: { flex: 1, alignItems: "center", paddingVertical: 6, borderRadius: 7 },
  viewText: { fontFamily: FONTS.bodySemi, fontSize: 12.5 },
  progressTrack: { height: 2 },
  progressFill: { height: 2 },
  content: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 64 },
  meta: { fontFamily: FONTS.body, fontSize: 12.5 },
  title: { fontFamily: FONTS.display, fontSize: 28, lineHeight: 34, letterSpacing: -0.6, marginTop: 10 },
  authors: { fontFamily: FONTS.body, fontSize: 13.5, lineHeight: 20, marginTop: 10 },
  trendRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 10 },
  trendText: { fontFamily: FONTS.bodySemi, fontSize: 12.5 },
  actions: { flexDirection: "row", alignItems: "center", marginTop: 16 },
  listenBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 19,
  },
  listenText: { fontFamily: FONTS.bodySemi, fontSize: 13 },
  links: { flexDirection: "row", gap: 8, marginTop: 12, flexWrap: "wrap" },
  linkChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  linkText: { fontFamily: FONTS.bodySemi, fontSize: 12.5 },
  tldr: { borderWidth: 1, borderRadius: 16, padding: 16, marginTop: 20 },
  kicker: { fontFamily: FONTS.bodyBold, fontSize: 10.5, letterSpacing: 1.1 },
  tldrText: { fontSize: 17, lineHeight: 26, marginTop: 8 },
  figure: { borderWidth: 1, borderRadius: 14, overflow: "hidden", marginTop: 18 },
  figureFrame: { padding: 10 },
  figureCaption: { fontFamily: FONTS.body, fontSize: 12.5, lineHeight: 18.5, paddingHorizontal: 12, paddingVertical: 10 },
  figureReason: { fontFamily: FONTS.bodyMedium, fontSize: 12, lineHeight: 17, paddingHorizontal: 12, paddingBottom: 10 },
  section: { marginTop: 34 },
  sectionNo: { fontFamily: FONTS.mono, fontSize: 11.5 },
  sectionTitle: { fontFamily: FONTS.displayBold, fontSize: 22, lineHeight: 28, letterSpacing: -0.3, marginTop: 4 },
  lead: { fontSize: 17, lineHeight: 26, marginTop: 10 },
  point: { flexDirection: "row", gap: 12, marginTop: 14 },
  pointRule: { width: 2, borderRadius: 1 },
  pointLead: { fontFamily: FONTS.bodySemi, fontSize: 14, lineHeight: 20, marginBottom: 3 },
  body: {},
  para: { marginTop: 12 },
  equation: { borderLeftWidth: 2, borderRadius: 6, marginTop: 12 },
  equationInner: { paddingHorizontal: 14, paddingVertical: 12 },
  equationText: { fontFamily: FONTS.mono, fontSize: 14, lineHeight: 21 },
  loadingDoc: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, marginTop: 28 },
  loadingDocText: { fontFamily: FONTS.body, fontSize: 13 },
  recall: { borderRadius: 16, padding: 16, marginTop: 36 },
  recallQ: { fontFamily: FONTS.display, fontSize: 18, lineHeight: 25, marginTop: 8 },
  revealBtn: { alignSelf: "flex-start", borderWidth: 1, borderRadius: 9, paddingHorizontal: 12, paddingVertical: 7, marginTop: 12 },
  sheetBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.45)", justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, borderWidth: 1, padding: 22, paddingBottom: 36 },
  sheetTitle: { fontFamily: FONTS.displayBold, fontSize: 22, marginTop: 6 },
  sheetBody: { fontFamily: FONTS.body, fontSize: 14.5, lineHeight: 22, marginTop: 6 },
  optRow: { flexDirection: "row", gap: 10, marginTop: 10 },
  opt: { borderWidth: 1.5, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10, alignItems: "center", justifyContent: "center", minWidth: 64 },
  zoomBackdrop: { flex: 1, backgroundColor: "rgba(10,10,10,0.95)", justifyContent: "center" },
  zoomClose: { position: "absolute", top: 48, right: 20, zIndex: 2 },
  zoomContent: { flexGrow: 1, justifyContent: "center", padding: 12 },
  zoomImg: { width: "100%", aspectRatio: 1.2 },
  zoomCaption: { color: "#E7E5E4", fontFamily: FONTS.body, fontSize: 13, lineHeight: 19, padding: 20 },
});
