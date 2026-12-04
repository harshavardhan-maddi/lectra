import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { COLLEGE_DEPARTMENTS } from './Login';
import {
  ArrowRightLeft,
  GraduationCap,
  Archive,
  Search,
  X,
  CalendarDays,
  Users,
  CheckCircle,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';

const tabBtn = (active) =>
  `px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 shrink-0 cursor-pointer ${
    active
      ? 'bg-primary text-white shadow-md shadow-primary/20'
      : 'bg-white/60 dark:bg-slate-800/60 text-customText-muted hover:text-customText border border-slate-200/50 dark:border-slate-800/50'
  }`;

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const shortDept = (d) => (d || '').replace(/^Department of\s+/i, '');

const SemesterManagement = () => {
  const { token, user, getDepartmentsList } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = isSuperAdmin ? (searchParams.get('tab') || 'transfer') : 'past';
  const setTab = (t) => setSearchParams({ tab: t });

  const [classrooms, setClassrooms] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [selected, setSelected] = useState([]);
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [targetDept, setTargetDept] = useState('');
  const [semesterName, setSemesterName] = useState('');
  const [newSemesterName, setNewSemesterName] = useState('');
  const [currentName, setCurrentName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const [archives, setArchives] = useState([]);
  const [archiveDept, setArchiveDept] = useState('ALL');
  const [loadingArchives, setLoadingArchives] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailTab, setDetailTab] = useState('timetable');

  const authHeaders = { Authorization: `Bearer ${token}` };

  const loadClassrooms = async () => {
    try {
      const res = await fetch('/api/classrooms?department=ALL', { headers: authHeaders });
      const data = await res.json();
      if (res.ok) setClassrooms(data);
    } catch (e) {
      setError('Failed to load sections');
    }
  };

  const loadArchives = async () => {
    setLoadingArchives(true);
    try {
      const q = isSuperAdmin && archiveDept !== 'ALL' ? `?department=${encodeURIComponent(archiveDept)}` : '';
      const res = await fetch(`/api/semesters/archives${q}`, { headers: authHeaders });
      const data = await res.json();
      if (res.ok) setArchives(data);
      else setError(data.message || 'Failed to load past semesters');
    } catch (e) {
      setError('Failed to load past semesters');
    } finally {
      setLoadingArchives(false);
    }
  };

  useEffect(() => {
    if (!isSuperAdmin) return;
    loadClassrooms();
    (async () => {
      const list = (await getDepartmentsList?.()) || [];
      const all = new Set([...list, ...COLLEGE_DEPARTMENTS.map((d) => d.department)]);
      setDepartments([...all].sort());
    })();
  }, [token]);

  useEffect(() => {
    if (tab === 'past') loadArchives();
  }, [tab, archiveDept, token]);

  useEffect(() => {
    setSelected([]);
    setMessage('');
    setError('');
  }, [tab]);

  const visibleClassrooms = useMemo(
    () =>
      classrooms.filter(
        (c) =>
          (deptFilter === 'ALL' || c.department === deptFilter) &&
          (`${c.className} ${c.roomNumber}`.toLowerCase().includes(search.toLowerCase()))
      ),
    [classrooms, deptFilter, search]
  );

  const allVisibleSelected = visibleClassrooms.length > 0 && visibleClassrooms.every((c) => selected.includes(c.id));
  const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const toggleAll = () =>
    setSelected((s) =>
      allVisibleSelected
        ? s.filter((id) => !visibleClassrooms.some((c) => c.id === id))
        : [...new Set([...s, ...visibleClassrooms.map((c) => c.id)])]
    );

  const selectedNames = classrooms.filter((c) => selected.includes(c.id)).map((c) => c.className);

  const post = async (url, body) => {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Request failed');
      return data;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const handleTransfer = async () => {
    if (selected.length === 0 || !targetDept) return;
    if (!window.confirm(`Transfer ${selected.length} section(s) (${selectedNames.join(', ')}) to\n${targetDept}?\n\nTheir students and CRs will move to this department, and permissions will be handled by its HOD / Absent Controller.`)) return;
    const data = await post('/api/semesters/transfer', { classroomIds: selected, targetDepartment: targetDept });
    if (data) {
      setMessage(`${data.message}. Students moved: ${data.studentsMoved}, CRs moved: ${data.crsMoved}.`);
      setSelected([]);
      loadClassrooms();
    }
  };

  const handleEndSemester = async () => {
    const name = semesterName.trim();
    const next = newSemesterName.trim();
    if (selected.length === 0 || !name || !next) return;
    if (!window.confirm(`End semester "${name}" and start "${next}" for ${selected.length} section(s)?\n\n${selectedNames.join(', ')}\n\nTheir current timetables will be archived under "${name}" and cleared, so a new timetable can be assigned.`)) return;
    const data = await post('/api/semesters/end', { classroomIds: selected, semesterName: name, newSemesterName: next });
    if (data) {
      setMessage(data.message);
      setSelected([]);
      setSemesterName('');
      setNewSemesterName('');
      loadClassrooms();
    }
  };

  const handleSetCurrent = async () => {
    const name = currentName.trim();
    if (selected.length === 0 || !name) return;
    if (!window.confirm(`Set the current semester of ${selected.length} section(s) to "${name}"?\n\nTimetables are NOT changed and nothing is archived.`)) return;
    const data = await post('/api/semesters/set-current', { classroomIds: selected, semesterName: name });
    if (data) {
      setMessage(data.message);
      setSelected([]);
      setCurrentName('');
      loadClassrooms();
    }
  };

  const openDetail = async (id) => {
    setDetailTab('timetable');
    try {
      const res = await fetch(`/api/semesters/archives/${id}`, { headers: authHeaders });
      const data = await res.json();
      if (res.ok) setDetail(data);
      else setError(data.message || 'Failed to open archive');
    } catch (e) {
      setError('Failed to open archive');
    }
  };

  // Group archives by semester name (keeps newest-first ordering)
  const grouped = useMemo(() => {
    const map = new Map();
    archives.forEach((a) => {
      if (!map.has(a.semesterName)) map.set(a.semesterName, []);
      map.get(a.semesterName).push(a);
    });
    return [...map.entries()];
  }, [archives]);

  const sectionPicker = (
    <div className="glass-card p-5 border border-slate-200/50 dark:border-slate-800/45 space-y-4">
      <div className="flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search section or room..."
            className="glass-input pl-9 py-2 text-sm w-full"
          />
        </div>
        <select value={deptFilter} onChange={(e) => setDeptFilter(e.target.value)} className="glass-input text-xs py-2">
          <option value="ALL">All Departments</option>
          {departments.map((d) => (
            <option key={d} value={d}>{shortDept(d)}</option>
          ))}
        </select>
      </div>

      <div className="overflow-x-auto max-h-[420px] overflow-y-auto rounded-xl border border-slate-200/60 dark:border-slate-800/60">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800/60 sticky top-0">
            <tr className="text-left text-[11px] uppercase tracking-wider text-customText-muted dark:text-customText-mutedDark">
              <th className="p-3 w-10">
                <input type="checkbox" checked={allVisibleSelected} onChange={toggleAll} />
              </th>
              <th className="p-3">Section</th>
              <th className="p-3">Room</th>
              <th className="p-3">Department</th>
              <th className="p-3">Current Semester</th>
              <th className="p-3 text-right">Students</th>
            </tr>
          </thead>
          <tbody>
            {visibleClassrooms.map((c) => (
              <tr
                key={c.id}
                onClick={() => toggle(c.id)}
                className={`border-t border-slate-200/50 dark:border-slate-800/50 cursor-pointer ${
                  selected.includes(c.id) ? 'bg-primary/10' : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'
                }`}
              >
                <td className="p-3">
                  <input type="checkbox" checked={selected.includes(c.id)} onChange={() => toggle(c.id)} onClick={(e) => e.stopPropagation()} />
                </td>
                <td className="p-3 font-bold text-customText dark:text-customText-dark">{c.className}</td>
                <td className="p-3 text-customText-muted dark:text-customText-mutedDark">{c.roomNumber}</td>
                <td className="p-3 text-xs text-customText-muted dark:text-customText-mutedDark">{shortDept(c.department)}</td>
                <td className="p-3 text-xs font-semibold text-primary-dark dark:text-primary">{c.currentSemester || '—'}</td>
                <td className="p-3 text-right text-customText dark:text-customText-dark">{c.studentCount ?? 0}</td>
              </tr>
            ))}
            {visibleClassrooms.length === 0 && (
              <tr>
                <td colSpan={6} className="p-6 text-center text-xs text-customText-muted">No sections found.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs font-semibold text-customText-muted dark:text-customText-mutedDark">
        {selected.length} section(s) selected
      </p>
    </div>
  );

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-extrabold text-customText dark:text-customText-dark tracking-tight">
          {isSuperAdmin ? 'Semester & Section Management' : 'Past Semesters'}
        </h2>
        <p className="text-sm text-customText-muted dark:text-customText-mutedDark">
          {isSuperAdmin
            ? 'Transfer sections between departments, end semesters, and browse archived semester data'
            : 'Archived timetables and records of your department from ended semesters'}
        </p>
      </div>

      {isSuperAdmin && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button type="button" className={tabBtn(tab === 'transfer')} onClick={() => setTab('transfer')}>
            <ArrowRightLeft size={15} /> <span>Transfer Sections</span>
          </button>
          <button type="button" className={tabBtn(tab === 'semester')} onClick={() => setTab('semester')}>
            <GraduationCap size={15} /> <span>End Semester</span>
          </button>
          <button type="button" className={tabBtn(tab === 'past')} onClick={() => setTab('past')}>
            <Archive size={15} /> <span>Past Semesters</span>
          </button>
        </div>
      )}

      {error && (
        <div className="p-4 bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-sm font-semibold rounded-xl">⚠️ {error}</div>
      )}
      {message && (
        <div className="p-4 bg-green-500/10 border border-green-500/20 text-green-600 dark:text-green-400 text-sm font-semibold rounded-xl flex items-center gap-2">
          <CheckCircle size={16} /> {message}
        </div>
      )}

      {/* TRANSFER SECTIONS */}
      {isSuperAdmin && tab === 'transfer' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2">{sectionPicker}</div>
          <div className="glass-card p-5 border border-slate-200/50 dark:border-slate-800/45 space-y-4 h-fit">
            <h3 className="font-bold text-base text-customText dark:text-customText-dark flex items-center gap-2">
              <ArrowRightLeft size={18} className="text-primary" /> Transfer To
            </h3>
            <select value={targetDept} onChange={(e) => setTargetDept(e.target.value)} className="glass-input w-full text-sm">
              <option value="">Select target department</option>
              {departments.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <p className="text-xs text-customText-muted dark:text-customText-mutedDark">
              The selected sections, their students and CR accounts move to this department. From then on, attendance,
              absentee calls and outpass permissions are handled by the new department's HOD and Absent Controller.
            </p>
            <button
              type="button"
              disabled={busy || selected.length === 0 || !targetDept}
              onClick={handleTransfer}
              className="btn-primary w-full py-2 text-sm disabled:opacity-50"
            >
              {busy ? 'Transferring...' : `Transfer ${selected.length || ''} Section(s)`}
            </button>
          </div>
        </div>
      )}

      {/* END SEMESTER */}
      {isSuperAdmin && tab === 'semester' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2">{sectionPicker}</div>
          <div className="glass-card p-5 border border-slate-200/50 dark:border-slate-800/45 space-y-4 h-fit">
            <h3 className="font-bold text-base text-customText dark:text-customText-dark flex items-center gap-2">
              <GraduationCap size={18} className="text-primary" /> End Semester & Start New
            </h3>
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-customText-muted dark:text-customText-mutedDark">
                Ended Semester Name
              </label>
              <input
                value={semesterName}
                onChange={(e) => setSemesterName(e.target.value)}
                placeholder="e.g. 2025-26 Odd Semester (III-I)"
                maxLength={150}
                className="glass-input w-full text-sm"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-customText-muted dark:text-customText-mutedDark">
                New Semester Name
              </label>
              <input
                value={newSemesterName}
                onChange={(e) => setNewSemesterName(e.target.value)}
                placeholder="e.g. 2025-26 Even Semester (III-II)"
                maxLength={150}
                className="glass-input w-full text-sm"
              />
              <p className="text-[11px] text-customText-muted dark:text-customText-mutedDark">
                Shown on the CR dashboard and on student outpass / certificate requests.
              </p>
            </div>
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300 flex gap-2">
              <AlertTriangle size={16} className="shrink-0" />
              <span>
                The current timetable, faculty period logs and student attendance summary of the selected sections are saved
                under this name in Past Semesters. Their timetables are then cleared so a new one can be assigned.
              </span>
            </div>
            <button
              type="button"
              disabled={busy || selected.length === 0 || !semesterName.trim() || !newSemesterName.trim()}
              onClick={handleEndSemester}
              className="btn-primary w-full py-2 text-sm disabled:opacity-50"
            >
              {busy ? 'Ending semester...' : `End Semester for ${selected.length || ''} Section(s)`}
            </button>

            <div className="pt-4 mt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-customText-muted dark:text-customText-mutedDark">
                Only set / correct current semester name
              </p>
              <input
                value={currentName}
                onChange={(e) => setCurrentName(e.target.value)}
                placeholder="e.g. 2025-26 Odd Semester (III-I)"
                maxLength={150}
                className="glass-input w-full text-sm"
              />
              <button
                type="button"
                disabled={busy || selected.length === 0 || !currentName.trim()}
                onClick={handleSetCurrent}
                className="btn-secondary w-full py-2 text-xs disabled:opacity-50"
              >
                Set Current Semester (no archiving)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PAST SEMESTERS */}
      {tab === 'past' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            {isSuperAdmin ? (
              <select value={archiveDept} onChange={(e) => setArchiveDept(e.target.value)} className="glass-input text-xs py-2">
                <option value="ALL">All Departments</option>
                {departments.map((d) => (
                  <option key={d} value={d}>{shortDept(d)}</option>
                ))}
              </select>
            ) : (
              <span className="text-xs font-bold text-customText-muted dark:text-customText-mutedDark">{user?.department}</span>
            )}
            <button type="button" onClick={loadArchives} className="text-xs font-bold text-customText-muted hover:text-primary flex items-center gap-1.5">
              <RefreshCw size={13} /> Refresh
            </button>
          </div>

          {loadingArchives ? (
            <div className="flex justify-center py-12">
              <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-primary" />
            </div>
          ) : grouped.length === 0 ? (
            <div className="glass-card p-10 text-center text-sm text-customText-muted dark:text-customText-mutedDark border border-dashed border-slate-200 dark:border-slate-800">
              No past semester data yet.
            </div>
          ) : (
            grouped.map(([name, rows]) => (
              <div key={name} className="glass-card p-5 border border-slate-200/50 dark:border-slate-800/45">
                <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
                  <h3 className="font-extrabold text-base text-customText dark:text-customText-dark flex items-center gap-2">
                    <Archive size={18} className="text-primary" /> {name}
                  </h3>
                  <span className="text-xs text-customText-muted dark:text-customText-mutedDark">
                    {rows.length} section(s) • ended {fmtDate(rows[0].endedAt)}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {rows.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => openDetail(a.id)}
                      className="text-left p-4 rounded-2xl border border-slate-200/60 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-800/20 hover:border-primary/50 hover:shadow-md transition-all"
                    >
                      <p className="font-bold text-sm text-customText dark:text-customText-dark">{a.className}</p>
                      <p className="text-[11px] text-customText-muted dark:text-customText-mutedDark">
                        Room {a.roomNumber} • {shortDept(a.department)}
                      </p>
                      <p className="text-[11px] text-customText-muted dark:text-customText-mutedDark mt-2">
                        {fmtDate(a.startedAt)} → {fmtDate(a.endedAt)}
                      </p>
                      <div className="flex gap-3 mt-2 text-[11px] font-semibold">
                        <span className="flex items-center gap-1 text-primary"><CalendarDays size={12} /> {a.summary.timetableEntries ?? 0} periods</span>
                        <span className="flex items-center gap-1 text-indigo-600"><Users size={12} /> {a.summary.students ?? 0} students</span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* ARCHIVE DETAIL MODAL */}
      {detail && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 modal-wrapper-fullscreen" onClick={() => setDetail(null)}>
          <div
            className="bg-white dark:bg-slate-900 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl modal-card-fullscreen"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex justify-between items-start gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-primary">{detail.semesterName}</p>
                <h3 className="text-lg font-extrabold text-customText dark:text-customText-dark">
                  {detail.className} <span className="text-sm font-semibold text-customText-muted">• Room {detail.roomNumber}</span>
                </h3>
                <p className="text-xs text-customText-muted dark:text-customText-mutedDark">
                  {detail.department} • {fmtDate(detail.startedAt)} → {fmtDate(detail.endedAt)} • Ended by {detail.endedBy}
                </p>
              </div>
              <button type="button" onClick={() => setDetail(null)} className="text-slate-400 hover:text-slate-600">
                <X size={18} />
              </button>
            </div>

            <div className="px-5 pt-4 flex gap-2">
              {[
                ['timetable', `Timetable (${detail.timetable.length})`],
                ['logs', `Faculty Logs (${detail.logs.length})`],
                ['students', `Student Attendance (${detail.students.length})`],
              ].map(([k, label]) => (
                <button key={k} type="button" className={tabBtn(detailTab === k)} onClick={() => setDetailTab(k)}>
                  {label}
                </button>
              ))}
            </div>

            <div className="p-5 overflow-auto">
              {detailTab === 'timetable' && (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wider text-customText-muted">
                      <th className="p-2">Day</th><th className="p-2">Period</th><th className="p-2">Time</th><th className="p-2">Subject</th><th className="p-2">Faculty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.timetable.map((t, i) => (
                      <tr key={i} className="border-t border-slate-200/50 dark:border-slate-800/50 text-customText dark:text-customText-dark">
                        <td className="p-2">{t.day}</td><td className="p-2">{t.periodNo}</td>
                        <td className="p-2">{t.startTime}–{t.endTime}</td><td className="p-2">{t.subjectName}</td><td className="p-2">{t.facultyName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {detailTab === 'logs' && (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wider text-customText-muted">
                      <th className="p-2">Date</th><th className="p-2">Period</th><th className="p-2">Faculty</th><th className="p-2">Status</th><th className="p-2">Entry Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.logs.map((l, i) => (
                      <tr key={i} className="border-t border-slate-200/50 dark:border-slate-800/50 text-customText dark:text-customText-dark">
                        <td className="p-2">{fmtDate(l.createdAt)}</td><td className="p-2">{l.periodNo}</td><td className="p-2">{l.facultyName}</td>
                        <td className={`p-2 font-semibold ${l.status === 'Present' ? 'text-emerald-600' : 'text-red-500'}`}>{l.status}</td>
                        <td className="p-2">{l.entryTime ? new Date(l.entryTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {detailTab === 'students' && (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wider text-customText-muted">
                      <th className="p-2">Roll No</th><th className="p-2">Name</th><th className="p-2 text-right">Present</th><th className="p-2 text-right">Absent</th><th className="p-2 text-right">Late</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.students.map((s) => (
                      <tr key={s.rollNumber} className="border-t border-slate-200/50 dark:border-slate-800/50 text-customText dark:text-customText-dark">
                        <td className="p-2 font-semibold">{s.rollNumber}</td><td className="p-2">{s.name}</td>
                        <td className="p-2 text-right text-emerald-600">{s.present}</td><td className="p-2 text-right text-red-500">{s.absent}</td><td className="p-2 text-right text-amber-600">{s.late}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {detail[detailTab]?.length === 0 && (
                <p className="text-center text-xs text-customText-muted py-6">No records.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SemesterManagement;
