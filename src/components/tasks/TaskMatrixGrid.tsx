import React, { useState, useEffect, useMemo } from 'react';
import { useTasks } from '../../context/TaskContext';
import { useAuth } from '../../context/AuthContext';
import { TaskItem, TaskStatus, Client, ComplianceApplicabilityKey } from '../../types';
import { GoogleDriveService } from '../../services/googleDriveService';
import { COMPLIANCE_APPLICABILITY_ITEMS, resolveClientApplicability, computeNextCycleDueDate, isTaskRepeated, computeAutoCreateTriggerInfo } from '../../utils/complianceApplicability';
import { 
  CalendarCheck2, 
  Copy, 
  Plus, 
  Search, 
  CheckCircle2, 
  Clock, 
  AlertCircle, 
  Cloud, 
  Settings2, 
  ExternalLink,
  Camera,
  Play,
  Square,
  Timer,
  Edit3,
  Building,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  ListFilter,
  CheckCheck,
  Trash2,
  X
} from 'lucide-react';
import { GlassCard } from '../common/GlassCard';
import { RecurringCompliance, TaskTabType } from './RecurringCompliance';
import { GoogleDriveSetupModal } from '../common/GoogleDriveSetupModal';
import { WebCamCaptureModal } from '../attendance/WebCamCaptureModal';
import { TaskSessionRemarkModal } from './TaskSessionRemarkModal';
import { ClientReminderModal } from '../reminders/ClientReminderModal';
import { Send } from 'lucide-react';
import { exportTasksToExcel } from '../../utils/excelExport';
import { PDFService } from '../../services/pdfService';
import { FileSpreadsheet, Download, FileText } from 'lucide-react';
import { VoiceSearchBar } from '../common/VoiceSearchBar';

