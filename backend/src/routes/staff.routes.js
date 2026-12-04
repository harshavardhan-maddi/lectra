const express = require('express');
const router = express.Router();
const prisma = require('../db');
const { Prisma } = require('@prisma/client');
const authMiddleware = require('../middleware/auth.middleware');
const roleMiddleware = require('../middleware/role.middleware');
const { STAFF_TYPES, getStaffTypeMap } = require('../utils/staffType');

// Staff = every login account except students' CRs and the Super Admin
const STAFF_ROLES = ['HOD', 'SUB_ADMIN', 'ABSENT_CONTROLLER', 'FACULTY'];

// GET /api/staff?department=X — staff login list (Super Admin only)
router.get('/', authMiddleware, roleMiddleware(['SUPER_ADMIN']), async (req, res) => {
  try {
    const where = { role: { in: STAFF_ROLES } };
    if (req.query.department && req.query.department !== 'ALL') {
      where.department = req.query.department;
    }

    const users = await prisma.user.findMany({
      where,
      select: { id: true, name: true, userId: true, role: true, department: true, createdAt: true },
      orderBy: [{ department: 'asc' }, { name: 'asc' }],
    });
    const typeMap = await getStaffTypeMap();

    res.json(
      users.map((u) => ({
        ...u,
        // Only faculty have a teaching / non-teaching type
        staffType: u.role === 'FACULTY' ? typeMap[u.id] || 'TEACHING' : null,
      }))
    );
  } catch (error) {
    console.error('List staff error:', error);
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
    return res.status(400).json({ message: 'Select at least one staff member' });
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
