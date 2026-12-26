// Whether a name may be written, asked where someone types it (CONTRACT 1). Stricter than what a receiver judges, and it may use the
// runtime's Unicode tables, since nobody else has to come to the same answer.
import { name } from "./fields.ts";

const NOT_SHOWN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Default_Ignorable_Code_Point}]/u;
/** Hindi and other Indian scripts need the two joiners inside words; anywhere else they only hide a difference. */
const LETTER = "[\\p{L}\\p{M}]", INDIAN = "[\\p{scx=Deva}\\p{scx=Beng}\\p{scx=Guru}\\p{scx=Gujr}\\p{scx=Orya}\\p{scx=Taml}\\p{scx=Telu}\\p{scx=Knda}\\p{scx=Mlym}\\p{scx=Sinh}]";
const JOINER = new RegExp(`(?<=(?=${LETTER})${INDIAN})[\\u200c\\u200d](?=(?=${LETTER})${INDIAN})`, "gu");
export const mayWriteName = (v: string): boolean => name(v) && v.trim() !== "" && v.normalize("NFC") === v && !NOT_SHOWN.test(v.replace(JOINER, "").replace(/\ufe0f/g, ""));
