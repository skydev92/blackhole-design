import { randomUUID } from "node:crypto";
import type { OutsideQuestion } from "@shared/outside";

type Open = OutsideQuestion & { settle: (allowed: boolean) => void; isSettled: () => boolean };

export class Questions {
  private open: Open[] = [];

  constructor(private readonly onChange: () => void) {}

  get list(): OutsideQuestion[] {
    return this.open.map(({ settle: _settle, isSettled: _isSettled, ...question }) => question);
  }

  ask(question: Omit<OutsideQuestion, "id">, signal: AbortSignal, isSettled: () => boolean) {
    const id = randomUUID();
    return new Promise<boolean>((resolve) => {
      if (signal.aborted) return resolve(false);
      const settle = (allowed: boolean) => {
        this.open = this.open.filter((known) => known.id !== id);
        this.onChange();
        resolve(allowed);
      };
      this.open.push({ ...question, id, settle, isSettled });
      signal.addEventListener("abort", () => settle(false), { once: true });
      this.onChange();
    });
  }

  answer(id: string, allowed: boolean) {
    this.open.find((question) => question.id === id)?.settle(allowed);
    setImmediate(() => {
      for (const question of this.open) if (question.isSettled()) question.settle(false);
    });
  }
}
