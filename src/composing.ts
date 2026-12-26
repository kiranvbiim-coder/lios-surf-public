/** Whether this key belongs to a word still being composed (Hindi, Japanese, an accent): the Enter that takes the word must not send. In WebKit, which the Mac's window is, that Enter can come
 *  after the composing has ended, and only its number 229 tells. */
export const composing = (e: { keyCode: number; nativeEvent: { isComposing: boolean } }): boolean => e.nativeEvent.isComposing || e.keyCode === 229;
