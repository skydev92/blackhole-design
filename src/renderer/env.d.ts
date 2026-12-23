import type { AgentApi } from "@shared/agent";
import type { ChatApi } from "@shared/chat";
import type { EditorApi } from "@shared/editor";
import type { ChatAppsApi } from "@shared/outside";
import type { ShellApi } from "@shared/shell";

declare global {
  interface Window {
    shell: ShellApi;
    agents: AgentApi;
    chat: ChatApi;
    chatApps: ChatAppsApi;
    editor: EditorApi;
  }
}
