import { signOf } from "./helpersLogic";

const DRAWN = { circle: <circle cx="6" cy="6" r="5" />, square: <rect x="1.5" y="1.5" width="9" height="9" rx="1.5" />, triangle: <path d="M6 1 11.5 10.5H.5Z" />, diamond: <path d="M6 .5 11.5 6 6 11.5.5 6Z" />, bar: <rect x="3.5" y=".5" width="5" height="11" rx="2.5" /> };
/** The form and the colour of a helper's name. It stands beside the name, never instead of it. */
export function HelperSign({ name }: { name: string }) {
  const { form, family } = signOf(name);
  return <svg className="h-sign" data-family={family} data-form={form} viewBox="0 0 12 12" aria-hidden="true" focusable="false" data-added="">{DRAWN[form]}</svg>;
}
