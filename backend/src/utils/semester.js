const prisma = require('../db');

// classrooms.current_semester is read with raw SQL so it works even when the
// Prisma client on the server has not been regenerated.

/** Map of className -> current semester name (sections without one are omitted). */
async function getCurrentSemesterMap() {
  try {
    const rows = await prisma.$queryRaw`
      SELECT class_name, current_semester FROM classrooms WHERE current_semester IS NOT NULL AND current_semester <> ''`;
    const map = {};
    rows.forEach((r) => {
      map[r.class_name] = r.current_semester;
    });
    return map;
  } catch (e) {
    return {};
  }
}

/** Current semester name of a section, or null. */
async function getCurrentSemesterForSection(className) {
  if (!className) return null;
  try {
    const rows = await prisma.$queryRaw`
      SELECT current_semester FROM classrooms
      WHERE class_name = ${className} AND current_semester IS NOT NULL AND current_semester <> ''
      LIMIT 1`;
    return rows.length > 0 ? rows[0].current_semester : null;
  } catch (e) {
    return null;
  }
}

/** Set the current semester name for the given classroom ids. */
async function setCurrentSemester(classroomIds, semesterName) {
  if (!classroomIds.length) return 0;
  const { Prisma } = require('@prisma/client');
  return prisma.$executeRaw`
    UPDATE classrooms SET current_semester = ${semesterName} WHERE id IN (${Prisma.join(classroomIds)})`;
}

module.exports = { getCurrentSemesterMap, getCurrentSemesterForSection, setCurrentSemester };
