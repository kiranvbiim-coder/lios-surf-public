import { invoke as raw } from "@tauri-apps/api/core";
import { invoke } from "../host";

/** A file the person chose in the computer's own dialog (office.rs). */
/** `key` names the file itself (the same file, the same key, in every run); `folders` the folders it lies in. */
export interface Picked { id: number; name: string; key: string; folders: string[] }
export const pickFile = (extensions: string[]) => invoke<Picked | null>("office_pick", { extensions });
export const fileInFolder = (file: { projectId: string; path: string }) => invoke<Picked>("office_in_folder", { projectId: file.projectId, path: file.path });
export const placeFile = (name: string, extensions: string[]) => invoke<Picked | null>("office_place", { name, extensions });
export const readFile = async (id: number): Promise<Uint8Array> => new Uint8Array(await invoke<ArrayBuffer>("office_read", { id }));
export const writeFile = (id: number, bytes: Uint8Array): Promise<void> => raw<void>("office_write", bytes, { headers: { "x-office-id": String(id) } });
/** Shows a finished HTML page (inline styles, pictures as data) and opens the print dialog, where every system can save it as PDF. */
export const printPage = (title: string, html: string) => invoke<void>("office_print", { title, html });
