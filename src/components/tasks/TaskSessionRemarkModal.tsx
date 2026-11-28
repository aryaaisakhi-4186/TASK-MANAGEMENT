import React, { useState, useEffect, useRef } from 'react';
import { TaskItem, TaskStatus, ComplianceCategory, TaskFrequency } from '../../types';
import { useTasks } from '../../context/TaskContext';
import { useAuth } from '../../context/AuthContext';
import { Check, X, FileText, Clock, Building, CheckCircle2, MessageSquare, UserCheck, ArrowRightCircle, Send } from 'lucide-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { toIsoDateForInput } from '../../utils/masterImportExport';

interface Props {
  isOpen: boolean;
  task: TaskItem | null;
  durationSeconds?: number;
  initialForwardMode?: boolean;
  onClose: () => void;
  onConfirmSave: (
    remarks: string,
    status: TaskStatus,
    handoverInfo?: {
      assigneeId: string;
      assigneeName: string;
      nextTaskTitle: string;
      handoverNotes: string;
    }
  ) => void;
}

const QUICK_FORWARD_PRESETS: { label: string; title: string; category: ComplianceCategory; frequency: TaskFrequency; dueRule: string }[] = [
  { label: 'GSTR-1 Return', title: 'GSTR-1 Monthly Outward Return', category: 'GST', frequency: 'MONTHLY', dueRule: '6' },
  { label: 'GSTR-3B Return', title: 'GSTR-3B Monthly Return & Tax Settlement', category: 'GST', frequency: 'MONTHLY', dueRule: '15' },
  { label: 'TDS Challan 281', title: 'Monthly TDS Payment (Challan 281)', category: 'TDS', frequency: 'MONTHLY', dueRule: '2' },
  { label: 'ITR Filing', title: 'Income Tax Return (ITR) Annual Filing', category: 'INCOME_TAX', frequency: 'YEARLY', dueRule: '26' },
  { label: 'Tax Audit 44AB', title: 'Statutory / Tax Audit (44AB) Finalization', category: 'AUDIT', frequency: 'YEARLY', dueRule: '25' },
  { label: 'Final Portal Verification', title: 'Final Verification & Portal Submission', category: 'GST', frequency: 'ONE_TIME', dueRule: '15' },
];

