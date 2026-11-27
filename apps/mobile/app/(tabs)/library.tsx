import React, { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Folder, FileText } from "lucide-react-native";
import { LEKT_COLORS } from "@lekt/shared";
import { getInitialMockFeed } from "../../src/lib/feedData";

const COLORS = LEKT_COLORS.dark;

interface CollectionSummary {
  id: string;
  name: string;
  description: string;
  categories: string[];
}

const COLLECTIONS: CollectionSummary[] = [
  {
    id: "kv-cache-attention",
    name: "KV-Cache & Attention",
    description: "Hardware-aware attention kernels & memory optimization",
    categories: ["cs.LG", "cs.AR"],
  },
  {
    id: "speculative-decoding",
    name: "Speculative Decoding",
    description: "Draft-verify inference acceleration",
    categories: ["cs.CL"],
  },
  {
    id: "test-time-compute",
    name: "Test-Time Compute",
    description: "Reasoning, RL & verification scaling",
    categories: ["cs.AI"],
  },
];

export default function LibraryScreen() {
  const [selectedCollectionId, setSelectedCollectionId] = useState<string>(
    COLLECTIONS[0].id
  );
  const allPapers = useMemo(() => getInitialMockFeed(), []);

  const selectedCollection =
    COLLECTIONS.find((c) => c.id === selectedCollectionId) ?? COLLECTIONS[0];

  const matchingPapers = useMemo(
    () =>
      allPapers.filter((item) =>
        item.paper.categories.some((cat) =>
          selectedCollection.categories.includes(cat)
        )
      ),
    [allPapers, selectedCollection]
  );

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.contentContainer}
    >
      <Text style={styles.sectionHeading}>Collections</Text>
      <View style={styles.collectionsList}>
        {COLLECTIONS.map((col) => {
          const isActive = col.id === selectedCollection.id;
          return (
            <Pressable
              key={col.id}
              onPress={() => setSelectedCollectionId(col.id)}
              style={[
                styles.collectionCard,
                isActive ? styles.collectionCardActive : null,
              ]}
            >
              <View style={styles.collectionHeader}>
                <Folder
                  size={16}
                  color={isActive ? COLORS.accentSignal : COLORS.textSecondary}
                />
                <Text style={styles.collectionName}>{col.name}</Text>
              </View>
              <Text style={styles.collectionDescription}>{col.description}</Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.sectionHeading}>
        Saved Papers · {selectedCollection.name}
      </Text>
      <View style={styles.papersList}>
        {matchingPapers.length === 0 ? (
          <Text style={styles.emptyText}>
            No papers saved to this collection yet.
          </Text>
        ) : (
          matchingPapers.map((item) => (
            <View key={item.paper.id} style={styles.paperRow}>
              <FileText size={16} color={COLORS.accentFocus} />
              <View style={styles.paperMeta}>
                <Text style={styles.paperTitle}>{item.paper.title}</Text>
                <Text style={styles.paperSubtitle}>
                  {item.paper.venue ?? item.paper.categories.join(", ")} ·{" "}
                  {item.paper.read_time_minutes}m read
                </Text>
              </View>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bgCanvas,
  },
  contentContainer: {
    padding: 16,
    paddingBottom: 32,
  },
  sectionHeading: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.9,
    textTransform: "uppercase",
    marginBottom: 10,
    marginTop: 6,
  },
  collectionsList: {
    gap: 10,
    marginBottom: 22,
  },
  collectionCard: {
    backgroundColor: COLORS.bgSurface,
    borderColor: COLORS.borderSubtle,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 4,
  },
  collectionCardActive: {
    borderColor: COLORS.accentSignal,
    backgroundColor: COLORS.bgElevated,
  },
  collectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  collectionName: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: "600",
  },
  collectionDescription: {
    color: COLORS.textSecondary,
    fontSize: 12,
    marginLeft: 24,
  },
  papersList: {
    gap: 10,
  },
  paperRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: COLORS.bgSurface,
    borderColor: COLORS.borderSubtle,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  paperMeta: {
    flex: 1,
    gap: 4,
  },
  paperTitle: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: "600",
    lineHeight: 20,
  },
  paperSubtitle: {
    color: COLORS.textMuted,
    fontSize: 12,
  },
  emptyText: {
    color: COLORS.textSecondary,
    fontSize: 13,
  },
});
