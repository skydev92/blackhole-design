export type Stamp = [size: number, modified: number];

export type JobFiles = {
  finds(path: string): string;
  reads(path: string): string;
  writes(path: string, bytes: Uint8Array): { file: string; expected: Stamp | null };
  wrote(file: string): void;
};

const jobs = new Map<string, JobFiles>();

export const startJob = (id: string, files: JobFiles) => void jobs.set(id, files);

export const endJob = (id: string) => void jobs.delete(id);

export function jobFiles(id: string | undefined) {
  if (id === undefined) return undefined;
  const files = jobs.get(id);
  if (!files) throw new Error("This step has ended.");
  return files;
}
