// outpassService.js
// Client-side persistent storage and lifecycle manager for Student Outpasses & Gate Permissions

const STORAGE_KEY = 'lectra_outpass_tickets';
const STUDENTS_CACHE_KEY = 'lectra_outpass_students_directory';
const SYS_CONFIG_OFFICE_STAFF_ID = 'SYS_CONFIG_OFFICE_STAFF';
const OFFICE_STAFF_CACHE_KEY = 'lectra_office_staff_registry';
const SYS_CONFIG_EXAM_CELL_STAFF_ID = 'SYS_CONFIG_EXAM_CELL_STAFF';
const EXAM_CELL_STAFF_CACHE_KEY = 'lectra_exam_cell_staff_registry';

// ==========================================
// DATE & TIME HELPERS (Asia/Kolkata timezone)
// ==========================================

export const getKolkataDateParts = (d = new Date()) => {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
  const parts = formatter.formatToParts(d);
  const map = {};
  parts.forEach(p => { map[p.type] = p.value; });
  const year = parseInt(map.year, 10);
  const month = parseInt(map.month, 10);
  const day = parseInt(map.day, 10);
  const hour = parseInt(map.hour, 10);
  const minute = parseInt(map.minute, 10);
  return {
    year,
    month,
    day,
    hour,
    minute,
    dateKey: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    timeHHMM: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  };
};

export const getCurrentTimeHHMM = () => {
  return getKolkataDateParts().timeHHMM;
};

export const getTodayDateKey = () => {
  return getKolkataDateParts().dateKey;
};

// Check if current time in Asia/Kolkata is at or after 4:10 PM (16:10)
export const isAfter410PM = () => {
  const parts = getKolkataDateParts();
  const currentMinutes = parts.hour * 60 + parts.minute;
  return currentMinutes >= (16 * 60 + 10); // 16:10 = 970 minutes
};

// Parse various time formats ("13:20", "01:20 PM", "1:20 pm") into total minutes from midnight
export const parseTimeToMinutes = (timeStr) => {
  if (!timeStr || typeof timeStr !== 'string') return null;
  const trimmed = timeStr.trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?:\s*([AP]M))?$/i);
  if (!match) return null;
  let h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  const meridiem = match[3] ? match[3].toUpperCase() : null;
  if (meridiem === 'PM' && h < 12) h += 12;
  if (meridiem === 'AM' && h === 12) h = 0;
  return h * 60 + m;
};

// Normalize date strings into "YYYY-MM-DD"
export const normalizeDateKey = (dateStr) => {
  if (!dateStr || typeof dateStr !== 'string') return '';
  const trimmed = dateStr.trim();
  if (trimmed.includes('-')) {
    const parts = trimmed.split('-');
    if (parts[0].length === 4) {
      return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
    }
  }
  if (trimmed.includes('/')) {
    const parts = trimmed.split('/');
    if (parts[2]?.length === 4) {
      return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
    }
  }
  return '';
};

// Returns true if the given time is earlier than current time today
export const isPastTimeToday = (timeStr, targetDateStr = null) => {
  const currentParts = getKolkataDateParts();
  if (targetDateStr) {
    const targetKey = normalizeDateKey(targetDateStr);
    if (targetKey && targetKey < currentParts.dateKey) return true;
    if (targetKey && targetKey > currentParts.dateKey) return false;
  }
  const parsed = parseTimeToMinutes(timeStr);
  if (parsed === null) return false;
  const currentMinutes = currentParts.hour * 60 + currentParts.minute;
  return parsed < currentMinutes;
};

// Extract dateKey from ticket
export const getTicketDateKey = (ticket) => {
  if (!ticket) return '';
  if (ticket.appliedAt) {
    try {
      const d = new Date(ticket.appliedAt);
      if (!isNaN(d.getTime())) {
        return getKolkataDateParts(d).dateKey;
      }
    } catch (e) {}
  }
  return normalizeDateKey(ticket.date || ticket.appliedDate);
};

// Check if certificate is one of: Study, Custodian, Bus Pass, Bonafide (approved directly by HOD)
export const isHodDirectlyAcceptableCertificate = (certName = '') => {
  if (!certName || typeof certName !== 'string') return false;
  const lower = certName.toLowerCase();
  return (
    lower.includes('study') ||
    lower.includes('custodian') ||
    lower.includes('bus pass') ||
    lower.includes('bonafi')
  );
};

// Check if certificate is a Marks Memo / Grade Sheet / Transcript (routes from HOD to Exam Cell)
export const isMarksMemoCertificate = (certName = '') => {
  if (!certName || typeof certName !== 'string') return false;
  const lower = certName.toLowerCase();
  return (
    lower.includes('marks') ||
    lower.includes('memo') ||
    lower.includes('grade') ||
    lower.includes('transcript') ||
    lower.includes('od (original degree)') ||
    lower.includes('cmm') ||
    lower.includes('pc (provisional')
  );
};

// Purges any requests from previous days that were NOT accepted and NOT forwarded.
// Only accepted or rejected requests are preserved in history.
export const purgeExpiredUnprocessedRequests = (items) => {
  const todayKey = getTodayDateKey();
  let changed = false;

  const filtered = (items || []).filter(item => {
    if (!item) return false;
    if (item.applicantType === 'SYSTEM_CONFIG') return true;

    const itemDateKey = getTicketDateKey(item);
    // If ticket is from today or future, keep it active
    if (!itemDateKey || itemDateKey >= todayKey) return true;

    // Previous day: Did it get accepted or rejected?
    const isAccepted = item.status === 'PERMISSION_GRANTED' || 
                       item.status === 'SENT_OUT' || 
                       item.status === 'ACCEPTED' || 
                       item.status === 'FACULTY_OUT' ||
                       item.status === 'APPROVED' ||
                       item.status === 'READY' ||
                       item.status === 'ISSUED' || item.status === 'COMPLETED';
    const isRejected = item.status === 'REJECTED';

    const isPendingCert = item.certificateName && (item.status === 'PENDING_HOD' || item.status === 'PENDING' || item.status === 'FORWARDED_TO_AO' || item.status === 'FORWARDED_TO_OFFICE');
    if (isAccepted || isRejected || isPendingCert) {
      return true; // Keep in history or active queue!
    }

    // Item was from a previous day and was NEITHER accepted NOR forwarded.
    // Clears that day only!
    changed = true;
    return false;
  });

  return { filtered, changed };
};

// Helper to separate outpasses and block movement into accepted and rejected
export const getSeparatedOutpasses = (ticketList) => {
  const accepted = [];
  const rejected = [];
  const pending = [];

  (ticketList || []).forEach(t => {
    if (!t) return;
    const isAccepted = t.status === 'PERMISSION_GRANTED' || t.status === 'SENT_OUT' || t.status === 'ACCEPTED' || t.status === 'FACULTY_OUT';
    const isRejected = t.status === 'REJECTED';
    if (isAccepted) {
      accepted.push(t);
    } else if (isRejected) {
      rejected.push(t);
    } else {
      pending.push(t);
    }
  });

  return { accepted, rejected, pending };
};

// Helper to separate certificate requests into accepted and rejected
export const getSeparatedCertificates = (certList) => {
  const accepted = [];
  const rejected = [];
  const pending = [];

  (certList || []).forEach(c => {
    if (!c) return;
    const isAccepted = c.status === 'ACCEPTED' || c.status === 'APPROVED' || c.status === 'READY' || c.status === 'ISSUED' || c.status === 'COMPLETED' || c.status === 'FORWARDED_TO_OFFICE' || c.status === 'IN_PROGRESS';
    const isRejected = c.status === 'REJECTED';
    if (isAccepted) {
      accepted.push(c);
    } else if (isRejected) {
      rejected.push(c);
    } else {
      pending.push(c);
    }
  });

  return { accepted, rejected, pending };
};

// Default initial student directory for matching roll numbers
const DEFAULT_STUDENTS = [
  {
    rollNumber: '21NE1A0501',
    name: 'A. Sai Krishna',
    section: 'CSE 3rd Year',
    studentMobile: '9876543210',
    parentMobile: '9123456780',
  },
  {
    rollNumber: '21NE1A0502',
    name: 'B. Meghana',
    section: 'CSE 3rd Year',
    studentMobile: '9876543211',
    parentMobile: '9123456781',
  },
  {
    rollNumber: '21NE1A0503',
    name: 'Ch. Venkat Reddy',
    section: 'CSE 3rd Year',
    studentMobile: '9876543212',
    parentMobile: '9123456782',
  },
  {
    rollNumber: '21NE1A0504',
    name: 'D. Harshavardhan',
    section: 'CSE 3rd Year',
    studentMobile: '9848022338',
    parentMobile: '9848033449',
  },
  {
    rollNumber: '21NE1A0505',
    name: 'E. Anusha',
    section: 'CSE 3rd Year',
    studentMobile: '9876543214',
    parentMobile: '9123456784',
  },
  {
    rollNumber: '20NE1A0512',
    name: 'G. Karthik',
    section: 'CSE 4th Year',
    studentMobile: '9700112233',
    parentMobile: '9700445566',
  },
  {
    rollNumber: '20NE1A0525',
    name: 'K. Sneha Latha',
    section: 'CSE 4th Year',
    studentMobile: '9700112244',
    parentMobile: '9700445577',
  },
  {
    rollNumber: '22NE1A0410',
    name: 'M. Pavan Kalyan',
    section: 'ECE 2nd Year',
    studentMobile: '9988776655',
    parentMobile: '9988776600',
  },
  {
    rollNumber: '22NE1A0420',
    name: 'N. Divya Teja',
    section: 'ECE 2nd Year',
    studentMobile: '9988776656',
    parentMobile: '9988776601',
  },
  {
    rollNumber: '21NE1A0301',
    name: 'P. Rahul Varma',
    section: 'MECH 3rd Year',
    studentMobile: '9440112233',
    parentMobile: '9440445566',
  }
];

// Initialize directory in localStorage if not already present
export const getStudentsDirectory = () => {
  try {
    const raw = localStorage.getItem(STUDENTS_CACHE_KEY);
    if (!raw) {
      localStorage.setItem(STUDENTS_CACHE_KEY, JSON.stringify(DEFAULT_STUDENTS));
      return DEFAULT_STUDENTS;
    }
    return JSON.parse(raw);
  } catch (e) {
    return DEFAULT_STUDENTS;
  }
};

export const registerStudentInDirectory = (student) => {
  const dir = getStudentsDirectory();
  const index = dir.findIndex(s => s.rollNumber.toUpperCase() === student.rollNumber.toUpperCase());
  if (index >= 0) {
    dir[index] = { ...dir[index], ...student };
  } else {
    dir.push(student);
  }
  localStorage.setItem(STUDENTS_CACHE_KEY, JSON.stringify(dir));
  return student;
};

// Sync students fetched from HOD student registry
export const syncHODStudents = (studentList) => {
  if (!Array.isArray(studentList)) return;
  const dir = getStudentsDirectory();
  const dirMap = new Map(dir.map(s => [s.rollNumber.toUpperCase(), s]));
  
  studentList.forEach(s => {
    if (s.rollNumber) {
      dirMap.set(s.rollNumber.toUpperCase(), {
        rollNumber: s.rollNumber.toUpperCase(),
        name: s.name,
        section: s.section,
        department: s.department,
        studentMobile: s.studentMobile,
        parentMobile: s.parentMobile
      });
    }
  });

  const merged = Array.from(dirMap.values());
  localStorage.setItem(STUDENTS_CACHE_KEY, JSON.stringify(merged));
};

// Mask phone number showing only last 4 digits (e.g. ••••••7890)
export const maskPhoneNumber = (phone) => {
  if (!phone) return '••••••0000';
  const str = String(phone).trim();
  if (str.includes('•') || str.includes('*')) return str;
  const clean = str.replace(/\D/g, '');
  if (!clean) return '••••••0000';
  const last4 = clean.slice(-4);
  return `••••••${last4}`;
};

// Lookup and fetch student by Roll Number against HOD registry (Live DB + Cache Fallback)
export const lookupStudentByRollAndName = async (rollNumber) => {
  if (!rollNumber) {
    return { success: false, error: 'Please enter your College Roll Number.' };
  }

  const cleanRoll = rollNumber.trim().toUpperCase();

  // 1. Try Live Backend Database lookup (checks prisma.student registry added by HOD)
  try {
    const res = await fetch('/api/student-attendance/verify-outpass-student', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rollNumber: cleanRoll })
    });

    const data = await res.json();
    if (res.ok && data.success && data.student) {
      // Cache student in directory for future offline access
      registerStudentInDirectory({
        rollNumber: data.student.rollNumber,
        name: data.student.name,
        section: data.student.section,
        semester: data.student.semester || null,
        department: data.student.department,
        studentMobile: data.student.studentMobile,
        parentMobile: data.student.parentMobile
      });
      return { success: true, student: data.student };
    } else if (data && data.message) {
      // Backend returned explicit validation message (e.g., student not found in HOD registry)
      return { success: false, error: data.message };
    }
  } catch (netErr) {
    console.warn('Backend student verification network error, falling back to local cache:', netErr);
  }

  // 2. Fallback to Local Client Directory Cache
  const dir = getStudentsDirectory();
  const studentByRoll = dir.find(s => s.rollNumber.toUpperCase() === cleanRoll);
  if (!studentByRoll) {
    return { 
      success: false, 
      error: `Roll Number "${cleanRoll}" not found in the student registry added by HOD. Please verify your roll number.` 
    };
  }

  return {
    success: true,
    student: {
      ...studentByRoll,
      maskedStudentMobile: maskPhoneNumber(studentByRoll.studentMobile),
      maskedParentMobile: maskPhoneNumber(studentByRoll.parentMobile),
    }
  };
};