export const TaskSessionRemarkModal: React.FC<Props> = ({
  isOpen,
  task,
  durationSeconds = 0,
  initialForwardMode = false,
  onClose,
  onConfirmSave
}) => {
  const { team, tasks, addTask, updateTask } = useTasks();
  const { currentUser } = useAuth();

  const [remarks, setRemarks] = useState('');
  const [targetStatus, setTargetStatus] = useState<TaskStatus>('DONE');

  // Handover / Forward Next Work State
  const [enableHandover, setEnableHandover] = useState(initialForwardMode);
  const [nextAssigneeId, setNextAssigneeId] = useState('');
  const [nextTaskTitle, setNextTaskTitle] = useState('');
  const [nextCategory, setNextCategory] = useState<ComplianceCategory>('GST');
  const [nextFrequency, setNextFrequency] = useState<TaskFrequency>('MONTHLY');
  const [nextDueDate, setNextDueDate] = useState('');
  const nextDueDateRef = useRef<HTMLInputElement>(null);
  const [handoverNotes, setHandoverNotes] = useState('');

  useEscapeKey(onClose, isOpen);

  useEffect(() => {
    if (!isOpen || !task) return;
    setRemarks('');
    setTargetStatus('DONE');
    setEnableHandover(initialForwardMode);

    // Default next assignee: prefer DIVYA or another team member different from current task's assignee
    const divyaMember = team.find(m => (m.name || '').trim().toUpperCase().includes('DIVYA') && m.id !== task.assignedTeamId);
    const otherMember = divyaMember || team.find(m => m.id !== task.assignedTeamId) || team[0];
    setNextAssigneeId(otherMember?.id || 'admin');

    const titleUpper = (task.title || '').toUpperCase();
    if (titleUpper.includes('FEEDING') || titleUpper.includes('BOOKKEEPING') || titleUpper.includes('ACCOUNT')) {
      setNextTaskTitle('GSTR-1 Monthly Outward Return');
      setNextCategory('GST');
      setNextFrequency('MONTHLY');
    } else if (titleUpper.includes('GSTR-1')) {
      setNextTaskTitle('GSTR-3B Monthly Return & Tax Settlement');
      setNextCategory('GST');
      setNextFrequency('MONTHLY');
    } else {
      setNextTaskTitle('');
      setNextCategory(task.category || 'GST');
      setNextFrequency(task.frequency || 'MONTHLY');
    }

    const defaultDue = toIsoDateForInput(task.dueDate) || new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];
    setNextDueDate(defaultDue);
    if (nextDueDateRef.current) nextDueDateRef.current.value = defaultDue;
    setHandoverNotes('');
  }, [task?.id, isOpen, initialForwardMode]);

  if (!isOpen || !task) return null;

  const senderName = task.assignedTeamName || currentUser?.name || 'Team Member';
  const minutesWorked = durationSeconds > 0 ? Math.max(1, Math.round(durationSeconds / 60)) : 0;
  const hrs = Math.floor(durationSeconds / 3600);
  const mins = Math.floor((durationSeconds % 3600) / 60);
  const secs = durationSeconds % 60;
  const timeFormatted = hrs > 0
    ? `${hrs}h ${mins}m ${secs}s`
    : `${mins}m ${secs}s (${durationSeconds}s)`;

  const handleQuickDoneWithoutForward = () => {
    onConfirmSave(remarks.trim() || `Completed by ${senderName}`, 'DONE', undefined);
    onClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    let handoverData: {
      assigneeId: string;
      assigneeName: string;
      nextTaskTitle: string;
      handoverNotes: string;
    } | undefined = undefined;

    if (enableHandover && nextAssigneeId) {
      let assigneeName = 'Managing Partner (Admin)';
      if (nextAssigneeId !== 'admin') {
        const found = team.find(m => m.id === nextAssigneeId);
        if (found) assigneeName = found.name;
      }

      const rawNextTitle = nextTaskTitle.trim() || `Next Stage: ${task.title}`;
      const noteText = handoverNotes.trim() || remarks.trim() || `${task.title} complete kar diya hai, aage ka kaam complete karein.`;
      const forwardDesc = `➡️ [Forwarded by ${senderName} after completing "${task.title}"]: ${noteText}`;
      const finalDue = (nextDueDateRef.current?.value || nextDueDate || task.dueDate).trim();

      handoverData = {
        assigneeId: nextAssigneeId,
        assigneeName,
        nextTaskTitle: rawNextTitle,
        handoverNotes: noteText
      };

      // Check if this client already has a different task matching rawNextTitle (e.g. GSTR-1 Monthly Outward Return)
      const normNextTitle = rawNextTitle.toLowerCase().replace(/[^a-z0-9]/g, '');
      const normCurrentTitle = (task.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');

      const existingMatchingTask = tasks.find(
        t =>
          t.id !== task.id &&
          ((t.clientId && t.clientId === task.clientId) || (t.clientName || '').trim().toLowerCase() === (task.clientName || '').trim().toLowerCase()) &&
          (t.title || '').toLowerCase().replace(/[^a-z0-9]/g, '') === normNextTitle
      );

      if (existingMatchingTask) {
        // Update the client's existing target task (e.g. GSTR-1) to PENDING, assign to DIVYA, and attach forward remarks!
        updateTask(existingMatchingTask.id, {
          status: 'PENDING',
          assignedTeamId: nextAssigneeId,
          assignedTeamName: assigneeName,
          dueDate: finalDue || existingMatchingTask.dueDate,
          description: forwardDesc,
          priority: 'HIGH',
        });
      } else {
        // Ensure title doesn't collide with the task being marked DONE so deduplicateTasks keeps both!
        const safeNewTitle = normNextTitle === normCurrentTitle
          ? `${rawNextTitle} (Forwarded to ${assigneeName})`
          : rawNextTitle;

        const dayNum = parseInt((finalDue.split('-')[2] || '20'), 10);
        const dueRule = nextFrequency === 'DAILY' ? 'Daily' : String(Math.max(1, (isNaN(dayNum) ? 20 : dayNum) - 5));

        addTask({
          clientId: task.clientId,
          clientName: task.clientName,
          title: safeNewTitle,
          description: forwardDesc,
          category: nextCategory,
          frequency: nextFrequency,
          recurrenceMode: nextFrequency === 'ONE_TIME' ? 'ONE_TIME' : 'REPEATED',
          isRecurring: nextFrequency !== 'ONE_TIME',
          dueDayOrDate: dueRule,
          dueDate: finalDue,
          status: 'PENDING',
          assignedTeamId: nextAssigneeId,
          assignedTeamName: assigneeName,
          priority: 'HIGH',
          financialYear: task.financialYear || 'Tax Year 2026-27',
          period: task.period
        });
      }
    }

    const finalRemarks = enableHandover && handoverData
      ? `${remarks.trim() ? remarks.trim() + ' | ' : ''}➡️ Forwarded "${handoverData.nextTaskTitle}" to ${handoverData.assigneeName}: ${handoverData.handoverNotes}`
      : (remarks.trim() || `Completed by ${senderName}`);

    onConfirmSave(finalRemarks, targetStatus, handoverData);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md animate-in zoom-in-95 duration-200"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="relative w-full max-w-xl bg-white dark:bg-slate-900 border border-emerald-500/40 rounded-3xl p-5 sm:p-6 shadow-2xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          title="Close"
          className="absolute top-4 right-4 p-2 text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-full bg-slate-100 dark:bg-slate-800"
        >
          <X size={18} />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3 mb-4">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <CheckCircle2 size={24} />
          </div>
          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white font-serif">
              Task Complete & Forward Next Work
            </h3>
            <p className="text-xs text-slate-500">
              Task DONE karein aur agar aage ka kaam pending hai to agle team member ko forward karein
            </p>
          </div>
        </div>

        {/* Current Task Summary Card */}
        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-1.5 mb-4 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-slate-500 flex items-center gap-1 font-medium">
              <Building size={13} className="text-amber-500" /> Client:
            </span>
            <strong className="text-slate-900 dark:text-white font-bold">{task.clientName}</strong>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-slate-500 flex items-center gap-1 font-medium">
              <FileText size={13} className="text-blue-500" /> Completed Task:
            </span>
            <span className="text-slate-800 dark:text-slate-200 font-bold">{task.title}</span>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-slate-500 flex items-center gap-1 font-medium">
              <UserCheck size={13} className="text-emerald-500" /> Completed By Staff:
            </span>
            <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 font-bold">
              {senderName}
            </span>
          </div>

          {durationSeconds > 0 && (
            <div className="flex items-center justify-between pt-1 border-t border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 flex items-center gap-1 font-medium">
                <Clock size={13} className="text-emerald-500" /> Time Logged:
              </span>
              <span className="px-2.5 py-0.5 rounded-lg bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 font-bold font-mono">
                {timeFormatted} ({minutesWorked} mins)
              </span>
            </div>
          )}
        </div>

        {/* Mode Switcher Tabs: Mark Done Only vs Mark Done & Forward Next Pending Work */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1.5 rounded-2xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 mb-4">
          <button
            type="button"
            onClick={() => setEnableHandover(true)}
            className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              enableHandover
                ? 'bg-amber-500 text-slate-950 shadow-md'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ArrowRightCircle size={15} />
            <span>➡️ Done & Forward Next Work</span>
          </button>

          <button
            type="button"
            onClick={() => setEnableHandover(false)}
            className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              !enableHandover
                ? 'bg-emerald-600 text-white shadow-md'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <CheckCircle2 size={15} />
            <span>✅ Done Only (No Pending Forward)</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          
          {enableHandover ? (
            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3 animate-in fade-in">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-amber-900 dark:text-amber-300 text-xs flex items-center gap-1.5 uppercase tracking-wider">
                  <Send size={14} className="text-amber-600" /> Forward Next Pending Work to Team Member
                </h4>
                <span className="text-[10px] text-amber-700 dark:text-amber-400 font-semibold">
                  From: {senderName}
                </span>
              </div>

              {/* 1. Agla Task Kise Forward Karna Hai? */}
              <div>
                <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">
                  1. Agla Task Kise Forward Karna Hai? (Select Team Member) *
                </label>
                <select
                  value={nextAssigneeId}
                  onChange={(e) => setNextAssigneeId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-amber-400 dark:border-amber-600 text-slate-900 dark:text-white text-xs font-bold focus:border-amber-500 focus:outline-none"
                >
                  {team.map(m => (
                    <option key={m.id} value={m.id}>
                      👤 {m.name} ({m.designation || 'Team Member'})
                    </option>
                  ))}
                  <option value="admin">👑 Managing Partner (Admin)</option>
                </select>
              </div>

              {/* 2. Kya Work / Agla Task Forward Karna Hai? */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                  <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
                    2. Kya Work / Agla Task Forward Karna Hai? (Next Task Title) *
                  </label>
                </div>

                {/* Quick Presets */}
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {QUICK_FORWARD_PRESETS.map(preset => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setNextTaskTitle(preset.title);
                        setNextCategory(preset.category);
                        setNextFrequency(preset.frequency);
                      }}
                      className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ${
                        nextTaskTitle === preset.title
                          ? 'bg-amber-500 text-slate-950 border-amber-600 shadow-xs'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:border-amber-400'
                      }`}
                    >
                      ⚡ {preset.label}
                    </button>
                  ))}
                </div>

                <input
                  type="text"
                  required={enableHandover}
                  value={nextTaskTitle}
                  onChange={(e) => setNextTaskTitle(e.target.value)}
                  placeholder="e.g. GSTR-1 Monthly Outward Return (ya aage jo kaam karna hai wo likhein)"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold focus:border-amber-500 focus:outline-none"
                />
              </div>

              {/* Category, Frequency & Target Due Date */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Category</label>
                  <select
                    value={nextCategory}
                    onChange={(e) => setNextCategory(e.target.value as ComplianceCategory)}
                    className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold"
                  >
                    <option value="GST">GST</option>
                    <option value="TDS">TDS / TCS</option>
                    <option value="INCOME_TAX">Income Tax</option>
                    <option value="AUDIT">Tax Audit</option>
                    <option value="VAT">VAT</option>
                    <option value="BOOKKEEPING">Bookkeeping / Feeding</option>
                    <option value="ROC">ROC / MCA</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Frequency</label>
                  <select
                    value={nextFrequency}
                    onChange={(e) => setNextFrequency(e.target.value as TaskFrequency)}
                    className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold"
                  >
                    <option value="MONTHLY">Monthly</option>
                    <option value="QUARTERLY">Quarterly</option>
                    <option value="YEARLY">Yearly</option>
                    <option value="DAILY">Daily</option>
                    <option value="ONE_TIME">One-Time</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 dark:text-slate-300 mb-1">Target Due Date</label>
                  <input
                    key={`fwd-due-${task.id}-${isOpen}`}
                    ref={nextDueDateRef}
                    type="date"
                    defaultValue={nextDueDate}
                    onChange={(e) => setNextDueDate(e.target.value)}
                    onBlur={(e) => setNextDueDate(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-mono"
                  />
                </div>
              </div>

              {/* 3. Forward Remark / Instructions */}
              <div>
                <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">
                  3. Forward Remark / Instructions (Kya complete hua aur aage kya karna hai?) *
                </label>
                <textarea
                  rows={2}
                  required={enableHandover}
                  value={handoverNotes}
                  onChange={(e) => setHandoverNotes(e.target.value)}
                  placeholder={`e.g. ${senderName} ne ${task.title} complete kar di hai, aage GSTR-1 verify karke portal par file karna hai...`}
                  className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs focus:border-amber-500 focus:outline-none"
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="block font-bold text-slate-800 dark:text-slate-200 mb-1.5 flex items-center justify-between">
                <span>Completion Remarks / Notes (Optional)</span>
                <span className="text-[10px] text-slate-400 font-normal">Saves with Completed Task</span>
              </label>
              <textarea
                rows={2}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="e.g. Return successfully filed / Challan paid (or leave blank for instant completion)..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs focus:border-emerald-500 focus:outline-none"
              />
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={handleQuickDoneWithoutForward}
              className="px-3.5 py-2.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-600 text-emerald-800 dark:text-emerald-300 hover:text-white font-bold text-xs border border-emerald-500/30 transition-all cursor-pointer"
              title="Directly mark task DONE without forwarding"
            >
              ✓ Quick Done (No Forward)
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-300 font-semibold text-xs border border-slate-300 dark:border-slate-700"
              >
                Cancel
              </button>

              <button
                type="submit"
                className={`px-5 py-2.5 rounded-xl font-bold text-xs shadow-lg flex items-center gap-1.5 transition-all active:scale-95 cursor-pointer ${
                  enableHandover
                    ? 'bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-amber-500/25'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/25'
                }`}
              >
                <Check size={16} />
                <span>
                  {enableHandover
                    ? `Done & Forward to ${team.find(m => m.id === nextAssigneeId)?.name || 'Admin'}`
                    : 'Confirm Task Done'}
                </span>
              </button>
            </div>
          </div>

        </form>
      </div>
    </div>
  );
};
