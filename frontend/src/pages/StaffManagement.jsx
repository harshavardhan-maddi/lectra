import React, { useEffect, useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { useAuth } from '../context/AuthContext';
import { Download, Search, UserCog, UserCheck, UserMinus, RefreshCw, CheckCircle } from 'lucide-react';

const ROLE_LABELS = {
  HOD: 'HOD',
  SUB_ADMIN: 'Sub Admin',
  ABSENT_CONTROLLER: 'Absent Controller',
  FACULTY: 'Faculty',
};
const shortDept = (d) => (d || 'No Department').replace(/^Department of\s+/i, '');
const typeLabel = (u) => (u.role !== 'FACULTY' ? '—' : u.staffType === 'NON_TEACHING' ? 'Non-Teaching' : 'Teaching');

const StaffManagement = () => {
  const { token } = useAuth();
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadStaff = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/staff', { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      if (res.ok) setStaff(data);
      else setError(data.message || 'Failed to load staff');
    } catch (e) {
      setError('Failed to load staff');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadStaff();
  }, [token]);

  const departments = useMemo(
    () => [...new Set(staff.map((s) => s.department || 'No Department'))].sort(),
    [staff]
  );

  const visible = useMemo(
    () =>
      staff.filter(
        (s) =>
          (deptFilter === 'ALL' || (s.department || 'No Department') === deptFilter) &&
          (roleFilter === 'ALL' ||
            (roleFilter === 'NON_TEACHING' ? s.role === 'FACULTY' && s.staffType === 'NON_TEACHING'
              : roleFilter === 'TEACHING' ? s.role === 'FACULTY' && s.staffType !== 'NON_TEACHING'
              : s.role === roleFilter)) &&
          `${s.name} ${s.userId}`.toLowerCase().includes(search.toLowerCase())
      ),
    [staff, deptFilter, roleFilter, search]
  );

  // Only faculty can be switched between teaching / non-teaching
  const selectableVisible = visible.filter((s) => s.role === 'FACULTY');
  const allVisibleSelected = selectableVisible.length > 0 && selectableVisible.every((s) => selected.includes(s.id));
  const toggle = (id) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const toggleAllVisible = () =>
    setSelected((cur) =>
      allVisibleSelected
        ? cur.filter((id) => !selectableVisible.some((s) => s.id === id))
        : [...new Set([...cur, ...selectableVisible.map((s) => s.id)])]
    );

  const setStaffType = async (staffType) => {
    if (selected.length === 0) return;
    const label = staffType === 'NON_TEACHING' ? 'Non-Teaching' : 'Teaching';
    const note = staffType === 'NON_TEACHING'
      ? '\n\nThey will only be able to apply faculty permissions (no attendance, parent calls or mentorship).'
      : '';
    if (!window.confirm(`Mark ${selected.length} faculty member(s) as ${label}?${note}`)) return;

    setBusy(true);
    setMessage('');
    setError('');
    try {
      const res = await fetch('/api/staff/staff-type', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ userIds: selected, staffType }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Update failed');
      setMessage(`${data.message}. Changes apply at their next login or page refresh.`);
      setSelected([]);
      loadStaff();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  // PDF of staff logins, one section per department (uses the current department / role filters)
  const downloadPdf = () => {
    const rows = visible;
    if (rows.length === 0) return;

    const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const generated = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.text('Staff Login Details', pageWidth / 2, 40, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100);
    doc.text(`Generated: ${generated}   •   Total staff: ${rows.length}`, pageWidth / 2, 56, { align: 'center' });
    doc.text('Passwords are stored encrypted and are not included.', pageWidth / 2, 68, { align: 'center' });
    doc.setTextColor(0);

    const byDept = {};
    rows.forEach((s) => {
      const d = s.department || 'No Department';
      (byDept[d] = byDept[d] || []).push(s);
    });

    let y = 90;
    Object.keys(byDept).sort().forEach((dept) => {
      const list = byDept[dept].sort((a, b) => a.name.localeCompare(b.name));
      if (y > doc.internal.pageSize.getHeight() - 90) {
        doc.addPage();
        y = 40;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.text(`${dept}  (${list.length})`, 40, y);

      autoTable(doc, {
        startY: y + 8,
        head: [['S.No', 'Name', 'Login ID', 'Role', 'Staff Type']],
        body: list.map((s, i) => [i + 1, s.name, s.userId, ROLE_LABELS[s.role] || s.role, typeLabel(s)]),
        styles: { fontSize: 9, cellPadding: 4 },
        headStyles: { fillColor: [37, 99, 235] },
        columnStyles: { 0: { cellWidth: 36, halign: 'center' } },
        margin: { left: 40, right: 40 },
      });
      y = doc.lastAutoTable.finalY + 28;
    });

    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(120);
      doc.text(`Page ${i} of ${pages}`, pageWidth - 40, doc.internal.pageSize.getHeight() - 20, { align: 'right' });
    }

    const scope = deptFilter === 'ALL' ? 'All_Departments' : shortDept(deptFilter).replace(/[^\w]+/g, '_');
    doc.save(`Staff_Login_Details_${scope}_${new Date().toISOString().slice(0, 10)}.pdf`);
  };

  const nonTeachingCount = staff.filter((s) => s.role === 'FACULTY' && s.staffType === 'NON_TEACHING').length;
  const facultyCount = staff.filter((s) => s.role === 'FACULTY').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-2xl font-extrabold text-customText dark:text-customText-dark tracking-tight flex items-center gap-2">
            <UserCog className="text-primary" /> Staff Management
          </h2>
          <p className="text-sm text-customText-muted dark:text-customText-mutedDark">
            Download staff login details and mark faculty as teaching / non-teaching
          </p>
        </div>
        <button
          type="button"
          onClick={downloadPdf}
          disabled={staff.length === 0}
          className="btn-primary flex items-center gap-2 py-2 px-4 text-sm disabled:opacity-50"
        >
          <Download size={16} /> Download Staff Details (PDF)
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          ['Total Staff', staff.length],
          ['Faculty', facultyCount],
          ['Non-Teaching', nonTeachingCount],
          ['Departments', departments.length],
        ].map(([label, value]) => (
          <div key={label} className="glass-card p-4 border border-slate-200/50 dark:border-slate-800/45">
            <p className="text-[10px] font-bold uppercase tracking-wider text-customText-muted dark:text-customText-mutedDark">{label}</p>
            <p className="text-xl font-extrabold text-customText dark:text-customText-dark">{value}</p>
          </div>
        ))}
      </div>

      {error && (
        <div className="p-4 bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-sm font-semibold rounded-xl">⚠️ {error}</div>
      )}
      {message && (
        <div className="p-4 bg-green-500/10 border border-green-500/20 text-green-600 dark:text-green-400 text-sm font-semibold rounded-xl flex items-center gap-2">
          <CheckCircle size={16} /> {message}
        </div>
      )}

      <div className="glass-card p-5 border border-slate-200/50 dark:border-slate-800/45 space-y-4">
        {/* Overall / by-department view */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-1 px-1">
          {[['ALL', 'All Departments', staff.length], ...departments.map((d) => [d, shortDept(d), staff.filter((s) => (s.department || 'No Department') === d).length])].map(
            ([value, label, count]) => (
              <button
                key={value}
                type="button"
                onClick={() => setDeptFilter(value)}
                title={value === 'ALL' ? 'Overall' : value}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap flex items-center gap-1.5 shrink-0 transition-all ${
                  deptFilter === value
                    ? 'bg-primary text-white shadow-md shadow-primary/20'
                    : 'bg-white/60 dark:bg-slate-800/60 text-customText-muted hover:text-customText border border-slate-200/50 dark:border-slate-800/50'
                }`}
              >
                <span>{label}</span>
                <span className={`text-[10px] px-1.5 rounded-full ${deptFilter === value ? 'bg-white/25' : 'bg-slate-200/70 dark:bg-slate-700/70'}`}>{count}</span>
              </button>
            )
          )}
        </div>

        <div className="flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
          <div className="flex flex-col sm:flex-row gap-3 flex-1">
            <div className="relative w-full sm:max-w-xs">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or login ID..."
                className="glass-input pl-9 py-2 text-sm w-full"
              />
            </div>
            <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} className="glass-input text-xs py-2">
              <option value="ALL">All Roles</option>
              <option value="FACULTY">Faculty</option>
              <option value="TEACHING">Faculty — Teaching</option>
              <option value="NON_TEACHING">Faculty — Non-Teaching</option>
              <option value="HOD">HOD</option>
              <option value="SUB_ADMIN">Sub Admin</option>
              <option value="ABSENT_CONTROLLER">Absent Controller</option>
            </select>
          </div>
          <div className="flex gap-2 flex-wrap">
            <button
              type="button"
              disabled={busy || selected.length === 0}
              onClick={() => setStaffType('NON_TEACHING')}
              className="flex items-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white disabled:opacity-50"
            >
              <UserMinus size={14} /> Mark Non-Teaching ({selected.length})
            </button>
            <button
              type="button"
              disabled={busy || selected.length === 0}
              onClick={() => setStaffType('TEACHING')}
              className="flex items-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
            >
              <UserCheck size={14} /> Mark Teaching
            </button>
            <button type="button" onClick={loadStaff} className="py-2 px-2.5 text-customText-muted hover:text-primary" title="Refresh">
              <RefreshCw size={14} />
            </button>
          </div>
        </div>

        <p className="text-[11px] text-customText-muted dark:text-customText-mutedDark">
          Tick the header box to select all faculty shown (overall, or a whole department using the chips above), or tick individual faculty.
          This is the only place where faculty can be made Non-Teaching. HOD, Sub Admin and Absent Controller accounts are listed for the PDF but cannot be marked.
        </p>

        {loading ? (
          <div className="flex justify-center py-12">
            <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-primary" />
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[560px] overflow-y-auto rounded-xl border border-slate-200/60 dark:border-slate-800/60">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 dark:bg-slate-800/60 sticky top-0 z-10">
                <tr className="text-left text-[11px] uppercase tracking-wider text-customText-muted dark:text-customText-mutedDark">
                  <th className="p-3 w-10">
                    <input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} title="Select all faculty shown" />
                  </th>
                  <th className="p-3">Name</th>
                  <th className="p-3">Login ID</th>
                  <th className="p-3">Role</th>
                  <th className="p-3">Department</th>
                  <th className="p-3">Staff Type</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((s) => {
                  const selectable = s.role === 'FACULTY';
                  const isSel = selected.includes(s.id);
                  return (
                    <tr
                      key={s.id}
                      onClick={() => selectable && toggle(s.id)}
                      className={`border-t border-slate-200/50 dark:border-slate-800/50 ${selectable ? 'cursor-pointer' : ''} ${
                        isSel ? 'bg-primary/10' : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'
                      }`}
                    >
                      <td className="p-3">
                        {selectable && (
                          <input type="checkbox" checked={isSel} onChange={() => toggle(s.id)} onClick={(e) => e.stopPropagation()} />
                        )}
                      </td>
                      <td className="p-3 font-bold text-customText dark:text-customText-dark">{s.name}</td>
                      <td className="p-3 font-mono text-xs text-customText dark:text-customText-dark">{s.userId}</td>
                      <td className="p-3 text-xs text-customText-muted dark:text-customText-mutedDark">{ROLE_LABELS[s.role] || s.role}</td>
                      <td className="p-3 text-xs text-customText-muted dark:text-customText-mutedDark">{shortDept(s.department)}</td>
                      <td className="p-3">
                        {s.role === 'FACULTY' ? (
                          <span
                            className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                              s.staffType === 'NON_TEACHING'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {typeLabel(s)}
                          </span>
                        ) : (
                          <span className="text-xs text-customText-muted">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {visible.length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-xs text-customText-muted">No staff found.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default StaffManagement;
