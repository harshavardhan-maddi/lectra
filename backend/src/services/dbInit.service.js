/**
 * Database Auto-Initialization Service
 * Automatically creates all tables and the TE_HOD account if they don't exist yet in MySQL.
 */

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const prisma = require('../db');
const bcrypt = require('bcryptjs');

function getMySQLConnectionOptions() {
  if (process.env.DB_HOST && process.env.DB_USER) {
    return {
      host: process.env.DB_HOST.trim(),
      port: Number(process.env.DB_PORT) || 3306,
      user: process.env.DB_USER.trim(),
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME ? process.env.DB_NAME.trim() : 'lectra',
      multipleStatements: true,
      connectTimeout: 15000,
    };
  }

  if (process.env.DATABASE_URL) {
    let url = process.env.DATABASE_URL.trim();
    if (url.startsWith('"') && url.endsWith('"')) url = url.slice(1, -1);
    const sep = url.includes('?') ? '&' : '?';
    return url + `${sep}multipleStatements=true`;
  }

  return null;
}

async function ensureSuperAdminAccount() {
  try {
    const salt = await bcrypt.genSalt(10);
    const superPassword = await bcrypt.hash('nrtec@nec', salt);

    // If legacy 'SUPER_ADMIN' account exists, migrate it to 'SANEC'
    try {
      const legacyAdmin = await prisma.user.findUnique({ where: { userId: 'SUPER_ADMIN' } });
      if (legacyAdmin) {
        await prisma.user.update({
          where: { id: legacyAdmin.id },
          data: {
            userId: 'SANEC',
            role: 'SUPER_ADMIN',
          },
        });
        console.log('[Auto-Init] Migrated legacy SUPER_ADMIN user ID to SANEC.');
      }
    } catch (migErr) {
      // Ignore if update fails or already handled
    }

    const existingAdmin = await prisma.user.findUnique({ where: { userId: 'SANEC' } });
    if (!existingAdmin) {
      await prisma.user.create({
        data: {
          name: 'Super Administrator',
          userId: 'SANEC',
          password: superPassword,
          role: 'SUPER_ADMIN',
          className: null,
        },
      });
      console.log('[Auto-Init] Created Super Admin account (Username: SANEC, Password: nrtec@nec).');
    } else {
      // Admin exists: NEVER overwrite custom name or password!
      if (existingAdmin.role !== 'SUPER_ADMIN') {
        await prisma.user.update({
          where: { id: existingAdmin.id },
          data: { role: 'SUPER_ADMIN' },
        });
      }
      console.log('[Auto-Init] Verified existing Super Admin account (custom name & password preserved).');
    }
  } catch (err) {
    console.warn('[Auto-Init] Could not verify Super Admin account:', err.message);
  }
}

async function ensureHODAccount() {
  try {
    const salt = await bcrypt.genSalt(10);
    const hodPassword = await bcrypt.hash('HOD_TE', salt);

    const existingHOD = await prisma.user.findUnique({ where: { userId: 'TE_HOD' } });
    if (!existingHOD) {
      await prisma.user.create({
        data: {
          name: 'Dr. Rajesh Sharma (HOD)',
          userId: 'TE_HOD',
          password: hodPassword,
          role: 'HOD',
          className: null,
          department: 'Department of CSE(emerging Technologies)',
        },
      });
      console.log('[Auto-Init] Created initial TE_HOD account (Username: TE_HOD, Password: HOD_TE, Dept: Department of CSE(emerging Technologies)).');
    } else {
      // HOD exists: NEVER overwrite custom name or password!
      const updates = {};
      if (existingHOD.role !== 'HOD') updates.role = 'HOD';
      if (!existingHOD.department) updates.department = 'Department of CSE(emerging Technologies)';
      if (Object.keys(updates).length > 0) {
        await prisma.user.update({
          where: { id: existingHOD.id },
          data: updates,
        });
      }
      console.log('[Auto-Init] Verified existing TE_HOD user account (custom name & password preserved).');
    }
  } catch (err) {
    console.warn('[Auto-Init] Could not verify HOD account via Prisma:', err.message);
  }
}

const SEMESTER_ARCHIVES_SQL = `CREATE TABLE IF NOT EXISTS \`semester_archives\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`semester_name\` VARCHAR(191) NOT NULL,
  \`department\` VARCHAR(191) NULL,
  \`classroom_id\` INT NULL,
  \`class_name\` VARCHAR(191) NOT NULL,
  \`room_number\` VARCHAR(191) NULL,
  \`started_at\` DATETIME(3) NULL,
  \`ended_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  \`ended_by\` VARCHAR(191) NULL,
  \`timetable_json\` LONGTEXT NULL,
  \`logs_json\` LONGTEXT NULL,
  \`students_json\` LONGTEXT NULL,
  \`summary_json\` TEXT NULL,
  PRIMARY KEY (\`id\`),
  INDEX \`semester_archives_department_idx\` (\`department\`),
  INDEX \`semester_archives_classroom_idx\` (\`classroom_id\`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`;

