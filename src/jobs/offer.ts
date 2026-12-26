// The finished work that can be kept just now, for a button elsewhere. No imports: the view of the finished thing uses it.
let offer: (() => void) | null = null;

export function offerWork(save: () => void): () => void {
  offer = save;
  return () => { if (offer === save) offer = null; };
}
export const canKeepWork = (): boolean => offer !== null;
export const keepWork = (): void => offer?.();
