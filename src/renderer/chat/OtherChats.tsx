import { AGENTS } from "@shared/agent";
import { OUTSIDE_PICTURES, type OutsideQuestion, type OutsideResult, type OutsideWork } from "@shared/outside";
import clsx from "clsx";
import { X } from "lucide-react";
import { useOutside } from "../outside-state";
import { ActionButton } from "../ui/ActionButton";
import { IconButton } from "../ui/IconButton";
import { EditCard } from "./EditCard";
import { AGENT_DOT } from "./names";

const nameOf = (folder: string) => folder.split(/[\\/]/).findLast(Boolean);

const list = (names: string[], kind: string) => (names.length > 2 ? `${names.length} ${kind}` : names.join(" and "));

function Question({ id, message, detail }: OutsideQuestion) {
  return (
    <li role="alert" className="flex flex-col gap-2.5 rounded-xl bg-waiting-subtle px-3.5 py-3">
      <div className="[overflow-wrap:anywhere]">
        <p className="font-medium">{message}</p>
        <p className="text-pretty text-secondary">{detail}</p>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => window.chatApps.answer(id, true)}
          className="rounded-md bg-accent px-2.5 py-1 font-medium text-on-accent"
        >
          Allow
        </button>
        <ActionButton onClick={() => window.chatApps.answer(id, false)}>Don’t allow</ActionButton>
      </div>
    </li>
  );
}

function Work({ id, agent, folder, stopped }: OutsideWork) {
  const name = AGENTS[agent].name;
  return (
    <li className="flex min-h-8 items-center gap-2.5 pl-1">
      <span className={clsx("size-2 shrink-0 rounded-full", AGENT_DOT[agent], !stopped && "animate-pulse")} />
      <p role="status" className="min-w-0 flex-1 truncate" title={folder ?? undefined}>
        <span className="font-medium">{stopped ? `You stopped ${name}` : `${name} is working`}</span>
        {folder && <span className="text-secondary"> from {nameOf(folder)}</span>}
      </p>
      {stopped ? (
        <>
          <ActionButton onClick={() => window.chatApps.resume(id)}>Allow again</ActionButton>
          <IconButton label="Hide" icon={X} onClick={() => window.chatApps.dismiss(id)} />
        </>
      ) : (
        <ActionButton aria-label={`Stop ${name}`} onClick={() => window.chatApps.stop(id)}>
          Stop
        </ActionButton>
      )}
    </li>
  );
}

function Result({ id, agent, ...result }: OutsideResult) {
  const names = "did" in result ? result.names : [];
  const what =
    "did" in result
      ? ` ${result.did} ${list(names, result.did === "saved" ? "files" : "designs")}`
      : ` changed ${result.edit.documentName}`;
  return (
    <li className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2.5 pl-1">
        <span className={clsx("size-2 shrink-0 rounded-full", AGENT_DOT[agent])} />
        <p className="min-w-0 flex-1 truncate" title={names.join("\n") || undefined}>
          <span className="font-medium">{AGENTS[agent].name}</span>
          <span className="text-secondary">{what}</span>
        </p>
        <IconButton label="Close this result" icon={X} onClick={() => window.chatApps.dismiss(id)} />
      </div>
      {"edit" in result && <EditCard edit={result.edit} pictures={OUTSIDE_PICTURES} />}
    </li>
  );
}

export function OtherChats() {
  const { questions, work, results } = useOutside();
  if (!questions.length && !work.length && !results.length) return null;
  return (
    <section aria-label="Other chat apps" className="max-h-3/5 overflow-y-auto border-line border-b px-3 py-2.5">
      <ul className="flex flex-col gap-2.5">
        {questions.map((question) => (
          <Question key={question.id} {...question} />
        ))}
        {work.map((session) => (
          <Work key={session.id} {...session} />
        ))}
        {results.map((result) => (
          <Result key={result.id} {...result} />
        ))}
      </ul>
    </section>
  );
}