async function initDatabaseSchema() {
  console.log('[Auto-Init] Checking MySQL database tables...');
  
  let tablesExist = false;
  try {
    await prisma.$queryRaw`SELECT 1 FROM users LIMIT 1`;
    tablesExist = true;
    console.log('[Auto-Init] Database tables exist.');
  } catch (err) {
    // ER_NO_SUCH_TABLE or Prisma P2010 (table doesn't exist)
    tablesExist = false;
    console.log('[Auto-Init] "users" table not found. Auto-creating schema...');
  }

  if (!tablesExist) {
    const schemaPath = path.resolve(__dirname, '../../prisma/mysql_schema.sql');
    if (!fs.existsSync(schemaPath)) {
      throw new Error(`Schema file not found at: ${schemaPath}`);
    }

    const sql = fs.readFileSync(schemaPath, 'utf8');
    const connOptions = getMySQLConnectionOptions();

    if (!connOptions) {
      throw new Error('Database connection credentials not found in environment.');
    }

    const connection = await mysql.createConnection(connOptions);
    try {
      console.log('[Auto-Init] Executing mysql_schema.sql to create all tables...');
      await connection.query(sql);
      console.log('[Auto-Init] SUCCESS: All tables and default accounts created successfully in MySQL!');
    } finally {
      await connection.end();
    }
  } else {
    // If tables already exist, ensure the role enum column includes SUPER_ADMIN
    try {
      await prisma.$executeRawUnsafe(
        "ALTER TABLE `users` MODIFY COLUMN `role` ENUM('SUPER_ADMIN', 'HOD', 'SUB_ADMIN', 'CR', 'ABSENT_CONTROLLER', 'FACULTY') NOT NULL"
      );
    } catch (e) {}

    // Ensure department column exists on users, classrooms, faculty, students
    try {
      await prisma.$executeRawUnsafe(
        "ALTER TABLE `users` ADD COLUMN `department` VARCHAR(191) NULL DEFAULT 'Department of CSE(emerging Technologies)'"
      );
    } catch (e) {}
    try {
      await prisma.$executeRawUnsafe(
        "ALTER TABLE `classrooms` ADD COLUMN `department` VARCHAR(191) NULL DEFAULT 'Department of CSE(emerging Technologies)'"
      );
    } catch (e) {}
    try {
      await prisma.$executeRawUnsafe(
        "ALTER TABLE `faculty` ADD COLUMN `department` VARCHAR(191) NULL DEFAULT 'Department of CSE(emerging Technologies)'"
      );
    } catch (e) {}
    try {
      await prisma.$executeRawUnsafe(
        "ALTER TABLE `students` ADD COLUMN `department` VARCHAR(191) NULL DEFAULT 'Department of CSE(emerging Technologies)'"
      );
    } catch (e) {}

    // Backfill any existing rows with null department to 'Department of CSE(emerging Technologies)'
    try {
      await prisma.$executeRawUnsafe(
        "UPDATE `users` SET `department` = 'Department of CSE(emerging Technologies)' WHERE `department` IS NULL AND `role` != 'SUPER_ADMIN'"
      );
    } catch (e) {}
    try {
      await prisma.$executeRawUnsafe(
        "UPDATE `classrooms` SET `department` = 'Department of CSE(emerging Technologies)' WHERE `department` IS NULL"
      );
    } catch (e) {}
    try {
      await prisma.$executeRawUnsafe(
        "UPDATE `faculty` SET `department` = 'Department of CSE(emerging Technologies)' WHERE `department` IS NULL"
      );
    } catch (e) {}
    try {
      await prisma.$executeRawUnsafe(
        "UPDATE `students` SET `department` = 'Department of CSE(emerging Technologies)' WHERE `department` IS NULL"
      );
    } catch (e) {}
  }

  // Past semester archives (timetable/log snapshots taken when a semester is ended)
  try {
    await prisma.$executeRawUnsafe(SEMESTER_ARCHIVES_SQL);
  } catch (e) {
    console.warn('[Auto-Init] Could not ensure semester_archives table:', e.message);
  }

  // Current (running) semester name of each section
  try {
    await prisma.$executeRawUnsafe(
      "ALTER TABLE `classrooms` ADD COLUMN `current_semester` VARCHAR(191) NULL"
    );
  } catch (e) {} // column already exists

  // Staff type set by Super Admin (TEACHING / NON_TEACHING)
  try {
    await prisma.$executeRawUnsafe(
      "ALTER TABLE `users` ADD COLUMN `staff_type` VARCHAR(30) NULL"
    );
  } catch (e) {} // column already exists

  // Always ensure SUPER_ADMIN and TE_HOD credentials are active
  await ensureSuperAdminAccount();
  await ensureHODAccount();

  return {
    success: true,
    message: tablesExist
      ? 'Tables were already present; SUPER_ADMIN, TE_HOD, and department schema verified.'
      : 'All database tables, SUPER_ADMIN, and TE_HOD accounts were created successfully!',
  };
}

module.exports = {
  initDatabaseSchema,
};
