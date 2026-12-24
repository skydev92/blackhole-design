import { type AcpAgent, EDITOR_SERVER } from "./acp";
import { INSTRUCTIONS } from "./runner";

const DESIGNER = "blackhole-design";

const PRIVATE_FREE_MODELS = ["deepseek-v4.1-flash-free", "mimo-v2.6-flash-free", "hy4-flash-free", "muse-ember-1.1-free"].map(
  (model) => `opencode/${model}`,
);

const LOCKED = {
  update: "disable",
  share: "disabled",
  default_agent: DESIGNER,
  agents: {
    [DESIGNER]: {
      mode: "primary",
      description: "Designs in Blackhole Design",
      system: INSTRUCTIONS,
      permissions: [
        { action: "*", resource: "*", effect: "deny" },
        { action: `${EDITOR_SERVER}_*`, resource: "*", effect: "allow" },
      ],
    },
  },
};

export const OPENCODE: AcpAgent = {
  id: "opencode",
  args: ["acp"],
  env: () => ({
    OPENCODE_DISABLE_CLAUDE_CODE: "1",
    OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: "1",
    OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1",
    OPENCODE_CONFIG_PROJECT_DISABLE: "1",
    OPENCODE_CONFIG_CONTENT: JSON.stringify(LOCKED),
  }),
  startModel: (models, current) => (current.startsWith("opencode/") ? PRIVATE_FREE_MODELS.find((id) => models.includes(id)) : current),
  isLocked: (options) => options.some(({ id, currentValue }) => id === "mode" && currentValue === DESIGNER),
};
