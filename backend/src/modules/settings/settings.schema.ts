import { z } from 'zod';
import { weeklyHoursSchema } from '../workload/workload.schema.js';

export const institutionSettingsSchema = z
  .object({
    general: z
      .object({
        collegeName: z.string().trim().min(2).max(200),
        campusLocation: z.string().trim().min(2).max(200),
        affiliation: z.string().trim().min(2).max(200),
        academicYear: z.string().trim().min(4).max(40),
        currentSemester: z.string().trim().min(2).max(120),
        collegeCode: z.string().trim().min(2).max(40),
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