export const fetchStudentByRoll = lookupStudentByRollAndName;

// Fallback lookup by roll number
export const lookupStudentByRoll = (rollNumber) => {
  if (!rollNumber) return null;
  const cleanRoll = rollNumber.trim().toUpperCase();
  const dir = getStudentsDirectory();
  const found = dir.find(s => s.rollNumber.toUpperCase() === cleanRoll);
  if (found) {
    return {
      ...found,
      maskedStudentMobile: maskPhoneNumber(found.studentMobile),
      maskedParentMobile: maskPhoneNumber(found.parentMobile),
    };
  }
  return null;
};

// Get all outpasses from storage (filtering out internal system config records)
export const getAllOutpasses = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    let list = JSON.parse(raw);
    const { filtered, changed } = purgeExpiredUnprocessedRequests(list);
    if (changed) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(filtered)); } catch (e) {}
    }
    const targetList = filtered;
    return targetList
      .filter(t => t && t.applicantType !== 'SYSTEM_CONFIG')
      .map(t => {
        if (t.applicantType === 'FACULTY' && (!t.department || t.department === 'General' || t.section === 'General' || t.section === 'Faculty')) {
          return {
            ...t,
            department: t.department && t.department !== 'General' ? t.department : 'Department of CSE(emerging Technologies)',
            section: t.section && t.section !== 'General' && t.section !== 'Faculty' ? t.section : 'Department of CSE(emerging Technologies)'
          };
        }
        return t;
      });
  } catch (e) {
    console.error('Failed to parse outpasses:', e);
    return [];
  }
};

// Save outpasses and notify listeners (both locally and to backend database)
export const saveOutpasses = async (tickets) => {
  // Preserve any SYSTEM_CONFIG tickets (e.g. mentor registry) currently in storage
  let toSave = Array.isArray(tickets) ? [...tickets] : [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const currentAll = raw ? JSON.parse(raw) : [];
    const systemConfigs = currentAll.filter(t => t && t.applicantType === 'SYSTEM_CONFIG');
    systemConfigs.forEach(sc => {
      if (!toSave.some(t => t.id === sc.id)) {
        toSave.push(sc);
      }
    });
  } catch (e) {}

  localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
  // Dispatch custom event for same-tab updates (filtered for normal consumers)
  window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: toSave.filter(t => t.applicantType !== 'SYSTEM_CONFIG') }));

  // Only send changed/active outpasses over the network.
  // Do NOT send the massive SYS_CONFIG_CERTIFICATES or SYS_FACULTY_MENTOR_REGISTRY
  // unless they were explicitly passed in tickets to be saved.
  const networkTickets = toSave.filter(t => {
    if (!t) return false;
    if (t.applicantType === 'SYSTEM_CONFIG') {
      return Array.isArray(tickets) && tickets.some(item => item && item.id === t.id);
    }
    return true;
  });

  // Send to backend database so other devices (Absent Controller, HOD, Watchman, Mentors) receive it instantly
  try {
    const res = await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache'
      },
      body: JSON.stringify({ tickets: networkTickets })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.tickets)) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data.tickets));
        
        // Sync mentor registry if present
        const sysMentor = data.tickets.find(t => t && t.id === 'SYS_FACULTY_MENTOR_REGISTRY' && t.applicantType === 'SYSTEM_CONFIG');
        if (sysMentor && sysMentor.data) {
          try {
            localStorage.setItem('lectra_faculty_mentors', JSON.stringify(sysMentor.data));
            window.dispatchEvent(new CustomEvent('lectra_mentors_updated', { detail: sysMentor.data }));
          } catch (e) {}
        }

        // Sync certificate requests from backend for cross-device visibility
        const sysCerts = data.tickets.find(t => t && t.id === 'SYS_CONFIG_CERTIFICATES' && t.applicantType === 'SYSTEM_CONFIG');
        if (sysCerts && sysCerts.requests && Array.isArray(sysCerts.requests)) {
          try {
            localStorage.setItem('lectra_certificate_requests', JSON.stringify(sysCerts.requests));
            window.dispatchEvent(new CustomEvent('lectra_certificates_updated', { detail: sysCerts.requests }));
          } catch (e) {}
        }

        window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: data.tickets.filter(t => t.applicantType !== 'SYSTEM_CONFIG') }));
        return data.tickets.filter(t => t.applicantType !== 'SYSTEM_CONFIG');
      }
    }
  } catch (e) {
    console.warn('Sync outpass network note:', e);
  }
  return toSave.filter(t => t.applicantType !== 'SYSTEM_CONFIG');
};

// Sync live outpasses from backend database across campus devices (Anti-Cached)
export const syncOutpassesFromBackend = async () => {
  try {
    const res = await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
      headers: {
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache'
      }
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.tickets)) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data.tickets));
        
        // Sync mentor registry if present
        const sysMentor = data.tickets.find(t => t && t.id === 'SYS_FACULTY_MENTOR_REGISTRY' && t.applicantType === 'SYSTEM_CONFIG');
        if (sysMentor && sysMentor.data) {
          try {
            localStorage.setItem('lectra_faculty_mentors', JSON.stringify(sysMentor.data));
            window.dispatchEvent(new CustomEvent('lectra_mentors_updated', { detail: sysMentor.data }));
          } catch (e) {}
        }

        // Sync certificate requests across all campus devices
        const sysCerts = data.tickets.find(t => t && t.id === 'SYS_CONFIG_CERTIFICATES');
        if (sysCerts && Array.isArray(sysCerts.requests)) {
          try {
            const cached = localStorage.getItem('lectra_certificate_requests');
            const localCerts = cached ? JSON.parse(cached) : [];
            const certMap = new Map();
            localCerts.forEach(c => { if (c && c.id) certMap.set(c.id, c); });
            sysCerts.requests.forEach(c => {
              if (c && c.id) {
                const prev = certMap.get(c.id) || {};
                certMap.set(c.id, { ...prev, ...c });
              }
            });
            const merged = Array.from(certMap.values());
            localStorage.setItem('lectra_certificate_requests', JSON.stringify(merged));
            window.dispatchEvent(new CustomEvent('lectra_certificates_updated', { detail: merged }));
          } catch (e) {}
        }

        // Sync office staff registry across all campus devices
        const sysOffice = data.tickets.find(t => t && t.id === SYS_CONFIG_OFFICE_STAFF_ID);
        if (sysOffice && Array.isArray(sysOffice.staff)) {
          try {
            localStorage.setItem(OFFICE_STAFF_CACHE_KEY, JSON.stringify(sysOffice.staff));
            // Also keep faculty metadata in sync
            const cachedMeta = localStorage.getItem('lectra_faculty_metadata');
            const localMeta = cachedMeta ? JSON.parse(cachedMeta) : [];
            const metaMap = new Map();
            localMeta.forEach(m => {
              const k = (m.empid || m.name || '').toLowerCase();
              if (k) metaMap.set(k, m);
            });
            sysOffice.staff.forEach(s => {
              const k = (s.empid || s.name || '').toLowerCase();
              if (k) metaMap.set(k, { ...metaMap.get(k), ...s });
            });
            localStorage.setItem('lectra_faculty_metadata', JSON.stringify(Array.from(metaMap.values())));
            window.dispatchEvent(new CustomEvent('lectra_office_staff_updated', { detail: sysOffice.staff }));
          } catch (e) {}
        }

        // Sync exam cell staff registry across all campus devices
        const sysExamCell = data.tickets.find(t => t && t.id === SYS_CONFIG_EXAM_CELL_STAFF_ID);
        if (sysExamCell && Array.isArray(sysExamCell.staff)) {
          try {
            localStorage.setItem(EXAM_CELL_STAFF_CACHE_KEY, JSON.stringify(sysExamCell.staff));
            const cachedMeta = localStorage.getItem('lectra_faculty_metadata');
            const localMeta = cachedMeta ? JSON.parse(cachedMeta) : [];
            const metaMap = new Map();
            localMeta.forEach(m => {
              const k = (m.empid || m.name || '').toLowerCase();
              if (k) metaMap.set(k, m);
            });
            sysExamCell.staff.forEach(s => {
              const k = (s.empid || s.name || '').toLowerCase();
              if (k) metaMap.set(k, { ...metaMap.get(k), ...s });
            });
            localStorage.setItem('lectra_faculty_metadata', JSON.stringify(Array.from(metaMap.values())));
            window.dispatchEvent(new CustomEvent('lectra_exam_cell_staff_updated', { detail: sysExamCell.staff }));
          } catch (e) {}
        }

        window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: data.tickets.filter(t => t.applicantType !== 'SYSTEM_CONFIG') }));
        return data.tickets.filter(t => t.applicantType !== 'SYSTEM_CONFIG');
      }
    }
  } catch (e) {
    // silent fallback to local storage
  }
  return getAllOutpasses();
};

// Check if the scheduled permission/leave time has passed
export const hasPermissionTimePassed = (ticket) => {
  if (!ticket) return false;
  // If already departed / sent out at gate, time has passed
  if (ticket.status === 'SENT_OUT' || ticket.status === 'FACULTY_OUT' || ticket.watchmanAction?.sentOut) {
    return true;
  }
  
  const now = new Date();
  const dateStr = ticket.date || ticket.appliedDate;
  if (!dateStr) return false;

  let year, month, day;
  if (dateStr.includes('-')) {
    const parts = dateStr.split('-');
    year = parseInt(parts[0], 10);
    month = parseInt(parts[1], 10) - 1;
    day = parseInt(parts[2], 10);
  } else if (dateStr.includes('/')) {
    const parts = dateStr.split('/');
    day = parseInt(parts[0], 10);
    month = parseInt(parts[1], 10) - 1;
    year = parseInt(parts[2], 10);
  } else {
    return false;
  }

  let hours = 23;
  let minutes = 59;
  const leaveTime = (ticket.leaveTime || '').trim();
  if (leaveTime && leaveTime.toLowerCase() !== 'full day') {
    const timeMatch = leaveTime.match(/(\d{1,2}):(\d{2})(?:\s*([AP]M))?/i);
    if (timeMatch) {
      hours = parseInt(timeMatch[1], 10);
      minutes = parseInt(timeMatch[2], 10);
      const meridiem = timeMatch[3] ? timeMatch[3].toUpperCase() : null;
      if (meridiem === 'PM' && hours < 12) hours += 12;
      if (meridiem === 'AM' && hours === 12) hours = 0;
    }
  }

  const permissionDateTime = new Date(year, month, day, hours, minutes, 0);
  return now >= permissionDateTime;
};

// Check if a ticket is delete-locked for HOD / Sub Admin (Only Super Admin can delete)
export const isTicketDeleteLockedForHod = (ticket) => {
  if (!ticket) return false;

  const isFaculty = ticket.applicantType === 'FACULTY';
  const isHodAccepted = ticket.hodAction?.granted === true || 
                        ticket.status === 'PERMISSION_GRANTED' || 
                        ticket.status === 'FACULTY_OUT' ||
                        ticket.status === 'SENT_OUT';

  if (isFaculty) {
    // Faculty: HOD accepted and current time crosses faculty taken permission time or already departed
    if (isHodAccepted && (hasPermissionTimePassed(ticket) || ticket.status === 'FACULTY_OUT' || ticket.status === 'SENT_OUT')) {
      return true;
    }
  } else {
    // Student: HOD gave permission and student is sent out
    const isSentOut = ticket.status === 'SENT_OUT' || ticket.watchmanAction?.sentOut === true;
    if (isHodAccepted && isSentOut) {
      return true;
    }
  }

  return false;
};

// Delete an individual outpass ticket (Role restricted: Only Super Admin can delete time-passed faculty permission or sent-out student)
export const deleteOutpassTicket = async (ticketId, userRole = null) => {
  const allTickets = getAllOutpasses();
  const ticket = allTickets.find(t => t.id === ticketId);
  
  if (userRole && userRole !== 'SUPER_ADMIN' && isTicketDeleteLockedForHod(ticket)) {
    throw new Error(
      ticket?.applicantType === 'FACULTY'
        ? 'Cannot delete accepted faculty permission after the scheduled permission time has passed. Only Super Admin can delete.'
        : 'Cannot delete student outpass after permission granted and student departed. Only Super Admin can delete.'
    );
  }

  const token = localStorage.getItem('token');
  const headers = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`/api/student-attendance/outpass/tickets/${encodeURIComponent(ticketId)}`, {
    method: 'DELETE',
    headers
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.message || 'Failed to delete permission ticket');
  }

  const data = await res.json();
  const updated = (data.success && Array.isArray(data.tickets)) 
    ? data.tickets 
    : allTickets.filter(t => t.id !== ticketId);

  localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: updated }));
  return updated;
};

