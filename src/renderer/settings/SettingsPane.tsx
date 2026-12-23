import { AGENT_IDS } from "@shared/agent";
import type { Preferences, Theme } from "@shared/shell";
import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { chat } from "../chat/state";
import { AgentList } from "../setup/AgentSetup";
import { ChatApps } from "../setup/ChatApps";
import { ActionButton } from "../ui/ActionButton";
import { IconButton } from "../ui/IconButton";

const THEMES: { id: Theme; label: string }[] = [
  { id: "system", label: "System" },
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2.5">
      <h2 className="font-medium text-secondary text-xs">{title}</h2>
      {children}
    </section>
  );
}

type Props = { preferences: Preferences; onChange: (change: Partial<Preferences>) => void; onClose: () => void };

export function SettingsPane({ preferences, onChange, onClose }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    for (const agent of AGENT_IDS) void chat.probe(agent);
  }, []);
  useEffect(() => {
    const close = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-11 shrink-0 items-center border-line border-b pr-2 pl-4">
        <h1 ref={heading} tabIndex={-1} className="flex-1 font-semibold outline-none">
          Settings
        </h1>
        <IconButton label="Close settings" icon={X} onClick={onClose} />
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto px-4 py-5">
        <Section title="Theme">
          <fieldset className="grid grid-cols-3 gap-1 rounded-lg bg-selected p-1">
            <legend className="sr-only">Theme</legend>
            {THEMES.map(({ id, label }) => (
              <label
                key={id}
                className="rounded-md py-1 text-center text-secondary has-checked:bg-surface has-checked:font-medium has-checked:text-primary has-focus-visible:outline-2 has-focus-visible:outline-accent"
              >
                <input
                  type="radio"
                  name="theme"
                  checked={preferences.theme === id}
                  onChange={() => onChange({ theme: id })}
                  className="sr-only"
                />
                {label}
              </label>
            ))}
          </fieldset>
        </Section>
        <Section title="Agents">
          <AgentList />
        </Section>
        <Section title="Chat apps">
          <ChatApps />
        </Section>
        <Section title="About">
          <p>Blackhole Design {window.shell.version}</p>
          <p className="text-pretty text-secondary">The editor is based on FigCraft by the ArtCraft team.</p>
          <ActionButton className="self-start" onClick={() => window.shell.showLicences()}>
            Show licences
          </ActionButton>
        </Section>
      </div>
    </div>
  );
}
