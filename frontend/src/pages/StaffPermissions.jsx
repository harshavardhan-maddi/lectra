import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { logActivity } from '../services/activityLogger';
import {
  getAllOutpasses,
  subscribeToOutpasses,
  getFacultyMonthlyLeaveUsage,
  markFacultyPermissionCompleted,
  deleteOutpassTicket,
  MANUAL_PERMISSION_TYPE,
  MANUAL_PERMISSION_KINDS,
  getManualPermissionLabel,
} from '../services/outpassService';
import { Search, UserCog, CheckCircle2, Loader, Undo2, CalendarDays, ChevronLeft } from 'lucide-react';

const todayKey = () => new Date().toISOString().slice(0, 10);

const QuotaPill = ({ used, limit }) => {
  const full = used >= limit;
  return (
    <span className={`shrink-0 px-2 py-0.5 rounded-md text-[11px] font-bold tabular-nums border ${
      full
        ? 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/25'
        : used > 0
          ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/25'
          : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/25'
    }`}>
      {used} / {limit} used
    </span>
  );
};

/**
 * Staff Management — HOD (own department) and Super Admin (any department)
 * can mark one of a faculty member's monthly permissions as completed.
 */
const StaffPermissions = () => {
  const { token, user } = useAuth();
  const toast = useToast();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  const [faculty, setFaculty] = useState([]);
  const [loading, setLoading] = useState(true);
  const [departments, setDepartments] = useState([]);
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [tickets, setTickets] = useState(() => getAllOutpasses());

  const [selectedId, setSelectedId] = useState(null);
  const [permissionKind, setPermissionKind] = useState('');
  const [date, setDate] = useState(todayKey());
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [undoingId, setUndoingId] = useState(null);

  // Live tickets (so counts update when the faculty applies, or another admin marks)
  useEffect(() => {
    const unsub = subscribeToOutpasses(() => setTickets(getAllOutpasses()));
    return () => unsub();
  }, []);

  // Departments (Super Admin filter)
  useEffect(() => {
    if (!isSuperAdmin || !token) return;
    fetch('/api/auth/departments', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : []))
      .then(data => Array.isArray(data) && setDepartments(data))
      .catch(() => {});
  }, [isSuperAdmin, token]);

  // Faculty login accounts — server restricts HOD to their own department
  useEffect(() => {
    if (!token) return;
    setLoading(true);
    const qs = isSuperAdmin && deptFilter !== 'ALL' ? `?department=${encodeURIComponent(deptFilter)}` : '';
    fetch(`/api/auth/users${qs}`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : []))
      .then(data => {
        const list = (Array.isArray(data) ? data : [])
          .filter(u => u.role === 'FACULTY')
          .filter(u => isSuperAdmin || u.department === user?.department)
          .sort((a, b) => a.name.localeCompare(b.name));
        setFaculty(list);
      })
      .catch(() => setFaculty([]))
      .finally(() => setLoading(false));
  }, [token, isSuperAdmin, deptFilter, user?.department]);

  const monthUsage = useMemo(() => {
    const map = {};
    faculty.forEach(f => { map[f.userId] = getFacultyMonthlyLeaveUsage(f.userId); });
    return map;
    // tickets in deps so counts refresh live
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [faculty, tickets]);

  const visibleFaculty = faculty.filter(f => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return f.name.toLowerCase().includes(q) || String(f.userId).toLowerCase().includes(q);
  });

  const selected = faculty.find(f => f.userId === selectedId) || null;
  const selectedUsage = selected ? getFacultyMonthlyLeaveUsage(selected.userId, date) : null;
  const markedEntries = selected
    ? tickets
        .filter(t => t.type === MANUAL_PERMISSION_TYPE && String(t.facultyUserId).toLowerCase() === String(selected.userId).toLowerCase())
        .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    : [];

  const selectFaculty = (f) => {
    setSelectedId(f.userId);
    setPermissionKind('');
    setDate(todayKey());
    setReason('');
    setError('');
  };

  const handleMark = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const ticket = await markFacultyPermissionCompleted({
        faculty: selected,
        permissionKind,
        date,
        reason,
        markedBy: { name: user?.name, userId: user?.userId, role: user?.role },
      });
      setTickets(getAllOutpasses());
      setReason('');
      setPermissionKind('');
      toast?.success?.(`${getManualPermissionLabel(ticket)} marked as completed for ${selected.name}.`);
      logActivity?.({
        action: 'FACULTY_PERMISSION_MARKED',
        details: `Marked ${getManualPermissionLabel(ticket)} complete for ${selected.name} (${selected.userId}) on ${date}. Reason: ${reason.trim()}. Ref ${ticket.id}`,
      });
    } catch (err) {
      setError(err.message || 'Could not mark permission.');
    } finally {
      setSaving(false);
    }
  };

  const handleUndo = async (entry) => {
    if (!window.confirm(`Undo the permission marked on ${entry.date} for ${entry.facultyName}?`)) return;
    setUndoingId(entry.id);
    try {
      await deleteOutpassTicket(entry.id, user?.role);
      setTickets(getAllOutpasses());
      toast?.success?.('Marked permission removed.');
      logActivity?.({
        action: 'FACULTY_PERMISSION_UNMARKED',
        details: `Removed marked permission ${entry.id} for ${entry.facultyName} (${entry.date}).`,
      });
    } catch (err) {
      toast?.error?.(err.message || 'Could not undo.');
    } finally {
      setUndoingId(null);
    }
  };

  // OD is unlimited, so the 2-per-month limit only applies to 1-Hour and 4:00 PM
  const limitReached = !!permissionKind && permissionKind !== 'FACULTY_OD' && selectedUsage?.isLimitExceeded;

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-black tracking-tight text-customText dark:text-customText-dark flex items-center gap-2">
          <UserCog size={24} className="text-primary" />
          Staff Management
        </h1>
        <p className="mt-1 text-sm text-customText-muted dark:text-customText-mutedDark">
          Mark a faculty member's monthly permission as completed. Each faculty member gets 2 permissions per month (OD not counted).
          {!isSuperAdmin && user?.department && <> Showing faculty of <strong>{user.department}</strong>.</>}
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        {/* Faculty list */}
        <section className={`bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col min-h-0 ${selected ? 'hidden lg:flex' : 'flex'}`}>
          <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-3">
            {isSuperAdmin && (
              <select
                value={deptFilter}
                onChange={e => { setDeptFilter(e.target.value); setSelectedId(null); }}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm"
              >
                <option value="ALL">All departments</option>
                {departments.map(d => <option key={d} value={d}>{d}</option>)}
              </select>
            )}
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search faculty by name or ID"
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm"
              />
            </div>
          </div>

          <div className="overflow-y-auto max-h-[60vh] lg:max-h-[calc(100vh-260px)]">
            {loading ? (
              <div className="p-8 flex justify-center text-slate-400"><Loader size={20} className="animate-spin" /></div>
            ) : visibleFaculty.length === 0 ? (
              <p className="p-8 text-center text-sm text-customText-muted">No faculty found.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleFaculty.map(f => {
                  const u = monthUsage[f.userId] || { count: 0, limit: 2 };
                  const active = f.userId === selectedId;
                  return (
                    <li key={f.userId}>
                      <button
                        type="button"
                        onClick={() => selectFaculty(f)}
                        className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-colors cursor-pointer ${
                          active ? 'bg-primary/10' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <span className="w-9 h-9 shrink-0 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-sm font-bold text-slate-600 dark:text-slate-300">
                          {f.name.charAt(0).toUpperCase()}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-sm font-semibold text-customText dark:text-customText-dark truncate">{f.name}</span>
                          <span className="block text-xs text-customText-muted truncate">
                            {f.userId}{isSuperAdmin && f.department ? ` · ${f.department}` : ''}
                          </span>
                        </span>
                        <QuotaPill used={u.count} limit={u.limit} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>

        {/* Selected faculty */}
        <section className={`${selected ? 'block' : 'hidden lg:block'}`}>
          {!selected ? (
            <div className="h-full min-h-[240px] rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-center p-8 text-center text-sm text-customText-muted">
              Select a faculty member to mark a permission as completed.
            </div>
          ) : (
            <div className="space-y-5">
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="lg:hidden inline-flex items-center gap-1 text-sm font-semibold text-customText-muted hover:text-customText cursor-pointer"
              >
                <ChevronLeft size={16} /> All faculty
              </button>

              {/* Summary + form */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm p-5 sm:p-6">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-lg font-bold text-customText dark:text-customText-dark truncate">{selected.name}</h2>
                    <p className="text-xs text-customText-muted">{selected.userId} · {selected.department}</p>
                  </div>
                  <QuotaPill used={selectedUsage.count} limit={selectedUsage.limit} />
                </div>

                <div className="mt-4 grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/50 p-3">
                    <p className="text-xl font-black tabular-nums">{selectedUsage.count}</p>
                    <p className="text-[11px] text-customText-muted">Used</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/50 p-3">
                    <p className={`text-xl font-black tabular-nums ${selectedUsage.remaining === 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{selectedUsage.remaining}</p>
                    <p className="text-[11px] text-customText-muted">Remaining</p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/50 p-3">
                    <p className="text-xl font-black tabular-nums">{selectedUsage.odCount || 0}</p>
                    <p className="text-[11px] text-customText-muted">OD</p>
                  </div>
                </div>
                <p className="mt-2 text-xs text-customText-muted">For {selectedUsage.monthName}</p>

                <form onSubmit={handleMark} className="mt-5 space-y-4">
                  <fieldset>
                    <legend className="block text-xs font-bold text-customText-muted mb-1.5">Type of permission</legend>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {MANUAL_PERMISSION_KINDS.map(k => {
                        const active = permissionKind === k.value;
                        return (
                          <label
                            key={k.value}
                            className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-sm cursor-pointer transition-colors ${
                              active
                                ? 'border-primary-dark bg-primary/10 text-primary-dark dark:text-primary font-semibold'
                                : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                            }`}
                          >
                            <input
                              type="radio"
                              name="permission-kind"
                              value={k.value}
                              checked={active}
                              onChange={() => { setPermissionKind(k.value); setError(''); }}
                              className="accent-[#5C7CE5]"
                            />
                            <span>{k.label}</span>
                          </label>
                        );
                      })}
                    </div>
                    {permissionKind === 'FACULTY_OD' && (
                      <p className="mt-1.5 text-xs text-customText-muted">OD is unlimited and is not counted in the 2-per-month limit.</p>
                    )}
                  </fieldset>

                  <div>
                    <label className="block text-xs font-bold text-customText-muted mb-1.5" htmlFor="perm-date">Permission date</label>
                    <input
                      id="perm-date"
                      type="date"
                      value={date}
                      max={todayKey()}
                      onChange={e => { setDate(e.target.value); setError(''); }}
                      required
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-customText-muted mb-1.5" htmlFor="perm-reason">Reason</label>
                    <textarea
                      id="perm-reason"
                      rows={3}
                      value={reason}
                      onChange={e => { setReason(e.target.value); setError(''); }}
                      placeholder="e.g. Permission taken offline for personal work"
                      required
                      className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-sm resize-none"
                    />
                  </div>

                  {limitReached && (
                    <p className="text-sm text-rose-600 dark:text-rose-400">
                      {selected.name} has already used {selectedUsage.count} of {selectedUsage.limit} permissions for {selectedUsage.monthName}.
                    </p>
                  )}
                  {error && <p className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}

                  <button
                    type="submit"
                    disabled={saving || limitReached || !permissionKind || !reason.trim()}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-primary-dark hover:bg-primary text-white text-sm font-bold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
                  >
                    {saving ? <Loader size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                    Mark as completed
                  </button>
                </form>
              </div>

              {/* Marked entries */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
                <h3 className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 text-sm font-bold text-customText dark:text-customText-dark">
                  Marked as completed
                </h3>
                {markedEntries.length === 0 ? (
                  <p className="px-5 py-6 text-sm text-customText-muted">No permissions marked for {selected.name} yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                    {markedEntries.map(entry => (
                      <li key={entry.id} className="px-5 py-3.5 flex items-start gap-3">
                        <CalendarDays size={16} className="mt-0.5 shrink-0 text-slate-400" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-customText dark:text-customText-dark">
                            {getManualPermissionLabel(entry)}
                            <span className="font-normal text-customText-muted"> · {new Date(`${entry.date}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
                          </p>
                          <p className="text-sm text-customText dark:text-customText-dark break-words">{entry.reason}</p>
                          <p className="mt-0.5 text-xs text-customText-muted">
                            Marked by {entry.manualEntry?.markedByName || '—'} ({entry.manualEntry?.markedByRole === 'SUPER_ADMIN' ? 'Super Admin' : 'HOD'}) · {entry.appliedDate}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleUndo(entry)}
                          disabled={undoingId === entry.id}
                          className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                        >
                          {undoingId === entry.id ? <Loader size={13} className="animate-spin" /> : <Undo2 size={13} />}
                          Undo
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export default StaffPermissions;
