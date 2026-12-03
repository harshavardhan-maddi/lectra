const express = require('express');
const router = express.Router();
const prisma = require('../db');
const authMiddleware = require('../middleware/auth.middleware');
const roleMiddleware = require('../middleware/role.middleware');
const { getCurrentSemesterForSection, setCurrentSemester } = require('../utils/semester');

// The semester_archives table is accessed with raw SQL so this feature works
// even on servers where the Prisma client has not been regenerated.

const toDateStr = (d) => {
  const k = new Date(new Date(d).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  return `${k.getFullYear()}-${String(k.getMonth() + 1).padStart(2, '0')}-${String(k.getDate()).padStart(2, '0')}`;
};

const parseIds = (ids) =>
  Array.isArray(ids) ? [...new Set(ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];

// POST /api/semesters/transfer — move sections to another department (Super Admin only)
router.post('/transfer', authMiddleware, roleMiddleware(['SUPER_ADMIN']), async (req, res) => {
  const classroomIds = parseIds(req.body.classroomIds);
  const targetDepartment = (req.body.targetDepartment || '').trim();

  if (classroomIds.length === 0 || !targetDepartment) {
    return res.status(400).json({ message: 'Select at least one section and a target department' });
  }

  try {
    const classrooms = await prisma.classroom.findMany({ where: { id: { in: classroomIds } } });
    if (classrooms.length === 0) {
      return res.status(404).json({ message: 'No matching sections found' });
    }
    const classNames = [...new Set(classrooms.map((c) => c.className))];

    const [rooms, students, crs] = await prisma.$transaction([
      prisma.classroom.updateMany({
        where: { id: { in: classrooms.map((c) => c.id) } },
        data: { department: targetDepartment },
      }),
      // Students of the section now follow the new department's HOD / Absent Controller / outpass flow
      prisma.student.updateMany({
        where: { section: { in: classNames } },
        data: { department: targetDepartment },
      }),
      // CR accounts bound to these sections move with them
      prisma.user.updateMany({
        where: { role: 'CR', className: { in: classNames } },
        data: { department: targetDepartment },
      }),
    ]);

    res.json({
      message: `Transferred ${rooms.count} section(s) to ${targetDepartment}`,
      sections: classNames,
      studentsMoved: students.count,
      crsMoved: crs.count,
    });
  } catch (error) {
    console.error('Section transfer error:', error);
    res.status(500).json({ message: 'Internal Server Error' });
  }
});

// POST /api/semesters/end — archive timetable/logs of selected sections and start a fresh semester (Super Admin only)
router.post('/end', authMiddleware, roleMiddleware(['SUPER_ADMIN']), async (req, res) => {
  const classroomIds = parseIds(req.body.classroomIds);
  const semesterName = (req.body.semesterName || '').trim();
  const newSemesterName = (req.body.newSemesterName || '').trim();

  if (classroomIds.length === 0 || !semesterName || !newSemesterName) {
    return res.status(400).json({ message: 'Select at least one section and enter both the ended and the new semester names' });
  }

  try {
    const classrooms = await prisma.classroom.findMany({
      where: { id: { in: classroomIds } },
      include: { timetables: { orderBy: [{ day: 'asc' }, { periodNo: 'asc' }] } },
    });
    if (classrooms.length === 0) {
      return res.status(404).json({ message: 'No matching sections found' });
    }

    const endedAt = new Date();
    const endedBy = req.user.name || req.user.userId || 'Super Admin';
    const archived = [];

    for (const c of classrooms) {
      // Semester window starts when the previous semester of this section was ended
      const prev = await prisma.$queryRaw`
        SELECT ended_at FROM semester_archives WHERE classroom_id = ${c.id} ORDER BY ended_at DESC LIMIT 1`;
      const startedAt = prev.length > 0 ? new Date(prev[0].ended_at) : null;

      const logs = await prisma.facultyLog.findMany({
        where: {
          classroomId: c.id,
          ...(startedAt ? { createdAt: { gt: startedAt } } : {}),
        },
        orderBy: { createdAt: 'asc' },
      });

      const students = await prisma.student.findMany({
        where: { section: c.className },
        select: { id: true, rollNumber: true, name: true },
        orderBy: { rollNumber: 'asc' },
      });
      const startDateStr = startedAt ? toDateStr(startedAt) : null;
      const attendance = students.length
        ? await prisma.attendance.findMany({
            where: {
              studentId: { in: students.map((s) => s.id) },
              ...(startDateStr ? { date: { gte: startDateStr } } : {}),
            },
            select: { studentId: true, status: true },
          })
        : [];

      const attMap = {};
      attendance.forEach((a) => {
        const m = (attMap[a.studentId] = attMap[a.studentId] || { present: 0, absent: 0, late: 0 });
        if (a.status === 'Absent') m.absent++;
        else if (a.status === 'Late') m.late++;
        else m.present++;
      });
      const studentSummary = students.map((s) => ({
        rollNumber: s.rollNumber,
        name: s.name,
        ...(attMap[s.id] || { present: 0, absent: 0, late: 0 }),
      }));

      const timetable = c.timetables.map((t) => ({
        day: t.day,
        periodNo: t.periodNo,
        startTime: t.startTime,
        endTime: t.endTime,
        facultyName: t.facultyName,
        subjectName: t.subjectName,
      }));
      const logRows = logs.map((l) => ({
        facultyName: l.facultyName,
        periodNo: l.periodNo,
        status: l.status,
        entryTime: l.entryTime,
        createdAt: l.createdAt,
      }));
      const summary = {
        timetableEntries: timetable.length,
        totalLogs: logRows.length,
        facultyPresent: logRows.filter((l) => l.status === 'Present').length,
        facultyNotEntered: logRows.filter((l) => l.status !== 'Present').length,
        students: studentSummary.length,
      };

      // Save the snapshot first, then clear the live timetable
      await prisma.$executeRaw`
        INSERT INTO semester_archives
          (semester_name, department, classroom_id, class_name, room_number, started_at, ended_at, ended_by,
           timetable_json, logs_json, students_json, summary_json)
        VALUES
          (${semesterName}, ${c.department}, ${c.id}, ${c.className}, ${c.roomNumber}, ${startedAt}, ${endedAt}, ${endedBy},
           ${JSON.stringify(timetable)}, ${JSON.stringify(logRows)}, ${JSON.stringify(studentSummary)}, ${JSON.stringify(summary)})`;

      await prisma.timetable.deleteMany({ where: { classroomId: c.id } });
      archived.push(c.className);
    }

    // The sections now run the new semester
    await setCurrentSemester(classrooms.map((c) => c.id), newSemesterName);

    res.json({
      message: `Semester "${semesterName}" ended for ${archived.length} section(s). New semester "${newSemesterName}" started with empty timetables.`,
      sections: archived,
    });
  } catch (error) {
    console.error('End semester error:', error);
    res.status(500).json({ message: 'Internal Server Error' });
  }
});

// POST /api/semesters/set-current — set/rename the running semester of sections without ending it (Super Admin only)
router.post('/set-current', authMiddleware, roleMiddleware(['SUPER_ADMIN']), async (req, res) => {
  const classroomIds = parseIds(req.body.classroomIds);
  const semesterName = (req.body.semesterName || '').trim();
  if (classroomIds.length === 0 || !semesterName) {
    return res.status(400).json({ message: 'Select at least one section and enter the semester name' });
  }
  try {
    const count = await setCurrentSemester(classroomIds, semesterName);
    res.json({ message: `Current semester set to "${semesterName}" for ${count} section(s)` });
  } catch (error) {
    console.error('Set current semester error:', error);
    res.status(500).json({ message: 'Internal Server Error' });
  }
});

// GET /api/semesters/current?section=X — current semester of a section (CR defaults to own section)
router.get('/current', authMiddleware, async (req, res) => {
  const section = req.user.role === 'CR' ? req.user.className : req.query.section;
  if (!section) return res.status(400).json({ message: 'Missing section' });
  res.json({ section, semester: await getCurrentSemesterForSection(section) });
});

// Department scope: Super Admin sees all (optionally filtered), HOD only their own
const scopeDepartment = (req) => {
  if (req.user.role === 'SUPER_ADMIN') {
    const d = req.query.department;
    return d && d !== 'ALL' ? d : null;
  }
  return req.user.department || 'Department of CSE(emerging Technologies)';
};

// GET /api/semesters/archives — list past semester records (no heavy payloads)
router.get('/archives', authMiddleware, roleMiddleware(['HOD']), async (req, res) => {
  try {
    const dept = scopeDepartment(req);
    const rows = dept
      ? await prisma.$queryRaw`
          SELECT id, semester_name, department, class_name, room_number, started_at, ended_at, ended_by, summary_json
          FROM semester_archives WHERE department = ${dept} ORDER BY ended_at DESC, class_name ASC`
      : await prisma.$queryRaw`
          SELECT id, semester_name, department, class_name, room_number, started_at, ended_at, ended_by, summary_json
          FROM semester_archives ORDER BY ended_at DESC, class_name ASC`;

    res.json(
      rows.map((r) => ({
        id: Number(r.id),
        semesterName: r.semester_name,
        department: r.department,
        className: r.class_name,
        roomNumber: r.room_number,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        endedBy: r.ended_by,
        summary: r.summary_json ? JSON.parse(r.summary_json) : {},
      }))
    );
  } catch (error) {
    console.error('List semester archives error:', error);
    res.status(500).json({ message: 'Internal Server Error' });
  }
});

// GET /api/semesters/archives/:id — full archived data of one section
router.get('/archives/:id', authMiddleware, roleMiddleware(['HOD']), async (req, res) => {
  try {
    const rows = await prisma.$queryRaw`SELECT * FROM semester_archives WHERE id = ${Number(req.params.id)} LIMIT 1`;
    if (rows.length === 0) return res.status(404).json({ message: 'Archive not found' });
    const r = rows[0];

    const dept = scopeDepartment(req);
    if (req.user.role !== 'SUPER_ADMIN' && (r.department || '').trim().toLowerCase() !== dept.trim().toLowerCase()) {
      return res.status(403).json({ message: 'Forbidden: archive belongs to another department' });
    }

    res.json({
      id: Number(r.id),
      semesterName: r.semester_name,
      department: r.department,
      className: r.class_name,
      roomNumber: r.room_number,
      startedAt: r.started_at,
      endedAt: r.ended_at,
      endedBy: r.ended_by,
      summary: r.summary_json ? JSON.parse(r.summary_json) : {},
      timetable: r.timetable_json ? JSON.parse(r.timetable_json) : [],
      logs: r.logs_json ? JSON.parse(r.logs_json) : [],
      students: r.students_json ? JSON.parse(r.students_json) : [],
    });
  } catch (error) {
    console.error('Get semester archive error:', error);
    res.status(500).json({ message: 'Internal Server Error' });
  }
});

module.exports = router;
