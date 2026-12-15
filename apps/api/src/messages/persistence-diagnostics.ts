export type NullCharacterField = { path: string; count: number };

export function findNullCharacterFields(fields: Record<string, unknown>): NullCharacterField[] {
  const found: NullCharacterField[] = [];
  const seen = new WeakSet<object>();

  function visit(value: unknown, path: string): void {
    if (typeof value === 'string') {
      const count = value.split('\0').length - 1;
      if (count) found.push({ path, count });
      return;
    }
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`));
      return;
    }
    for (const [key, item] of Object.entries(value)) {
      visit(key, `${path}.[key]`);
      visit(item, `${path}.${key}`);
    }
  }

  for (const [field, value] of Object.entries(fields)) visit(value, field);
  return found;
}
