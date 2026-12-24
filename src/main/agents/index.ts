import type { AgentId, AgentTurn, SetupStep } from "@shared/agent";
import { ipcMain } from "electron";
import type { ToolEndpoint } from "../tools/server";
import { AcpRunner } from "./acp";
import { ClaudeRunner } from "./claude";
import { CodexRunner } from "./codex";
import { connectAgent } from "./connect";
import { CURSOR } from "./cursor";
import { forgetSearchPath } from "./launch";
import { OPENCODE } from "./opencode";
import type { AgentRunner, Emit, RunnerTurn } from "./runner";

export class Agents {
  private readonly runners: Record<AgentId, AgentRunner>;
  private active: { turnId: string; controller: AbortController } | undefined;

  constructor(tools: Promise<ToolEndpoint>) {
    this.runners = {
      codex: new CodexRunner(tools),
      claude: new ClaudeRunner(tools),
      cursor: new AcpRunner(CURSOR, tools),
      opencode: new AcpRunner(OPENCODE, tools),
    };
    ipcMain.handle("agent:probe", (_event, agent: AgentId) => {
      forgetSearchPath();
      return this.runners[agent].probe();
    });
    ipcMain.handle("agent:prepare", (_event, agent: AgentId) => this.runners[agent].prepare?.());
    ipcMain.handle("agent:connect", (_event, agent: AgentId, step: SetupStep) => connectAgent(agent, step));
  }

  async run(turn: AgentTurn & Pick<RunnerTurn, "bindTools">, emit: Emit) {
    const controller = new AbortController();
    this.active = { turnId: turn.turnId, controller };
    let ended = false;
    const emitUntilEnd: Emit = (event) => {
      if (ended) return;
      ended = event.type === "end";
      emit(event);
    };
    try {
      const input = await turn.input;
      if (controller.signal.aborted) return emitUntilEnd({ type: "end", outcome: "stopped" });
      await this.runners[turn.agent].run({ ...turn, input }, emitUntilEnd, controller.signal);
    } catch (error) {
      emitUntilEnd({ type: "end", outcome: "failed", reason: "other", message: (error as Error).message });
    } finally {
      this.active = undefined;
    }
  }

  stop(turnId: string) {
    if (this.active?.turnId === turnId) this.active.controller.abort();
  }

  dispose() {
    for (const runner of Object.values(this.runners)) runner.dispose();
  }
}
