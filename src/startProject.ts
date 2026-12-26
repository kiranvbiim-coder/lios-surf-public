/** The workspace to open at launch: the one the person left off in; otherwise the first one (a first run has only "My workspace"). */
export function startProject<T extends { id: string }>(list: T[], lastId: string | null | undefined): T | undefined {
  return list.find((p) => p.id === lastId) ?? list[0];
}
