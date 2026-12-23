import type { Layout, Preferences } from "@shared/shell";
import { useCallback, useEffect, useState } from "react";
import { ChatPane } from "./chat/ChatPane";
import { chat } from "./chat/state";
import { useOutside } from "./outside-state";
import { SettingsPane } from "./settings/SettingsPane";
import { Welcome } from "./setup/Welcome";
import { EditorSlot } from "./shell/EditorSlot";
import { Splitter } from "./shell/Splitter";
import { TitleBar } from "./shell/TitleBar";

export function App({ initialLayout, initialPreferences }: { initialLayout: Layout; initialPreferences: Preferences }) {
  const [layout, setLayout] = useState(initialLayout);
  const [preferences, setPreferences] = useState(initialPreferences);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const change = (update: Partial<Preferences>) => {
    setPreferences((current) => ({ ...current, ...update }));
    window.shell.setPreferences(update);
  };

  useEffect(() => window.shell.setLayout(layout), [layout]);

  const toggleChat = useCallback(() => setLayout((current) => ({ ...current, chatOpen: !current.chatOpen })), []);
  useEffect(() => window.shell.onToggleChat(toggleChat), [toggleChat]);
  const waiting = useOutside(({ questions }) => questions.length);
  useEffect(() => {
    if (waiting) setLayout((current) => ({ ...current, chatOpen: true }));
  }, [waiting]);
  useEffect(
    () =>
      window.chat.onAsk(() => {
        setLayout((current) => ({ ...current, chatOpen: true }));
        setSettingsOpen(false);
        chat.ask();
      }),
    [],
  );
  useEffect(
    () =>
      window.chat.onFocus(() => {
        setLayout((current) => ({ ...current, chatOpen: true }));
        setSettingsOpen(false);
        chat.focus();
      }),
    [],
  );
  useEffect(
    () =>
      window.shell.onOpenSettings(() => {
        setLayout((current) => ({ ...current, chatOpen: true }));
        setSettingsOpen(true);
      }),
    [],
  );

  const page = settingsOpen ? (
    <SettingsPane preferences={preferences} onChange={change} onClose={() => setSettingsOpen(false)} />
  ) : (
    !preferences.welcomed && (
      <Welcome
        onDone={() => {
          chat.pickReadyAgent();
          change({ welcomed: true });
        }}
      />
    )
  );

  return (
    <div className="flex h-full flex-col">
      <TitleBar chatOpen={layout.chatOpen} onToggleChat={toggleChat} />
      <div className="flex min-h-0 flex-1">
        <EditorSlot />
        {layout.chatOpen && (
          <>
            <Splitter width={layout.chatWidth} onChange={(chatWidth) => setLayout((current) => ({ ...current, chatWidth }))} />
            <ChatPane width={layout.chatWidth} page={page} onOpenSettings={() => setSettingsOpen(true)} />
          </>
        )}
      </div>
    </div>
  );
}
