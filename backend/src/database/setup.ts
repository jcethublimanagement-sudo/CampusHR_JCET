// Adds roles, departments, leave types and leave policies to a new database.
// Runs on every production deploy; once policies exist it changes nothing.
import 'dotenv/config';
import { createPrismaClient } from './prisma.js';
import { seedReferenceData } from './reference-data.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required.');
const prisma = createPrismaClient(databaseUrl);
try {
  if ((await prisma.leavePolicy.count()) > 0) {
    console.log('Starting data is already there; unchanged.');
  } else {
    await seedReferenceData(prisma);
    console.log('Added the starting roles, departments and leave policies.');
  }
} finally {
  await prisma.$disconnect();
}
