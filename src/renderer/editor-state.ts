import type { EditorState } from "@shared/editor";
import { create } from "zustand";

export const useEditor = create<EditorState>()(() => ({
  document: null,
  unsaved: [],
  closed: false,
  home: false,
  drawing: false,
  area: null,
}));

export async function followEditor() {
  window.editor.onState((state) => useEditor.setState(state));
  useEditor.setState(await window.editor.getState());
}
