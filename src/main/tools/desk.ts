export type Worker = { name: string; yields(): boolean };

export class Desk {
  private worker: Worker | undefined;

  take(worker: Worker) {
    const { worker: other } = this;
    if (other && other !== worker && !other.yields()) return other.name;
    this.worker = worker;
    return undefined;
  }

  release(worker: Worker) {
    if (this.worker === worker) this.worker = undefined;
  }
}