// Clear completed (SENT_OUT) and rejected tickets (Super Admin restricted)
export const clearOldOutpasses = async (userRole = null) => {
  if (userRole && userRole !== 'SUPER_ADMIN') {
    throw new Error('Only Super Admin can bulk clear completed or departed tickets.');
  }

  const token = localStorage.getItem('token');
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch('/api/student-attendance/outpass/tickets/clear-old', {
    method: 'POST',
    headers
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData.message || 'Failed to clear old tickets');
  }

  const data = await res.json();
  const activeOnly = (data.success && Array.isArray(data.tickets))
    ? data.tickets
    : getAllOutpasses().filter(t => t.status !== 'SENT_OUT' && t.status !== 'REJECTED');

  localStorage.setItem(STORAGE_KEY, JSON.stringify(activeOnly));
  window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: activeOnly }));
  return activeOnly;
};

// Generate unique ticket ID
const generateTicketId = () => {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randomNum = Math.floor(1000 + Math.random() * 9000);
  return `NEC-OUT-${dateStr}-${randomNum}`;
};

// Create a new outpass request (Submitted by Student)
export const submitOutpassApplication = async ({
  rollNumber,
  studentName,
  section,
  semester = null,
  department,
  studentMobile,
  parentMobile,
  reason,
  destination,
  leaveTime = null
}) => {
  if (isAfter410PM()) {
    throw new Error('Applications closed: Students cannot submit leave or outpass requests after 4:10 PM.');
  }
  if (leaveTime && isPastTimeToday(leaveTime)) {
    throw new Error(`Cannot submit leave for a past time (${leaveTime}). Please select current or future time.`);
  }
  const now = new Date();
  const effectiveLeaveTime = leaveTime || now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  
  const newTicket = {
    id: generateTicketId(),
    rollNumber: rollNumber.trim().toUpperCase(),
    studentName,
    section,
    semester: semester || null,
    department: (department && department !== 'Engineering' && department !== 'General') ? department : resolveStudentDepartment({ department, section, rollNumber }),
    studentMobile,
    parentMobile,
    maskedStudentMobile: maskPhoneNumber(studentMobile),
    maskedParentMobile: maskPhoneNumber(parentMobile),
    reason,
    destination: destination || 'Home / Medical Emergency',
    leaveTime: effectiveLeaveTime,
    appliedAt: now.toISOString(),
    appliedDate: now.toLocaleDateString('en-GB'),
    appliedTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    
    // Status Flow:
    // 1. PENDING_PARENT_CALL: Student submitted -> Absent Controller needs to call parent
    // 2. FORWARDED_TO_HOD: Absent Controller called parent & confirmed -> HOD needs to grant permission
    // 3. PERMISSION_GRANTED: HOD granted permission -> Watchman can verify and release
    // 4. SENT_OUT: Watchman verified physical ID & released student -> Completed exit
    // 5. REJECTED: Rejected by Parent or HOD
    status: 'PENDING_PARENT_CALL',
    
    // Stage 1: Absent Controller Verification Details
    absentControllerAction: null,
    
    // Stage 2: HOD Approval Details
    hodAction: null,
    
    // Stage 3: Watchman Gate Release Details
    watchmanAction: null,
  };

  // 1. Instantly save to local storage
  const currentTickets = getAllOutpasses();
  const updatedLocal = [newTicket, ...currentTickets.filter(t => t.id !== newTicket.id)];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedLocal));
  window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: updatedLocal }));

  // 2. Directly sync to central database so Absent Controller, HOD, and Watchman devices receive it
  try {
    const res = await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache'
      },
      body: JSON.stringify({ tickets: [newTicket] })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.tickets)) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data.tickets));
        window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: data.tickets }));
      }
    }
  } catch (e) {
    console.warn('Network sync note on submit:', e);
  }

  return newTicket;
};

// Create a new Out of Block Movement Permission request (Submitted by Student at landing page)
export const submitBlockMovementApplication = async ({
  rollNumber,
  studentName,
  section,
  semester = null,
  department,
  presentBlock,
  destinationArea,
  reason,
  studentMobile,
  parentMobile,
  movementTime = null
}) => {
  if (isAfter410PM()) {
    throw new Error('Applications closed: Students cannot submit out of block movement requests after 4:10 PM.');
  }
  if (movementTime && isPastTimeToday(movementTime)) {
    throw new Error(`Cannot submit out of block movement for a past time (${movementTime}). Please select current or future time.`);
  }
  const now = new Date();
  const effectiveMovementTime = movementTime || now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
  const randomNum = Math.floor(1000 + Math.random() * 9000);
  
  const newTicket = {
    id: `NEC-BLK-${dateStr}-${randomNum}`,
    type: 'BLOCK_MOVEMENT',
    applicantType: 'STUDENT',
    permissionType: 'OUT_OF_BLOCK',
    rollNumber: rollNumber.trim().toUpperCase(),
    studentName,
    section,
    semester: semester || null,
    department: (department && department !== 'Engineering' && department !== 'General') ? department : resolveStudentDepartment({ department, section, rollNumber }),
    presentBlock: presentBlock?.trim() || 'Current Block',
    destinationArea: destinationArea?.trim() || 'Campus Area',
    destination: destinationArea?.trim() || 'Campus Area',
    reason: reason?.trim() || 'Academic work out of block',
    leaveTime: effectiveMovementTime,
    studentMobile: studentMobile || '',
    parentMobile: parentMobile || '',
    maskedStudentMobile: maskPhoneNumber(studentMobile),
    maskedParentMobile: maskPhoneNumber(parentMobile),
    appliedAt: now.toISOString(),
    appliedDate: now.toLocaleDateString('en-GB'),
    appliedTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    
    // Status Flow: Directly forwarded to HOD for approval (no parent call needed for intra-campus movement)
    status: 'FORWARDED_TO_HOD',
    absentControllerAction: {
      confirmed: true,
      calledAt: now.toISOString(),
      displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      displayDate: now.toLocaleDateString('en-GB'),
      remarks: 'Direct student request for intra-campus block movement. Routed to HOD for permission.',
      controllerName: 'System (Direct)',
      role: 'Direct'
    },
    hodAction: null,
    watchmanAction: null
  };

  // 1. Instantly save to local storage
  const currentTickets = getAllOutpasses();
  const updatedLocal = [newTicket, ...currentTickets.filter(t => t.id !== newTicket.id)];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedLocal));
  window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: updatedLocal }));

  // 2. Directly sync to central database so HOD receives it instantly
  try {
    const res = await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache'
      },
      body: JSON.stringify({ tickets: [newTicket] })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.tickets)) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data.tickets));
        window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: data.tickets }));
      }
    }
  } catch (e) {
    console.warn('Network sync note on block movement:', e);
  }

  return newTicket;
};

// Absent Controller or Faculty Mentor makes call to parent & takes confirmation
export const confirmParentAndForwardToHOD = (ticketId, { controllerName = 'Absent Controller', remarks = 'Parent confirmed permission over phone call.', role = null, section = null } = {}) => {
  const tickets = getAllOutpasses();
  const ticket = tickets.find(t => t.id === ticketId);
  if (!ticket) throw new Error('Outpass application not found');

  const now = new Date();
  const determinedRole = role || (controllerName?.toLowerCase().includes('mentor') ? 'Mentor' : 'Absent Controller');
  ticket.status = 'FORWARDED_TO_HOD';
  ticket.forwardedByName = controllerName;
  ticket.forwardedByRole = determinedRole;
  ticket.forwardedSection = section || ticket.section;
  ticket.absentControllerAction = {
    confirmed: true,
    calledAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    remarks,
    controllerName,
    role: determinedRole,
    section: ticket.forwardedSection
  };

  saveOutpasses(tickets);
  return ticket;
};

// Absent Controller or Faculty Mentor marks parent denied permission
export const rejectByAbsentController = (ticketId, { controllerName = 'Absent Controller', reason = 'Parent did not grant permission during call.', role = null, section = null } = {}) => {
  const tickets = getAllOutpasses();
  const ticket = tickets.find(t => t.id === ticketId);
  if (!ticket) throw new Error('Outpass application not found');

  const now = new Date();
  const determinedRole = role || (controllerName?.toLowerCase().includes('mentor') ? 'Mentor' : 'Absent Controller');
  ticket.status = 'REJECTED';
  ticket.rejectionStage = 'ABSENT_CONTROLLER';
  ticket.rejectionReason = reason;
  ticket.forwardedByName = controllerName;
  ticket.forwardedByRole = determinedRole;
  ticket.absentControllerAction = {
    confirmed: false,
    calledAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    remarks: reason,
    controllerName,
    role: determinedRole
  };

  saveOutpasses(tickets);
  return ticket;
};

// HOD or Sub-Admin grants permission (Sub Admin can approve directly without absent controller)
export const hodGrantOutpass = (ticketId, { hodName = 'Head of Department (HOD)', remarks = 'Permission Approved.', role = 'HOD' } = {}) => {
  const tickets = getAllOutpasses();
  const ticket = tickets.find(t => t.id === ticketId);
  if (!ticket) throw new Error('Outpass application not found');

  const now = new Date();
  ticket.status = 'PERMISSION_GRANTED';

  // If ticket was still in PENDING_PARENT_CALL, record that Sub Admin or HOD directly approved it
  if (!ticket.absentControllerAction || !ticket.absentControllerAction.confirmed) {
    ticket.absentControllerAction = {
      confirmed: true,
      calledAt: now.toISOString(),
      displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      displayDate: now.toLocaleDateString('en-GB'),
      remarks: `Directly approved by ${role === 'SUB_ADMIN' ? 'Sub Admin' : 'HOD'} (Absent Controller call step bypassed)`,
      controllerName: hodName,
      role: role === 'SUB_ADMIN' ? 'Sub Admin' : 'HOD'
    };
  }

  ticket.hodAction = {
    granted: true,
    approverRole: role,
    approvedAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    remarks,
    hodName
  };

  saveOutpasses(tickets);
  return ticket;
};

// Sub-Admin directly approves student request and routes straight to Security (no absent controller required)
export const subAdminGrantOutpass = (ticketId, { subAdminName = 'Sub Admin', remarks = 'Directly approved by Sub Admin and forwarded to Gate Security.' } = {}) => {
  return hodGrantOutpass(ticketId, {
    hodName: subAdminName,
    remarks,
    role: 'SUB_ADMIN'
  });
};

// Helper: Get canonical branch key for precise department isolation
export const getBranchKey = (deptStr = '', sectionStr = '', rollStr = '') => {
  const d = String(deptStr || '').toLowerCase();
  const s = String(sectionStr || '').toLowerCase();
  const r = String(rollStr || '').toUpperCase();

  // Emerging / AI / DS
  if (d.includes('emerging') || s.includes('emerging') || s.includes('csm') || s.includes('csd') || s.includes('cso') || s.includes('aiml') || s.includes('ai&ml') || s.includes('data science') || s.includes('cyber')) {
    return 'CSE_EMERGING';
  }

  // ECE
  if (d.includes('electronics') || d.includes('ece') || s.includes('ece') || s.includes('electronics')) {
    return 'ECE';
  }

  // EEE
  if (d.includes('electrical') || d.includes('eee') || s.includes('eee') || s.includes('electrical')) {
    return 'EEE';
  }

  // Mechanical
  if (d.includes('mechanical') || d.includes('mech') || s.includes('mech') || s.includes('mechanical')) {
    return 'MECH';
  }

  // Civil
  if (d.includes('civil') || s.includes('civil')) {
    return 'CIVIL';
  }

  // IT
  if (d.includes('information technology') || d === 'it' || s.includes('it 2nd') || s.includes('it 3rd') || s.includes('it 4th') || s.includes('it-a') || s.includes('it-b')) {
    return 'IT';
  }

  // General CSE
  if (d.includes('computer') || d.includes('cse') || s.includes('cse')) {
    return 'CSE';
  }

  // Roll Number branch code check (e.g. 21NE1A0401 -> 04 is ECE, 05 is CSE)
  const branchMatch = r.match(/^[0-9]{2}[A-Z0-9]{2}[15][A-Z]([0-9]{2})/);
  if (branchMatch) {
    const code = branchMatch[1];
    if (code === '01') return 'CIVIL';
    if (code === '02') return 'EEE';
    if (code === '03') return 'MECH';
    if (code === '04') return 'ECE';
    if (code === '05') return 'CSE';
    if (code === '12') return 'IT';
    if (['42', '44', '67', '66'].includes(code)) return 'CSE_EMERGING';
  }

  return d.replace(/^department of\s+/i, '').trim().toUpperCase() || 'UNKNOWN';
};

// Helper: Resolve student's true canonical department from their profile, section, and roll number
export const resolveStudentDepartment = ({ department = '', section = '', rollNumber = '' } = {}) => {
  if (rollNumber) {
    try {
      const dir = getStudentsDirectory();
      const match = dir.find(s => s.rollNumber && s.rollNumber.toUpperCase() === rollNumber.trim().toUpperCase());
      if (match?.department && match.department !== 'Engineering' && match.department !== 'General') {
        return match.department;
      }
    } catch (e) {}
  }
  const key = getBranchKey(department, section, rollNumber);
  switch (key) {
    case 'ECE': return 'Department of Electronics and Communication Engineering';
    case 'EEE': return 'Department of Electrical and Electronics Engineering';
    case 'MECH': return 'Department of Mechanical Engineering';
    case 'CIVIL': return 'Department of Civil Engineering';
    case 'IT': return 'Department of Information Technology';
    case 'CSE_EMERGING': return 'Department of CSE(emerging Technologies)';
    case 'CSE': return 'Department of Computer Science and Engineering';
    default:
      if (department && department !== 'Engineering' && department !== 'General') {
        return department;
      }
      return 'Department of Computer Science and Engineering';
  }
};

