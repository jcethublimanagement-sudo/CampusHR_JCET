import { z } from 'zod';
import { weeklyHoursSchema } from '../workload/workload.schema.js';

const text = (label: string, min: number, max: number) => {
  const message = `${label} must be ${min} to ${max} characters.`;
  return z.string().trim().min(min, message).max(max, message);
};

export const institutionSettingsSchema = z
  .object({
    general: z
      .object({
        collegeName: text('College name', 2, 200),
        campusLocation: text('Campus location', 2, 200),
        affiliation: text('Affiliation', 2, 200),
        academicYear: text('Academic year', 4, 40),
        currentSemester: text('Current semester', 2, 120),
        collegeCode: text('College code', 2, 40),
      })
      .strict(),
    hrRules: z
      .object({
        workloadAssistantProf: weeklyHoursSchema,
        workloadAssociateProf: weeklyHoursSchema,
        workloadProfessor: weeklyHoursSchema,
      })
      // Settings saved before these rules were removed still hold extra keys;
      // drop them instead of refusing the whole document.
      .strip(),
    notifications: z
      .object({
        emailAlerts: z.boolean(),
        inAppNotifications: z.boolean(),
        mobilePush: z.boolean(),
        weeklyDigest: z.boolean(),
      })
      .strict(),
  })
  .strict();

export type InstitutionSettings = z.infer<typeof institutionSettingsSchema>;

export const DEFAULT_INSTITUTION_SETTINGS: InstitutionSettings = {
  general: {
    collegeName: 'Jain College of Engineering and Technology, Hubballi',
    campusLocation: 'Hubballi, Karnataka - 580030',
    affiliation: 'Visvesvaraya Technological University (VTU), Belagavi',
    academicYear: '2026–2027',
    currentSemester: 'Odd Semester (3rd, 5th, 7th Semesters)',
    collegeCode: 'JCET-HBL',
  },
  hrRules: {
    workloadAssistantProf: 18,
    workloadAssociateProf: 16,
    workloadProfessor: 14,
  },
  notifications: {
    emailAlerts: true,
    inAppNotifications: true,
    mobilePush: false,
    weeklyDigest: true,
  },
};
