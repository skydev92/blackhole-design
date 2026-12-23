import { randomUUID } from "node:crypto";
import type { OutsideQuestion } from "@shared/outside";

type Open = OutsideQuestion & { subject: string; settle: (allowed: boolean) => void };

export class Questions {
  private open: Open[] = [];

  constructor(private readonly onChange: () => void) {}

  get list(): OutsideQuestion[] {
    return this.open.map(({ settle: _settle, subject: _subject, ...question }) => question);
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

  answer(id: string, allowed: boolean) {
    const answered = this.open.find((question) => question.id === id);
    const isSame = ({ subject, detail }: Open) => subject === answered?.subject && detail === answered.detail;
    for (const question of this.open.filter(isSame)) question.settle(allowed);
  }
}