// Helper: Filter permission requests strictly by user's department for HOD, Sub Admin, and Absent Controller
export const isTicketInUserDepartment = (ticket, user) => {
  if (!ticket) return false;
  // Super Admin can view all department requests
  if (user?.role === 'SUPER_ADMIN') return true;
  if (!user || !user.department) return false;

  const userDept = user.department.trim();
  const ticketDept = (ticket.department || '').trim();

  // 1. Check directory cache to see if the student belongs to user department
  if (ticket.rollNumber) {
    try {
      const dir = getStudentsDirectory();
      const matched = dir.find(st => st.rollNumber && st.rollNumber.toUpperCase() === ticket.rollNumber.trim().toUpperCase());
      if (matched && matched.department) {
        const mDept = matched.department.trim();
        if (mDept.toLowerCase() === userDept.toLowerCase()) return true;
        const uKey = getBranchKey(userDept);
        const mKey = getBranchKey(mDept);
        if (uKey !== 'UNKNOWN' && uKey === mKey) return true;
      }
    } catch (e) {}
  }

  // 2. Primary Authority: The department of the HOD who added the student
  if (ticketDept && ticketDept !== 'Engineering' && ticketDept !== 'General') {
    if (ticketDept.toLowerCase() === userDept.toLowerCase()) {
      return true;
    }
    const userKey = getBranchKey(userDept);
    const ticketDeptKey = getBranchKey(ticketDept);
    if (userKey !== 'UNKNOWN' && userKey === ticketDeptKey) {
      return true;
    }
    return false;
  }

  // 2. Fallback only if ticket has NO department or generic department
  const userKey = getBranchKey(userDept);
  const fallbackKey = getBranchKey('', ticket.section, ticket.rollNumber);
  if (userKey !== 'UNKNOWN' && userKey === fallbackKey) {
    return true;
  }

  return false;
};

// HOD rejects outpass
export const hodRejectOutpass = (ticketId, { hodName = 'Head of Department (HOD)', reason = 'Permission Denied by HOD.' } = {}) => {
  const tickets = getAllOutpasses();
  const ticket = tickets.find(t => t.id === ticketId);
  if (!ticket) throw new Error('Outpass application not found');

  const now = new Date();
  ticket.status = 'REJECTED';
  ticket.rejectionStage = 'HOD';
  ticket.rejectionReason = reason;
  ticket.hodAction = {
    granted: false,
    approvedAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    remarks: reason,
    hodName
  };

  saveOutpasses(tickets);
  return ticket;
};

// Security Head verifies physical student ID and marks student Sent Out
export const watchmanReleaseStudent = (ticketId, { watchmanName = 'Campus Security Head', remarks = 'Physical College ID card verified. Student exited campus.' } = {}) => {
  const tickets = getAllOutpasses();
  const ticket = tickets.find(t => t.id === ticketId);
  if (!ticket) throw new Error('Outpass application not found');

  const now = new Date();
  ticket.status = 'SENT_OUT';
  ticket.watchmanAction = {
    sentOut: true,
    physicalIdVerified: true,
    exitTime: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    remarks,
    watchmanName
  };

  saveOutpasses(tickets);
  return ticket;
};

// Find outpasses by roll number or ticket ID
export const searchOutpasses = (query) => {
  if (!query) return [];
  const clean = query.trim().toUpperCase();
  const tickets = getAllOutpasses();
  return tickets.filter(t => 
    t.id.toUpperCase().includes(clean) || 
    t.rollNumber.toUpperCase().includes(clean) ||
    t.studentName.toUpperCase().includes(clean)
  );
};

// Get all outpass history for a specific student by roll number
export const getStudentOutpassHistory = (rollNumber) => {
  if (!rollNumber) return [];
  const clean = rollNumber.trim().toUpperCase();
  const tickets = getAllOutpasses();
  return tickets.filter(t => t.rollNumber && t.rollNumber.trim().toUpperCase() === clean)
    .sort((a, b) => new Date(b.appliedAt || 0) - new Date(a.appliedAt || 0));
};

// Subscribe to outpass store updates (with live cross-device backend polling)
export const subscribeToOutpasses = (callback) => {
  const handleCustom = (e) => callback(e.detail);
  const handleStorage = (e) => {
    if (e.key === STORAGE_KEY) {
      callback(getAllOutpasses());
    }
  };

  window.addEventListener('lectra_outpass_updated', handleCustom);
  window.addEventListener('storage', handleStorage);

  // Sync initially
  syncOutpassesFromBackend().then(callback);

  // Poll backend every 1.5 seconds for instant cross-device updates (Student -> Controller -> HOD -> Watchman)
  const pollInterval = setInterval(() => {
    syncOutpassesFromBackend().then(callback);
  }, 1500);

  return () => {
    window.removeEventListener('lectra_outpass_updated', handleCustom);
    window.removeEventListener('storage', handleStorage);
    clearInterval(pollInterval);
  };
};

// ==========================================
// FACULTY LEAVE & EARLY OUT SERVICE METHODS
// ==========================================

// Calculate faculty monthly leaves usage (Strict limit: 2 leaves per calendar month, no rollover)
// OD Permission: Does NOT cut regular permission count (2 permissions remain unaffected)
export const getFacultyMonthlyLeaveUsage = (facultyIdentifier, targetDateStr = null) => {
  if (!facultyIdentifier) {
    return { 
      count: 0, 
      limit: 2, 
      remaining: 2, 
      isLimitExceeded: false, 
      odCount: 0,
      isOdLimitExceeded: false,
      monthKey: '',
      message: '',
      odMessage: ''
    };
  }

  const cleanId = String(facultyIdentifier).trim().toLowerCase();
  const d = targetDateStr ? new Date(targetDateStr) : new Date();
  const year = isNaN(d.getFullYear()) ? new Date().getFullYear() : d.getFullYear();
  const month = isNaN(d.getMonth()) ? String(new Date().getMonth() + 1).padStart(2, '0') : String(d.getMonth() + 1).padStart(2, '0');
  const targetMonthKey = `${year}-${month}`; // e.g. "2026-10"

  const all = getAllOutpasses();
  const facultyMonthTickets = all.filter(t => {
    if (t.applicantType !== 'FACULTY' && t.applicantType !== 'HOD') return false;
    
    const matchesUser = 
      (t.facultyUserId && String(t.facultyUserId).trim().toLowerCase() === cleanId) ||
      (t.facultyName && String(t.facultyName).trim().toLowerCase() === cleanId) ||
      (t.facultyId && String(t.facultyId) === cleanId) ||
      (t.rollNumber && String(t.rollNumber).trim().toLowerCase() === cleanId);
    
    if (!matchesUser) return false;
    if (t.status === 'REJECTED') return false; // Rejected leaves do not consume quota

    // Determine the ticket's month (strictly based on leave date or applied date)
    const ticketDateStr = t.date || (t.appliedAt ? t.appliedAt.slice(0, 10) : '');
    const ticketMonthKey = ticketDateStr.slice(0, 7);

    return ticketMonthKey === targetMonthKey;
  });

  // Regular permissions (1-Hour & 4PM) - Max 2 per month
  const regularTickets = facultyMonthTickets.filter(t => t.type !== 'FACULTY_OD' && t.permissionType !== 'FACULTY_OD');
  const count = regularTickets.length;
  const limit = 2;
  const remaining = Math.max(0, limit - count);
  const isLimitExceeded = count >= limit;

  // On Duty (OD) permissions - Unlimited for all staff & faculty, strictly does not deduct from 2/month regular permissions
  const odTickets = facultyMonthTickets.filter(t => t.type === 'FACULTY_OD' || t.permissionType === 'FACULTY_OD');
  const odCount = odTickets.length;
  const isOdLimitExceeded = false; // OD permissions are unlimited and do not affect regular 2/month quota

  return {
    count,
    limit,
    remaining,
    isLimitExceeded,
    odCount,
    isOdLimitExceeded,
    monthKey: targetMonthKey,
    monthName: new Date(year, parseInt(month, 10) - 1, 1).toLocaleString('default', { month: 'long', year: 'numeric' }),
    tickets: facultyMonthTickets,
    regularTickets,
    odTickets,
    message: isLimitExceeded ? "your limit for leaves has been completed , consult principal." : "",
    odMessage: ""
  };
};

// Apply for Faculty / Staff Permission (One Hour, 4:00 PM, or OD Permission)
export const applyFacultyLeave = async ({
  facultyId,
  facultyUserId,
  facultyName,
  department = 'Department of CSE(emerging Technologies)',
  facultyType = 'TEACHING', // 'TEACHING' | 'NON_TEACHING' | 'OFFICE'
  type = 'FACULTY_ONE_HOUR', // 'FACULTY_ONE_HOUR' | 'FACULTY_4PM' | 'FACULTY_OD'
  date,
  leaveTime,
  purpose
}) => {
  if (!purpose || !purpose.trim()) {
    throw new Error('Please specify a valid and proper purpose for your request.');
  }

  const isOffice = facultyType === 'OFFICE';
  const selectedDate = date || new Date().toISOString().slice(0, 10);
  const cleanDepartment = (department && department !== 'General') ? department : (isOffice ? 'Administrative Office' : 'Department of CSE(emerging Technologies)');

  // Quota validation: only regular permissions (1-Hour & 4PM) are capped at 2 per month
  if (type !== 'FACULTY_OD') {
    const quota = getFacultyMonthlyLeaveUsage(facultyUserId || facultyName || facultyId, selectedDate);
    if (quota.isLimitExceeded) {
      throw new Error("your limit for leaves has been completed , consult principal.");
    }
  }

  // Determine final leave / out time
  let finalLeaveTime = leaveTime;
  if (type === 'FACULTY_4PM') {
    // 4 PM permission is fixed to 4:00 PM itself
    finalLeaveTime = '04:00 PM';
    // Faculty can apply the 4 PM permission anytime before 6:00 PM everyday
    const currentParts = getKolkataDateParts();
    const targetKey = normalizeDateKey(selectedDate);
    if (!targetKey || targetKey === currentParts.dateKey) {
      const currentMinutes = currentParts.hour * 60 + currentParts.minute;
      if (currentMinutes >= 18 * 60) {
        throw new Error('Applications closed: 4:00 PM permission requests cannot be submitted after 6:00 PM.');
      }
    } else if (targetKey < currentParts.dateKey) {
      throw new Error('Cannot submit permission for a past date.');
    }
  } else if (type === 'FACULTY_OD') {
    finalLeaveTime = leaveTime && leaveTime.trim() ? leaveTime.trim() : 'On Duty (Full Day)';
  }

  // Prevent selecting past departure time on today's date (4PM permission is allowed before 6:00 PM, OD is full-day)
  if (type !== 'FACULTY_OD' && type !== 'FACULTY_4PM' && finalLeaveTime && isPastTimeToday(finalLeaveTime, selectedDate)) {
    throw new Error(`Cannot submit permission for a past time (${finalLeaveTime}). Please select current or future time.`);
  } else if (type === 'FACULTY_ONE_HOUR') {
    if (!leaveTime || !leaveTime.trim()) {
      throw new Error('Please specify what time you need to be out for the 1-hour permission.');
    }
    finalLeaveTime = leaveTime.trim();
  } else if (!finalLeaveTime || !finalLeaveTime.trim()) {
    finalLeaveTime = '04:00 PM';
  }

  const now = new Date();
  const dateCompact = selectedDate.replace(/-/g, '');
  const randomNum = Math.floor(1000 + Math.random() * 9000);
  const prefix = isOffice 
    ? (type === 'FACULTY_4PM' ? 'NEC-OFF-4PM' : type === 'FACULTY_OD' ? 'NEC-OFF-OD' : 'NEC-OFF-1HR')
    : (type === 'FACULTY_4PM' ? 'NEC-FAC-4PM' : type === 'FACULTY_OD' ? 'NEC-FAC-OD' : 'NEC-FAC-1HR');
  const ticketId = `${prefix}-${dateCompact}-${randomNum}`;

  const newTicket = {
    id: ticketId,
    applicantType: isOffice ? 'OFFICE' : 'FACULTY',
    facultyType: isOffice ? 'OFFICE' : (facultyType || 'TEACHING'),
    type,
    permissionType: type,
    facultyId,
    facultyUserId: facultyUserId || '',
    facultyName: facultyName || (isOffice ? 'Office Staff' : 'Faculty Member'),
    department: cleanDepartment,
    date: selectedDate,
    leaveTime: finalLeaveTime,
    outTime: finalLeaveTime,
    purpose: purpose.trim(),
    reason: purpose.trim(),
    destination: type === 'FACULTY_4PM' ? 'Departure at 4:00 PM' : type === 'FACULTY_OD' ? 'On Duty (OD)' : '1-Hour Permission',
    rollNumber: facultyUserId || (isOffice ? 'OFFICE' : 'FACULTY'),
    studentName: facultyName || (isOffice ? 'Office Staff' : 'Faculty Member'),
    section: cleanDepartment,
    appliedAt: now.toISOString(),
    appliedDate: now.toLocaleDateString('en-GB'),
    appliedTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    
    // Status Flow: 
    // If Office staff: Goes directly to AO login (FORWARDED_TO_AO)
    // If Faculty / Non-Teaching: Goes to HOD (FORWARDED_TO_HOD)
    status: isOffice ? 'FORWARDED_TO_AO' : 'FORWARDED_TO_HOD',
    pendingReturn: false,
    returned: false,
    closed: false,
    inTime: null,
    hodAction: null,
    aoAction: null,
    watchmanAction: null
  };

  // Save locally and sync immediately to central database
  const currentTickets = getAllOutpasses();
  const updatedLocal = [newTicket, ...currentTickets.filter(t => t.id !== newTicket.id)];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedLocal));
  window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: updatedLocal }));

  try {
    const res = await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache'
      },
      body: JSON.stringify({ tickets: [newTicket] })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.tickets)) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data.tickets));
        window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: data.tickets }));
      }
    }
  } catch (e) {
    console.warn('Network sync note on faculty leave submit:', e);
  }

  return newTicket;
};

