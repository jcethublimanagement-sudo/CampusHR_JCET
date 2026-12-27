/**
 * The server names the field first, as in "endPeriod: The last period …" or
 * "rows.0.date: …". People need only the sentence, or which row it is about.
 * The library's own wording ("Too small: …") says nothing without the field.
 */
export const plainMessage = (message: string) =>
  message
    .replace(/^rows\.(\d+)(?:\.\w+)*: /, (_, row) => `Row ${Number(row) + 1}: `)
    .replace(/^[a-z]\w*(?:\.\w+)*: (?!Too |Invalid )/, '');
