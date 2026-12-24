import { randomUUID } from "node:crypto";
import type { ChatAppId } from "@shared/agent";
import type { OutsideQuestion } from "@shared/outside";

type Open = OutsideQuestion & { subject: string; settle: (allowed: boolean) => void };

const isSame = (one: Open, other: Open) => one.subject === other.subject && one.detail === other.detail;

export class Questions {
  private open: Open[] = [];

  constructor(private readonly onChange: () => void) {}

  get list(): OutsideQuestion[] {
    const first = this.open.filter((question) => question === this.open.find((other) => isSame(question, other)));
    return first.map(({ settle: _settle, subject: _subject, ...question }) => question);
  }

  ask(subject: string, question: Omit<OutsideQuestion, "id">, signal: AbortSignal) {
    const id = randomUUID();
    return new Promise<boolean>((resolve) => {
      if (signal.aborted) return resolve(false);
      const refuse = () => settle(false);
      const settle = (allowed: boolean) => {
        signal.removeEventListener("abort", refuse);
        this.open = this.open.filter((known) => known.id !== id);
        this.onChange();
        resolve(allowed);
      };
      this.open.push({ ...question, id, subject, settle });
      signal.addEventListener("abort", refuse);
      this.onChange();
    });
  }

  allow(agent: ChatAppId) {
    for (const question of this.open.filter((other) => other.agent === agent)) question.settle(true);
  }

  answer(id: string, allowed: boolean) {
    const answered = this.open.find((question) => question.id === id);
    for (const question of this.open.filter((other) => answered && isSame(answered, other))) question.settle(allowed);
  }
}