// HOD / Super Admin marks one of a faculty member's monthly permissions as completed
// (e.g. permission taken offline). Stored as a regular faculty ticket so it is counted
// in the faculty member's 2-per-month quota and shown in their permission history.
export const MANUAL_PERMISSION_TYPE = 'FACULTY_MANUAL_PERMISSION';

// Permission types that can be marked (same as what faculty apply for)
export const MANUAL_PERMISSION_KINDS = [
  { value: 'FACULTY_ONE_HOUR', label: '1-Hour Permission' },
  { value: 'FACULTY_4PM', label: '4:00 PM Permission' },
  { value: 'FACULTY_OD', label: 'Official Duty (OD)' },
];
export const getManualPermissionLabel = (ticket) =>
  (MANUAL_PERMISSION_KINDS.find(k => k.value === ticket?.permissionType) || {}).label || 'Permission';

export const markFacultyPermissionCompleted = async ({ faculty, permissionKind, date, reason, markedBy }) => {
  if (!faculty || !faculty.userId) throw new Error('Please select a faculty member.');
  if (!MANUAL_PERMISSION_KINDS.some(k => k.value === permissionKind)) throw new Error('Please select the type of permission.');
  if (!date) throw new Error('Please select the permission date.');
  if (!reason || !reason.trim()) throw new Error('Please enter the reason.');

  const todayKey = new Date().toISOString().slice(0, 10);
  if (date > todayKey) throw new Error('Permission date cannot be in the future.');

  const quota = getFacultyMonthlyLeaveUsage(faculty.userId, date);
  // OD is unlimited and does not count towards the 2-per-month quota
  if (permissionKind !== 'FACULTY_OD' && quota.isLimitExceeded) {
    throw new Error(`${faculty.name} has already used ${quota.count} / ${quota.limit} permissions for ${quota.monthName}.`);
  }

  const now = new Date();
  const randomNum = Math.floor(1000 + Math.random() * 9000);
  const newTicket = {
    id: `NEC-MAN-${date.replace(/-/g, '')}-${randomNum}`,
    type: MANUAL_PERMISSION_TYPE,
    // permissionType carries the real kind so quota counting treats OD as OD
    permissionType: permissionKind,
    applicantType: 'FACULTY',
    facultyId: faculty.id != null ? String(faculty.id) : undefined,
    facultyUserId: faculty.userId,
    facultyName: faculty.name,
    department: faculty.department,
    section: faculty.department,
    date,
    leaveTime: permissionKind === 'FACULTY_4PM' ? '04:00 PM' : permissionKind === 'FACULTY_OD' ? 'On Duty' : 'Marked complete',
    purpose: reason.trim(),
    reason: reason.trim(),
    destination: `Marked complete by ${markedBy?.role === 'SUPER_ADMIN' ? 'Super Admin' : 'HOD'}`,
    appliedAt: now.toISOString(),
    appliedDate: now.toLocaleDateString('en-GB'),
    appliedTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    status: 'COMPLETED',
    manualEntry: {
      markedByName: markedBy?.name || '',
      markedByUserId: markedBy?.userId || '',
      markedByRole: markedBy?.role || '',
      markedAt: now.toISOString(),
    },
  };

  const res = await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
    body: JSON.stringify({ tickets: [newTicket] }),
  });
  if (!res.ok) throw new Error('Could not save. Please check your connection and try again.');
  const data = await res.json();
  if (data.success && Array.isArray(data.tickets)) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data.tickets));
    window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: data.tickets.filter(t => t.applicantType !== 'SYSTEM_CONFIG') }));
  }
  return newTicket;
};

// HOD applies for Leave / Permission (One Hour, 4:00 PM, or OD Permission)
// Routes directly to AO (Administrative Officer)
export const applyHodLeave = async ({
  hodUserId,
  hodName,
  department = 'Department of CSE(emerging Technologies)',
  type = 'FACULTY_ONE_HOUR', // 'FACULTY_ONE_HOUR' | 'FACULTY_4PM' | 'FACULTY_OD'
  date,
  leaveTime,
  purpose
}) => {
  if (!purpose || !purpose.trim()) {
    throw new Error('Please specify a valid and proper purpose for your request.');
  }

  const selectedDate = date || new Date().toISOString().slice(0, 10);
  const cleanDepartment = (department && department !== 'General') ? department : 'Department of CSE(emerging Technologies)';

  // Quota validation for HOD: only regular permissions (1-Hour & 4PM) are capped at 2 per month
  if (type !== 'FACULTY_OD') {
    const quota = getFacultyMonthlyLeaveUsage(hodUserId || hodName || 'HOD', selectedDate);
    if (quota.isLimitExceeded) {
      throw new Error("your limit for leaves has been completed , consult principal.");
    }
  }

  let finalLeaveTime = leaveTime;
  if (type === 'FACULTY_4PM') {
    finalLeaveTime = '04:00 PM';
  } else if (type === 'FACULTY_OD') {
    finalLeaveTime = leaveTime && leaveTime.trim() ? leaveTime.trim() : 'On Duty (Full Day)';
  } else if (type === 'FACULTY_ONE_HOUR') {
    if (!leaveTime || !leaveTime.trim()) {
      throw new Error('Please specify what time you need to be out for the 1-hour permission.');
    }
    finalLeaveTime = leaveTime.trim();
  } else if (!finalLeaveTime || !finalLeaveTime.trim()) {
    finalLeaveTime = '04:00 PM';
  }

  const now = new Date();
  const dateCompact = selectedDate.replace(/-/g, '');
  const randomNum = Math.floor(1000 + Math.random() * 9000);
  const prefix = type === 'FACULTY_4PM' ? 'NEC-HOD-4PM' : type === 'FACULTY_OD' ? 'NEC-HOD-OD' : 'NEC-HOD-1HR';
  const ticketId = `${prefix}-${dateCompact}-${randomNum}`;

  const newTicket = {
    id: ticketId,
    applicantType: 'HOD',
    type,
    permissionType: type,
    facultyId: hodUserId || 'HOD',
    facultyUserId: hodUserId || 'HOD',
    facultyName: hodName || 'Head of Department (HOD)',
    department: cleanDepartment,
    date: selectedDate,
    leaveTime: finalLeaveTime,
    outTime: finalLeaveTime,
    purpose: purpose.trim(),
    reason: purpose.trim(),
    destination: type === 'FACULTY_4PM' ? 'Departure at 4:00 PM' : type === 'FACULTY_OD' ? 'On Duty (OD)' : '1-Hour Permission',
    rollNumber: hodUserId || 'HOD',
    studentName: hodName || 'Head of Department (HOD)',
    section: cleanDepartment,
    appliedAt: now.toISOString(),
    appliedDate: now.toLocaleDateString('en-GB'),
    appliedTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    
    // Status Flow for HOD:
    // 1. FORWARDED_TO_AO: HOD submitted -> Routes to AO login
    // 2. PERMISSION_GRANTED: AO accepted & forwarded to Security/Watchman
    status: 'FORWARDED_TO_AO',
    pendingReturn: false,
    returned: false,
    closed: false,
    inTime: null,
    aoAction: null,
    watchmanAction: null
  };

  const currentTickets = getAllOutpasses();
  const updatedLocal = [newTicket, ...currentTickets.filter(t => t.id !== newTicket.id)];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedLocal));
  window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: updatedLocal }));

  try {
    const res = await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache'
      },
      body: JSON.stringify({ tickets: [newTicket] })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.tickets)) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data.tickets));
        window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: data.tickets }));
      }
    }
  } catch (e) {
    console.warn('Network sync note on HOD leave submit:', e);
  }

  return newTicket;
};

// Office Staff applies for Leave / Permission (One Hour, 4:00 PM, or OD Permission)
// Routes directly to AO (Administrative Officer), who accepts and forwards to Security
export const applyOfficeLeave = async ({
  officeUserId,
  officeName,
  staffUserId,
  staffName,
  department = 'Administrative Office',
  type = 'FACULTY_ONE_HOUR', // 'FACULTY_ONE_HOUR' | 'FACULTY_4PM' | 'FACULTY_OD'
  date,
  leaveTime,
  purpose
}) => {
  if (!purpose || !purpose.trim()) {
    throw new Error('Please specify a valid and proper purpose for your request.');
  }

  const finalUserId = officeUserId || staffUserId || 'OFFICE';
  const finalName = officeName || staffName || 'Office Staff Member';
  const selectedDate = date || new Date().toISOString().slice(0, 10);
  const cleanDepartment = (department && department !== 'General') ? department : 'Administrative Office';

  // Quota validation: only regular permissions (1-Hour & 4PM) are capped at 2 per month
  if (type !== 'FACULTY_OD') {
    const quota = getFacultyMonthlyLeaveUsage(finalUserId || finalName || 'OFFICE', selectedDate);
    if (quota.isLimitExceeded) {
      throw new Error("your limit for leaves has been completed , consult principal.");
    }
  }

  let finalLeaveTime = leaveTime;
  if (type === 'FACULTY_4PM') {
    finalLeaveTime = '04:00 PM';
  } else if (type === 'FACULTY_OD') {
    finalLeaveTime = leaveTime && leaveTime.trim() ? leaveTime.trim() : 'On Duty (Full Day)';
  } else if (type === 'FACULTY_ONE_HOUR') {
    if (!leaveTime || !leaveTime.trim()) {
      throw new Error('Please specify what time you need to be out for the 1-hour permission.');
    }
    finalLeaveTime = leaveTime.trim();
  } else if (!finalLeaveTime || !finalLeaveTime.trim()) {
    finalLeaveTime = '04:00 PM';
  }

  const now = new Date();
  const dateCompact = selectedDate.replace(/-/g, '');
  const randomNum = Math.floor(1000 + Math.random() * 9000);
  const prefix = type === 'FACULTY_4PM' ? 'NEC-OFF-4PM' : type === 'FACULTY_OD' ? 'NEC-OFF-OD' : 'NEC-OFF-1HR';
  const ticketId = `${prefix}-${dateCompact}-${randomNum}`;

  const newTicket = {
    id: ticketId,
    applicantType: 'OFFICE',
    facultyType: 'OFFICE',
    type,
    permissionType: type,
    facultyId: finalUserId,
    facultyUserId: finalUserId,
    facultyName: finalName,
    department: cleanDepartment,
    date: selectedDate,
    leaveTime: finalLeaveTime,
    outTime: finalLeaveTime,
    purpose: purpose.trim(),
    reason: purpose.trim(),
    destination: type === 'FACULTY_4PM' ? 'Departure at 4:00 PM' : type === 'FACULTY_OD' ? 'On Duty (OD)' : '1-Hour Permission',
    rollNumber: finalUserId,
    studentName: finalName,
    section: cleanDepartment,
    appliedAt: now.toISOString(),
    appliedDate: now.toLocaleDateString('en-GB'),
    appliedTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    
    // Status Flow for Office Staff:
    // 1. FORWARDED_TO_AO: Submitted -> Routes directly to AO login
    // 2. PERMISSION_GRANTED: AO accepted & forwarded to Security/Watchman
    status: 'FORWARDED_TO_AO',
    pendingReturn: false,
    returned: false,
    closed: false,
    inTime: null,
    hodAction: null,
    aoAction: null,
    watchmanAction: null
  };

  const currentTickets = getAllOutpasses();
  const updatedLocal = [newTicket, ...currentTickets.filter(t => t.id !== newTicket.id)];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedLocal));
  window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: updatedLocal }));

  try {
    const res = await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache'
      },
      body: JSON.stringify({ tickets: [newTicket] })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.tickets)) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data.tickets));
        window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: data.tickets }));
      }
    }
  } catch (e) {
    console.warn('Network sync note on Office staff leave submit:', e);
  }

  return newTicket;
};

// AO (Administrative Officer) accepts HOD Leave & forwards to Security for gate clearance
export const aoApproveHodLeave = (ticketId, { aoName = 'Administrative Officer (AO)', remarks = 'Permission accepted by AO. Forwarded to campus security.' } = {}) => {
  const tickets = getAllOutpasses();
  const ticket = tickets.find(t => t.id === ticketId);
  if (!ticket) throw new Error('Leave application not found');

  const now = new Date();
  ticket.status = 'PERMISSION_GRANTED'; // Transferred to Security
  ticket.aoAction = {
    granted: true,
    approvedAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    remarks,
    aoName
  };

  saveOutpasses(tickets);
  return ticket;
};

// AO rejects HOD Leave
export const aoRejectHodLeave = (ticketId, { aoName = 'Administrative Officer (AO)', reason = 'Permission denied by AO.' } = {}) => {
  const tickets = getAllOutpasses();
  const ticket = tickets.find(t => t.id === ticketId);
  if (!ticket) throw new Error('Leave application not found');

  const now = new Date();
  ticket.status = 'REJECTED';
  ticket.rejectionStage = 'AO';
  ticket.rejectionReason = reason;
  ticket.aoAction = {
    granted: false,
    approvedAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    remarks: reason,
    aoName
  };

  saveOutpasses(tickets);
  return ticket;
};

