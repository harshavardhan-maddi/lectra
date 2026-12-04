const prisma = require('../db');

// users.staff_type ('TEACHING' | 'NON_TEACHING' | NULL = not set by Super Admin)
// is accessed with raw SQL so it works without regenerating the Prisma client.

const STAFF_TYPES = ['TEACHING', 'NON_TEACHING'];

/** Staff type of a user (by DB id or login userId), or null when not set. */
async function getStaffType({ id, userId }) {
  try {
    let rows = [];
    if (id) rows = await prisma.$queryRaw`SELECT staff_type FROM users WHERE id = ${Number(id)} LIMIT 1`;
    else if (userId) rows = await prisma.$queryRaw`SELECT staff_type FROM users WHERE user_id = ${String(userId)} LIMIT 1`;
    return rows.length > 0 ? rows[0].staff_type || null : null;
  } catch (e) {
    return null;
  }
}

/** Map of user DB id -> staff type for all users that have one set. */
async function getStaffTypeMap() {
  try {
    const rows = await prisma.$queryRaw`SELECT id, staff_type FROM users WHERE staff_type IS NOT NULL`;
    const map = {};
    rows.forEach((r) => {
      map[Number(r.id)] = r.staff_type;
    });
    return map;
  } catch (e) {
    return {};
  }
}

/** True when the request user is faculty marked non-teaching by Super Admin. */
async function isNonTeachingFaculty(reqUser) {
  if (!reqUser || reqUser.role !== 'FACULTY') return false;
  return (await getStaffType({ id: reqUser.id, userId: reqUser.userId })) === 'NON_TEACHING';
}

module.exports = { STAFF_TYPES, getStaffType, getStaffTypeMap, isNonTeachingFaculty };
