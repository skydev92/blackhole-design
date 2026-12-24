import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const here = import.meta.dirname;

async function readSkill(id) {
  const path = join(here, "skills", id, "SKILL.md");
  const [, head, content] = (await readFile(path, "utf8")).split(/^---$/m);
  return { id, name: id, description: /^description: (.*)$/m.exec(head)[1], path, content: content.trim() };
}

export default {
  id: "blackhole-design",
  async setup({ mcp, skill }) {
    const servers = JSON.parse(await readFile(join(here, "opencode.mcp.json"), "utf8"));
    const found = await Promise.allSettled((await readdir(join(here, "skills"))).map(readSkill));
    const skills = found.filter(({ status }) => status === "fulfilled").map(({ value }) => value);
    await mcp.transform((editor) => {
      for (const [name, server] of Object.entries(servers)) editor.set(name, server);
    });
    await skill.transform((editor) => {
      for (const own of skills) editor.add(own);
    });
  },
};