// HOD accepts Faculty Leave / Early Out & forwards to Watchman role login
export const hodApproveFacultyLeave = async (ticketId, { hodName = 'Head of Department (HOD)', remarks = 'Accepted and forwarded to watchman login.', timeToLeave = null } = {}) => {
  const tickets = getAllOutpasses();
  const ticket = tickets.find(t => t.id === ticketId);
  if (!ticket) throw new Error('Leave application not found');

  const now = new Date();
  ticket.status = 'PERMISSION_GRANTED';
  if (timeToLeave) {
    ticket.leaveTime = timeToLeave;
    ticket.outTime = timeToLeave;
  }

  const isOneHour = ticket.type === 'FACULTY_ONE_HOUR';
  const typeDesc = isOneHour ? `1-hour permission (Out: ${ticket.leaveTime})` : '4:00 PM permission';

  ticket.hodAction = {
    granted: true,
    approvedAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    remarks: remarks || `Permission accepted for ${typeDesc}. Forwarded to security.`,
    hodName,
    timeToLeave: ticket.leaveTime
  };

  await saveOutpasses(tickets);
  return ticket;
};

// Security Head marks faculty or HOD departed at the gate
// - For 4 PM / OD: ticket is completed and closed immediately upon sending out
// - For 1-Hour: ticket is marked FACULTY_OUT (pending return to college)
export const watchmanReleaseFaculty = (ticketId, { watchmanName = 'Campus Security Head', remarks = '' } = {}) => {
  const tickets = getAllOutpasses();
  const ticket = tickets.find(t => t.id === ticketId);
  if (!ticket) throw new Error('Gate pass not found');

  const now = new Date();
  const isOneHour = ticket.type === 'FACULTY_ONE_HOUR';
  const personRole = ticket.applicantType === 'HOD' ? 'HOD' : 'Faculty';

  if (isOneHour) {
    // 1-Hour Permission: Leaves campus, return is pending
    ticket.status = 'FACULTY_OUT';
    ticket.pendingReturn = true;
    ticket.returned = false;
    ticket.closed = false;
    ticket.watchmanAction = {
      sentOut: true,
      physicalIdVerified: false,
      finalSlipGenerated: true,
      exitTime: now.toISOString(),
      displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      displayDate: now.toLocaleDateString('en-GB'),
      remarks: remarks || `${personRole} departed campus on 1-hour permission. Return to college pending.`,
      watchmanName
    };
  } else {
    // 4 PM Permission or On Duty (OD): No return required, closed immediately upon departure
    ticket.status = 'SENT_OUT';
    ticket.pendingReturn = false;
    ticket.returned = false;
    ticket.closed = true;
    ticket.watchmanAction = {
      sentOut: true,
      physicalIdVerified: false,
      finalSlipGenerated: true,
      exitTime: now.toISOString(),
      displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      displayDate: now.toLocaleDateString('en-GB'),
      remarks: remarks || (ticket.type === 'FACULTY_OD' 
        ? `${personRole} departed campus for On Duty (OD). Ticket closed.`
        : `${personRole} departed campus for 4 PM permission. Ticket closed.`),
      watchmanName,
      closed: true
    };
  }

  saveOutpasses(tickets);
  return ticket;
};

// Security enters the In-Time when faculty returns to college on 1-Hour Permission
// Closes the ticket and notifies HOD
export const watchmanRecordFacultyInTime = (ticketId, { inTime = null, watchmanName = 'Campus Security Head', remarks = 'Faculty entered back into college within permission time.' } = {}) => {
  const tickets = getAllOutpasses();
  const ticket = tickets.find(t => t.id === ticketId);
  if (!ticket) throw new Error('Faculty permission ticket not found');

  const now = new Date();
  const formattedInTime = inTime && inTime.trim() 
    ? inTime.trim() 
    : now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  ticket.status = 'SENT_OUT';
  ticket.pendingReturn = false;
  ticket.returned = true;
  ticket.closed = true;
  ticket.inTime = formattedInTime;
  ticket.inTimeRecordedAt = now.toISOString();
  ticket.inTimeRecordedBy = watchmanName;
  ticket.hodNotified = true;
  ticket.hodNotification = {
    id: `notif-${ticket.id}-${Date.now()}`,
    ticketId: ticket.id,
    facultyName: ticket.facultyName || ticket.studentName,
    facultyUserId: ticket.facultyUserId,
    department: ticket.department,
    outTime: ticket.watchmanAction?.displayTime || ticket.leaveTime,
    inTime: formattedInTime,
    date: ticket.date || ticket.appliedDate,
    timestamp: now.toISOString(),
    message: `Faculty ${ticket.facultyName || ticket.studentName} has entered back into college at ${formattedInTime}. 1-Hour permission closed.`,
    unread: true
  };

  if (!ticket.watchmanAction) {
    ticket.watchmanAction = { sentOut: true };
  }
  ticket.watchmanAction.inTime = formattedInTime;
  ticket.watchmanAction.inTimeRecordedAt = now.toISOString();
  ticket.watchmanAction.inTimeRecordedBy = watchmanName;
  ticket.watchmanAction.returnRemarks = remarks;
  ticket.watchmanAction.closed = true;

  saveOutpasses(tickets);
  window.dispatchEvent(new CustomEvent('lectra_faculty_returned', { detail: ticket }));
  return ticket;
};

// Mark HOD return notification as read / dismissed
export const markHodNotificationRead = (ticketId) => {
  const tickets = getAllOutpasses();
  const ticket = tickets.find(t => t.id === ticketId);
  if (ticket && ticket.hodNotification) {
    ticket.hodNotification.unread = false;
    saveOutpasses(tickets);
  }
  return tickets;
};

// Clear / dismiss all HOD return notifications
export const clearAllHodReturnNotifications = () => {
  const tickets = getAllOutpasses();
  let changed = false;
  tickets.forEach(t => {
    if (t.hodNotification && t.hodNotification.unread) {
      t.hodNotification.unread = false;
      changed = true;
    }
  });
  if (changed) {
    saveOutpasses(tickets);
  }
  return tickets;
};

// Get faculty leave history for a specific faculty member
export const getFacultyLeaveHistory = (facultyIdentifier) => {
  if (!facultyIdentifier) return [];
  const cleanId = String(facultyIdentifier).trim().toLowerCase();
  const all = getAllOutpasses();
  return all.filter(t => {
    if (t.applicantType !== 'FACULTY' && t.applicantType !== 'HOD') return false;
    return (
      (t.facultyUserId && String(t.facultyUserId).trim().toLowerCase() === cleanId) ||
      (t.facultyName && String(t.facultyName).trim().toLowerCase() === cleanId) ||
      (t.facultyId && String(t.facultyId) === cleanId) ||
      (t.rollNumber && String(t.rollNumber).trim().toLowerCase() === cleanId)
    );
  }).sort((a, b) => new Date(b.appliedAt || 0) - new Date(a.appliedAt || 0));
};

// ==========================================
// FACULTY MENTORSHIP & SECTION ASSIGNMENT SYSTEM
// ==========================================

export const MENTOR_REGISTRY_KEY = 'lectra_faculty_mentors';
export const SYS_CONFIG_MENTOR_ID = 'SYS_FACULTY_MENTOR_REGISTRY';

// Get current faculty mentor registry
export const getFacultyMentorRegistry = () => {
  try {
    const raw = localStorage.getItem(MENTOR_REGISTRY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (e) {}

  // Fallback: check raw tickets in storage for SYS_CONFIG_MENTOR_ID
  try {
    const rawStorage = localStorage.getItem(STORAGE_KEY);
    if (rawStorage) {
      const all = JSON.parse(rawStorage);
      const sys = Array.isArray(all) && all.find(t => t && t.id === SYS_CONFIG_MENTOR_ID);
      if (sys && sys.data) return sys.data;
    }
  } catch (e) {}

  return { facultyAssignments: {}, sectionMentors: {} };
};

// Save faculty mentor registry and persist to backend system setting
export const saveFacultyMentorRegistry = async (registry) => {
  try {
    localStorage.setItem(MENTOR_REGISTRY_KEY, JSON.stringify(registry));
    window.dispatchEvent(new CustomEvent('lectra_mentors_updated', { detail: registry }));
  } catch (e) {}

  // Upsert into storage so it persists to database through /outpass/tickets
  try {
    const rawStorage = localStorage.getItem(STORAGE_KEY);
    let all = rawStorage ? JSON.parse(rawStorage) : [];
    if (!Array.isArray(all)) all = [];

    const sysIndex = all.findIndex(t => t && t.id === SYS_CONFIG_MENTOR_ID);
    const sysRecord = {
      id: SYS_CONFIG_MENTOR_ID,
      applicantType: 'SYSTEM_CONFIG',
      data: registry,
      updatedAt: new Date().toISOString()
    };

    if (sysIndex >= 0) {
      all[sysIndex] = sysRecord;
    } else {
      all.push(sysRecord);
    }

    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));

    // Send to backend database
    await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache'
      },
      body: JSON.stringify({ tickets: all })
    });
  } catch (e) {
    console.warn('Sync mentor registry note:', e);
  }

  return registry;
};

// Check if a faculty user already has an assigned section
export const getFacultyAssignedSection = (facultyUser) => {
  if (!facultyUser) return null;
  const registry = getFacultyMentorRegistry();
  const key1 = facultyUser.userId ? String(facultyUser.userId).trim().toLowerCase() : '';
  const key2 = facultyUser.id ? String(facultyUser.id).trim().toLowerCase() : '';
  const key3 = (facultyUser.name || '').trim().toLowerCase();

  const fa = registry.facultyAssignments || {};
  let found = null;

  for (const [key, assignment] of Object.entries(fa)) {
    if (!assignment) continue;
    const aKey = String(key).trim().toLowerCase();
    const aUserId = assignment.facultyUserId ? String(assignment.facultyUserId).trim().toLowerCase() : '';
    const aId = assignment.facultyId ? String(assignment.facultyId).trim().toLowerCase() : '';
    const aName = assignment.facultyName ? String(assignment.facultyName).trim().toLowerCase() : '';

    if (
      (key1 && (aKey === key1 || aUserId === key1)) ||
      (key2 && (aKey === key2 || aId === key2)) ||
      (key3 && (aKey === key3 || aName === key3))
    ) {
      found = assignment;
      break;
    }
  }

  if (found && found.section) {
    return found;
  }

  // Also check sectionMentors
  const sm = registry.sectionMentors || {};
  for (const [secName, mentorInfo] of Object.entries(sm)) {
    if (!mentorInfo) continue;
    const mUserId = mentorInfo.facultyUserId ? String(mentorInfo.facultyUserId).trim().toLowerCase() : '';
    const mId = mentorInfo.facultyId ? String(mentorInfo.facultyId).trim().toLowerCase() : '';
    const mName = mentorInfo.facultyName ? String(mentorInfo.facultyName).trim().toLowerCase() : '';

    if (
      (key1 && mUserId === key1) ||
      (key2 && mId === key2) ||
      (key3 && mName === key3)
    ) {
      return {
        section: secName,
        department: mentorInfo.department,
        facultyName: mentorInfo.facultyName,
        facultyUserId: mentorInfo.facultyUserId,
        facultyId: mentorInfo.facultyId,
        assignedBy: mentorInfo.assignedBy || 'FACULTY',
        lockedForFaculty: true
      };
    }
  }

  return null;
};

// Faculty by himself/herself can assign themselves ONLY ONCE. Cannot change once assigned!
export const assignFacultyMentorByFaculty = async (facultyUser, section) => {
  if (!facultyUser) throw new Error('Faculty details are required.');
  if (!section || !section.trim()) throw new Error('Please select a valid section.');

  const existing = getFacultyAssignedSection(facultyUser);
  if (existing && existing.section) {
    throw new Error(`You have already assigned yourself to Section ${existing.section}. Mentorship assignment is locked.`);
  }

  const registry = getFacultyMentorRegistry();
  if (!registry.facultyAssignments) registry.facultyAssignments = {};
  if (!registry.sectionMentors) registry.sectionMentors = {};

  const cleanSection = section.trim();
  const facultyKey = facultyUser.userId || facultyUser.id || facultyUser.name;

  const assignment = {
    facultyId: facultyUser.id || null,
    facultyUserId: facultyUser.userId || null,
    facultyName: facultyUser.name || '',
    department: facultyUser.department || '',
    section: cleanSection,
    assignedAt: new Date().toISOString(),
    assignedBy: 'FACULTY',
    lockedForFaculty: true
  };

  registry.facultyAssignments[facultyKey] = assignment;
  registry.sectionMentors[cleanSection] = assignment;

  await saveFacultyMentorRegistry(registry);
  return assignment;
};

