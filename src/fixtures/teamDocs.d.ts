export function teamDocs(changed: () => void, kind: string): { calls: Record<string, (...a: never[]) => Promise<unknown>>; parts: () => Record<string, unknown> };
