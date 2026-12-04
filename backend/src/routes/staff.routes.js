const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const prisma = require('../db');
const { Prisma } = require('@prisma/client');
const authMiddleware = require('../middleware/auth.middleware');
const roleMiddleware = require('../middleware/role.middleware');
const { STAFF_TYPES, getStaffTypeMap } = require('../utils/staffType');

// Staff = every login account except students' CRs and the Super Admin
const STAFF_ROLES = ['HOD', 'SUB_ADMIN', 'ABSENT_CONTROLLER', 'FACULTY'];

// Examination Cell: head is the built-in "examcell" login, staff live in the
// SYS_CONFIG_EXAM_CELL_STAFF registry inside the shared outpass tickets store.
const EXAM_CELL_DEPT = 'Examination Cell';
const TICKETS_KEY = 'lectra_outpass_tickets_db';
const EXAM_CELL_REGISTRY_ID = 'SYS_CONFIG_EXAM_CELL_STAFF';
const KNOWN_DEPTS_KEY = 'known_departments';
const DEFAULT_DEPT = 'Department of CSE(emerging Technologies)';

const readJsonSetting = async (key, fallback) => {
  const setting = await prisma.systemSetting.findUnique({ where: { key } });
  if (!setting || !setting.value) return fallback;
  try {
    return JSON.parse(setting.value);
  } catch (e) {
    return fallback;
  }
};

const writeJsonSetting = (key, value) =>
  prisma.systemSetting.upsert({
    where: { key },
    update: { value: JSON.stringify(value) },
    create: { key, value: JSON.stringify(value) },
  });

const getExamCellRegistry = async () => {
  const tickets = await readJsonSetting(TICKETS_KEY, []);
  const reg = Array.isArray(tickets) ? tickets.find((t) => t && t.id === EXAM_CELL_REGISTRY_ID) : null;
  return reg && Array.isArray(reg.staff) ? reg.staff : [];
};

const saveExamCellRegistry = async (staff) => {
  const tickets = await readJsonSetting(TICKETS_KEY, []);
  const list = Array.isArray(tickets) ? tickets.filter((t) => t && t.id !== EXAM_CELL_REGISTRY_ID) : [];
  list.push({
    id: EXAM_CELL_REGISTRY_ID,
    applicantType: 'SYSTEM_CONFIG',
    type: 'EXAM_CELL_STAFF_REGISTRY',
    staff,
    updatedAt: new Date().toISOString(),
  });
  await writeJsonSetting(TICKETS_KEY, list);
};

const sameId = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

// GET /api/staff — all staff logins incl. Examination Cell (Super Admin only)
router.get('/', authMiddleware, roleMiddleware(['SUPER_ADMIN']), async (req, res) => {
  try {
    const users = await prisma.user.findMany({
      where: { role: { in: STAFF_ROLES } },
      select: { id: true, name: true, userId: true, role: true, department: true, createdAt: true },
      orderBy: [{ department: 'asc' }, { name: 'asc' }],
    });
    const typeMap = await getStaffTypeMap();

    const rows = users.map((u) => ({
      key: `u:${u.id}`,
      source: 'USER',
      ...u,
      // Only faculty have a teaching / non-teaching type
      staffType: u.role === 'FACULTY' ? typeMap[u.id] || 'TEACHING' : null,
    }));

    // Examination Cell head (built-in login) + registry staff without a DB login
    rows.push({
      key: 'x:examcell',
      source: 'EXAM_CELL_HEAD',
      id: null,
      name: 'Exam Cell Head',
      userId: 'examcell',
      role: 'EXAM_CELL_HEAD',
      department: EXAM_CELL_DEPT,
      staffType: null,
    });
    const registry = await getExamCellRegistry();
    registry.forEach((s) => {
      const loginId = s.empid || s.loginId;
      if (!loginId || users.some((u) => sameId(u.userId, loginId))) return; // already listed via DB account
      rows.push({
        key: `x:${loginId}`,
        source: 'EXAM_CELL',
        id: null,
        name: s.name || loginId,
        userId: loginId,
        role: 'EXAM_CELL_STAFF',
        department: EXAM_CELL_DEPT,
        designation: s.designation || 'Exam Cell Staff',
        staffType: null,
      });
    });

    res.json(rows);
  } catch (error) {
    console.error('List staff error:', error);
    res.status(500).json({ message: 'Internal Server Error' });
  }
});

