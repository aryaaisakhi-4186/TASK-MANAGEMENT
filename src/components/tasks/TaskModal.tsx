import React, { useState, useEffect, useRef } from 'react';
import { useTasks } from '../../context/TaskContext';
import { useAuth } from '../../context/AuthContext';
import { TaskItem, ComplianceCategory, TaskFrequency, TaskStatus, TaskRecurrenceMode } from '../../types';
import { X, Calendar, Copy, User, Tag, Clock, AlertTriangle, CheckCircle2, Repeat, Bot, Pin } from 'lucide-react';
import { GlassCard } from '../common/GlassCard';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { toIsoDateForInput } from '../../utils/masterImportExport';
import { computeNextCycleDueDate, isTaskRepeated, computeAutoCreateTriggerInfo } from '../../utils/complianceApplicability';

interface TaskModalProps {
  isOpen: boolean;
  task?: TaskItem | null;
  initialClientId?: string;
  onClose: () => void;
}

export const TaskModal: React.FC<TaskModalProps> = ({ isOpen, task, initialClientId, onClose }) => {
  const { clients, team, addTask, updateTask, deleteTask } = useTasks();
  const { currentUser } = useAuth();

  // Escape key handler
  useEscapeKey(onClose, isOpen);

  const isEditing = !!task;

  const [clientId, setClientId] = useState(task?.clientId || initialClientId || clients[0]?.id || '');
  const [title, setTitle] = useState(task?.title || '');
  const [description, setDescription] = useState(task?.description || '');
  const [category, setCategory] = useState<ComplianceCategory>(task?.category || 'GST');
  const [recurrenceMode, setRecurrenceMode] = useState<TaskRecurrenceMode>(() =>
    task ? (isTaskRepeated(task) ? 'REPEATED' : 'ONE_TIME') : 'REPEATED'
  );
  const [frequency, setFrequency] = useState<TaskFrequency>(task?.frequency || 'MONTHLY');
  const [dueDayOrDate, setDueDayOrDate] = useState(task?.dueDayOrDate || '20');
  const [dueDate, setDueDate] = useState(toIsoDateForInput(task?.dueDate) || new Date().toISOString().split('T')[0]);
  const dueDateInputRef = useRef<HTMLInputElement>(null);
  const [assignedTeamId, setAssignedTeamId] = useState(task?.assignedTeamId || team[0]?.id || '');
  const [status, setStatus] = useState<TaskStatus>(task?.status || 'PENDING');
  const [priority, setPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>(task?.priority || 'HIGH');
  const [financialYear, setFinancialYear] = useState(task?.financialYear || '2026-2027');

  useEffect(() => {
    if (!isOpen) return;
    if (task) {
      setClientId(task.clientId);
      setTitle(task.title);
      setDescription(task.description || '');
      setCategory(task.category);
      const repeated = isTaskRepeated(task);
      setRecurrenceMode(repeated ? 'REPEATED' : 'ONE_TIME');
      setFrequency(repeated ? (task.frequency === 'ONE_TIME' ? 'MONTHLY' : task.frequency) : 'ONE_TIME');
      setDueDayOrDate(task.dueDayOrDate);
      const isoDue = toIsoDateForInput(task.dueDate) || new Date().toISOString().split('T')[0];
      setDueDate(isoDue);
      if (dueDateInputRef.current) dueDateInputRef.current.value = isoDue;
      setAssignedTeamId(task.assignedTeamId);
      setStatus(task.status);
      setPriority(task.priority);
      setFinancialYear(task.financialYear);
    } else {
      const defaultClientId = initialClientId || clients[0]?.id || '';
      const selectedClient = clients.find(c => c.id === defaultClientId);
      setClientId(defaultClientId);
      setTitle('');
      setDescription('');
      setCategory('GST');
      setRecurrenceMode('REPEATED');
      setFrequency('MONTHLY');
      const today = new Date().toISOString().split('T')[0];
      setDueDate(today);
      if (dueDateInputRef.current) dueDateInputRef.current.value = today;
      const dayNum = parseInt(today.split('-')[2] || '20', 10);
      setDueDayOrDate(Math.max(1, dayNum - 5).toString());
      setAssignedTeamId(selectedClient?.assignedTeamId || team[0]?.id || '');
      setStatus('PENDING');
      setPriority('HIGH');
      setFinancialYear('2026-2027');
    }
  }, [task?.id, initialClientId, isOpen]);

  if (!isOpen) return null;

  const effectiveFrequency: TaskFrequency = recurrenceMode === 'ONE_TIME' ? 'ONE_TIME' : (frequency === 'ONE_TIME' ? 'MONTHLY' : frequency);
  const nextAutoDueDate = recurrenceMode === 'REPEATED'
    ? computeNextCycleDueDate(dueDate, effectiveFrequency, dueDayOrDate)
    : undefined;
  const autoCreateTriggerInfo = recurrenceMode === 'REPEATED'
    ? computeAutoCreateTriggerInfo(dueDate, effectiveFrequency)
    : undefined;

  const handleSelectRecurrenceTab = (mode: TaskRecurrenceMode) => {
    setRecurrenceMode(mode);
    if (mode === 'ONE_TIME') {
      setFrequency('ONE_TIME');
    } else if (frequency === 'ONE_TIME') {
      setFrequency('MONTHLY');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const selectedClient = clients.find(c => c.id === clientId);
    const selectedTeamMember = team.find(t => t.id === assignedTeamId);
    const finalDueDate = (dueDateInputRef.current?.value || dueDate).trim();
    const isRepeatedTask = recurrenceMode === 'REPEATED' && effectiveFrequency !== 'ONE_TIME';

    const taskPayload = {
      clientId,
      clientName: selectedClient?.tradeName || 'Client',
      title,
      description,
      category,
      frequency: effectiveFrequency,
      recurrenceMode: isRepeatedTask ? ('REPEATED' as const) : ('ONE_TIME' as const),
      isRecurring: isRepeatedTask,
      dueDayOrDate,
      dueDate: finalDueDate,
      nextAutoScheduledDate: isRepeatedTask
        ? computeNextCycleDueDate(finalDueDate, effectiveFrequency, dueDayOrDate)
        : undefined,
      status,
      assignedTeamId,
      assignedTeamName: selectedTeamMember?.name || 'Staff',
      priority,
      financialYear,
      period: effectiveFrequency === 'MONTHLY' ? `Month: ${dueDayOrDate}` : effectiveFrequency,
      completedAt: status === 'DONE' ? new Date().toISOString() : undefined,
      completedBy: status === 'DONE' ? currentUser?.name : undefined,
    };

    if (isEditing && task) {
      updateTask(task.id, taskPayload);
    } else {
      addTask(taskPayload);
    }
    onClose();
  };

  const handleDelete = () => {
    if (!task) return;
    const remark = window.prompt(`Task "${task.title}" delete karne ke liye Remark likhna anivarya hai.\n\nKripya deletion remark / karan likhein:`);
    if (!remark || !remark.trim()) {
      alert('Task delete nahi kiya gaya. Bina remark likhe task delete nahi ho sakta.');
      return;
    }
    deleteTask(task.id, remark.trim());
    onClose();
  };

  return (
    <div 
      className="fixed inset-0 z-50 overflow-y-auto p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center animate-in fade-in duration-150"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div 
        className="relative w-full max-w-2xl bg-white dark:bg-slate-900 border border-amber-400/40 rounded-3xl p-5 sm:p-6 shadow-2xl animate-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto my-auto scrollbar-thin select-text"
        onClick={(e) => e.stopPropagation()}
      >
        <button 
          onClick={onClose} 
          title="Close" 
          className="absolute top-4 right-4 p-2 text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 transition-colors"
        >
          <X size={18} />
        </button>

        <div className="mb-4 select-none">
          <h2 className="text-xl font-bold text-slate-900 dark:text-white font-serif flex items-center gap-2">
            {isEditing ? 'Edit Statutory Compliance Task' : 'Create New Statutory Task'}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure compliance parameters, statutory deadlines & staff assignments
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          
          {/* Task Recurrence Mode Tab: Repeated vs One-Time */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
              Task Recurrence Type (Repeated vs One-Time)
            </label>
            <div className="grid grid-cols-2 gap-2 p-1.5 rounded-2xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => handleSelectRecurrenceTab('REPEATED')}
                className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  recurrenceMode === 'REPEATED'
                    ? 'bg-blue-600 text-white shadow-md shadow-blue-600/20'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Repeat size={15} />
                <span>🔁 Repeated Task (Auto-Next Due)</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectRecurrenceTab('ONE_TIME')}
                className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  recurrenceMode === 'ONE_TIME'
                    ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-500/20'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Pin size={15} />
                <span>1️⃣ One-Time Task (Single Only)</span>
              </button>
            </div>

            {recurrenceMode === 'REPEATED' ? (
              <div className="p-2.5 rounded-xl bg-blue-500/10 border border-blue-500/30 text-blue-800 dark:text-blue-300 text-[11px] flex items-start gap-2">
                <Bot size={16} className="text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <div>
                    <span className="font-bold">🤖 CA CompliBot AI Auto-Create Schedule ({effectiveFrequency}):</span>{' '}
                    <strong>{autoCreateTriggerInfo?.triggerRuleDescription}</strong>
                  </div>
                  <div className="text-[10px] font-mono text-blue-700 dark:text-blue-300">
                    • Auto-Create Trigger: <strong>{autoCreateTriggerInfo?.triggerShortLabel}</strong> → Next Statutory Due Date: <strong>{nextAutoDueDate}</strong>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-300 text-[11px] flex items-start gap-2">
                <Pin size={15} className="text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">1️⃣ One-Time Task Mode:</span> Ye task kewal ek baar ke liye hai. Complete (DONE) hone ke baad CA CompliBot AI ise next due date par repeat nahi karega.
                </div>
              </div>
            )}
          </div>

          {/* Client Selection */}
          <div>
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">Select Client Entity</label>
            <select
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold focus:border-amber-500 focus:outline-none shadow-sm"
            >
              {clients.map(c => (
                <option key={c.id} value={c.id}>
                  {c.tradeName} ({c.pan})
                </option>
              ))}
            </select>
          </div>

          {/* Title */}
          <div>
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">Compliance Task Title</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. GSTR-3B Monthly Return Filing"
              className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold focus:border-amber-500 focus:outline-none shadow-sm"
            />
          </div>

          {/* Category & Frequency */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ComplianceCategory)}
                className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold"
              >
                <option value="GST">GST Compliance</option>
                <option value="VAT">VAT / State Tax</option>
                <option value="TDS">TDS / TCS</option>
                <option value="INCOME_TAX">Income Tax</option>
                <option value="AUDIT">Tax & Statutory Audit</option>
                <option value="ROC">ROC / MCA Filings</option>
                <option value="BOOKKEEPING">Bookkeeping / Accounting</option>
                <option value="PF_ESIC">PF & ESIC</option>
                <option value="ADVANCE_TAX">Advance Tax</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">
                {recurrenceMode === 'REPEATED' ? 'Repeat Frequency (Monthly / Quarterly / Yearly)' : 'Frequency (One-Time Locked)'}
              </label>
              <select
                value={effectiveFrequency}
                onChange={(e) => {
                  const newFreq = e.target.value as TaskFrequency;
                  setFrequency(newFreq);
                  if (newFreq === 'ONE_TIME') {
                    setRecurrenceMode('ONE_TIME');
                  } else {
                    setRecurrenceMode('REPEATED');
                  }
                  if (newFreq === 'DAILY') {
                    setDueDayOrDate('Daily');
                  } else if ((newFreq === 'MONTHLY' || newFreq === 'QUARTERLY') && dueDate) {
                    const day = parseInt(dueDate.split('-')[2] || '0', 10);
                    if (day > 0) {
                      setDueDayOrDate(Math.max(1, day - 5).toString());
                    }
                  }
                }}
                className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-semibold"
              >
                {recurrenceMode === 'REPEATED' ? (
                  <>
                    <option value="MONTHLY">Monthly (Har Mahine Repeat)</option>
                    <option value="QUARTERLY">Quarterly (Har Quarter Repeat)</option>
                    <option value="YEARLY">Yearly (Har Saal Repeat)</option>
                    <option value="WEEKLY">Weekly (Har Hafte Repeat)</option>
                    <option value="DAILY">Daily (Har Din Repeat)</option>
                  </>
                ) : (
                  <option value="ONE_TIME">One-Time Assignment (Sirf Ek Baar)</option>
                )}
              </select>
            </div>
          </div>

          {/* Quick Frequency & Filing Presets for GST and VAT */}
          {category === 'VAT' && (
            <div className="p-2.5 rounded-xl bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/50 space-y-1.5 animate-in fade-in duration-150">
              <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300 block">
                ⚡ VAT Preset Options (Quarterly / Yearly Return & Monthly Tax)
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setTitle('VAT Quarterly Return Filing');
                    setFrequency('QUARTERLY');
                    setDueDate('2026-10-30');
                    setDueDayOrDate('25');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 text-[11px] font-bold hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors shadow-xs"
                >
                  📄 VAT Return (Quarterly - 30th / Rule 25)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTitle('VAT Annual Return Filing');
                    setFrequency('YEARLY');
                    setDueDate('2027-04-30');
                    setDueDayOrDate('25');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 text-[11px] font-bold hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors shadow-xs"
                >
                  📅 VAT Return (Yearly - 30th / Rule 25)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTitle('Monthly VAT Tax Payment');
                    setFrequency('MONTHLY');
                    setDueDate('2026-09-10');
                    setDueDayOrDate('5');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300 text-[11px] font-bold hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors shadow-xs"
                >
                  💰 Monthly VAT Tax Payment (10th / Rule 5)
                </button>
              </div>
            </div>
          )}

          {category === 'GST' && (
            <div className="p-2.5 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 space-y-1.5 animate-in fade-in duration-150">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 block">
                ⚡ GST Preset Options (Monthly / Quarterly QRMP / GSTR-9 / 9C)
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setTitle('GSTR-1 Monthly Outward Return');
                    setFrequency('MONTHLY');
                    setDueDate('2026-09-11');
                    setDueDayOrDate('6');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 text-[11px] font-bold hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors shadow-xs"
                >
                  GSTR-1 (Monthly - 11th)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTitle('GSTR-1 Quarterly Return (QRMP Scheme)');
                    setFrequency('QUARTERLY');
                    setDueDate('2026-10-13');
                    setDueDayOrDate('8');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 text-[11px] font-bold hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors shadow-xs"
                >
                  GSTR-1 (Quarterly / QRMP - 13th)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTitle('GSTR-3B Monthly Return & Tax Settlement');
                    setFrequency('MONTHLY');
                    setDueDate('2026-09-20');
                    setDueDayOrDate('15');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 text-[11px] font-bold hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors shadow-xs"
                >
                  GSTR-3B (Monthly - 20th)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTitle('GSTR-3B Quarterly Return (QRMP Scheme)');
                    setFrequency('QUARTERLY');
                    setDueDate('2026-10-22');
                    setDueDayOrDate('17');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 text-[11px] font-bold hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors shadow-xs"
                >
                  GSTR-3B (Quarterly / QRMP - 22nd)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTitle('GSTR-9 Annual Return');
                    setFrequency('YEARLY');
                    setDueDate('2026-12-31');
                    setDueDayOrDate('26');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 text-[11px] font-bold hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors shadow-xs"
                >
                  GSTR-9 (Annual Return - 31 Dec)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTitle('GSTR-9C Reconciliation Statement & Audit Certification');
                    setFrequency('YEARLY');
                    setDueDate('2026-12-31');
                    setDueDayOrDate('26');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 text-[11px] font-bold hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors shadow-xs"
                >
                  GSTR-9C (Reconciliation / Audit - 31 Dec)
                </button>
              </div>
            </div>
          )}

          {/* Due Rule & Due Date */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">Due Rule / Day</label>
                <span className="text-[10px] text-amber-600 dark:text-amber-400 font-mono">
                  {frequency === 'MONTHLY' || frequency === 'QUARTERLY' ? '5 Days Prior' : frequency === 'DAILY' ? 'Daily' : ''}
                </span>
              </div>
              <input
                type="text"
                value={dueDayOrDate}
                onChange={(e) => setDueDayOrDate(e.target.value)}
                placeholder={frequency === 'DAILY' ? 'Daily' : 'e.g. 5, 6, 15, 25, Daily'}
                className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-mono font-bold"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">Target Due Date</label>
              <input
                key={`task-due-date-${task?.id || 'new'}-${isOpen}`}
                ref={dueDateInputRef}
                type="date"
                defaultValue={dueDate}
                onChange={(e) => {
                  const newDate = e.target.value;
                  setDueDate(newDate);
                  if ((effectiveFrequency === 'MONTHLY' || effectiveFrequency === 'QUARTERLY') && newDate) {
                    const day = parseInt(newDate.split('-')[2] || '0', 10);
                    if (day > 0) {
                      setDueDayOrDate(Math.max(1, day - 5).toString());
                    }
                  } else if (effectiveFrequency === 'DAILY') {
                    setDueDayOrDate('Daily');
                  }
                }}
                onBlur={(e) => setDueDate(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-mono"
              />
              {recurrenceMode === 'REPEATED' && nextAutoDueDate && (
                <p className="text-[10px] font-mono text-blue-600 dark:text-blue-400 font-bold mt-1">
                  🔁 Next Auto-Setup: {nextAutoDueDate}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as TaskStatus)}
                className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs font-bold"
              >
                <option value="PENDING">PENDING</option>
                <option value="IN_PROGRESS">IN PROGRESS</option>
                <option value="DONE">COMPLETED (DONE)</option>
                <option value="NOT_APPLICABLE">NOT APPLICABLE</option>
              </select>
            </div>
          </div>

          {/* Assigned Staff & Priority */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">Assigned Team Member</label>
              <select
                value={assignedTeamId}
                onChange={(e) => setAssignedTeamId(e.target.value)}
                className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs"
              >
                <option value="">-- None / Unassigned (Blank) --</option>
                {team.map(t => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.designation || 'Staff'})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as any)}
                className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs"
              >
                <option value="LOW">Low</option>
                <option value="MEDIUM">Medium</option>
                <option value="HIGH">High</option>
                <option value="CRITICAL">Critical</option>
              </select>
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="block text-xs font-bold text-slate-800 dark:text-slate-200 mb-1">Description & Statutory Notes</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Provide filing instructions or challan details..."
              className="w-full px-3.5 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs focus:border-amber-500 focus:outline-none"
            />
          </div>

          {/* Form Actions */}
          <div className="flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-800">
            {isEditing ? (
              <button
                type="button"
                onClick={handleDelete}
                className="px-3.5 py-2 rounded-xl bg-red-500/10 hover:bg-red-500 text-red-600 hover:text-white text-xs font-bold transition-all"
              >
                Delete Task
              </button>
            ) : <div></div>}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-300 text-xs font-semibold border border-slate-300 dark:border-slate-700"
              >
                Cancel <span className="text-[10px] text-slate-400 font-mono"></span>
              </button>
              <button
                type="submit"
                className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs shadow-lg shadow-amber-500/20"
              >
                {isEditing ? 'Save Changes' : 'Create Task'}
              </button>
            </div>
          </div>

        </form>
      </div>
    </div>
  );
};
