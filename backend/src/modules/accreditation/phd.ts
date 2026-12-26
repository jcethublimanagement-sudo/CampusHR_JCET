const PHD = /\bph\.?\s*d\b|doctorate|doctoral|doctor of philosophy/i;
const UNFINISHED = /pursu|ongoing|on-going|registered|in progress|scholar/i;

const isPhdText = (text: string | null | undefined) =>
  !!text && PHD.test(text) && !UNFINISHED.test(text);

/** Whether someone holds a finished PhD, by their record or My Record. */
export const hasPhd = (employee: {
  qualification: string | null;
  qualifications: { degree: string }[];
}) =>
  isPhdText(employee.qualification) ||
  employee.qualifications.some(({ degree }) => isPhdText(degree));
