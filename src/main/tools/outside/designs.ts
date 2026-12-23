import { extname } from "node:path";
import { documentInFront, type OpenDocument } from "@shared/editor";
import type { EditorBridge, StepGuard } from "../../editor/bridge";
import { allowFile, forEditor } from "../../files/disk";
import { isSamePlace, type StepResult } from "../edit-turn";
import { text } from "../editor-tools";
import type { Tool } from "../server";
import { readShown } from "./commands";
import { EXPORT_HELP, EXPORTS, readExport } from "./exports";
import type { Agree } from "./files";
import type { OutsideCall } from "./session";

const DESIGN = { type: "string", description: "The id of a design from app_status. Without it, the design in front." };
const NO_DESIGN = "There is no such design here. app_status lists the designs that you may use.";

const endingOf = (path: string) => extname(path).slice(1).toLowerCase();

const pick = (given: Record<string, unknown>, names: string[]) =>
  Object.fromEntries(names.filter((name) => given[name] !== undefined).map((name) => [name, given[name]]));

type Action = { command: string; takes?: string[]; branch?: true; does?: StepResult };

const HISTORY: Record<string, Action> = {
  versions: { command: "version.list" },
  save_version: { command: "file.saveVersion", takes: ["name", "description"] },
  restore_version: { command: "version.restore", takes: ["id"], does: "edits" },
  rename_version: { command: "version.rename", takes: ["id", "name", "description"] },
  delete_version: { command: "version.delete", takes: ["id"] },
  copy_version: { command: "version.duplicate", takes: ["id"], does: "opens" },
  compare_versions: { command: "version.compare", takes: ["from", "to"] },
  preview_version: { command: "version.preview", takes: ["id"] },
  end_preview: { command: "version.exitPreview", does: "nothing" },
  branches: { command: "branch.list", branch: true },
  create_branch: { command: "branch.create", takes: ["name"], branch: true, does: "opens" },
  open_branch: { command: "branch.open", takes: ["id"], branch: true, does: "opens" },
  review_branch: { command: "branch.review", takes: ["id"], branch: true },
  update_branch: { command: "branch.updateFromMain", takes: ["id", "resolutions"], branch: true, does: "nothing" },
  merge_branch: { command: "branch.merge", takes: ["id", "resolutions"], branch: true, does: "edits" },
  archive_branch: { command: "branch.archive", takes: ["id"], branch: true },
};

