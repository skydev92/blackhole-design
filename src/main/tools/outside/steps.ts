export class OwnSteps {
  private readonly steps = new Map<string, number[]>();

  stepped(design: string, before: number, after: number) {
    const steps = this.steps.get(design) ?? [];
    const place = steps.indexOf(before);
    const next = steps.indexOf(after);
    if (place >= 0 && next >= 0 && Math.abs(next - place) === 1) return;
    this.steps.set(design, [...(place < 0 ? [before] : steps.slice(0, place + 1)), after]);
  }

  forget(design: string) {
    this.steps.delete(design);
  }

  renamed(design: string, before: number, after: number) {
    const steps = this.steps.get(design);
    if (steps?.includes(before))
      this.steps.set(
        design,
        steps.map((step) => (step === before ? after : step)),
      );
  }

  from(design: string, revision: number, by: -1 | 1) {
    const steps = this.steps.get(design) ?? [];
    const place = steps.indexOf(revision);
    return place < 0 ? undefined : steps[place + by];
  }
}
