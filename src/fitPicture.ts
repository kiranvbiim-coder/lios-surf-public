import type { Attachment } from "./ipc";

/** What every AI service takes; anything else (a photo of an iPhone, a scan) is made a JPEG first. */
const TAKEN = /^image\/(png|jpeg|webp|gif)$/;
/** Longer sides are made smaller by the services themselves. */
const LONGEST = 2400;

const read = (file: Blob, name: string) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(new Error(`${name} could not be read.`));
  reader.onload = () => resolve(String(reader.result));
  reader.readAsDataURL(file);
});

const asAttachment = (url: string): Attachment => ({ mimeType: url.slice(5, url.indexOf(";")), data: url.slice(url.indexOf(",") + 1) });

/** A picture as it is sent: as it is when it is small enough, else drawn smaller until it fits into `most` bytes. */
export async function fitPicture(file: File, most: number): Promise<Attachment> {
  const url = await read(file, file.name);
  if (TAKEN.test(file.type) && file.size <= most) return asAttachment(url);
  const picture = new Image();
  picture.src = url;
  await picture.decode().catch(() => { throw new Error(`${file.name} is a kind of picture that cannot be read here.`); });
  const { naturalWidth: w, naturalHeight: h } = picture, canvas = document.createElement("canvas"), pen = canvas.getContext("2d")!;
  if (!w || !h) throw new Error(`${file.name} has no size of its own, so it cannot be sent as a picture.`);
  for (let side = Math.min(LONGEST, Math.max(w, h)); ; side = Math.round(side * 0.7)) {
    const by = side / Math.max(w, h);
    canvas.width = Math.max(1, Math.round(w * by)); canvas.height = Math.max(1, Math.round(h * by));
    pen.fillStyle = "white"; pen.fillRect(0, 0, canvas.width, canvas.height); // what can be seen through is white in a JPEG, not black
    pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const small = canvas.toDataURL("image/jpeg", 0.88);
    if (small.length * 0.75 <= most || side <= 300) return asAttachment(small);
  }
}