export function designTools(bridge: EditorBridge, current?: OutsideCall): Tool[] {
  const call = () => {
    if (!current) throw new Error("No chat is connected.");
    return current;
  };
  const run = <T>(command: string, params: object, about?: string | null, does?: StepResult, agreed: StepGuard = {}) => {
    const { turn, files, signal } = call();
    const guard = { ...(about !== undefined && { about }), ...agreed };
    const isBound = does !== undefined && does !== "nothing" && does !== "opens";
    return turn.step(
      (seen) => bridge.step<T>(command, params, turn.turnId, files.id, { ...guard, ...(isBound && { expected: seen?.position ?? null }) }),
      signal,
      does,
    );
  };
  const find = async (given: unknown) => {
    const { grant } = call();
    const wanted = given ?? documentInFront(bridge.state)?.key;
    const documents = await bridge.documents();
    const design = documents.find(({ key }) => key === wanted);
    if (!design && given === undefined) throw new Error("No design is in front. Use design_open, or give the id of a design.");
    if (!design || (given !== undefined && !grant.covers(design))) throw new Error(NO_DESIGN);
    return { design, documents };
  };
  const permitted = async (given: unknown, withMain: boolean, branch: unknown) => {
    const found = await find(given);
    const { key: wantedKey } = found.design;
    let allowed = "";
    for (let { documents } = found; ; documents = await bridge.documents()) {
      const design = documents.find(({ key }) => key === wantedKey);
      if (!design) throw new Error(NO_DESIGN);
      const main = withMain ? documents.find(({ key }) => key === design.main) : undefined;
      const file = design.main ?? design.key;
      const tab = branch === undefined ? undefined : documents.find((other) => other.main === file && other.branch === branch);
      const wanted = [design, main, tab].filter((one) => one !== undefined);
      const keys = wanted.map(({ key }) => key).join(" ");
      const stamp = documents.find(({ key }) => key === file)?.stamp;
      if (!stamp) throw new Error(NO_DESIGN);
      if (keys === allowed) return { design, main, tab, reviewed: { document: file, stamp } };
      await call().permit(wanted);
      allowed = keys;
    }
  };
  const front = async (given: unknown, withMain = false, branch?: unknown) => {
    const { turn, signal } = call();
    const found = await permitted(given, withMain, branch);
    const { key } = found.design;
    if (documentInFront(bridge.state)?.key !== key) await turn.step(() => bridge.bringToFront(key, turn.turnId), signal);
    return found;
  };
  const placeNow = () => documentInFront(bridge.state)?.position ?? null;
  const settled = async ({ key, main }: OpenDocument, covers: "design" | "family" | "place", prepare: (agree: Agree) => Promise<void>) => {
    const file = main ?? key;
    const familyNow = async () => (await bridge.documents()).filter((one) => one.key === file || one.main === file);
    for (;;) {
      const family = await familyNow();
      const stamp = family.find((one) => one.key === file)?.stamp;
      if (!stamp) throw new Error(NO_DESIGN);
      await call().permit(family.filter((one) => covers === "family" || one.key === key));
      const place = covers === "place" ? { expected: placeNow() } : {};
      const about = `${key} ${stamp} ${JSON.stringify(place)}`;
      await prepare((subject, question) => call().agree(`${subject} ${about}`, question));
      const isPlace = covers !== "place" || JSON.stringify({ expected: placeNow() }) === JSON.stringify(place);
      if (isPlace && (await familyNow()).find((one) => one.key === file)?.stamp === stamp)
        return { family, familyNow, agreed: { reviewed: { document: file, stamp }, ...place } };
    }
  };
  const opened = async <T>(command: string, params: object, about?: string, agreed?: StepGuard) => {
    const before = await bridge.documents();
    const { result, document } = await run<T>(command, params, about, "opens", agreed);
    if (!document) throw new Error("The design did not open.");
    if (!document.path && !before.some(({ key }) => key === document.key)) call().grant.worksOn(document.key);
    const { key, name, path, page } = document;
    return { result, design: { id: key, name, path, page } };
  };

  return [
    {
      name: "app_show",
      description: [
        "Show the person something, without changing the design. `page` goes to a page, `layers` selects layers, `zoom` is `fit`, `selection` or a number such as 1 for 100 %.",
        "`command` and `params` run one command of the interface, such as view.layers, view.prototype, view.rulers {on}, view.themeDark, proto.present or doc.home. editor_find_commands marks these commands with `tool: app_show`.",
      ].join("\n"),
      inputSchema: {
        type: "object",
        properties: {
          page: { type: ["integer", "string"] },
          layers: { type: "array", items: { type: ["integer", "string"] } },
          zoom: { type: ["string", "number"] },
          command: { type: "string" },
          params: { type: "object" },
        },
      },
      run: async ({ page, layers, zoom, command, params = {} }) => {
        const steps: [string, object][] = [];
        if (page !== undefined) steps.push(["page.select", { id: page }]);
        if (layers !== undefined) steps.push(["select.set", { ids: layers }]);
        if (zoom === "fit") steps.push(["view.zoomFit", {}]);
        else if (zoom === "selection") steps.push(["view.zoomSelection", {}]);
        else if (zoom !== undefined) steps.push(["view.set", { zoom: Number(zoom) }]);
        if (command !== undefined) steps.push([readShown(String(command)), params as object]);
        if (!steps.length) throw new Error("Give a `page`, `layers`, a `zoom` or a `command`.");
        let last: unknown;
        for (const [id, values] of steps) last = (await run(id, values, documentInFront(bridge.state)?.key ?? null)).result;
        return text({ shown: true, ...(command !== undefined && { result: last }) });
      },
    },
    {
      name: "design_open",
      description: [
        "Open or make a design, or go to another one. The answer has its id. Give one `action`:",
        "`new` {name?}, `new_board` {name?}, `templates` lists the starter templates, `new_from_template` {template, name?}.",
        "`open` {path}: a design or picture file in the folder of this chat (.figcraft, .fig, .jam, .xd, .svg, .json, .png and others).",
        "`switch` {design}: go to a design that is open. `copy` {design?}: a copy of it as a new design.",
      ].join("\n"),
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["new", "new_board", "templates", "new_from_template", "open", "switch", "copy"] },
          path: { type: "string" },
          design: DESIGN,
          name: { type: "string" },
          template: { type: "string" },
        },
        required: ["action"],
      },
      run: async ({ action, path, design, ...given }) => {
        if (action === "new") return text(await opened("file.new", pick(given, ["name"])));
        if (action === "new_board") return text(await opened("file.newBoard", pick(given, ["name"])));
        if (action === "new_from_template") {
          if (typeof given.template !== "string") throw new Error("Give the id of a `template`. The action `templates` lists them.");
          return text(await opened("file.newFromTemplate", pick(given, ["template", "name"])));
        }
        if (action === "templates") return text((await run("template.list", {})).result);
        if (action === "open") {
          const file = call().files.readable(path);
          if (endingOf(file) === "figcraft") allowFile(file);
          return text(await opened("file.open", { path: file }));
        }
        if (action === "copy") {
          const { key } = (await front(design)).design;
          return text(await opened("file.duplicate", {}, key));
        }
        if (action !== "switch" || design === undefined) throw new Error("Give one of the actions, and for `switch` the id of a `design`.");
        const { key, name } = (await front(design)).design;
        const unread = call().turn.lastSeen ? {} : { note: "Read it with editor_context before you change it." };
        return text({ design: { id: key, name }, ...unread });
      },
    },
    {
      name: "design_history",
      description: [
        "Undo and redo your own steps, and work with saved versions and branches. Give one `action`:",
        "`undo`, `redo` {steps?}: only steps of this chat. The person undoes their own steps.",
        "`versions`, `save_version` {name?, description?}, `restore_version` {id}, `rename_version` {id, name}, `delete_version` {id}, `copy_version` {id} as a new design, `compare_versions` {from, to?}, `preview_version` {id}, `end_preview` {design}.",
        "`branches`, `create_branch` {name?}, `open_branch` {id}, `review_branch` {id?}, `update_branch` {id?, resolutions?}, `merge_branch` {id?, resolutions?}, `archive_branch` {id?}.",
      ].join("\n"),
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["undo", "redo", ...Object.keys(HISTORY)] },
          design: DESIGN,
          id: { type: "string", description: "The id of the version or the branch." },
          steps: { type: "integer", minimum: 1 },
          name: { type: "string" },
          description: { type: "string" },
          from: { type: "string" },
          to: { type: "string" },
          resolutions: { type: "object" },
        },
        required: ["action"],
      },
      run: async ({ action, design: given, steps = 1, ...values }) => {
        const { grant, turn, steps: own, reviews, files, signal, note, name } = call();
        const history = Object.hasOwn(HISTORY, String(action)) ? HISTORY[String(action)] : undefined;
        const { design, main, tab, reviewed } = await front(given, history?.branch, history?.branch && values.id);
        if (action === "undo" || action === "redo") {
          const by = action === "undo" ? -1 : 1;
          for (let done = 0; done < Number(steps); done++) {
            await turn.change(
              turn.refreshes,
              async (seen) => {
                const to = own.from(seen.key, seen.revision, by);
                if (to === undefined) throw new Error(`There is no step of this chat to ${action}${done ? ` after ${done}` : ""}.`);
                return bridge.undoTo(seen.key, seen.revision, to, turn.turnId);
              },
              signal,
            );
          }
          return text({ [action]: steps, revision: turn.lastSeen?.revision });
        }
        if (!history) throw new Error("Give one of the actions.");
        const { command, takes = [], does = "keeps" } = history;
        const params = pick(values, takes);
        if (takes.includes("id") && !command.startsWith("branch.") && !params.id) throw new Error("Give the `id` of a version.");
        if (command === "branch.open" && !params.id) throw new Error("Give the `id` of a branch.");
        if (command === "version.delete") {
          const { agreed } = await settled(design, "design", async (agree) => {
            const { result } = await run<{ id: string; name: string }[]>("version.list", {}, design.key, does);
            const version = result.find(({ id }) => id === params.id);
            if (!version) throw new Error("There is no such version. The action `versions` lists them.");
            await agree(`delete ${version.id}`, {
              message: `${name} wants to delete the version “${version.name}” of “${design.name}”.`,
              detail: "You cannot bring this version back.",
            });
          });
          return text((await run(command, params, design.key, does, agreed)).result);
        }
        if (does === "edits" && !history.branch)
          return text(await turn.change(turn.refreshes, (seen) => bridge.change(seen, command, params, turn.turnId, files.id), signal));
        if (does === "opens") return text(await opened(command, params, design.key, history.branch && { reviewed }));
        const file = design.main ?? design.key;
        const review = `${file} ${params.id ?? design.branch}`;
        const stampNow = async () => (await bridge.documents()).find(({ key }) => key === file)?.stamp;
        if (command === "branch.review") {
          const { result, document } = await run(command, params, design.key, does);
          const stamp = await stampNow();
          if (stamp && isSamePlace(document, documentInFront(bridge.state) ?? null)) reviews.set(review, stamp);
          return text(result);
        }
        if (params.resolutions !== undefined && reviews.get(review) !== reviewed.stamp)
          throw new Error("The design or the branch may have changed since you reviewed it. Call review_branch, then decide again.");
        if (command === "branch.list") {
          const tabs = await bridge.documents();
          const { result } = await run<{ id: string }[]>(command, params, design.key, does);
          return text(result.filter(({ id }) => tabs.every((tab) => tab.main !== file || tab.branch !== id || grant.covers(tab))));
        }
        if (command === "branch.updateFromMain") {
          const { result: branches } = await run<{ id: string; name: string }[]>("branch.list", {}, design.key, "keeps");
          const { result } = await run(command, params, design.key, does, { reviewed });
          const updated = params.id === undefined ? design : tab;
          if (updated) own.forget(updated.key);
          note("updated", branches.find(({ id }) => id === (params.id ?? design.branch))?.name ?? design.name);
          return text(result);
        }
        if (command !== "branch.merge" || !main) return text((await run(command, params, design.key, does, { reviewed })).result);
        await front(main.key);
        return text((await run(command, { id: design.branch, ...params }, main.key, does, { reviewed })).result);
      },
    },
    {
      name: "design_save",
      description:
        "Save a design as a .figcraft file in the folder of this chat. `path` is needed the first time, and for a design whose file is outside that folder. When the person wants a version, use design_history with `save_version`, which keeps it inside the design. Replace a file that this chat did not make only when the person wants that.",
      inputSchema: { type: "object", properties: { design: DESIGN, path: { type: "string" } } },
      run: async ({ design: given, path: wanted }) => {
        const { turn, files, name } = call();
        const { design, main } = await front(given, true);
        const own = (main ?? design).path;
        if (wanted === undefined && !own) throw new Error("This design has no file yet. Give a `path` that ends in .figcraft.");
        const path = wanted === undefined ? (own as string) : files.pathOf(wanted);
        if (endingOf(path) !== "figcraft") throw new Error("A design is saved as .figcraft. Use design_export for other formats.");
        const { family, familyNow, agreed } = await settled(design, "family", (agree) => files.mayWrite(path, agree, name));
        const { result } = await run<{ path: string }>(
          "file.save",
          { path: forEditor(path), overwrite: true },
          design.key,
          "keeps",
          agreed,
        );
        for (const tab of await familyNow()) {
          const before = family.find(({ key }) => key === tab.key);
          if (before && tab.key !== design.key && before.revision !== tab.revision) turn.renamed(before, tab);
        }
        return text(result);
      },
    },
    {
      name: "design_export",
      description: [
        "Write the design, a page, or `layers` to a file in the folder of this chat. `path` needs the ending of the format, or is a folder for the formats that write several files. Without `layers`, it takes the selected layers, or else the page.",
        `Formats: ${EXPORT_HELP}.`,
        '`options` are the other parameters of the format, such as {scale: 2}, {size: "512w"}, {quality: 80}, {svgOutlineText: false}, {pdfQuality: "high"}, {collections: [...]}. Replace a file that this chat did not make only when the person wants that.',
      ].join("\n"),
      inputSchema: {
        type: "object",
        properties: {
          format: { type: "string", enum: Object.keys(EXPORTS) },
          path: { type: "string" },
          layers: { type: "array", items: { type: ["integer", "string"] } },
          design: DESIGN,
          options: { type: "object" },
        },
        required: ["format", "path"],
      },
      run: async ({ format, path: wanted, layers, design: given, options }) => {
        const { files, name } = call();
        const { command, params, endings } = readExport(String(format), options, layers);
        const path = files.pathOf(wanted);
        if (endings && !endings.includes(endingOf(path)))
          throw new Error(`The path of ${format} needs to end in .${endings.join(" or .")}.`);
        const { design } = await front(given);
        const usesSelection = !Array.isArray(layers) || !layers.length || command === "inspect.exportUno";
        const request = JSON.stringify([command, params]);
        const { agreed } = await settled(design, usesSelection ? "place" : "design", (agree) => {
          const agreeToThis: Agree = (subject, question) => agree(`${subject} ${request}`, question);
          return endings ? files.mayWrite(path, agreeToThis, name) : files.mayFill(path, agreeToThis, name);
        });
        const target = { [endings ? "path" : "dir"]: forEditor(path) };
        return text((await run(command, { ...params, ...target }, design.key, "nothing", agreed)).result);
      },
    },
    {
      name: "design_close",
      description:
        "Close a design. A design with unsaved changes stays open unless you give `discard: true`, and that work is then lost. Give it only when the person asked to throw the work away. Otherwise save first.",
      inputSchema: { type: "object", properties: { design: DESIGN, discard: { type: "boolean" } } },
      run: async ({ design: given, discard }) => {
        const { turn, signal, permit, agree, name, note } = call();
        const { key } = (await find(given)).design;
        for (;;) {
          const documents = await bridge.documents();
          const design = documents.find((one) => one.key === key);
          if (!design) throw new Error(NO_DESIGN);
          const branches = documents.filter(({ main }) => main === design.key);
          await permit([design, ...branches]);
          const isUnsaved = design.dirty && !design.main;
          if (isUnsaved && discard !== true)
            throw new Error("This design has unsaved changes. Save it with design_save, or call this again with `discard: true`.");
          if (isUnsaved)
            await agree(`close ${design.key} ${design.stamp}`, {
              message: `${name} wants to close “${design.name}” without saving it.`,
              detail: "Its unsaved changes are lost.",
            });
          const now = (await bridge.documents()).find((one) => one.key === key);
          if (now && now.stamp !== design.stamp) continue;
          await turn.step(() => bridge.closeDesign(design.key, turn.turnId, isUnsaved ? design.stamp : undefined), signal);
          for (const one of [design, ...branches]) note("closed", one.name);
          return text({ closed: design.name });
        }
      },
    },
  ];
}
