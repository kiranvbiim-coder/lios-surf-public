import { invoke } from "../../host";
import type { Picked } from "../host";
import type { FolderFile } from "../open";

/** A .pptx of the chat's folder as a chosen file of Office (slides.rs): then read and written like any other. */
export const fileInFolder = (file: FolderFile) => invoke<Picked>("slides_in_folder", { projectId: file.projectId, path: file.path });