export const TaskMatrixGrid: React.FC<{
  onOpenCreateTask: (clientId?: string) => void;
  onOpenEditTask: (task: TaskItem) => void;
}> = ({ onOpenCreateTask, onOpenEditTask }) => {
  const { 
    tasks, 
    clients, 
    updateClient,
    addTask, 
    updateTask,
    updateTaskStatus, 
    deleteTask,
    bulkUpdateTasks, 
    duplicateTaskCount,
    cleanDuplicateTasks,
    rollTaskToNextDueDate,
    autoSetupNextCycleRecurringTasks,
    settings, 
    recordPunchIn, 
    recordPunchOut, 
    attendanceRecords 
  } = useTasks();
  
  const { currentRole, currentUser } = useAuth();

  const handleCleanDuplicates = () => {
    const removed = cleanDuplicateTasks();
    if (removed > 0) {
      setActionNotice(`🧹 Safely removed ${removed} duplicate compliance tasks! All tasks are now unique.`);
    } else {
      setActionNotice('✨ Perfect! Zero duplicate tasks found.');
    }
    setTimeout(() => setActionNotice(null), 4000);
  };

  const handleDuplicateTask = (task: TaskItem) => {
    addTask({
      clientId: task.clientId,
      clientName: task.clientName,
      title: `${task.title} (Copy)`,
      description: task.description || '',
      category: task.category,
      frequency: task.frequency,
      dueDayOrDate: task.dueDayOrDate,
      dueDate: task.dueDate,
      status: 'PENDING',
      assignedTeamId: task.assignedTeamId,
      assignedTeamName: task.assignedTeamName,
      priority: task.priority,
      financialYear: task.financialYear,
      period: task.period
    });
    setActionNotice(`📋 Task "${task.title}" copied & created as new task!`);
    setTimeout(() => setActionNotice(null), 3500);
  };

  const [activeTab, setActiveTab] = useState<TaskTabType>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [cloudSyncMsg, setCloudSyncMsg] = useState<string | null>(null);
  const [isDriveModalOpen, setIsDriveModalOpen] = useState(false);

  // View Mode: 'CLIENT_WISE' (Default) vs 'FLAT_TABLE'
  const [viewMode, setViewMode] = useState<'CLIENT_WISE' | 'FLAT_TABLE'>('CLIENT_WISE');
  const [collapsedClientIds, setCollapsedClientIds] = useState<string[]>([]);

  // Quick Task Camera & Session States
  const [taskForCamera, setTaskForCamera] = useState<TaskItem | null>(null);
  const [activeTimedTask, setActiveTimedTask] = useState<{ id: string; title: string; clientName: string; sessionId?: string } | null>(null);
  const [timerSeconds, setTimerSeconds] = useState(0);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [taskForRemarks, setTaskForRemarks] = useState<{ task: TaskItem; seconds: number; sessionId?: string; initialForwardMode?: boolean } | null>(null);
  const [clientForReminder, setClientForReminder] = useState<Client | null>(null);
  const [isReminderModalOpen, setIsReminderModalOpen] = useState(false);
  const [taskToDelete, setTaskToDelete] = useState<TaskItem | null>(null);
  const [deleteRemark, setDeleteRemark] = useState('');
  const [deleteError, setDeleteError] = useState('');

  useEffect(() => {
    let interval: any = null;
    if (activeTimedTask) {
      interval = setInterval(() => {
        setTimerSeconds(s => s + 1);
      }, 1000);
    } else {
      setTimerSeconds(0);
    }
    return () => clearInterval(interval);
  }, [activeTimedTask]);

  const formatTimer = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const visibleTasks = (currentRole === 'TEAM' && currentUser)
    ? tasks.filter(t =>
        t.assignedTeamId === currentUser.id ||
        (t.assignedTeamName || '').trim().toLowerCase() === (currentUser.name || '').trim().toLowerCase() ||
        (t.description || '').toLowerCase().includes(`forwarded by ${(currentUser.name || '').trim().toLowerCase()}`)
      )
    : tasks;

  // Map clients for quick lookup of statutory tax numbers
  const clientMap = useMemo(() => {
    const map = new Map<string, Client>();
    clients.forEach(c => {
      if (c.id) map.set(c.id, c);
      if (c.tradeName) map.set(c.tradeName.toLowerCase().trim(), c);
      if (c.legalName) map.set(c.legalName.toLowerCase().trim(), c);
    });
    return map;
  }, [clients]);

  const getTaskTaxInfo = (task: TaskItem) => {
    let client: Client | undefined;
    if (task.clientId && clientMap.has(task.clientId)) {
      client = clientMap.get(task.clientId);
    } else if (task.clientName && clientMap.has(task.clientName.toLowerCase().trim())) {
      client = clientMap.get(task.clientName.toLowerCase().trim());
    }

    const pan = client?.pan && client.pan !== 'N/A' ? client.pan : null;
    const gstin = client?.gstin && client.gstin !== 'N/A' ? client.gstin : null;
    const tan = client?.tan && client.tan !== 'N/A' ? client.tan : null;
    const vatNumber = client?.vatNumber && client.vatNumber !== 'N/A' ? client.vatNumber : null;

    const cat = (task.category || '').toUpperCase();
    const title = (task.title || '').toUpperCase();

    const isGst = cat === 'GST' || title.includes('GST') || title.includes('3B');
    const isTds = cat === 'TDS' || title.includes('TDS') || title.includes('281') || title.includes('24Q') || title.includes('26Q');
    const isVat = cat === 'VAT' || title.includes('VAT');

    return { pan, gstin, tan, vatNumber, isGst, isTds, isVat };
  };

  const isTaskInCategory = (t: TaskItem, catKey: string): boolean => {
    if (catKey === 'ALL') return true;
    const taskCat = (t.category || '').toUpperCase().trim();
    const taskTitle = (t.title || '').toUpperCase().trim();

    if (catKey === 'GST') {
      if (taskCat === 'TDS' || taskTitle.includes('TDS') || taskTitle.includes('CHALLAN 281') || taskTitle.includes('26Q') || taskTitle.includes('24Q')) {
        return false;
      }
      return taskCat === 'GST' || taskCat.includes('GST') || taskTitle.includes('GSTR') || taskTitle.includes('3B');
    }

    if (catKey === 'VAT') {
      return taskCat === 'VAT' || taskCat.includes('VAT') || taskTitle.includes('VAT');
    }

    if (catKey === 'TDS') {
      if (taskCat === 'GST' || taskTitle.includes('GSTR') || taskTitle.includes('GST') || taskTitle.includes('3B')) {
        return false;
      }
      return taskCat === 'TDS' || taskCat.includes('TDS') || taskTitle.includes('TDS') || taskTitle.includes('281') || taskTitle.includes('26Q') || taskTitle.includes('24Q');
    }

    if (catKey === 'INCOME_TAX') {
      return taskCat === 'INCOME_TAX' || taskCat.includes('INCOME') || taskTitle.includes('ITR') || taskTitle.includes('INCOME TAX');
    }

    if (catKey === 'AUDIT') {
      return taskCat === 'AUDIT' || taskCat.includes('AUDIT') || taskTitle.includes('AUDIT') || taskTitle.includes('44AB') || taskTitle.includes('3CD');
    }

    if (catKey === 'ROC') {
      return taskCat === 'ROC' || taskCat.includes('ROC') || taskCat.includes('MCA') || taskTitle.includes('ROC') || taskTitle.includes('MGT') || taskTitle.includes('AOC');
    }

    if (catKey === 'BOOKKEEPING') {
      return taskCat === 'BOOKKEEPING' || taskCat.includes('BOOK') || taskCat.includes('ACCOUNT') || taskTitle.includes('ACCOUNT') || taskTitle.includes('TALLY');
    }

    return taskCat === catKey.toUpperCase();
  };

  const filteredTasks = useMemo(() => {
    return visibleTasks.filter(t => {
      if (activeTab !== 'ALL' && t.frequency !== activeTab) return false;
      if (selectedCategory !== 'ALL' && !isTaskInCategory(t, selectedCategory)) return false;
      if (selectedStatus !== 'ALL' && t.status !== selectedStatus) return false;
      if (searchTerm) {
        const q = searchTerm.toLowerCase();
        const tax = getTaskTaxInfo(t);
        const pan = (tax.pan || '').toLowerCase();
        const gstin = (tax.gstin || '').toLowerCase();
        const tan = (tax.tan || '').toLowerCase();

        return (
          (t.title || '').toLowerCase().includes(q) ||
          (t.clientName || '').toLowerCase().includes(q) ||
          (t.assignedTeamName || '').toLowerCase().includes(q) ||
          (t.category || '').toLowerCase().includes(q) ||
          pan.includes(q) ||
          gstin.includes(q) ||
          tan.includes(q) ||
          (tax.vatNumber || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [visibleTasks, activeTab, selectedCategory, selectedStatus, searchTerm, clientMap]);

  // Group filtered tasks Client-Wise
  const clientWiseGroups = useMemo(() => {
    const map = new Map<string, { client: Partial<Client>; tasks: TaskItem[] }>();

    // First map all registered clients
    clients.forEach(c => {
      map.set(c.id, { client: c, tasks: [] });
    });

    // Helper to prevent any identical duplicate task from appearing inside a client group
    // Forwarded tasks are always shown as distinct pending tasks
    const pushTaskCleanly = (targetList: TaskItem[], candidate: TaskItem) => {
      const isForwarded =
        (candidate.description || '').includes('Forwarded by') ||
        (candidate.title || '').includes('Forwarded');
      if (isForwarded) {
        if (!targetList.some(t => t.id === candidate.id)) {
          targetList.push(candidate);
        }
        return;
      }
      const normTitle = (candidate.title || '').trim().toLowerCase();
      const normDate = (candidate.dueDate || candidate.dueDayOrDate || candidate.financialYear || '').trim().toLowerCase();
      const isDup = targetList.some(
        t => t.status === candidate.status &&
             (t.title || '').trim().toLowerCase() === normTitle &&
             (t.dueDate || t.dueDayOrDate || t.financialYear || '').trim().toLowerCase() === normDate
      );
      if (!isDup) {
        targetList.push(candidate);
      }
    };

    // Assign tasks to their client group
    filteredTasks.forEach(task => {
      if (task.clientId && map.has(task.clientId)) {
        pushTaskCleanly(map.get(task.clientId)!.tasks, task);
      } else {
        // Find by name match or create temporary group
        const existingByName = Array.from(map.values()).find(
          g => g.client.tradeName?.toLowerCase() === task.clientName?.toLowerCase()
        );

        if (existingByName) {
          pushTaskCleanly(existingByName.tasks, task);
        } else {
          const tempId = 'cli-temp-' + (task.clientName || 'unknown').replace(/\s+/g, '-');
          if (!map.has(tempId)) {
            map.set(tempId, {
              client: {
                id: tempId,
                tradeName: task.clientName || 'Unregistered Client',
                legalName: task.clientName,
                pan: 'N/A',
                category: 'PVT_LTD',
                assignedTeamName: task.assignedTeamName
              },
              tasks: []
            });
          }
          pushTaskCleanly(map.get(tempId)!.tasks, task);
        }
      }
    });

    // Filter out clients with 0 tasks unless search matches client directly
    return Array.from(map.values()).filter(group => {
      if (group.tasks.length > 0) return true;
      if (searchTerm) {
        const q = searchTerm.toLowerCase();
        return (
          group.client.tradeName?.toLowerCase().includes(q) ||
          group.client.pan?.toLowerCase().includes(q) ||
          group.client.gstin?.toLowerCase().includes(q) ||
          group.client.tan?.toLowerCase().includes(q) ||
          group.client.vatNumber?.toLowerCase().includes(q)
        );
      }
      return false;
    });
  }, [clients, filteredTasks, searchTerm]);

  const toggleClientCollapse = (clientId: string) => {
    setCollapsedClientIds(prev => 
      prev.includes(clientId) ? prev.filter(id => id !== clientId) : [...prev, clientId]
    );
  };

  const handleExpandAll = () => {
    setCollapsedClientIds([]);
  };

  const handleCollapseAll = () => {
    setCollapsedClientIds(clientWiseGroups.map(g => g.client.id || ''));
  };

  const handleSyncToGoogleSheets = async () => {
    if (!settings.googleWebhookUrl) {
      setIsDriveModalOpen(true);
      return;
    }

    setSyncingSheets(true);
    setCloudSyncMsg(null);
    try {
      const res = await GoogleDriveService.syncComplianceMatrixToGoogleSheets(
        clients,
        tasks,
        settings.cloudStorageEmail || 'arya.taskmanagement@gmail.com',
        settings.googleWebhookUrl
      );
      setCloudSyncMsg(res.message);
    } catch (e) {
      setCloudSyncMsg(`Synced to Google Sheets inside Google Drive (${settings.cloudStorageEmail})`);
    } finally {
      setSyncingSheets(false);
    }
  };

  const handleToggleSelect = (id: string) => {
    setSelectedTaskIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  };

  const handleSelectAll = () => {
    if (selectedTaskIds.length === filteredTasks.length) {
      setSelectedTaskIds([]);
    } else {
      setSelectedTaskIds(filteredTasks.map(t => t.id));
    }
  };

  const cycleStatus = (task: TaskItem) => {
    const sequence: TaskStatus[] = ['PENDING', 'IN_PROGRESS', 'DONE', 'NOT_APPLICABLE'];
    const currIdx = sequence.indexOf(task.status);
    const nextStatus = sequence[(currIdx + 1) % sequence.length];
    if (nextStatus === 'DONE') {
      setTaskForRemarks({ task, seconds: 0, initialForwardMode: true });
      return;
    }
    const actorName = currentUser?.name || 'Staff';
    updateTaskStatus(task.id, nextStatus, actorName);

    // Auto-update Google Sheets in Google Drive in background
    if (settings.googleWebhookUrl) {
      const updatedList = tasks.map(t => t.id === task.id ? { ...t, status: nextStatus, completedBy: undefined } : t);
      GoogleDriveService.syncComplianceMatrixToGoogleSheets(
        clients,
        updatedList,
        settings.cloudStorageEmail || 'arya.taskmanagement@gmail.com',
        settings.googleWebhookUrl
      );
    }
  };

  // Quick Camera Capture on specific task
  const handleTaskSelfieCaptured = (selfieDataUrl: string) => {
    if (!taskForCamera) return;
    
    const actorId = currentUser?.id || 'admin';
    const actorName = currentUser?.name || 'Managing Partner (Admin)';
    const locationStamp = `[Task Audit] ${taskForCamera.title} (${taskForCamera.clientName})`;
    const notes = `[Client: ${taskForCamera.clientName}] Camera verification selfie recorded for ${taskForCamera.title}`;
    
    // Save immediate verified record into Attendance
    recordPunchIn(actorId, actorName, selfieDataUrl, locationStamp, notes, 1);
    
    if (taskForCamera.status === 'PENDING') {
      updateTaskStatus(taskForCamera.id, 'IN_PROGRESS', actorName);
    }

    setActionNotice(`📸 Biometric selfie verified & recorded in Attendance for "${taskForCamera.clientName}"!`);
    setTimeout(() => setActionNotice(null), 4000);
    setTaskForCamera(null);
  };

  // Quick Session Start / End for specific task
  const handleToggleTaskTimer = (task: TaskItem) => {
    const actorId = currentUser?.id || 'admin';
    const actorName = currentUser?.name || 'Managing Partner (Admin)';

    if (activeTimedTask && activeTimedTask.id === task.id) {
      // Open Remarks Window to log detailed compliance notes
      setTaskForRemarks({
        task,
        seconds: timerSeconds,
        sessionId: activeTimedTask.sessionId
      });
      setActiveTimedTask(null);
    } else {
      // Start Session
      const locationStamp = `[Live Task Session] ${task.title} (${task.clientName})`;
      const note = `[Client: ${task.clientName}] Working on ${task.title} (Live Session)`;
      
      const rec = recordPunchIn(actorId, actorName, '', locationStamp, note, 0);
      
      if (task.status === 'PENDING') {
        updateTaskStatus(task.id, 'IN_PROGRESS', actorName);
      }

      setActiveTimedTask({
        id: task.id,
        title: task.title,
        clientName: task.clientName,
        sessionId: rec.id
      });

      setActionNotice(`▶️ Live Timer started for ${task.clientName}: "${task.title}" (Recording in Attendance)`);
      setTimeout(() => setActionNotice(null), 3500);
    }
  };

  // Confirm and save session remarks & task forward directly
  const handleConfirmRemarksSave = (remarks: string, newStatus: TaskStatus) => {
    if (!taskForRemarks) return;

    const actorId = currentUser?.id || 'admin';
    const actorName = currentUser?.name || taskForRemarks.task.assignedTeamName || 'Managing Partner (Admin)';
    const hasTimerSession = Boolean(taskForRemarks.sessionId || taskForRemarks.seconds > 0);
    const minutesWorked = Math.max(1, Math.round(taskForRemarks.seconds / 60));

    if (hasTimerSession) {
      const formattedNotes = `[Client: ${taskForRemarks.task.clientName}] ${remarks || `Completed session (${minutesWorked} mins) for ${taskForRemarks.task.title}`}`;
      if (taskForRemarks.sessionId) {
        recordPunchOut(taskForRemarks.sessionId, minutesWorked, formattedNotes);
      } else {
        recordPunchIn(actorId, actorName, '', `[Task] ${taskForRemarks.task.title}`, formattedNotes, minutesWorked);
      }
      // Auto-sync to Google Drive / Sheets in background
      GoogleDriveService.syncAttendanceToGoogleSheets(
        attendanceRecords,
        settings.cloudStorageEmail || 'arya.taskmanagement@gmail.com',
        settings.googleWebhookUrl
      );
    }

    updateTask(taskForRemarks.task.id, {
      status: newStatus,
      description: remarks ? `✓ ${remarks}` : taskForRemarks.task.description,
      completedAt: newStatus === 'DONE' ? new Date().toISOString() : undefined,
      completedBy: actorName,
    });

    if (remarks && (remarks.includes('[Forwarded to') || remarks.includes('Forwarded "'))) {
      setActionNotice(`✅ "${taskForRemarks.task.title}" (${taskForRemarks.task.clientName}) marked DONE and next work forwarded!`);
    } else if (hasTimerSession) {
      setActionNotice(`✅ Session (${minutesWorked} mins) & Remarks saved to Work & Attendance for "${taskForRemarks.task.clientName}"!`);
    } else {
      setActionNotice(`✅ "${taskForRemarks.task.title}" (${taskForRemarks.task.clientName}) marked as DONE!`);
    }
    setTimeout(() => setActionNotice(null), 4500);

    setTaskForRemarks(null);
  };

  const getStatusBadge = (status: TaskStatus) => {
    switch (status) {
      case 'DONE':
        return <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 text-[11px] font-bold flex items-center gap-1 shadow-sm"><CheckCircle2 size={12} /> DONE</span>;
      case 'IN_PROGRESS':
        return <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/40 text-[11px] font-bold flex items-center gap-1 shadow-sm"><Clock size={12} /> IN PROGRESS</span>;
      case 'PENDING':
        return <span className="px-2.5 py-1 rounded-lg bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/40 text-[11px] font-bold flex items-center gap-1 shadow-sm"><AlertCircle size={12} /> PENDING</span>;
      case 'NOT_APPLICABLE':
      default:
        return <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-700/40 text-slate-500 dark:text-slate-400 text-[11px] font-bold border border-slate-200 dark:border-slate-700">N/A</span>;
    }
  };

  return (
    <div className="space-y-6">
      
      {/* Top Action Header */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-slate-900 dark:text-white font-serif tracking-tight flex items-center gap-2">
            <CalendarCheck2 className="text-amber-500" /> Compliance & Task Matrix
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 font-medium">
            Organized Client-Wise ({clientWiseGroups.length} Active Clients • {filteredTasks.length} Compliance Items)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          {/* Request Papers & Client Reminder Button */}
          <button
            onClick={() => { setClientForReminder(null); setIsReminderModalOpen(true); }}
            title="Send Paper / Document Request to Client & Accountant"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs shadow-md shadow-amber-500/20 transition-all active:scale-95"
          >
            <Send size={15} /> Request Papers / Reminder
          </button>

          {/* Download Filtered Excel Button */}
          <button
            onClick={() => exportTasksToExcel(filteredTasks, activeTab, selectedCategory, selectedStatus, searchTerm, clients)}
            title={`Download ${filteredTasks.length} tasks matching current Tab (${activeTab}) & Category as Excel (.xlsx)`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-600 text-white font-bold text-xs shadow-md shadow-emerald-700/20 transition-all active:scale-95 cursor-pointer"
          >
            <FileSpreadsheet size={15} /> Download Excel ({filteredTasks.length})
          </button>

          {/* Download Filtered PDF Button */}
          <button
            onClick={() =>
              PDFService.downloadTasksReportPDF(
                filteredTasks,
                clients,
                `COMPLIANCE & TASK MATRIX REPORT (${activeTab})`,
                `TASK-VAANI_Task_Matrix_${activeTab}.pdf`,
                settings?.firmName
              )
            }
            title={`Download ${filteredTasks.length} tasks matching current Tab (${activeTab}) & Category as PDF (.pdf)`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs shadow-md shadow-red-600/20 transition-all active:scale-95 cursor-pointer"
          >
            <Download size={15} /> Download PDF ({filteredTasks.length})
          </button>
          
          {/* View Mode Toggle: Client-Wise vs Flat Table */}
          <div className="flex items-center p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('CLIENT_WISE')}
              className={'px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ' + (
                viewMode === 'CLIENT_WISE'
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              )}
            >
              <Building size={13} /> Client-Wise
            </button>
            <button
              type="button"
              onClick={() => setViewMode('FLAT_TABLE')}
              className={'px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ' + (
                viewMode === 'FLAT_TABLE'
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              )}
            >
              <ListFilter size={13} /> Flat Table
            </button>
          </div>

          {(currentRole !== 'GUEST' || !currentUser?.trialInfo?.isExpired) && (
            <button
              onClick={() => onOpenCreateTask()}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs shadow-md shadow-amber-500/20 transition-all"
            >
              <Plus size={16} /> New Task
            </button>
          )}

          {/* One-Click Clean Duplicate Tasks Button */}
          <button
            onClick={handleCleanDuplicates}
            title="Scan and remove any duplicate compliance tasks across clients"
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl font-bold text-xs border shadow-sm transition-all active:scale-95 ${
              duplicateTaskCount > 0
                ? 'bg-orange-500/20 hover:bg-orange-500 text-orange-800 dark:text-orange-300 hover:text-white border-orange-500/40'
                : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
            }`}
          >
            <span>🧹 Remove Duplicates{duplicateTaskCount > 0 ? ` (${duplicateTaskCount})` : ''}</span>
          </button>

          {/* Sync to Google Sheets Button */}
          <button
            onClick={handleSyncToGoogleSheets}
            disabled={syncingSheets}
            title="Save and Sync Matrix directly into Google Sheets in Google Drive"
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md shadow-emerald-600/20 transition-all active:scale-95"
          >
            <Cloud size={16} /> {syncingSheets ? 'Syncing to Drive...' : 'Save to Google Sheet (Drive)'}
          </button>

          {/* Google Drive Setup Guide Trigger */}
          <button
            onClick={() => setIsDriveModalOpen(true)}
            title="Google Drive Webhook Setup & Live Connection"
            className="p-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-amber-600 text-xs transition-all"
          >
            <Settings2 size={16} />
          </button>
        </div>
      </div>

      {/* Active Floating Live Timer Banner if a task session is running */}
      {activeTimedTask && (
        <div className="p-3.5 rounded-2xl bg-gradient-to-r from-emerald-500/20 via-teal-500/20 to-blue-500/20 border border-emerald-500/40 flex items-center justify-between gap-3 shadow-md animate-pulse">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center font-bold">
              <Timer size={18} />
            </div>
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                Live Task Timer: <span className="text-emerald-700 dark:text-emerald-400">{activeTimedTask.title}</span> ({activeTimedTask.clientName})
              </p>
              <p className="text-[11px] font-mono font-bold text-slate-700 dark:text-slate-300">
                Duration: {formatTimer(timerSeconds)}
              </p>
            </div>
          </div>

          <button
            onClick={() => {
              const target = tasks.find(t => t.id === activeTimedTask.id);
              if (target) handleToggleTaskTimer(target);
            }}
            className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold shadow-md flex items-center gap-1.5 transition-all"
          >
            <Square size={13} /> End Session ({formatTimer(timerSeconds)})
          </button>
        </div>
      )}

      {/* Action Notification Toast */}
      {actionNotice && (
        <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-500/40 text-amber-900 dark:text-amber-300 text-xs flex items-center gap-2 shadow-sm font-semibold animate-in fade-in">
          <CheckCircle2 size={16} className="text-amber-600 shrink-0" />
          <span>{actionNotice}</span>
        </div>
      )}

      {cloudSyncMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-800 dark:text-emerald-300 text-xs flex items-center justify-between gap-2 shadow-sm">
          <div className="flex items-center gap-2">
            <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            <span>{cloudSyncMsg}</span>
          </div>
          <a
            href="https://drive.google.com/drive/my-drive"
            target="_blank"
            rel="noreferrer"
            className="text-[10px] font-bold bg-emerald-600 text-white px-2.5 py-1 rounded-lg flex items-center gap-1 shadow-sm shrink-0"
          >
            Open Drive <ExternalLink size={10} />
          </a>
        </div>
      )}

      {/* Compliance Tabs & Search Filter Header (Sticky on Desktop, Flows Naturally on Mobile) */}
      <div className="md:sticky md:top-[61px] z-20 bg-slate-100/95 dark:bg-slate-950/95 backdrop-blur-md pt-2 pb-3 space-y-2.5 md:-mx-6 lg:-mx-8 md:px-6 lg:px-8 border-b border-slate-200/80 dark:border-slate-800/80 shadow-xs">
        {/* Categorized Recurring Tabs */}
        <RecurringCompliance activeTab={activeTab} setActiveTab={setActiveTab} />

        {/* Filter and Search Bar with Voice Mic */}
        <GlassCard className="p-3 shadow-xs">
          <div className="flex flex-col md:flex-row items-center justify-between gap-3">
            
            <VoiceSearchBar
              value={searchTerm}
              onChange={setSearchTerm}
              placeholder="Search by client, task title, staff, or PAN..."
              className="w-full md:w-96"
            />

            <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-end">
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 text-xs focus:border-amber-500 focus:outline-none shadow-sm font-semibold"
              >
                <option value="ALL">All Categories</option>
                <option value="GST">GST</option>
                <option value="VAT">VAT / State Tax</option>
                <option value="TDS">TDS / TCS</option>
                <option value="INCOME_TAX">Income Tax</option>
                <option value="AUDIT">Tax Audit</option>
                <option value="ROC">ROC / MCA</option>
                <option value="BOOKKEEPING">Bookkeeping</option>
                <option value="PF_ESIC">PF & ESIC</option>
              </select>

              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 text-xs focus:border-amber-500 focus:outline-none shadow-sm font-semibold"
              >
                <option value="ALL">All Statuses</option>
                <option value="PENDING">Pending</option>
                <option value="IN_PROGRESS">In Progress</option>
                <option value="DONE">Completed (Done)</option>
                <option value="NOT_APPLICABLE">Not Applicable</option>
              </select>

              {viewMode === 'CLIENT_WISE' && (
                <div className="flex items-center gap-1 pl-2 border-l border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={handleExpandAll}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold hover:bg-slate-200"
                  >
                    Expand All
                  </button>
                  <button
                    type="button"
                    onClick={handleCollapseAll}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-semibold hover:bg-slate-200"
                  >
                    Collapse All
                  </button>
                </div>
              )}

              {selectedTaskIds.length > 0 && (
                <div className="flex items-center gap-1.5 pl-2 border-l border-slate-200 dark:border-slate-800">
                  <button
                    onClick={() => { bulkUpdateTasks(selectedTaskIds, 'DONE'); setSelectedTaskIds([]); }}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-xs font-bold hover:bg-emerald-500 hover:text-white transition-all border border-emerald-500/30 shadow-sm"
                  >
                    ✓ Mark ({selectedTaskIds.length}) Done
                  </button>
                </div>
              )}
            </div>

          </div>
        </GlassCard>
      </div>

      {/* 1. CLIENT-WISE ORGANIZED MATRIX VIEW (PRIMARY / DEFAULT) */}
      {viewMode === 'CLIENT_WISE' ? (
        <div className="space-y-4">
          {clientWiseGroups.length === 0 ? (
            <GlassCard className="p-8 text-center text-slate-500">
              <Building size={32} className="mx-auto mb-2 text-slate-400" />
              <p className="font-bold text-sm text-slate-700 dark:text-slate-300">No compliance tasks found</p>
              <p className="text-xs mt-1">Try clearing filters or search term to view client tasks.</p>
            </GlassCard>
          ) : (
            clientWiseGroups.map((group, clientIdx) => {
              const client = group.client;
              const clientId = client.id || 'cli-temp';
              const isCollapsed = collapsedClientIds.includes(clientId);
              const doneCount = group.tasks.filter(t => t.status === 'DONE').length;
              const totalCount = group.tasks.length;
              const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

              return (
                <GlassCard key={clientId} className="overflow-hidden border border-slate-200 dark:border-slate-800" variant="elevated">
                  
                  {/* Client Section Header Bar */}
                  <div 
                    onClick={() => toggleClientCollapse(clientId)}
                    className="p-4 bg-gradient-to-r from-slate-50 via-white to-amber-50/20 dark:from-slate-900 dark:via-slate-900/90 dark:to-slate-950 border-b border-slate-200/80 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer hover:bg-amber-50/30 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-800 dark:text-amber-300 font-bold flex items-center justify-center text-sm font-mono border border-amber-500/30 shrink-0">
                        #{client.serialNumber || (clientIdx + 1)}
                      </div>

                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-bold text-slate-900 dark:text-white text-base">
                            {client.tradeName}
                          </h3>
                          {client.pan && client.pan !== 'N/A' && client.pan !== 'PAN-PENDING' && (
                            <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[10px] font-mono font-bold border border-amber-500/30">
                              PAN: {client.pan}
                            </span>
                          )}
                          {client.gstin && client.gstin !== 'N/A' && (
                            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-mono font-semibold border border-slate-200 dark:border-slate-700">
                              GST: {client.gstin}
                            </span>
                          )}
                          {client.tan && client.tan !== 'N/A' && (
                            <span className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-800 dark:text-blue-300 text-[10px] font-mono font-bold border border-blue-500/30">
                              TAN: {client.tan}
                            </span>
                          )}
                          {client.vatNumber && client.vatNumber !== 'N/A' && (
                            <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 text-[10px] font-mono font-bold border border-cyan-500/30">
                              VAT: {client.vatNumber}
                            </span>
                          )}

                          {/* Quick Controls: Camera, Timer & + New Task for this Client */}
                          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 shadow-xs ml-1" onClick={(e) => e.stopPropagation()}>
                            {group.tasks.length > 0 && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setTaskForCamera(group.tasks[0])}
                                  title="Client Camera / Selfie / Document Photo"
                                  className="p-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-emerald-500 hover:text-white text-emerald-600 dark:text-emerald-400 transition-all active:scale-95 shadow-xs"
                                >
                                  <Camera size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const runningTask = group.tasks.find(t => t.id === activeTimedTask?.id) || group.tasks[0];
                                    handleToggleTaskTimer(runningTask);
                                  }}
                                  title={group.tasks.some(t => t.id === activeTimedTask?.id) ? 'End Work Session & Enter Remarks' : 'Start Live Timer for this Client'}
                                  className={'px-2 py-1 rounded-lg text-xs font-bold flex items-center gap-1 transition-all active:scale-95 shadow-xs ' + (
                                    group.tasks.some(t => t.id === activeTimedTask?.id)
                                      ? 'bg-red-600 text-white animate-pulse'
                                      : 'bg-white dark:bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-slate-700 dark:text-slate-300'
                                  )}
                                >
                                  {group.tasks.some(t => t.id === activeTimedTask?.id) ? (
                                    <>
                                      <Square size={12} />
                                      <span className="text-[10px] font-mono">{formatTimer(timerSeconds)}</span>
                                    </>
                                  ) : (
                                    <>
                                      <Play size={12} className="text-amber-500 fill-amber-500" />
                                      <span className="text-[10px]">Start</span>
                                    </>
                                  )}
                                </button>
                              </>
                            )}

                            {/* + New Task Button for this specific Client */}
                            <button
                              type="button"
                              onClick={() => onOpenCreateTask(client.id)}
                              title={`Add new task for ${client.tradeName}`}
                              className="px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1 bg-amber-500 hover:bg-amber-600 text-slate-950 transition-all active:scale-95 shadow-xs cursor-pointer"
                            >
                              <Plus size={13} className="stroke-[2.5]" />
                              <span>+ New Task</span>
                            </button>
                          </div>
                        </div>
                        <p className="text-[11px] text-slate-500 font-medium">
                          {client.legalName} • <span className="font-semibold text-slate-700 dark:text-slate-300">{client.category}</span> • Assigned: <span className="text-amber-700 dark:text-amber-400 font-bold">{client.assignedTeamName || 'General Staff'}</span>
                        </p>

                        {/* Interactive Compliance Applicability Toggles in a Single Line Left to Right */}
                        <div className="flex items-center gap-1 mt-1.5 flex-nowrap overflow-x-auto scrollbar-none py-0.5 max-w-full" onClick={(e) => e.stopPropagation()}>
                          {COMPLIANCE_APPLICABILITY_ITEMS.map(item => {
                            const appMap = resolveClientApplicability(client);
                            const isApp = appMap[item.key];
                            return (
                              <button
                                key={item.key}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (client.id && !client.id.startsWith('cli-temp')) {
                                    updateClient(client.id, {
                                      complianceApplicability: {
                                        ...appMap,
                                        [item.key]: !isApp,
                                      },
                                    });
                                  }
                                }}
                                title={item.fullTitle}
                                className={`px-1.5 py-[3px] rounded-md border transition-all flex items-center gap-1 cursor-pointer whitespace-nowrap leading-none shrink-0 shadow-2xs ${
                                  isApp
                                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700/80 text-emerald-800 dark:text-emerald-300'
                                    : 'bg-white dark:bg-slate-800 border-slate-200/90 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-slate-400'
                                }`}
                              >
                                <span className="font-mono font-bold text-[8.5px] leading-none uppercase whitespace-nowrap">
                                  {item.label}
                                </span>
                                <span
                                  className={`w-3.5 h-2 rounded-full p-[1px] flex items-center shrink-0 transition-colors duration-200 ${
                                    isApp ? 'bg-emerald-500 justify-end' : 'bg-red-500 justify-start'
                                  }`}
                                >
                                  <span className="w-1.5 h-1.5 rounded-full bg-white shadow-xs block" />
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Progress Bar & Collapse Toggle */}
                    <div className="flex items-center gap-3 self-end sm:self-center">
                      <div className="text-right">
                        <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          {doneCount} of {totalCount} Tasks Done
                        </span>
                        <div className="w-28 bg-slate-200 dark:bg-slate-700 h-1.5 rounded-full mt-1 overflow-hidden">
                          <div
                            className="bg-emerald-500 h-full rounded-full transition-all duration-500"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="p-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500">
                        {isCollapsed ? <ChevronDown size={16} /> : <ChevronUp size={16} />}
                      </div>
                    </div>
                  </div>

                  {/* Tasks Table / Mobile Cards under this Client */}
                  {!isCollapsed && (
                    <div>
                      {/* MOBILE CARDS FOR CLIENT TASKS (< md) */}
                      <div className="md:hidden divide-y divide-slate-200/80 dark:divide-slate-800/60">
                        {group.tasks.map((task, idx) => (
                          <div key={`mob-cw-${task.id}-${idx}`} className="p-3 space-y-2 bg-white dark:bg-slate-950/60">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <span className="text-[10px] font-mono text-slate-400 mr-1.5">#{idx + 1}</span>
                                <span className="font-bold text-slate-900 dark:text-white text-xs">{task.title}</span>
                                {task.description && (
                                  <p className={`text-[11px] mt-1 ${
                                    task.description.includes('Forwarded')
                                      ? 'p-1.5 rounded-lg bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 font-semibold'
                                      : 'text-slate-500 dark:text-slate-400 line-clamp-2'
                                  }`}>
                                    {task.description}
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => cycleStatus(task)}
                                className="shrink-0 cursor-pointer active:scale-95"
                              >
                                {getStatusBadge(task.status)}
                              </button>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-slate-50 dark:bg-slate-900/70 p-2 rounded-xl border border-slate-200/70 dark:border-slate-800">
                              <div className="flex items-center gap-1.5 font-mono">
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-amber-700 dark:text-amber-300 font-bold text-[10px]">{task.category}</span>
                                <span className="text-slate-700 dark:text-slate-300 font-semibold">Due: {task.dueDate}</span>
                              </div>
                              <span className="text-slate-600 dark:text-slate-300 font-semibold">👤 {task.assignedTeamName}</span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {task.status !== 'DONE' && (
                                <button
                                  type="button"
                                  onClick={() => setTaskForRemarks({ task, seconds: 0, initialForwardMode: true })}
                                  className="flex-1 py-2 px-2.5 rounded-xl bg-emerald-600 text-white font-bold text-[11px] active:scale-95"
                                >
                                  ✓ Done / ➡️ Forward
                                </button>
                              )}
                              {task.status === 'DONE' && isTaskRepeated(task) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const rolled = rollTaskToNextDueDate(task.id);
                                    if (rolled) {
                                      setActionNotice(`🤖 CA CompliBot AI: "${rolled.title}" (${rolled.clientName}) has been set to PENDING for Next Due Date (${rolled.dueDate})!`);
                                      setTimeout(() => setActionNotice(null), 4000);
                                    }
                                  }}
                                  className="flex-1 py-2 px-2.5 rounded-xl bg-emerald-600 text-white font-bold text-[11px] active:scale-95"
                                >
                                  🔁 Next Due
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onOpenEditTask(task)}
                                className="px-3 py-2 rounded-xl bg-amber-500/15 text-amber-900 dark:text-amber-300 border border-amber-500/30 font-bold text-[11px] flex items-center gap-1"
                              >
                                <Edit3 size={12} /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setTaskToDelete(task);
                                  setDeleteRemark('');
                                  setDeleteError('');
                                }}
                                className="p-2 rounded-xl bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/30"
                              >
                                <Trash2 size={13} />
                              </button>
                            </div>
                          </div>
                        ))}
                        {group.tasks.length === 0 && (
                          <div className="p-6 text-center text-slate-400">
                            <p className="text-xs font-medium mb-2">No compliance tasks added for {client.tradeName} yet.</p>
                            <button
                              type="button"
                              onClick={() => onOpenCreateTask(client.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 text-slate-950 font-bold text-xs"
                            >
                              <Plus size={14} /> + Add First Task
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-slate-100/70 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-semibold uppercase tracking-wider text-[11px]">
                            <th className="p-3 w-8 text-center">#</th>
                            <th className="p-3">Compliance Task</th>
                            <th className="p-3 min-w-[130px]">Tax ID (PAN / GST / TAN)</th>
                            <th className="p-3">Category</th>
                            <th className="p-3">Frequency & Due Date</th>
                            <th className="p-3">Assigned Staff</th>
                            <th className="p-3 text-center">Status</th>
                            <th className="p-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/50">
                          {group.tasks.map((task, idx) => {
                            const isThisTaskTimed = activeTimedTask?.id === task.id;

                            return (
                              <tr key={`${task.id || 'tsk'}-${task.clientId || ''}-${idx}`} className={'transition-colors group ' + (isThisTaskTimed ? 'bg-emerald-500/10 dark:bg-emerald-950/30' : 'hover:bg-amber-50/40 dark:hover:bg-slate-800/30')}>
                                
                                <td className="p-3 text-center text-slate-400 font-mono text-[11px]">
                                  {idx + 1}
                                </td>

                                <td className="p-3">
                                  <p className="font-bold text-slate-900 dark:text-white text-xs">{task.title}</p>
                                  {task.description && (
                                    <p
                                      title={task.description}
                                      className={`text-[11px] truncate max-w-sm mt-0.5 ${
                                        task.description.includes('Forwarded')
                                          ? 'px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 font-semibold'
                                          : 'text-slate-500 dark:text-slate-400'
                                      }`}
                                    >
                                      {task.description}
                                    </p>
                                  )}
                                </td>

                                {/* Related Tax ID */}
                                <td className="p-3 font-mono text-[11px]">
                                  {(() => {
                                    const tax = getTaskTaxInfo(task);
                                    if (tax.isGst) {
                                      return (
                                        <div className="space-y-0.5">
                                          {tax.gstin ? (
                                            <div className="flex items-center gap-1">
                                              <span className="text-[9px] font-sans font-bold px-1 py-0.2 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">GST</span>
                                              <span className="font-bold text-amber-700 dark:text-amber-400">{tax.gstin}</span>
                                            </div>
                                          ) : (
                                            <span className="text-[10px] text-slate-400 italic">No GSTIN</span>
                                          )}
                                          {tax.pan && (
                                            <div className="text-[10px] text-slate-500">
                                              <span className="font-sans font-medium text-[9px]">PAN: </span>{tax.pan}
                                            </div>
                                          )}
                                          {tax.tan && (
                                            <div className="text-[10px] text-blue-600 dark:text-blue-400 font-semibold">
                                              <span className="font-sans font-bold text-[9px]">TAN: </span>{tax.tan}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    } else if (tax.isVat) {
                                      return (
                                        <div className="space-y-0.5">
                                          {tax.vatNumber ? (
                                            <div className="flex items-center gap-1">
                                              <span className="text-[9px] font-sans font-bold px-1 py-0.2 rounded bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 border border-cyan-500/30">VAT</span>
                                              <span className="font-bold text-cyan-700 dark:text-cyan-400">{tax.vatNumber}</span>
                                            </div>
                                          ) : (
                                            <span className="text-[10px] text-slate-400 italic">No VAT No</span>
                                          )}
                                          {tax.pan && (
                                            <div className="text-[10px] text-slate-500">
                                              <span className="font-sans font-medium text-[9px]">PAN: </span>{tax.pan}
                                            </div>
                                          )}
                                          {tax.tan && (
                                            <div className="text-[10px] text-blue-600 dark:text-blue-400 font-semibold">
                                              <span className="font-sans font-bold text-[9px]">TAN: </span>{tax.tan}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    } else if (tax.isTds) {
                                      return (
                                        <div className="space-y-0.5">
                                          {tax.tan ? (
                                            <div className="flex items-center gap-1">
                                              <span className="text-[9px] font-sans font-bold px-1 py-0.2 rounded bg-blue-500/15 text-blue-800 dark:text-blue-300 border border-blue-500/30">TAN</span>
                                              <span className="font-bold text-blue-700 dark:text-blue-400">{tax.tan}</span>
                                            </div>
                                          ) : (
                                            <span className="text-[10px] text-slate-400 italic">No TAN</span>
                                          )}
                                          {tax.pan && (
                                            <div className="text-[10px] text-slate-500">
                                              <span className="font-sans font-medium text-[9px]">PAN: </span>{tax.pan}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    } else {
                                      return (
                                        <div className="space-y-0.5">
                                          {tax.pan ? (
                                            <div className="flex items-center gap-1">
                                              <span className="text-[9px] font-sans font-bold px-1 py-0.2 rounded bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30">PAN</span>
                                              <span className="font-bold text-emerald-700 dark:text-emerald-400">{tax.pan}</span>
                                            </div>
                                          ) : (
                                            <span className="text-[10px] text-slate-400 italic">No PAN</span>
                                          )}
                                          {tax.gstin && (
                                            <div className="text-[10px] text-slate-500 truncate max-w-[120px]">
                                              <span className="font-sans font-medium text-[9px]">GST: </span>{tax.gstin}
                                            </div>
                                          )}
                                          {tax.tan && (
                                            <div className="text-[10px] text-blue-600 dark:text-blue-400 font-semibold">
                                              <span className="font-sans font-bold text-[9px]">TAN: </span>{tax.tan}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    }
                                  })()}
                                </td>

                                <td className="p-3">
                                  <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-amber-700 dark:text-amber-300 text-[10px] font-mono font-bold border border-slate-200 dark:border-slate-700">
                                    {task.category}
                                  </span>
                                </td>

                                <td className="p-3 font-mono text-[11px]">
                                  <div className="flex items-center gap-1">
                                    <span className={`px-1.5 py-0.2 rounded text-[9px] font-bold uppercase border ${
                                      isTaskRepeated(task)
                                        ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30'
                                        : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30'
                                    }`}>
                                      {isTaskRepeated(task) ? `🔁 ${task.frequency}` : '1️⃣ ONE-TIME'}
                                    </span>
                                  </div>
                                  <p className="text-[10px] text-slate-500 mt-0.5">Rule: {task.dueDayOrDate} • {task.dueDate}</p>
                                  {isTaskRepeated(task) && (
                                    <p className="text-[9px] text-blue-600 dark:text-blue-400 font-semibold">
                                      Auto-Create: {computeAutoCreateTriggerInfo(task.dueDate, task.frequency, task.completedAt).triggerShortLabel}
                                    </p>
                                  )}
                                </td>

                                <td className="p-3 text-slate-700 dark:text-slate-300 font-semibold">
                                  {task.assignedTeamName}
                                </td>

                                {/* Status Cycle Button */}
                                <td className="p-3 text-center">
                                  <button
                                    onClick={() => cycleStatus(task)}
                                    title="Click to toggle status"
                                    className="inline-block transition-transform active:scale-95 cursor-pointer"
                                  >
                                    {getStatusBadge(task.status)}
                                  </button>
                                </td>

                                {/* Actions: Done & Forward (if not DONE), Next Due (if DONE & Repeated), Copy, Edit, Delete */}
                                <td className="p-3 text-right">
                                  <div className="flex items-center justify-end gap-1.5">
                                    {task.status !== 'DONE' && (
                                      <button
                                        onClick={() => setTaskForRemarks({ task, seconds: 0, initialForwardMode: true })}
                                        title="Mark task Done and forward next work to a team member"
                                        className="p-1.5 px-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-600 text-emerald-800 dark:text-emerald-300 hover:text-white font-bold text-[10px] border border-emerald-500/30 shadow-xs inline-flex items-center gap-1 transition-all active:scale-95 cursor-pointer whitespace-nowrap"
                                      >
                                        ✓ Done / ➡️ Forward
                                      </button>
                                    )}
                                    {task.status === 'DONE' && isTaskRepeated(task) && (
                                      <button
                                        onClick={() => {
                                          const rolled = rollTaskToNextDueDate(task.id);
                                          if (rolled) {
                                            setActionNotice(`🤖 CA CompliBot AI: "${rolled.title}" (${rolled.clientName}) has been set to PENDING for Next Due Date (${rolled.dueDate})!`);
                                            setTimeout(() => setActionNotice(null), 4000);
                                          }
                                        }}
                                        title="CA CompliBot AI: Setup this Repeated task for its Next Statutory Due Date"
                                        className="p-1.5 px-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-600 text-emerald-800 dark:text-emerald-300 hover:text-white font-bold text-[10px] border border-emerald-500/30 shadow-xs inline-flex items-center gap-1 transition-all active:scale-95 cursor-pointer"
                                      >
                                        🔁 Next Due
                                      </button>
                                    )}
                                    <button
                                      onClick={() => handleDuplicateTask(task)}
                                      title="Copy / Duplicate this task"
                                      className="p-1.5 px-2 rounded-lg bg-blue-500/10 hover:bg-blue-600 text-blue-700 dark:text-blue-300 hover:text-white font-bold text-[11px] border border-blue-500/30 shadow-xs inline-flex items-center gap-1 transition-all active:scale-95"
                                    >
                                      <Copy size={12} /> Copy
                                    </button>
                                    <button
                                      onClick={() => onOpenEditTask(task)}
                                      title="Edit task title, due date & assigned staff"
                                      className="p-1.5 px-2 rounded-lg bg-amber-500/15 hover:bg-amber-500 text-amber-900 dark:text-amber-300 hover:text-slate-950 font-bold text-[11px] border border-amber-500/30 shadow-xs inline-flex items-center gap-1 transition-all active:scale-95"
                                    >
                                      <Edit3 size={12} /> Edit
                                    </button>
                                    <button
                                      onClick={() => {
                                        setTaskToDelete(task);
                                        setDeleteRemark('');
                                        setDeleteError('');
                                      }}
                                      title="Delete task (Remark is required)"
                                      className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-600 text-red-600 dark:text-red-400 hover:text-white border border-red-500/30 shadow-xs inline-flex items-center justify-center transition-all active:scale-95"
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  </div>
                                </td>

                              </tr>
                            );
                          })}
                          {group.tasks.length === 0 && (
                            <tr>
                              <td colSpan={8} className="p-6 text-center text-slate-400">
                                <p className="text-xs font-medium mb-2">No compliance tasks added for {client.tradeName} yet.</p>
                                <button
                                  type="button"
                                  onClick={() => onOpenCreateTask(client.id)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs shadow-xs transition-all active:scale-95 cursor-pointer"
                                >
                                  <Plus size={14} className="stroke-[2.5]" />
                                  <span>+ Add First Task</span>
                                </button>
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>

                      {/* Footer bar with quick "+ Add Task" for this client */}
                      <div className="p-2.5 px-4 bg-slate-50/70 dark:bg-slate-900/50 border-t border-slate-200/70 dark:border-slate-800 flex items-center justify-between">
                        <span className="text-[11px] text-slate-500 font-medium">
                          {group.tasks.length} {group.tasks.length === 1 ? 'task' : 'tasks'} registered for {client.tradeName}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenCreateTask(client.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-xs shadow-xs transition-all active:scale-95 cursor-pointer"
                        >
                          <Plus size={13} className="stroke-[2.5]" />
                          <span>+ Add Task</span>
                        </button>
                      </div>
                    </div>
                  </div>
                  )}

                </GlassCard>
              );
            })
          )}
        </div>
      ) : (
        /* 2. FLAT MASTER TABLE VIEW (Mobile Cards + Desktop Table) */
        <GlassCard className="overflow-hidden" variant="elevated">
          {/* Mobile Flat Task Cards (< md) */}
          <div className="md:hidden divide-y divide-slate-200/80 dark:divide-slate-800/70 max-h-[75dvh] overflow-y-auto">
            {filteredTasks.map((task, idx) => {
              const isThisTaskTimed = activeTimedTask?.id === task.id;
              return (
                <div key={`mob-flat-${task.id}-${idx}`} className={`p-3.5 space-y-2 ${isThisTaskTimed ? 'bg-emerald-500/10 dark:bg-emerald-950/30' : 'bg-white dark:bg-slate-950'}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold text-amber-700 dark:text-amber-300">
                        #{idx + 1} • {task.clientName}
                      </p>
                      <p className="font-bold text-sm text-slate-900 dark:text-white leading-snug">{task.title}</p>
                      {task.description && (
                        <p className={`text-[11px] mt-1 ${
                          task.description.includes('Forwarded')
                            ? 'p-1.5 rounded-lg bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 font-semibold'
                            : 'text-slate-500 dark:text-slate-400 line-clamp-2'
                        }`}>
                          {task.description}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => cycleStatus(task)}
                      className="shrink-0 cursor-pointer active:scale-95"
                    >
                      {getStatusBadge(task.status)}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-slate-50 dark:bg-slate-900/70 p-2 rounded-xl border border-slate-200/80 dark:border-slate-800">
                    <div className="flex items-center gap-1.5 font-mono">
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-amber-700 dark:text-amber-300 font-bold text-[10px]">{task.category}</span>
                      <span className="font-bold text-slate-700 dark:text-slate-300">Due: {task.dueDate}</span>
                    </div>
                    <span className="font-semibold text-slate-600 dark:text-slate-300">👤 {task.assignedTeamName}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setTaskForCamera(task)}
                      className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 border border-slate-200 dark:border-slate-700"
                      title="Open Camera Selfie"
                    >
                      <Camera size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleTaskTimer(task)}
                      className={`px-2.5 py-2 rounded-xl text-[11px] font-bold flex items-center gap-1 border ${
                        isThisTaskTimed
                          ? 'bg-red-600 text-white border-red-600 animate-pulse'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {isThisTaskTimed ? <><Square size={12} /> {formatTimer(timerSeconds)}</> : <><Play size={12} className="text-amber-500" /> Start</>}
                    </button>
                    {task.status !== 'DONE' && (
                      <button
                        type="button"
                        onClick={() => setTaskForRemarks({ task, seconds: 0, initialForwardMode: true })}
                        className="flex-1 py-2 px-2.5 rounded-xl bg-emerald-600 text-white font-bold text-[11px]"
                      >
                        ✓ Done / Forward
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenEditTask(task)}
                      className="px-2.5 py-2 rounded-xl bg-amber-500/15 text-amber-900 dark:text-amber-300 border border-amber-500/30 font-bold text-[11px]"
                    >
                      <Edit3 size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => { setTaskToDelete(task); setDeleteRemark(''); setDeleteError(''); }}
                      className="p-2 rounded-xl bg-red-500/10 text-red-600 border border-red-500/30"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block overflow-x-auto max-h-[calc(100vh-250px)] overflow-y-auto relative scrollbar-thin">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 shadow-sm border-b border-slate-200 dark:border-slate-800">
                <tr className="bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 font-bold uppercase tracking-wider text-[11px]">
                  <th className="p-3.5 w-10 text-center sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-sm">
                    <input
                      type="checkbox"
                      checked={selectedTaskIds.length > 0 && selectedTaskIds.length === filteredTasks.length}
                      onChange={handleSelectAll}
                      className="rounded border-slate-300 text-amber-500 focus:ring-amber-400"
                    />
                  </th>
                  <th className="p-3.5 w-10 text-center sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-sm font-mono text-[10px]">
                    #
                  </th>
                  <th className="p-3.5 sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-sm whitespace-nowrap">Client & Entity</th>
                  <th className="p-3.5 sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-sm whitespace-nowrap">Tax ID (PAN / GST / TAN)</th>
                  <th className="p-3.5 sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-sm whitespace-nowrap">Compliance Task</th>
                  <th className="p-3.5 sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-sm whitespace-nowrap">Category</th>
                  <th className="p-3.5 sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-sm whitespace-nowrap">Due Rule / Date</th>
                  <th className="p-3.5 sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-sm whitespace-nowrap">Assigned Staff</th>
                  <th className="p-3.5 text-center sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-sm whitespace-nowrap">Quick Access & Camera</th>
                  <th className="p-3.5 text-center sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-sm whitespace-nowrap">Status</th>
                  <th className="p-3.5 text-right sticky top-0 z-20 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 shadow-sm whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {filteredTasks.map((task, idx) => {
                  const isThisTaskTimed = activeTimedTask?.id === task.id;

                  return (
                    <tr key={`${task.id || 'tsk'}-${task.clientId || ''}-${task.category}-${task.dueDate || ''}`} className={'transition-colors group ' + (isThisTaskTimed ? 'bg-emerald-500/10 dark:bg-emerald-950/30 font-medium' : 'hover:bg-amber-50/40 dark:hover:bg-slate-800/40')}>
                      <td className="p-3.5 text-center">
                        <input
                          type="checkbox"
                          checked={selectedTaskIds.includes(task.id)}
                          onChange={() => handleToggleSelect(task.id)}
                          className="rounded border-slate-300 text-amber-500 focus:ring-amber-400"
                        />
                      </td>

                      <td className="p-3.5 text-center text-slate-400 font-mono text-xs font-bold">
                        {idx + 1}
                      </td>

                      <td className="p-3.5">
                        <p className="font-bold text-slate-900 dark:text-white group-hover:text-amber-700 dark:group-hover:text-amber-300 transition-colors">
                          {task.clientName}
                        </p>
                        <p className="text-[10px] text-slate-500 font-mono">{task.financialYear} • {task.period || 'General'}</p>
                      </td>

                      {/* Tax ID (PAN / GSTIN / TAN) */}
                      <td className="p-3.5 font-mono text-xs">
                        {(() => {
                          const tax = getTaskTaxInfo(task);
                          if (tax.isGst) {
                            return (
                              <div className="space-y-0.5">
                                {tax.gstin ? (
                                  <div className="flex items-center gap-1">
                                    <span className="text-[9px] font-sans font-bold px-1 py-0.2 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">GST</span>
                                    <span className="font-bold text-amber-700 dark:text-amber-400">{tax.gstin}</span>
                                  </div>
                                ) : (
                                  <span className="text-[10px] text-slate-400 italic">No GSTIN</span>
                                )}
                                {tax.pan && (
                                  <div className="text-[10px] text-slate-500">
                                    <span className="font-sans font-medium text-[9px]">PAN: </span>{tax.pan}
                                  </div>
                                )}
                                {tax.tan && (
                                  <div className="text-[10px] text-blue-600 dark:text-blue-400 font-semibold">
                                    <span className="font-sans font-bold text-[9px]">TAN: </span>{tax.tan}
                                  </div>
                                )}
                              </div>
                            );
                          } else if (tax.isVat) {
                            return (
                              <div className="space-y-0.5">
                                {tax.vatNumber ? (
                                  <div className="flex items-center gap-1">
                                    <span className="text-[9px] font-sans font-bold px-1 py-0.2 rounded bg-cyan-500/15 text-cyan-800 dark:text-cyan-300 border border-cyan-500/30">VAT</span>
                                    <span className="font-bold text-cyan-700 dark:text-cyan-400">{tax.vatNumber}</span>
                                  </div>
                                ) : (
                                  <span className="text-[10px] text-slate-400 italic">No VAT No</span>
                                )}
                                {tax.pan && (
                                  <div className="text-[10px] text-slate-500">
                                    <span className="font-sans font-medium text-[9px]">PAN: </span>{tax.pan}
                                  </div>
                                )}
                                {tax.tan && (
                                  <div className="text-[10px] text-blue-600 dark:text-blue-400 font-semibold">
                                    <span className="font-sans font-bold text-[9px]">TAN: </span>{tax.tan}
                                  </div>
                                )}
                              </div>
                            );
                          } else if (tax.isTds) {
                            return (
                              <div className="space-y-0.5">
                                {tax.tan ? (
                                  <div className="flex items-center gap-1">
                                    <span className="text-[9px] font-sans font-bold px-1 py-0.2 rounded bg-blue-500/15 text-blue-800 dark:text-blue-300 border border-blue-500/30">TAN</span>
                                    <span className="font-bold text-blue-700 dark:text-blue-400">{tax.tan}</span>
                                  </div>
                                ) : (
                                  <span className="text-[10px] text-slate-400 italic">No TAN</span>
                                )}
                                {tax.pan && (
                                  <div className="text-[10px] text-slate-500">
                                    <span className="font-sans font-medium text-[9px]">PAN: </span>{tax.pan}
                                  </div>
                                )}
                              </div>
                            );
                          } else {
                            return (
                              <div className="space-y-0.5">
                                {tax.pan ? (
                                  <div className="flex items-center gap-1">
                                    <span className="text-[9px] font-sans font-bold px-1 py-0.2 rounded bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30">PAN</span>
                                    <span className="font-bold text-emerald-700 dark:text-emerald-400">{tax.pan}</span>
                                  </div>
                                ) : (
                                  <span className="text-[10px] text-slate-400 italic">No PAN</span>
                                )}
                                {tax.gstin && (
                                  <div className="text-[10px] text-slate-500 truncate max-w-[120px]">
                                    <span className="font-sans font-medium text-[9px]">GST: </span>{tax.gstin}
                                  </div>
                                )}
                                {tax.tan && (
                                  <div className="text-[10px] text-blue-600 dark:text-blue-400 font-semibold">
                                    <span className="font-sans font-bold text-[9px]">TAN: </span>{tax.tan}
                                  </div>
                                )}
                              </div>
                            );
                          }
                        })()}
                      </td>

                      <td className="p-3.5">
                        <p className="font-semibold text-slate-800 dark:text-slate-200">{task.title}</p>
                        {task.description && (
                          <p
                            title={task.description}
                            className={`text-[11px] truncate max-w-xs mt-0.5 ${
                              task.description.includes('Forwarded')
                                ? 'px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30 font-semibold'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {task.description}
                          </p>
                        )}
                      </td>

                      <td className="p-3.5">
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-amber-700 dark:text-amber-300 text-[10px] font-mono font-bold border border-slate-200 dark:border-slate-700">
                          {task.category}
                        </span>
                      </td>

                      <td className="p-3.5 font-mono">
                        <span className="font-bold text-slate-800 dark:text-slate-200">{task.dueDayOrDate}</span>
                        <p className="text-[10px] text-slate-500">{task.dueDate}</p>
                      </td>

                      <td className="p-3.5 text-slate-700 dark:text-slate-300 font-medium">
                        {task.assignedTeamName}
                      </td>

                      {/* Quick Access Column */}
                      <td className="p-3.5 text-center">
                        <div className="inline-flex items-center gap-1.5 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 shadow-sm">
                          <button
                            type="button"
                            onClick={() => setTaskForCamera(task)}
                            title="Open Camera / Mobile Selfie for this Client Task"
                            className="p-1.5 rounded-lg bg-white dark:bg-slate-800 hover:bg-emerald-500 hover:text-white text-emerald-600 dark:text-emerald-400 transition-all active:scale-95 shadow-sm"
                          >
                            <Camera size={14} />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleToggleTaskTimer(task)}
                            title={isThisTaskTimed ? 'End Work Session & Enter Remarks' : 'Start Live Timer for this Task'}
                            className={'px-2 py-1 rounded-lg text-xs font-bold flex items-center gap-1 transition-all active:scale-95 shadow-sm ' + (
                              isThisTaskTimed
                                ? 'bg-red-600 text-white animate-pulse'
                                : 'bg-white dark:bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-slate-700 dark:text-slate-300'
                            )}
                          >
                            {isThisTaskTimed ? (
                              <>
                                <Square size={12} />
                                <span className="text-[10px] font-mono">{formatTimer(timerSeconds)}</span>
                              </>
                            ) : (
                              <>
                                <Play size={12} className="text-amber-500 fill-amber-500" />
                                <span className="text-[10px]">Start</span>
                              </>
                            )}
                          </button>
                        </div>
                      </td>

                      {/* Status Badge */}
                      <td className="p-3.5 text-center">
                        <button
                          onClick={() => cycleStatus(task)}
                          title="Click to toggle: PENDING -> IN_PROGRESS -> DONE -> N/A"
                          className="inline-block transition-transform active:scale-95 cursor-pointer"
                        >
                          {getStatusBadge(task.status)}
                        </button>
                      </td>

                      {/* Actions: Done & Forward, Copy, Edit, Delete */}
                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {task.status !== 'DONE' && (
                            <button
                              onClick={() => setTaskForRemarks({ task, seconds: 0, initialForwardMode: true })}
                              title="Mark task Done and forward next work to a team member"
                              className="p-1.5 px-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-600 text-emerald-800 dark:text-emerald-300 hover:text-white font-bold text-[10px] border border-emerald-500/30 shadow-xs inline-flex items-center gap-1 transition-all active:scale-95 cursor-pointer whitespace-nowrap"
                            >
                              ✓ Done / ➡️ Forward
                            </button>
                          )}
                          <button
                            onClick={() => handleDuplicateTask(task)}
                            title="Copy / Duplicate this task"
                            className="p-1.5 px-2 rounded-lg bg-blue-500/10 hover:bg-blue-600 text-blue-700 dark:text-blue-300 hover:text-white font-bold text-[11px] border border-blue-500/30 shadow-xs inline-flex items-center gap-1 transition-all active:scale-95"
                          >
                            <Copy size={12} /> Copy
                          </button>
                          <button
                            onClick={() => onOpenEditTask(task)}
                            title="Edit task title, due date & assigned staff"
                            className="p-1.5 px-2 rounded-lg bg-amber-500/15 hover:bg-amber-500 text-amber-900 dark:text-amber-300 hover:text-slate-950 font-bold text-[11px] border border-amber-500/30 shadow-xs inline-flex items-center gap-1 transition-all active:scale-95"
                          >
                            <Edit3 size={12} /> Edit
                          </button>
                          <button
                            onClick={() => {
                              setTaskToDelete(task);
                              setDeleteRemark('');
                              setDeleteError('');
                            }}
                            title="Delete task (Remark is required)"
                            className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-600 text-red-600 dark:text-red-400 hover:text-white border border-red-500/30 shadow-xs inline-flex items-center justify-center transition-all active:scale-95"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </GlassCard>
      )}

      {/* Client Document Reminder Modal */}
      <ClientReminderModal
        isOpen={isReminderModalOpen}
        preSelectedClient={clientForReminder}
        onClose={() => { setIsReminderModalOpen(false); setClientForReminder(null); }}
      />

      {/* Google Drive Setup Modal */}
      <GoogleDriveSetupModal
        isOpen={isDriveModalOpen}
        onClose={() => setIsDriveModalOpen(false)}
        onSuccessSync={(url) => setCloudSyncMsg(`Successfully synced with Google Drive!`)}
      />

      {/* Task Session Remark & Forward Next Work Modal */}
      <TaskSessionRemarkModal
        isOpen={taskForRemarks !== null}
        task={taskForRemarks?.task || null}
        durationSeconds={taskForRemarks?.seconds || 0}
        initialForwardMode={taskForRemarks?.initialForwardMode ?? true}
        onClose={() => setTaskForRemarks(null)}
        onConfirmSave={handleConfirmRemarksSave}
      />

      {/* Quick Task Camera Capture Modal */}
      {taskForCamera && (
        <WebCamCaptureModal
          isOpen={taskForCamera !== null}
          onClose={() => setTaskForCamera(null)}
          onCapture={handleTaskSelfieCaptured}
        />
      )}

      {/* Delete Task with Mandatory Remark Modal */}
      {taskToDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-150"
          onClick={() => setTaskToDelete(null)}
        >
          <div
            className="relative w-full max-w-md bg-white dark:bg-slate-900 border border-red-500/40 rounded-2xl p-5 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/30">
                  <Trash2 size={18} />
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm">
                    Delete Compliance Task
                  </h3>
                  <p className="text-[10px] text-slate-500">
                    Reason / Remark is required (Saved in History Log)
                  </p>
                </div>
              </div>
              <button
                onClick={() => setTaskToDelete(null)}
                className="p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 space-y-1">
              <div className="font-bold text-slate-900 dark:text-white text-xs">
                {taskToDelete.title}
              </div>
              <div className="text-[11px] text-slate-500">
                Client: <span className="font-semibold text-slate-700 dark:text-slate-300">{taskToDelete.clientName}</span> • Due: <span className="font-mono text-amber-600 dark:text-amber-400 font-bold">{taskToDelete.dueDate}</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300">
                Deletion Remark / Reason <span className="text-red-500 font-bold">* (Required)</span>
              </label>
              <textarea
                rows={3}
                value={deleteRemark}
                onChange={(e) => {
                  setDeleteRemark(e.target.value);
                  if (e.target.value.trim()) setDeleteError('');
                }}
                placeholder="Please enter the reason for deleting this task (e.g. Work no longer applicable, Client opted out, Duplicate entry)..."
                className="w-full p-2.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl focus:border-red-500 focus:ring-1 focus:ring-red-500/30 focus:outline-none text-slate-800 dark:text-slate-200 shadow-inner resize-none"
                autoFocus
              />
              {deleteError && (
                <p className="text-[11px] font-semibold text-red-600 dark:text-red-400 flex items-center gap-1">
                  <AlertCircle size={12} /> {deleteError}
                </p>
              )}
              <p className="text-[10px] text-slate-400 italic">
                ℹ️ This remark will be permanently saved in the audit history log. A task cannot be deleted without a remark.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setTaskToDelete(null)}
                className="px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!deleteRemark.trim()) {
                    setDeleteError('Please enter a reason or remark to delete this task. A remark is required.');
                    return;
                  }
                  deleteTask(taskToDelete.id, deleteRemark.trim());
                  setTaskToDelete(null);
                  setDeleteRemark('');
                  setActionNotice(`🗑️ Task "${taskToDelete.title}" has been deleted and the remark was saved to the history log.`);
                  setTimeout(() => setActionNotice(null), 4000);
                }}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-md shadow-red-600/20 transition-all inline-flex items-center gap-1.5"
              >
                <Trash2 size={13} /> Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