// HOD can view and can change / override / re-assign mentorship for any section or faculty
export const assignFacultyMentorByHod = async ({ facultyId, facultyUserId, facultyName, department, section }) => {
  if (!section || !section.trim()) throw new Error('Section name is required.');
  if (!facultyName || !facultyName.trim()) throw new Error('Faculty name is required.');

  const registry = getFacultyMentorRegistry();
  if (!registry.facultyAssignments) registry.facultyAssignments = {};
  if (!registry.sectionMentors) registry.sectionMentors = {};

  const cleanSection = section.trim();
  const facultyKey = facultyUserId || facultyId || facultyName.trim();

  // If this faculty was previously assigned to another section, clean up old section mapping
  for (const [sec, info] of Object.entries(registry.sectionMentors)) {
    if (!info) continue;
    const matchUserId = facultyUserId && info.facultyUserId && String(info.facultyUserId).toLowerCase() === String(facultyUserId).toLowerCase();
    const matchId = facultyId && info.facultyId && String(info.facultyId) === String(facultyId);
    const matchName = info.facultyName && String(info.facultyName).trim().toLowerCase() === String(facultyName).trim().toLowerCase();
    if (matchUserId || matchId || matchName) {
      delete registry.sectionMentors[sec];
    }
  }

  const assignment = {
    facultyId: facultyId || null,
    facultyUserId: facultyUserId || null,
    facultyName: facultyName.trim(),
    department: department || '',
    section: cleanSection,
    assignedAt: new Date().toISOString(),
    assignedBy: 'HOD',
    lockedForFaculty: true // Locked for the faculty from their login
  };

  registry.facultyAssignments[facultyKey] = assignment;
  registry.sectionMentors[cleanSection] = assignment;

  await saveFacultyMentorRegistry(registry);
  return assignment;
};

// HOD can remove a mentor assignment from a section
export const removeFacultyMentorByHod = async (sectionName) => {
  const registry = getFacultyMentorRegistry();
  if (!registry.sectionMentors) registry.sectionMentors = {};
  if (!registry.facultyAssignments) registry.facultyAssignments = {};

  const cleanSec = (sectionName || '').trim();
  const existing = registry.sectionMentors[cleanSec];
  if (existing) {
    const key = existing.facultyUserId || existing.facultyId || existing.facultyName;
    if (key && registry.facultyAssignments[key]) {
      delete registry.facultyAssignments[key];
    }
    delete registry.sectionMentors[cleanSec];
  }

  await saveFacultyMentorRegistry(registry);
  return true;
};

// Subscribe to mentor registry updates across tabs/sync
export const subscribeToMentors = (callback) => {
  const handler = (e) => {
    callback(e.detail || getFacultyMentorRegistry());
  };
  window.addEventListener('lectra_mentors_updated', handler);
  return () => window.removeEventListener('lectra_mentors_updated', handler);
};

// ==========================================
// STUDENT CERTIFICATE REQUESTS SERVICE
// Routed to OFFICE login role
// ==========================================
const CERT_STORAGE_KEY = 'lectra_certificate_requests';
const SYS_CONFIG_CERT_ID = 'SYS_CONFIG_CERTIFICATES';

export const getAllCertificateRequests = () => {
  try {
    const cached = localStorage.getItem(CERT_STORAGE_KEY);
    let localCerts = cached ? JSON.parse(cached) : [];
    
    // Read raw tickets storage directly (getAllOutpasses filters out SYSTEM_CONFIG)
    const rawOutpasses = localStorage.getItem(STORAGE_KEY);
    if (rawOutpasses) {
      try {
        const allTickets = JSON.parse(rawOutpasses);
        if (Array.isArray(allTickets)) {
          const syncTicket = allTickets.find(t => t && t.id === SYS_CONFIG_CERT_ID);
          if (syncTicket && Array.isArray(syncTicket.requests)) {
            const certMap = new Map();
            localCerts.forEach(c => { if (c && c.id) certMap.set(c.id, c); });
            syncTicket.requests.forEach(c => {
              if (c && c.id) {
                const prev = certMap.get(c.id) || {};
                certMap.set(c.id, { ...prev, ...c });
              }
            });
            localCerts = Array.from(certMap.values());
          }
        }
      } catch (e) {}
    }

    const { filtered, changed } = purgeExpiredUnprocessedRequests(localCerts);
    if (changed || !cached) {
      try { localStorage.setItem(CERT_STORAGE_KEY, JSON.stringify(filtered)); } catch (e) {}
    }
    return filtered;
  } catch (e) {
    return [];
  }
};

export const saveCertificateRequests = async (requests) => {
  try {
    localStorage.setItem(CERT_STORAGE_KEY, JSON.stringify(requests));
    window.dispatchEvent(new CustomEvent('lectra_certificates_updated', { detail: requests }));

    // Sync to central backend tickets storage for cross-device visibility
    const syncTicket = {
      id: SYS_CONFIG_CERT_ID,
      applicantType: 'SYSTEM_CONFIG',
      type: 'CERTIFICATE_REGISTRY',
      requests,
      updatedAt: new Date().toISOString()
    };

    const currentTickets = getAllOutpasses();
    const updatedTickets = [syncTicket, ...currentTickets.filter(t => t.id !== SYS_CONFIG_CERT_ID)];
    saveOutpasses(updatedTickets);

    await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
      body: JSON.stringify({ tickets: [syncTicket] })
    });
  } catch (e) {
    console.warn('Certificate requests save/sync warning:', e);
  }
};

export const submitCertificateRequest = async ({
  rollNumber,
  studentName,
  section = '',
  semester = null,
  department = '',
  studentMobile = '',
  parentMobile = '',
  certificateName,
  reason = '',
  purpose = ''
}) => {
  try { await syncOutpassesFromBackend(); } catch (e) {}
  if (isAfter410PM()) {
    throw new Error('Applications closed: Students cannot submit certificate requests after 4:10 PM.');
  }
  if (!certificateName || !certificateName.trim()) {
    throw new Error('Please enter the certificate name you need.');
  }
  if (!rollNumber || !studentName) {
    throw new Error('Student roll number and name are required.');
  }

  const requests = getAllCertificateRequests();
  const now = new Date();
  const dateCompact = now.toISOString().slice(0, 10).replace(/-/g, '');
  const randomNum = Math.floor(1000 + Math.random() * 9000);
  const reqId = `CERT-${dateCompact}-${randomNum}`;
  const isDirectlyHod = isHodDirectlyAcceptableCertificate(certificateName);

  const newRequest = {
    id: reqId,
    rollNumber: rollNumber.trim().toUpperCase(),
    studentName: studentName.trim(),
    section: section || '',
    semester: semester || null,
    department: (department && department !== 'Engineering' && department !== 'General') ? department : resolveStudentDepartment({ department, section, rollNumber }),
    studentMobile: studentMobile || '',
    parentMobile: parentMobile || '',
    certificateName: certificateName.trim(),
    reason: (reason || purpose || '').trim(),
    purpose: (purpose || reason || '').trim(),
    status: 'PENDING_HOD', // Every certificate request comes to HOD first!
    isHodAcceptable: isDirectlyHod,
    appliedAt: now.toISOString(),
    appliedDate: now.toLocaleDateString('en-GB'),
    appliedTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    hodAction: null,
    aoAction: null,
    officeAction: null
  };

  const updated = [newRequest, ...requests.filter(r => r.id !== reqId)];
  await saveCertificateRequests(updated);
  return newRequest;
};

export const updateCertificateStatus = async (requestId, { status, remarks = '', processedBy = 'Administrative Office' }) => {
  const requests = getAllCertificateRequests();
  const req = requests.find(r => r.id === requestId);
  if (!req) throw new Error('Certificate request not found');

  const now = new Date();
  req.status = status;
  req.officeAction = {
    status,
    updatedAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    remarks,
    processedBy
  };

  await saveCertificateRequests(requests);
  return req;
};

export const getStudentCertificateRequests = (rollNumber) => {
  if (!rollNumber) return [];
  const clean = rollNumber.trim().toUpperCase();
  const requests = getAllCertificateRequests();
  return requests.filter(r => (r.rollNumber || '').toUpperCase() === clean);
};

export const deleteCertificateRequest = async (requestId) => {
  const requests = getAllCertificateRequests();
  const updated = requests.filter(r => r.id !== requestId);
  await saveCertificateRequests(updated);
  return true;
};

export const addCertificateTicketByOffice = async ({
  rollNumber,
  studentName,
  section = '',
  department = '',
  certificateName,
  reason = '',
  status = 'FORWARDED_TO_OFFICE',
  remarks = 'Added manually by Office'
}) => {
  const requests = getAllCertificateRequests();
  const now = new Date();
  const dateCompact = now.toISOString().slice(0, 10).replace(/-/g, '');
  const randomNum = Math.floor(1000 + Math.random() * 9000);
  const reqId = `CERT-${dateCompact}-${randomNum}`;
  
  const newRequest = {
    id: reqId,
    rollNumber: (rollNumber || '').trim().toUpperCase(),
    studentName: (studentName || '').trim(),
    section: section || '',
    department: department || 'Administrative Office',
    certificateName: (certificateName || 'Bonafide Certificate').trim(),
    reason: (reason || '').trim() || 'Official academic certificate request',
    status: status,
    appliedAt: now.toISOString(),
    appliedDate: now.toLocaleDateString('en-GB'),
    appliedTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    hodAction: {
      status: 'FORWARDED_TO_OFFICE',
      forwarded: true,
      actionAt: now.toISOString(),
      displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      displayDate: now.toLocaleDateString('en-GB'),
      remarks: remarks || 'Forwarded by HOD to Office',
      hodName: 'HOD / Department'
    },
    aoAction: null,
    officeAction: null
  };

  const updated = [newRequest, ...requests.filter(r => r.id !== reqId)];
  await saveCertificateRequests(updated);
  return newRequest;
};

export const subscribeToCertificates = (callback) => {
  const handler = (e) => {
    callback(e.detail || getAllCertificateRequests());
  };
  window.addEventListener('lectra_certificates_updated', handler);
  return () => window.removeEventListener('lectra_certificates_updated', handler);
};





// ==========================================
// HOD & AO CERTIFICATE WORKFLOW ACTIONS
// ==========================================

export const hodAcceptCertificate = async (requestId, { hodName = 'Head of Department (HOD)', remarks = 'Certificate request accepted by HOD.' } = {}) => {
  const requests = getAllCertificateRequests();
  const req = requests.find(r => r.id === requestId);
  if (!req) throw new Error('Certificate request not found');

  const now = new Date();
  req.status = 'ACCEPTED';
  req.hodAction = {
    status: 'ACCEPTED',
    granted: true,
    actionAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    remarks,
    hodName
  };

  await saveCertificateRequests(requests);
  return req;
};

export const hodForwardCertificateToOffice = async (requestId, { hodName = 'Head of Department (HOD)', remarks = 'Reviewed and forwarded to Administrative Office for certificate issuance.' } = {}) => {
  const requests = getAllCertificateRequests();
  const req = requests.find(r => r.id === requestId);
  if (!req) throw new Error('Certificate request not found');

  const now = new Date();
  req.status = 'FORWARDED_TO_OFFICE';
  req.hodAction = {
    status: 'FORWARDED_TO_OFFICE',
    forwarded: true,
    actionAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    remarks,
    hodName
  };

  await saveCertificateRequests(requests);
  return req;
};

export const hodForwardCertificateToAO = async (requestId, { hodName = 'Head of Department (HOD)', remarks = 'Forwarded to Administrative Officer (AO) for approval.' } = {}) => {
  const requests = getAllCertificateRequests();
  const req = requests.find(r => r.id === requestId);
  if (!req) throw new Error('Certificate request not found');

  const now = new Date();
  req.status = 'FORWARDED_TO_AO';
  req.hodAction = {
    status: 'FORWARDED_TO_AO',
    forwarded: true,
    actionAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    remarks,
    hodName
  };

  await saveCertificateRequests(requests);
  return req;
};

export const hodRejectCertificate = async (requestId, { hodName = 'Head of Department (HOD)', reason = 'Certificate request rejected by HOD.' } = {}) => {
  const requests = getAllCertificateRequests();
  const req = requests.find(r => r.id === requestId);
  if (!req) throw new Error('Certificate request not found');

  const now = new Date();
  req.status = 'REJECTED';
  req.hodAction = {
    status: 'REJECTED',
    granted: false,
    actionAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    reason,
    hodName
  };

  await saveCertificateRequests(requests);
  return req;
};

export const aoAcceptCertificate = async (requestId, { aoName = 'Administrative Officer (AO)', remarks = 'Certificate request approved by Administrative Officer (AO).' } = {}) => {
  const requests = getAllCertificateRequests();
  const req = requests.find(r => r.id === requestId);
  if (!req) throw new Error('Certificate request not found');

  const now = new Date();
  req.status = 'ACCEPTED';
  req.aoAction = {
    status: 'ACCEPTED',
    granted: true,
    actionAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    remarks,
    aoName
  };

  await saveCertificateRequests(requests);
  return req;
};

export const aoRejectCertificate = async (requestId, { aoName = 'Administrative Officer (AO)', reason = 'Certificate request rejected by Administrative Officer (AO).' } = {}) => {
  const requests = getAllCertificateRequests();
  const req = requests.find(r => r.id === requestId);
  if (!req) throw new Error('Certificate request not found');

  const now = new Date();
  req.status = 'REJECTED';
  req.aoAction = {
    status: 'REJECTED',
    granted: false,
    actionAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    reason,
    aoName
  };

  await saveCertificateRequests(requests);
  return req;
};

// ===================================================
// HOD FORWARD CERTIFICATE TO EXAM CELL (Marks Memos, Transcripts, Grade Sheets)
// ===================================================

