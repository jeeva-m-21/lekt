import React, { useMemo, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { ChevronRight, FileText, Folder, Plus, X } from "lucide-react-native";
import { AccountCard } from "../../src/components/AccountCard";
import { useLibrary } from "../../src/lib/libraryStore";
import { useLektTheme } from "../../src/lib/theme";

export default function LibraryScreen() {
  const router = useRouter();
  const { colors } = useLektTheme();
  const library = useLibrary();

  const [selectedCollectionId, setSelectedCollectionId] = useState<string>(
    library.collections[0]?.id ?? "kv-cache-attention"
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");

  const selectedCollection =
    library.collections.find((c) => c.id === selectedCollectionId) ??
    library.collections[0];

  const countsByCollection = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const col of library.collections) counts[col.id] = 0;
    for (const [, colIds] of Object.entries(library.paperCollections)) {
      for (const id of colIds) {
        counts[id] = (counts[id] ?? 0) + 1;
      }
    }
    return counts;
  }, [library.collections, library.paperCollections]);

  const savedInCollection = useMemo(() => {
    if (!selectedCollection) return [];
    return Object.entries(library.paperCollections)
      .filter(([, ids]) => ids.includes(selectedCollection.id))
      .map(([paperId]) => library.savedPapers[paperId])
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [library.paperCollections, library.savedPapers, selectedCollection]);

  const handleCreateCollection = () => {
    const created = library.addCollection(newCollectionName);
    if (created) {
      setSelectedCollectionId(created.id);
      setNewCollectionName("");
      setCreateOpen(false);
    }
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.bgCanvas }]}
      edges={["top"]}
    >
      {/* Editorial Header */}
      <View
        style={[styles.headerBar, { borderBottomColor: colors.borderSubtle }]}
      >
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
          Library
        </Text>
        <Pressable
          onPress={() => setCreateOpen(true)}
          style={[
            styles.newBtn,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
            },
          ]}
        >
          <Plus size={14} color={colors.accentSignal} />
          <Text style={[styles.newBtnText, { color: colors.textPrimary }]}>
            New
          </Text>
        </Pressable>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.contentContainer}
      >
        <AccountCard />
        <Text style={[styles.sectionHeading, { color: colors.textMuted }]}>
          Collections
        </Text>

        <View style={styles.collectionsList}>
          {library.collections.map((col) => {
            const isActive = col.id === selectedCollection?.id;
            const count = countsByCollection[col.id] ?? 0;
            return (
              <Pressable
                key={col.id}
                onPress={() => setSelectedCollectionId(col.id)}
                style={[
                  styles.collectionCard,
                  {
                    backgroundColor: isActive
                      ? colors.bgElevated
                      : colors.bgSurface,
                    borderColor: isActive
                      ? colors.accentSignal
                      : colors.borderSubtle,
                  },
                ]}
              >
                <View style={styles.collectionHeader}>
                  <View style={styles.collectionTitleLeft}>
                    <Folder
                      size={16}
                      color={
                        isActive ? colors.accentSignal : colors.textSecondary
                      }
                    />
                    <Text
                      style={[
                        styles.collectionName,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {col.name}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.collectionCount,
                      { color: colors.textMuted },
                    ]}
                  >
                    {count}
                  </Text>
                </View>
                {col.description ? (
                  <Text
                    style={[
                      styles.collectionDescription,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {col.description}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>

        <Text style={[styles.sectionHeading, { color: colors.textMuted }]}>
          {selectedCollection?.name ?? "Saved Papers"} · {savedInCollection.length}
        </Text>

        {savedInCollection.length === 0 ? (
          <View
            style={[
              styles.emptyBox,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
              },
            ]}
          >
            <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
              No papers in this collection yet
            </Text>
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
              Tap the folder icon on any paper in Feed or Queue to organize it
              here.
            </Text>
          </View>
        ) : (
          <View style={styles.papersList}>
            {savedInCollection.map((item) => (
              <Pressable
                key={item.paper.id}
                onPress={() => router.push(`/paper/${item.paper.id}`)}
                style={[
                  styles.paperRow,
                  {
                    backgroundColor: colors.bgSurface,
                    borderColor: colors.borderSubtle,
                  },
                ]}
              >
                <FileText size={16} color={colors.accentFocus} />
                <View style={styles.paperMeta}>
                  <Text
                    style={[styles.paperTitle, { color: colors.textPrimary }]}
                  >
                    {item.paper.title}
                  </Text>
                  <Text
                    style={[
                      styles.paperSubtitle,
                      { color: colors.textMuted },
                    ]}
                  >
                    {item.paper.venue ?? item.paper.categories.join(", ")}
                    {item.paper.read_time_minutes ? ` · ${item.paper.read_time_minutes}m read` : ""}
                  </Text>
                </View>
                <ChevronRight size={15} color={colors.textMuted} />
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>

      <Modal
        visible={createOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setCreateOpen(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setCreateOpen(false)}
        >
          <Pressable
            style={[
              styles.modalCard,
              {
                backgroundColor: colors.bgSurface,
                borderColor: colors.borderSubtle,
              },
            ]}
            onPress={(e) => e.stopPropagation()}
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                New Collection
              </Text>
              <Pressable onPress={() => setCreateOpen(false)} hitSlop={8}>
                <X size={18} color={colors.textMuted} />
              </Pressable>
            </View>
            <TextInput
              value={newCollectionName}
              onChangeText={setNewCollectionName}
              placeholder="e.g. Diffusion & Vision"
              placeholderTextColor={colors.textMuted}
              autoFocus
              onSubmitEditing={handleCreateCollection}
              style={[
                styles.modalInput,
                {
                  color: colors.textPrimary,
                  backgroundColor: colors.bgCanvas,
                  borderColor: colors.borderSubtle,
                },
              ]}
            />
            <Pressable
              onPress={handleCreateCollection}
              style={[
                styles.modalSubmit,
                { backgroundColor: colors.accentSignal },
              ]}
            >
              <Text
                style={[styles.modalSubmitText, { color: colors.bgCanvas }]}
              >
                Create Collection
              </Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  headerTitle: {
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 22,
    letterSpacing: -0.3,
  },
  newBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  newBtnText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12.5,
  },
  scroll: {
    flex: 1,
  },
  contentContainer: {
    padding: 16,
    paddingBottom: 32,
  },
  sectionHeading: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 11,
    letterSpacing: 0.9,
    textTransform: "uppercase",
    marginBottom: 10,
    marginTop: 4,
  },
  collectionsList: {
    gap: 9,
    marginBottom: 22,
  },
  collectionCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    gap: 4,
  },
  collectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  collectionTitleLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  collectionName: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 15,
  },
  collectionCount: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12.5,
  },
  collectionDescription: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12.5,
    marginLeft: 24,
  },
  papersList: {
    gap: 10,
  },
  paperRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
  },
  paperMeta: {
    flex: 1,
    gap: 4,
  },
  paperTitle: {
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 16,
    lineHeight: 22,
  },
  paperSubtitle: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
  },
  emptyBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 18,
    gap: 4,
  },
  emptyTitle: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 14,
  },
  emptyText: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 19,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 18,
    gap: 14,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  modalTitle: {
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 20,
  },
  modalInput: {
    height: 44,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 14.5,
  },
  modalSubmit: {
    height: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  modalSubmitText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 14,
  },
});