// GET /api/staff/departments — every department incl. newly created & Examination Cell
router.get('/departments', authMiddleware, roleMiddleware(['SUPER_ADMIN']), async (req, res) => {
  try {
    const set = new Set([DEFAULT_DEPT, EXAM_CELL_DEPT]);
    const known = await readJsonSetting(KNOWN_DEPTS_KEY, []);
    (Array.isArray(known) ? known : []).forEach((d) => d && set.add(String(d).trim()));
    const [u, c, s, f] = await Promise.all([
      prisma.user.findMany({ where: { department: { not: null } }, select: { department: true }, distinct: ['department'] }),
      prisma.classroom.findMany({ where: { department: { not: null } }, select: { department: true }, distinct: ['department'] }),
      prisma.student.findMany({ where: { department: { not: null } }, select: { department: true }, distinct: ['department'] }),
      prisma.faculty.findMany({ where: { department: { not: null } }, select: { department: true }, distinct: ['department'] }),
    ]);
    [...u, ...c, ...s, ...f].forEach((r) => r.department && r.department.trim() && set.add(r.department.trim()));
    res.json([...set].sort());
  } catch (error) {
    console.error('List departments error:', error);
    res.status(500).json({ message: 'Internal Server Error' });
  }
});

// POST /api/staff/departments { name } — create a new department (Super Admin only)
router.post('/departments', authMiddleware, roleMiddleware(['SUPER_ADMIN']), async (req, res) => {
  const name = String(req.body.name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 150) {
    return res.status(400).json({ message: 'Enter a department name (2–150 characters)' });
  }
  try {
    const known = await readJsonSetting(KNOWN_DEPTS_KEY, [DEFAULT_DEPT]);
    const list = Array.isArray(known) ? known : [DEFAULT_DEPT];
    if (list.some((d) => sameId(d, name)) || sameId(name, EXAM_CELL_DEPT)) {
      return res.status(400).json({ message: `Department "${name}" already exists` });
    }
    list.push(name);
    await writeJsonSetting(KNOWN_DEPTS_KEY, list);
    res.status(201).json({ message: `Department "${name}" created`, department: name });
  } catch (error) {
    console.error('Create department error:', error);
    res.status(500).json({ message: 'Internal Server Error' });
  }
});

