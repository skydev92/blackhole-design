export type EditorStatus = { kind: "loading" } | { kind: "ready" } | { kind: "stopped"; reason: string };

export type Bounds = { x: number; y: number; width: number; height: number };

export type Layout = { chatWidth: number; chatOpen: boolean };

export type Theme = "system" | "light" | "dark";

export type Preferences = { theme: Theme; welcomed: boolean };

export const CHAT_WIDTH = { min: 340, initial: 400, max: 560 } as const;

export type ShellApi = {
  platform: NodeJS.Platform;
  version: string;
  getPreferences(): Promise<Preferences>;
  setPreferences(change: Partial<Preferences>): void;
  onOpenSettings(listener: () => void): () => void;
  onFocus(listener: () => void): () => void;
  showLicences(): void;
  getLayout(): Promise<Layout>;
  setLayout(layout: Layout): void;
  setEditorBounds(bounds: Bounds): void;
  getEditorStatus(): Promise<EditorStatus>;
  onEditorStatus(listener: (status: EditorStatus) => void): () => void;
  onToggleChat(listener: () => void): () => void;
  restartEditor(): void;
};
