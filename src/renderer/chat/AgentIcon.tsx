import type { AgentId } from "@shared/agent";
import clsx from "clsx";
import claude from "./icons/claude.png";
import codex from "./icons/codex.png";
import cursor from "./icons/cursor.png";
import opencode from "./icons/opencode.svg";

const ICONS: Record<AgentId, string> = { codex, claude, cursor, opencode };

export function AgentIcon({ agent, small, working }: { agent: AgentId; small?: boolean; working?: boolean }) {
  return (
    <img
      src={ICONS[agent]}
      alt=""
      draggable={false}
      className={clsx(
        "shrink-0 rounded-[22%] outline outline-line -outline-offset-1",
        small ? "size-5" : "size-7",
        working && "animate-pulse",
      )}
    />
  );
}
