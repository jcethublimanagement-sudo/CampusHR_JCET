import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { hashPassword } from '../../src/common/password-hash.js';
import { seedReferenceData } from '../../src/database/reference-data.js';
import type { RoleName } from '../../src/modules/auth/permissions.js';

// Local-only accounts; this module is used by the loopback demo launcher.
export const demoPassword = 'CampusHR@2026';
const accounts: {
  email: string;
  code: string;
  first: string;
  last: string;
  role: RoleName;
  department: string;
  designation: string;
}[] = [
  {
    email: 'asha.patil@jcethbl.edu.in',
    code: 'JCET-CSE-021',
    first: 'Prof. Asha',
    last: 'Patil',
    role: 'Faculty',
    department: 'CSE',
    designation: 'Assistant Professor',
  },
  {
    email: 'hod.cse@jcethbl.edu.in',
    code: 'JCET-CSE-001',
    first: 'Dr. Ramesh',
    last: 'K',
    role: 'HOD',
    department: 'CSE',
    designation: 'Professor',
  },
  {
    email: 'hr.admin@jcethbl.edu.in',
    code: 'JCET-HR-001',
    first: 'Maya',
    last: 'Desai',
    role: 'HR Admin',
    department: 'ADMIN',
    designation: 'Assistant Registrar / HR Officer',
  },
  {
    email: 'priya.kulkarni@jcethbl.edu.in',
    code: 'JCET-CSE-022',
    first: 'Prof. Priya',
    last: 'Kulkarni',
    role: 'Faculty',
    department: 'CSE',
    designation: 'Assistant Professor',
  },
  {
    email: 'rahul.deshpande@jcethbl.edu.in',
    code: 'JCET-CSE-014',
    first: 'Dr. Rahul',
    last: 'Deshpande',
    role: 'Faculty',
    department: 'CSE',
    designation: 'Associate Professor',
  },
  {
    email: 'sneha.patil@jcethbl.edu.in',
    code: 'JCET-CSE-025',
    first: 'Prof. Sneha',
    last: 'Patil',
    role: 'Faculty',
    department: 'CSE',
    designation: 'Assistant Professor',
  },
];

export async function seedDemo(prisma: PrismaClient) {
  await seedReferenceData(prisma);
  const people = [];
  for (const account of accounts) {
    const department = await prisma.department.findUniqueOrThrow({
      where: { code: account.department },
    });
    const designation = await prisma.designation.findUniqueOrThrow({
      where: { name: account.designation },
    });
    const employee = await prisma.employee.upsert({
      where: { employeeCode: account.code },
      update: {},
      create: {
        employeeCode: account.code,
        firstName: account.first,
        lastName: account.last,
        email: account.email,
        departmentId: department.id,
        designationId: designation.id,
        employmentType: 'PERMANENT',
        joiningDate: new Date('2020-06-01T00:00:00Z'),
        qualification: 'M.Tech',
        specialization: 'Computer Science',
        experienceYears: 6,
      },
    });
    const role = await prisma.role.findUniqueOrThrow({
      where: { name: account.role },
    });
    const user = await prisma.user.upsert({
      where: { email: account.email },
      update: {},
      create: {
        email: account.email,
        employeeId: employee.id,
        roleId: role.id,
        passwordHash: await hashPassword(demoPassword),
      },
    });
    people.push({
      email: account.email,
      role: account.role,
      userId: user.id,
      employeeId: employee.id,
    });
  }
  for (const type of [
    {
      code: 'CL',
      name: 'Casual Leave',
      yearlyQuota: 12,
      allowHalfDay: true,
      carryForwardMax: 0,
    },
    {
      code: 'EL',
      name: 'Earned Leave',
      yearlyQuota: 10,
      allowHalfDay: false,
      carryForwardMax: 15,
    },
    {
      code: 'SPL_ML',
      name: 'Special / Medical Leave',
      yearlyQuota: null,
      allowHalfDay: false,
      carryForwardMax: 0,
    },
    {
      code: 'OOD',
      name: 'On Official Duty',
      yearlyQuota: 12,
      allowHalfDay: true,
      carryForwardMax: 0,
    },
    {
      code: 'ODE',
      name: 'Official / Examination Duty',
      yearlyQuota: 12,
      allowHalfDay: true,
      carryForwardMax: 0,
    },
    {
      code: 'RH',
      name: 'Restricted Holiday',
      yearlyQuota: null,
      allowHalfDay: false,
      carryForwardMax: 0,
    },
    {
      code: 'VL',
      name: 'Vacation Leave',
      yearlyQuota: null,
      allowHalfDay: false,
      carryForwardMax: 0,
    },
  ])
    await prisma.leaveType.upsert({
      where: { code: type.code },
      update: {},
      create: type,
    });
  const department = await prisma.department.findUniqueOrThrow({
    where: { code: 'CSE' },
  });
  const faculty = people.find(
    (person) => person.email === 'asha.patil@jcethbl.edu.in',
  )!;
  const cover = people.find(
    (person) => person.email === 'priya.kulkarni@jcethbl.edu.in',
  )!;
  const theory = await prisma.subject.upsert({
    where: { code: 'BCS501' },
    update: {},
    create: {
      code: 'BCS501',
      name: 'Database Management Systems',
      departmentId: department.id,
      semester: 5,
      kind: 'THEORY',
    },
  });
  const lab = await prisma.subject.upsert({
    where: { code: 'BCSL504' },
    update: {},
    create: {
      code: 'BCSL504',
      name: 'Database Management Systems Laboratory',
      departmentId: department.id,
      semester: 5,
      kind: 'LAB',
    },
  });
  const room = await prisma.room.upsert({
    where: { name: 'Room 302' },
    update: {},
    create: { name: 'Room 302', kind: 'CLASSROOM' },
  });
  const labRoom = await prisma.room.upsert({
    where: { name: 'Computer Lab 3' },
    update: {},
    create: { name: 'Computer Lab 3', kind: 'LAB' },
  });
  const entries = [
    {
      id: 'de000000-0000-4000-8000-000000000001',
      facultyId: faculty.employeeId,
      subjectId: theory.id,
      roomId: room.id,
      day: 'MON' as const,
      startPeriod: 1,
      endPeriod: 1,
    },
    {
      id: 'de000000-0000-4000-8000-000000000002',
      facultyId: faculty.employeeId,
      subjectId: lab.id,
      roomId: labRoom.id,
      day: 'MON' as const,
      startPeriod: 3,
      endPeriod: 4,
    },
    {
      id: 'de000000-0000-4000-8000-000000000003',
      facultyId: faculty.employeeId,
      subjectId: theory.id,
      roomId: room.id,
      day: 'SAT' as const,
      startPeriod: 1,
      endPeriod: 1,
    },
    {
      id: 'de000000-0000-4000-8000-000000000004',
      facultyId: cover.employeeId,
      subjectId: theory.id,
      roomId: room.id,
      day: 'WED' as const,
      startPeriod: 1,
      endPeriod: 1,
    },
    {
      id: 'de000000-0000-4000-8000-000000000005',
      facultyId: cover.employeeId,
      subjectId: lab.id,
      roomId: labRoom.id,
      day: 'WED' as const,
      startPeriod: 3,
      endPeriod: 4,
    },
  ];
  for (const entry of entries)
    await prisma.timetableEntry.upsert({
      where: { id: entry.id },
      update: {},
      create: {
        ...entry,
        departmentId: department.id,
        semester: 5,
        section: 'A',
      },
    });
  return people;
}
