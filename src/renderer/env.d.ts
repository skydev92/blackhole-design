import type { AgentApi, ChatAppsApi } from "@shared/agent";
import type { ChatApi } from "@shared/chat";
import type { EditorApi } from "@shared/editor";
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
