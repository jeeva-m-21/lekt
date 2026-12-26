import React, { useEffect, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Check, FolderPlus, Plus, X } from "lucide-react-native";
import type { CollectionItem } from "../lib/libraryStore";
import { useLektTheme } from "../lib/theme";

interface SaveSheetProps {
  visible: boolean;
  paperTitle: string;
  collections: CollectionItem[];
  initialCollectionIds: string[];
  onAddCollection: (name: string) => CollectionItem | null;
  onSave: (collectionIds: string[]) => void;
  onClose: () => void;
}

export function SaveSheet({
  visible,
  paperTitle,
  collections,
  initialCollectionIds,
  onAddCollection,
  onSave,
  onClose,
}: SaveSheetProps) {
  const { colors } = useLektTheme();
  const [selectedIds, setSelectedIds] = useState<string[]>(initialCollectionIds);
  const [newName, setNewName] = useState("");

  const wasVisibleRef = React.useRef(false);

  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (justOpened) {
      setSelectedIds(initialCollectionIds);
      setNewName("");
    }
  }, [visible, initialCollectionIds]);

  const toggle = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleCreate = () => {
    const created = onAddCollection(newName);
    if (created) {
      setSelectedIds((prev) =>
        prev.includes(created.id) ? prev : [...prev, created.id]
      );
      setNewName("");
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={[
            styles.sheet,
            {
              backgroundColor: colors.bgSurface,
              borderColor: colors.borderSubtle,
            },
          ]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={styles.handleWrap}>
            <View
              style={[styles.handle, { backgroundColor: colors.borderSubtle }]}
            />
          </View>

          <View style={styles.header}>
            <View style={styles.headerTitleRow}>
              <FolderPlus size={18} color={colors.accentSignal} />
              <Text style={[styles.title, { color: colors.textPrimary }]}>
                Save to Collection
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <X size={20} color={colors.textMuted} />
            </Pressable>
          </View>

          <Text
            style={[styles.paperTitle, { color: colors.textSecondary }]}
            numberOfLines={2}
          >
            {paperTitle}
          </Text>

          <ScrollView
            style={styles.list}
            contentContainerStyle={styles.listContent}
          >
            {collections.map((col) => {
              const checked = selectedIds.includes(col.id);
              return (
                <Pressable
                  key={col.id}
                  onPress={() => toggle(col.id)}
                  style={[
                    styles.colRow,
                    {
                      backgroundColor: checked
                        ? colors.bgElevated
                        : colors.bgCanvas,
                      borderColor: checked
                        ? colors.accentSignal
                        : colors.borderSubtle,
                    },
                  ]}
                >
                  <View style={styles.colInfo}>
                    <Text
                      style={[styles.colName, { color: colors.textPrimary }]}
                    >
                      {col.name}
                    </Text>
                    {col.description ? (
                      <Text
                        style={[
                          styles.colDesc,
                          { color: colors.textMuted },
                        ]}
                        numberOfLines={1}
                      >
                        {col.description}
                      </Text>
                    ) : null}
                  </View>
                  <View
                    style={[
                      styles.checkbox,
                      {
                        borderColor: checked
                          ? colors.accentSignal
                          : colors.borderSubtle,
                        backgroundColor: checked
                          ? colors.accentSignal
                          : "transparent",
                      },
                    ]}
                  >
                    {checked ? (
                      <Check size={13} color={colors.bgCanvas} strokeWidth={3} />
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.createRow}>
            <TextInput
              value={newName}
              onChangeText={setNewName}
              placeholder="New collection name..."
              placeholderTextColor={colors.textMuted}
              onSubmitEditing={handleCreate}
              style={[
                styles.input,
                {
                  color: colors.textPrimary,
                  backgroundColor: colors.bgCanvas,
                  borderColor: colors.borderSubtle,
                },
              ]}
            />
            <Pressable
              onPress={handleCreate}
              style={[
                styles.addBtn,
                {
                  backgroundColor: colors.bgElevated,
                  borderColor: colors.borderSubtle,
                },
              ]}
            >
              <Plus size={16} color={colors.textPrimary} />
            </Pressable>
          </View>

          <Pressable
            onPress={() => {
              onSave(selectedIds);
              onClose();
            }}
            style={[styles.saveBtn, { backgroundColor: colors.accentSignal }]}
          >
            <Text style={[styles.saveBtnText, { color: colors.bgCanvas }]}>
              Done ({selectedIds.length} selected)
            </Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.6)",
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    paddingHorizontal: 18,
    paddingBottom: 28,
    maxHeight: "80%",
  },
  handleWrap: {
    alignItems: "center",
    paddingVertical: 10,
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  headerTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: {
    fontFamily: "Newsreader_600SemiBold",
    fontSize: 20,
  },
  paperTitle: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 14,
  },
  list: {
    maxHeight: 260,
  },
  listContent: {
    gap: 8,
    paddingBottom: 8,
  },
  colRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  colInfo: {
    flex: 1,
    gap: 2,
  },
  colName: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 14,
  },
  colDesc: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  createRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 12,
    marginBottom: 14,
  },
  input: {
    flex: 1,
    height: 42,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 14,
  },
  addBtn: {
    width: 42,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  saveBtn: {
    height: 46,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  saveBtnText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 14.5,
  },
});