export const hodForwardCertificateToExamCell = async (requestId, { hodName = 'Head of Department (HOD)', remarks = 'Verified and forwarded to Examination Cell for Marks Memo / Certificate issuance.' } = {}) => {
  const requests = getAllCertificateRequests();
  const req = requests.find(r => r.id === requestId);
  if (!req) throw new Error('Certificate request not found');

  const now = new Date();
  req.status = 'FORWARDED_TO_EXAM_CELL';
  req.hodAction = {
    status: 'FORWARDED_TO_EXAM_CELL',
    forwarded: true,
    actionAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    remarks,
    hodName
  };

  await saveCertificateRequests(requests);
  return req;
};

// Exam Cell status update
export const examCellUpdateCertificateStatus = async (requestId, { status, remarks = '', processedBy = 'Examination Cell' }) => {
  const requests = getAllCertificateRequests();
  const req = requests.find(r => r.id === requestId);
  if (!req) throw new Error('Certificate request not found');

  const now = new Date();
  req.status = status;
  req.examCellAction = {
    status,
    updatedAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    remarks,
    processedBy
  };

  await saveCertificateRequests(requests);
  return req;
};

// ===================================================
// EXAM CELL HEAD & STAFF PERMISSIONS
// ===================================================

// Exam Cell Head applies for leave/permission -> Routes directly to AO (like HOD)
export const applyExamCellHeadLeave = async ({
  headUserId,
  headName,
  department = 'Examination Cell',
  type = 'FACULTY_ONE_HOUR',
  date,
  leaveTime,
  purpose
}) => {
  if (!purpose || !purpose.trim()) {
    throw new Error('Please specify a valid and proper purpose for your request.');
  }

  const selectedDate = date || new Date().toISOString().slice(0, 10);
  const cleanDepartment = 'Examination Cell';

  if (type !== 'FACULTY_OD') {
    const quota = getFacultyMonthlyLeaveUsage(headUserId || headName || 'EXAM_CELL_HEAD', selectedDate);
    if (quota.isLimitExceeded) {
      throw new Error("your limit for leaves has been completed , consult principal.");
    }
  }

  let finalLeaveTime = leaveTime;
  if (type === 'FACULTY_4PM') {
    finalLeaveTime = '04:00 PM';
  } else if (type === 'FACULTY_OD') {
    finalLeaveTime = leaveTime && leaveTime.trim() ? leaveTime.trim() : 'On Duty (Full Day)';
  } else if (type === 'FACULTY_ONE_HOUR') {
    if (!leaveTime || !leaveTime.trim()) {
      throw new Error('Please specify what time you need to be out for the 1-hour permission.');
    }
    finalLeaveTime = leaveTime.trim();
  } else if (!finalLeaveTime || !finalLeaveTime.trim()) {
    finalLeaveTime = '04:00 PM';
  }

  const now = new Date();
  const dateCompact = selectedDate.replace(/-/g, '');
  const randomNum = Math.floor(1000 + Math.random() * 9000);
  const prefix = type === 'FACULTY_4PM' ? 'NEC-ECH-4PM' : type === 'FACULTY_OD' ? 'NEC-ECH-OD' : 'NEC-ECH-1HR';
  const ticketId = `${prefix}-${dateCompact}-${randomNum}`;

  const newTicket = {
    id: ticketId,
    applicantType: 'EXAM_CELL_HEAD',
    facultyType: 'EXAM_CELL',
    role: 'EXAM_CELL',
    type,
    permissionType: type,
    facultyId: headUserId || 'EXAM_CELL_HEAD',
    facultyUserId: headUserId || 'EXAM_CELL_HEAD',
    facultyName: headName || 'Exam Cell Head',
    department: cleanDepartment,
    date: selectedDate,
    leaveTime: finalLeaveTime,
    outTime: finalLeaveTime,
    purpose: purpose.trim(),
    reason: purpose.trim(),
    destination: type === 'FACULTY_4PM' ? 'Departure at 4:00 PM' : type === 'FACULTY_OD' ? 'On Duty (OD)' : '1-Hour Permission',
    rollNumber: headUserId || 'EXAM_CELL_HEAD',
    studentName: headName || 'Exam Cell Head',
    section: cleanDepartment,
    appliedAt: now.toISOString(),
    appliedDate: now.toLocaleDateString('en-GB'),
    appliedTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    status: 'FORWARDED_TO_AO',
    pendingReturn: false,
    returned: false,
    closed: false,
    inTime: null,
    hodAction: null,
    aoAction: null,
    watchmanAction: null
  };

  const currentTickets = getAllOutpasses();
  const updatedLocal = [newTicket, ...currentTickets.filter(t => t.id !== newTicket.id)];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedLocal));
  window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: updatedLocal }));

  try {
    const res = await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache'
      },
      body: JSON.stringify({ tickets: [newTicket] })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.tickets)) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data.tickets));
        window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: data.tickets }));
      }
    }
  } catch (e) {
    console.warn('Network sync note on Exam Cell Head leave submit:', e);
  }

  return newTicket;
};

// Exam Cell Staff applies for leave/permission -> Routes to Exam Cell Head (FORWARDED_TO_EXAM_CELL)
export const applyExamCellStaffLeave = async ({
  staffUserId,
  staffName,
  department = 'Examination Cell',
  type = 'FACULTY_ONE_HOUR',
  date,
  leaveTime,
  purpose
}) => {
  if (!purpose || !purpose.trim()) {
    throw new Error('Please specify a valid and proper purpose for your request.');
  }

  const selectedDate = date || new Date().toISOString().slice(0, 10);
  const cleanDepartment = 'Examination Cell';

  if (type !== 'FACULTY_OD') {
    const quota = getFacultyMonthlyLeaveUsage(staffUserId || staffName || 'EXAM_CELL_STAFF', selectedDate);
    if (quota.isLimitExceeded) {
      throw new Error("your limit for leaves has been completed , consult principal.");
    }
  }

  let finalLeaveTime = leaveTime;
  if (type === 'FACULTY_4PM') {
    finalLeaveTime = '04:00 PM';
  } else if (type === 'FACULTY_OD') {
    finalLeaveTime = leaveTime && leaveTime.trim() ? leaveTime.trim() : 'On Duty (Full Day)';
  } else if (type === 'FACULTY_ONE_HOUR') {
    if (!leaveTime || !leaveTime.trim()) {
      throw new Error('Please specify what time you need to be out for the 1-hour permission.');
    }
    finalLeaveTime = leaveTime.trim();
  } else if (!finalLeaveTime || !finalLeaveTime.trim()) {
    finalLeaveTime = '04:00 PM';
  }

  const now = new Date();
  const dateCompact = selectedDate.replace(/-/g, '');
  const randomNum = Math.floor(1000 + Math.random() * 9000);
  const prefix = type === 'FACULTY_4PM' ? 'NEC-ECS-4PM' : type === 'FACULTY_OD' ? 'NEC-ECS-OD' : 'NEC-ECS-1HR';
  const ticketId = `${prefix}-${dateCompact}-${randomNum}`;

  const newTicket = {
    id: ticketId,
    applicantType: 'EXAM_CELL_STAFF',
    facultyType: 'EXAM_CELL',
    role: 'EXAM_CELL_STAFF',
    type,
    permissionType: type,
    facultyId: staffUserId || 'EXAM_CELL_STAFF',
    facultyUserId: staffUserId || 'EXAM_CELL_STAFF',
    facultyName: staffName || 'Exam Cell Staff',
    department: cleanDepartment,
    date: selectedDate,
    leaveTime: finalLeaveTime,
    outTime: finalLeaveTime,
    purpose: purpose.trim(),
    reason: purpose.trim(),
    destination: type === 'FACULTY_4PM' ? 'Departure at 4:00 PM' : type === 'FACULTY_OD' ? 'On Duty (OD)' : '1-Hour Permission',
    rollNumber: staffUserId || 'EXAM_CELL_STAFF',
    studentName: staffName || 'Exam Cell Staff',
    section: cleanDepartment,
    appliedAt: now.toISOString(),
    appliedDate: now.toLocaleDateString('en-GB'),
    appliedTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    status: 'FORWARDED_TO_EXAM_CELL',
    pendingReturn: false,
    returned: false,
    closed: false,
    inTime: null,
    examCellAction: null,
    aoAction: null,
    watchmanAction: null
  };

  const currentTickets = getAllOutpasses();
  const updatedLocal = [newTicket, ...currentTickets.filter(t => t.id !== newTicket.id)];
  localStorage.setItem(STORAGE_KEY, JSON.stringify(updatedLocal));
  window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: updatedLocal }));

  try {
    const res = await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache'
      },
      body: JSON.stringify({ tickets: [newTicket] })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.tickets)) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data.tickets));
        window.dispatchEvent(new CustomEvent('lectra_outpass_updated', { detail: data.tickets }));
      }
    }
  } catch (e) {
    console.warn('Network sync note on Exam Cell Staff leave submit:', e);
  }

  return newTicket;
};

// Exam Cell Head approves Staff leave -> Sets PERMISSION_GRANTED and forwards to security
export const examCellApproveStaffLeave = async (ticketId, { examCellHeadName = 'Exam Cell Head', remarks = 'Permission accepted by Exam Cell Head. Forwarded to campus security.', timeToLeave = null } = {}) => {
  const tickets = getAllOutpasses();
  const ticket = tickets.find(t => t.id === ticketId);
  if (!ticket) throw new Error('Exam cell leave application not found');

  const now = new Date();
  ticket.status = 'PERMISSION_GRANTED'; // Forwarded to Security
  if (timeToLeave) {
    ticket.leaveTime = timeToLeave;
    ticket.outTime = timeToLeave;
  }

  const isOneHour = ticket.type === 'FACULTY_ONE_HOUR';
  const typeDesc = isOneHour ? `1-hour permission (Out: ${ticket.leaveTime})` : '4:00 PM permission';

  ticket.examCellAction = {
    granted: true,
    approvedAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    remarks: remarks || `Permission accepted for ${typeDesc}. Forwarded to security.`,
    examCellHeadName,
    timeToLeave: ticket.leaveTime
  };

  await saveOutpasses(tickets);
  return ticket;
};

// Exam Cell Head rejects Staff leave
export const examCellRejectStaffLeave = async (ticketId, { examCellHeadName = 'Exam Cell Head', reason = 'Permission denied by Exam Cell Head.' } = {}) => {
  const tickets = getAllOutpasses();
  const ticket = tickets.find(t => t.id === ticketId);
  if (!ticket) throw new Error('Exam cell leave application not found');

  const now = new Date();
  ticket.status = 'REJECTED';
  ticket.rejectionStage = 'EXAM_CELL';
  ticket.rejectionReason = reason;
  ticket.examCellAction = {
    granted: false,
    actionAt: now.toISOString(),
    displayTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    displayDate: now.toLocaleDateString('en-GB'),
    reason,
    examCellHeadName
  };

  await saveOutpasses(tickets);
  return ticket;
};

// ===================================================
// EXAM CELL STAFF REGISTRY — Multi-Device Sync
// ===================================================

export const getExamCellStaffFromSync = () => {
  try {
    const raw = localStorage.getItem(EXAM_CELL_STAFF_CACHE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
};

export const saveExamCellStaffToSync = async (staffList) => {
  if (!Array.isArray(staffList)) return;
  try {
    localStorage.setItem(EXAM_CELL_STAFF_CACHE_KEY, JSON.stringify(staffList));
    window.dispatchEvent(new CustomEvent('lectra_exam_cell_staff_updated', { detail: staffList }));

    const syncTicket = {
      id: SYS_CONFIG_EXAM_CELL_STAFF_ID,
      applicantType: 'SYSTEM_CONFIG',
      type: 'EXAM_CELL_STAFF_REGISTRY',
      staff: staffList,
      updatedAt: new Date().toISOString()
    };

    const rawAll = localStorage.getItem(STORAGE_KEY);
    const allTickets = rawAll ? JSON.parse(rawAll) : [];
    const filtered = allTickets.filter(t => t && t.id !== SYS_CONFIG_EXAM_CELL_STAFF_ID);
    filtered.push(syncTicket);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(filtered));

    await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
      body: JSON.stringify({ tickets: [syncTicket] })
    });
  } catch (e) {
    console.warn('Exam cell staff sync warning:', e);
  }
};

export const getOfficeStaffFromSync = () => {
  try {
    const raw = localStorage.getItem(OFFICE_STAFF_CACHE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
};

export const saveOfficeStaffToSync = async (staffList) => {
  if (!Array.isArray(staffList)) return;
  try {
    localStorage.setItem(OFFICE_STAFF_CACHE_KEY, JSON.stringify(staffList));
    window.dispatchEvent(new CustomEvent('lectra_office_staff_updated', { detail: staffList }));

    const syncTicket = {
      id: SYS_CONFIG_OFFICE_STAFF_ID,
      applicantType: 'SYSTEM_CONFIG',
      type: 'OFFICE_STAFF_REGISTRY',
      staff: staffList,
      updatedAt: new Date().toISOString()
    };

    const rawAll = localStorage.getItem(STORAGE_KEY);
    const allTickets = rawAll ? JSON.parse(rawAll) : [];
    const filtered = allTickets.filter(t => t && t.id !== SYS_CONFIG_OFFICE_STAFF_ID);
    filtered.push(syncTicket);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(filtered));

    await fetch(`/api/student-attendance/outpass/tickets?_t=${Date.now()}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
      body: JSON.stringify({ tickets: [syncTicket] })
    });
  } catch (e) {
    console.warn('Office staff sync warning:', e);
  }
};
