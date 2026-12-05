export type CopyFields = Readonly<Record<string, string | number>>;

export function formatCopy(key: string, values: CopyFields): string {
  return key.replace(/\{(\w+)\}/g, (original, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : original,
  );
}
