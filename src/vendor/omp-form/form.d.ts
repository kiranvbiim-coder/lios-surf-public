// The parts of the engine's types the window uses (coding-agent/src/tools/html-form/{parse,data}.ts, ui/forms/html-form/layout.ts at the pin).
export interface FormSpan { text: string; style?: "code" | "strong" | "em" | "mark" }
export interface ChoiceOption { value: string; label: FormSpan[]; checked: boolean; disabled: boolean }
export interface ChoiceField { kind: "choice"; name: string; multi: boolean; select: boolean; other: boolean; label: FormSpan[]; options: ChoiceOption[]; required: boolean }
export interface TextField { kind: "text"; name: string; type: string; multiline: boolean; label: FormSpan[]; value: string; placeholder: string; required: boolean; min?: number; max?: number; pattern?: string; minLength?: number; maxLength?: number; rows: number }
export type FormField = ChoiceField | TextField;
export type FormBlock =
  | { kind: "text"; spans: FormSpan[]; heading: boolean } | { kind: "list"; items: FormSpan[][]; ordered: boolean } | { kind: "pre"; text: string }
  | { kind: "table"; rows: FormSpan[][][]; headerRows: number } | { kind: "image"; src: string; alt: string } | { kind: "svg"; markup: string; alt: string }
  | { kind: "mermaid"; source: string } | { kind: "field"; field: FormField; optionsEnd?: number };
export interface SwipeCard { name: string; blocks: FormBlock[]; yes: string; no: string }
export interface HtmlForm { sections: { title: FormSpan[]; blocks: FormBlock[]; fieldset: boolean }[]; fields: FormField[]; hidden: [string, string][]; cards: SwipeCard[] }
export type HtmlFormValue = string | number | boolean | string[];
export interface FormPart { section: number; start: number; end: number }
export function parseHtmlForm(html: string): HtmlForm;
export function spansText(spans: readonly FormSpan[]): string;
export function cardQuestion(card: SwipeCard): string;
export function cardTitle(card: SwipeCard): number;
export function choiceValue(field: ChoiceField, checked: ReadonlySet<number>, other?: string): HtmlFormValue | undefined;
export function textValue(field: TextField, text: string): HtmlFormValue;
export function isArrayChoice(field: ChoiceField): boolean;
export function fieldError(field: FormField, value: HtmlFormValue | undefined): string | undefined;
export function fieldQuestions(form: HtmlForm): Map<FormField, string>;
export function formLayout(form: HtmlForm): { intro: FormPart[]; groups: { index: number; parts: FormPart[]; fields: number[] }[] };
export function isFoldCaption(blocks: readonly FormBlock[], at: number, focused: FormField | undefined, question: (field: FormField) => string | undefined): boolean;