// POST /api/staff/transfer { userIds: [], examCellIds: [], targetDepartment } (Super Admin only)
router.post('/transfer', authMiddleware, roleMiddleware(['SUPER_ADMIN']), async (req, res) => {
  const target = String(req.body.targetDepartment || '').trim();
  const userIds = Array.isArray(req.body.userIds)
    ? [...new Set(req.body.userIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    : [];
  const examCellIds = Array.isArray(req.body.examCellIds) ? req.body.examCellIds.map(String).filter(Boolean) : [];

  if (!target) return res.status(400).json({ message: 'Select the department to transfer to' });
  if (userIds.length === 0 && examCellIds.length === 0) {
    return res.status(400).json({ message: 'Select at least one staff member' });
  }

  const toExamCell = sameId(target, EXAM_CELL_DEPT);
  const targetDept = toExamCell ? EXAM_CELL_DEPT : target;

  try {
    let registry = await getExamCellRegistry();
    let registryChanged = false;
    let moved = 0;

    // 1. Faculty with DB login accounts
    const users = userIds.length
      ? await prisma.user.findMany({ where: { id: { in: userIds }, role: 'FACULTY' } })
      : [];
    if (users.length) {
      await prisma.user.updateMany({ where: { id: { in: users.map((u) => u.id) } }, data: { department: targetDept } });
      // Keep their Faculty Contacts record in the same department
      await prisma.faculty.updateMany({
        where: { facultyName: { in: users.map((u) => u.name) } },
        data: { department: targetDept },
      });
      moved += users.length;

      users.forEach((u) => {
        const inRegistry = registry.some((s) => sameId(s.empid || s.loginId, u.userId));
        if (toExamCell && !inRegistry) {
          registry.push({
            empid: u.userId,
            loginId: u.userId,
            name: u.name,
            designation: 'Exam Cell Staff',
            facultyType: 'EXAM_CELL_STAFF',
            department: EXAM_CELL_DEPT,
            addedAt: new Date().toISOString(),
          });
          registryChanged = true;
        } else if (!toExamCell && inRegistry) {
          registry = registry.filter((s) => !sameId(s.empid || s.loginId, u.userId));
          registryChanged = true;
        }
      });
    }

    // 2. Exam Cell registry staff (no DB login yet) moving out to a regular department
    if (examCellIds.length && !toExamCell) {
      for (const loginId of examCellIds) {
        const staff = registry.find((s) => sameId(s.empid || s.loginId, loginId));
        if (!staff) continue;

        const existing = await prisma.user.findUnique({ where: { userId: loginId } });
        if (existing) {
          await prisma.user.update({ where: { id: existing.id }, data: { department: targetDept } });
        } else {
          // Same login ID and password they used for the Exam Cell
          const hashed = await bcrypt.hash(staff.password || 'nrtec@nec', await bcrypt.genSalt(10));
          await prisma.user.create({
            data: { name: staff.name || loginId, userId: loginId, password: hashed, role: 'FACULTY', department: targetDept },
          });
        }

        const name = staff.name || loginId;
        const contact = await prisma.faculty.findUnique({ where: { facultyName: name } });
        if (contact) {
          await prisma.faculty.update({ where: { id: contact.id }, data: { department: targetDept } });
        } else {
          await prisma.faculty.create({
            data: { facultyName: name, phoneNumber: staff.phoneNumber || staff.phone || null, department: targetDept },
          });
        }

        registry = registry.filter((s) => !sameId(s.empid || s.loginId, loginId));
        registryChanged = true;
        moved++;
      }
    }

    if (registryChanged) await saveExamCellRegistry(registry);

    // Remember the department so it shows up everywhere
    if (!toExamCell) {
      const known = await readJsonSetting(KNOWN_DEPTS_KEY, [DEFAULT_DEPT]);
      const list = Array.isArray(known) ? known : [DEFAULT_DEPT];
      if (!list.some((d) => sameId(d, targetDept))) {
        list.push(targetDept);
        await writeJsonSetting(KNOWN_DEPTS_KEY, list);
      }
    }

    const skipped = userIds.length + examCellIds.length - moved;
    res.json({
      message: `${moved} staff member(s) transferred to ${targetDept}${skipped > 0 ? ` (${skipped} skipped — only faculty can be transferred)` : ''}`,
      moved,
      skipped,
    });
  } catch (error) {
    console.error('Transfer staff error:', error);
    res.status(500).json({ message: 'Internal Server Error' });
  }
});

// POST /api/staff/staff-type { userIds: [], staffType: 'NON_TEACHING' | 'TEACHING' } (Super Admin only)
router.post('/staff-type', authMiddleware, roleMiddleware(['SUPER_ADMIN']), async (req, res) => {
  const staffType = req.body.staffType;
  const userIds = Array.isArray(req.body.userIds)
    ? [...new Set(req.body.userIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    : [];

  if (!STAFF_TYPES.includes(staffType)) {
    return res.status(400).json({ message: 'staffType must be TEACHING or NON_TEACHING' });
  }
  if (userIds.length === 0) {
    return res.status(400).json({ message: 'Select at least one faculty member' });
  }

  try {
    // Only FACULTY accounts can be teaching / non-teaching
    const count = await prisma.$executeRaw`
      UPDATE users SET staff_type = ${staffType}
      WHERE role = 'FACULTY' AND id IN (${Prisma.join(userIds)})`;

    res.json({
      message: `${count} faculty member(s) marked as ${staffType === 'NON_TEACHING' ? 'Non-Teaching' : 'Teaching'}`,
      updated: count,
      skipped: userIds.length - count,
    });
  } catch (error) {
    console.error('Set staff type error:', error);
    res.status(500).json({ message: 'Internal Server Error' });
  }
});

module.exports = router;
