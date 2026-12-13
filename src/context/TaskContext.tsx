import React, { createContext, useContext, useState, useEffect, useRef, useMemo } from 'react';
import { Client, TaskItem, UserProfile, ExtraWorkItem, DocumentItem, AuditLog, SystemSettings, AttendanceRecord, TaskStatus, ClientReminder } from '../types';
import { StorageService, deduplicateTasks, analyzeAndCleanDuplicateTasks, mergeClients, deduplicateClients } from '../services/storage';
import { FirebaseService } from '../services/firebaseService';
import { OnlineDataService } from '../services/onlineDataService';
import { AudioService } from '../services/audioService';
import { GoogleDriveService } from '../services/googleDriveService';
import { detectEntityCategoryFromPANAndGSTIN, ParsedClientRow, findMatchingClientIndex } from '../utils/masterImportExport';
import { resolveClientApplicability, generateMissingTasksForClientTaxIds, computeNextCycleDueDate, isTaskRepeated, computeAutoCreateTriggerInfo } from '../utils/complianceApplicability';
import { useAuth } from './AuthContext';
import { SEED_CLIENTS, SEED_TASKS, SEED_EXTRA_WORK, SEED_DOCUMENTS } from '../data/seedData';

interface TaskContextType {
  clients: Client[];
  tasks: TaskItem[];
  team: UserProfile[];
  extraWork: ExtraWorkItem[];
  documents: DocumentItem[];
  auditLogs: AuditLog[];
  attendanceRecords: AttendanceRecord[];
  clientReminders: ClientReminder[];
  settings: SystemSettings;

  // Client actions
  addClient: (client: Omit<Client, 'id' | 'createdAt'>) => Client;
  bulkImportClients: (rows: ParsedClientRow[]) => { createdCount: number; updatedCount: number; totalCount: number };
  updateClient: (id: string, updates: Partial<Client>) => void;
  deleteClient: (id: string) => void;

  // Task actions
  addTask: (task: Omit<TaskItem, 'id'>) => TaskItem;
  updateTaskStatus: (taskId: string, status: TaskStatus, completedBy?: string) => void;
  updateTask: (id: string, updates: Partial<TaskItem>) => void;
  deleteTask: (id: string, reason?: string) => void;
  bulkUpdateTasks: (taskIds: string[], status: TaskStatus) => void;
  duplicateTaskCount: number;
  cleanDuplicateTasks: () => number;
  rollTaskToNextDueDate: (taskId: string) => TaskItem | null;
  autoSetupNextCycleRecurringTasks: () => number;

  // Team actions
  addTeamMember: (member: Omit<UserProfile, 'id' | 'role'> & { role?: 'ADMIN' | 'TEAM' }) => UserProfile;
  updateTeamMember: (id: string, updates: Partial<UserProfile>) => void;
  deleteTeamMember: (id: string) => void;

  // Extra Work actions
  addExtraWork: (work: Omit<ExtraWorkItem, 'id' | 'createdDate'>) => ExtraWorkItem;
  updateExtraWork: (id: string, updates: Partial<ExtraWorkItem>) => void;
  deleteExtraWork: (id: string) => void;

  // Documents
  addDocument: (doc: Omit<DocumentItem, 'id' | 'uploadedAt'>) => DocumentItem;
  deleteDocument: (id: string) => void;

  // Attendance
  recordPunchIn: (teamId: string, teamName: string, selfieDataUrl?: string, locationStamp?: string, notes?: string, minutesWorked?: number) => AttendanceRecord;
  recordPunchOut: (recordId: string, minutesWorked: number, notes?: string) => void;

  // Reminders
  sendClientReminder: (reminder: Omit<ClientReminder, 'id' | 'sentDate' | 'status'>) => ClientReminder;
  resolveClientReminder: (id: string) => void;

  // Office Shift & Lunch Break
  officeStatus: 'LOGGED_OFF' | 'LOGGED_IN' | 'ON_LUNCH_BREAK';
  officeLoginTime: string | null;
  lunchStartTime: string | null;
  totalLunchMinutesToday: number;
  loginOffice: (teamId?: string, teamName?: string) => void;
  logoffOffice: (teamId?: string, teamName?: string) => void;
  startLunchBreak: (teamId?: string, teamName?: string) => void;
  endLunchBreak: (teamId?: string, teamName?: string) => void;

  // Settings
  updateSettings: (updates: Partial<SystemSettings>) => void;
  purgeAuditLogs: () => void;
  resetAllData: () => void;
  fullAppReset: () => void;
  resetToBlankForGuestDemo: () => void;
  loadSampleForGuestDemo: () => void;
}

const TaskContext = createContext<TaskContextType | undefined>(undefined);

// Helper to ensure every client referenced in tasks exists in the master client directory without creating duplicates
export const syncMissingClientsFromTasks = (currentClients: Client[], currentTasks: TaskItem[]): Client[] => {
  const cleanClients = deduplicateClients(currentClients || []);
  const idMap = new Map<string, Client>();
  const nameMap = new Map<string, Client>();

  cleanClients.forEach(c => {
    if (c.id) idMap.set(c.id, c);
    if (c.tradeName) nameMap.set(c.tradeName.trim().toLowerCase(), c);
    if (c.legalName) nameMap.set(c.legalName.trim().toLowerCase(), c);
  });

  const added: Client[] = [];
  let tasksUpdated = false;

  currentTasks.forEach(t => {
    if (!t.clientName && !t.clientId) return;

    // 1. If task already matches an existing client by clientId:
    if (t.clientId && idMap.has(t.clientId)) {
      const matchedClient = idMap.get(t.clientId)!;
      // Sync the task's clientName to match the current client's tradeName if they drifted
      if (t.clientName !== matchedClient.tradeName) {
        t.clientName = matchedClient.tradeName;
        tasksUpdated = true;
      }
      return; // DO NOT CREATE A SYNTHETIC CLIENT
    }

    // 2. If task matches an existing client by clientName:
    const norm = (t.clientName || '').trim().toLowerCase();
    if (norm && nameMap.has(norm)) {
      const matchedClient = nameMap.get(norm)!;
      if (t.clientId !== matchedClient.id) {
        t.clientId = matchedClient.id;
        tasksUpdated = true;
      }
      return; // DO NOT CREATE A SYNTHETIC CLIENT
    }

    // 3. Only if NEITHER clientId nor clientName matches ANY client in master directory:
    if (norm) {
      const cat = detectEntityCategoryFromPANAndGSTIN('', '', t.clientName, t.clientName);
      const synthClient: Client = {
        id: t.clientId || ('cli-' + Date.now() + '-' + Math.floor(Math.random() * 10000)),
        tradeName: t.clientName,
        legalName: t.clientName,
        pan: 'PAN-PENDING',
        category: cat,
        status: 'ACTIVE',
        contactPerson: '',
        phone: '',
        email: '',
        assignedTeamId: t.assignedTeamId || '',
        assignedTeamName: t.assignedTeamName || 'Assigned Staff',
        portalPassword: 'client123',
        createdAt: new Date().toISOString().split('T')[0],
        complianceApplicability: {
          GST: true,
          TDS: true,
          ITR: true,
          AUDIT: cat === 'PVT_LTD' || cat === 'LLP',
          VAT: false,
          E_INVOICE: false,
          RCM: false,
          RULE_86B: false
        }
      };
      nameMap.set(norm, synthClient);
      if (synthClient.id) idMap.set(synthClient.id, synthClient);
      added.push(synthClient);
    }
  });

  if (tasksUpdated) {
    StorageService.saveTasks(currentTasks);
  }

  if (added.length > 0) {
    const all = deduplicateClients([...cleanClients, ...added]);
    StorageService.saveClients(all);
    return all;
  }
  return cleanClients;
};

export const TaskProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { currentUser } = useAuth();
  const isExternalSyncRef = useRef(false);
  const [tasks, setTasks] = useState<TaskItem[]>(() => StorageService.getTasks());
  const [clients, setClients] = useState<Client[]>(() => {
    const rawClients = StorageService.getClients();
    const rawTasks = StorageService.getTasks();
    return syncMissingClientsFromTasks(rawClients, rawTasks);
  });
  const [team, setTeam] = useState<UserProfile[]>(() => StorageService.getTeam());
  const [extraWork, setExtraWork] = useState<ExtraWorkItem[]>(() => StorageService.getExtraWork());
  const [documents, setDocuments] = useState<DocumentItem[]>(() => StorageService.getDocuments());
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(() => StorageService.getAuditLogs());
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>(() => StorageService.getAttendance());
  const [clientReminders, setClientReminders] = useState<ClientReminder[]>(() => StorageService.getClientReminders());
  const [settings, setSettings] = useState<SystemSettings>(() => StorageService.getSettings());

  // Listen for Real-Time synchronization across OTHER browser tabs, Mobile Mode Preview iframe, and windows
  useEffect(() => {
    const handleSync = () => {
      isExternalSyncRef.current = true;
      const nextClients = StorageService.getClients();
      setClients(prev => (JSON.stringify(prev) === JSON.stringify(nextClients) ? prev : nextClients));
      const nextTasks = StorageService.getTasks();
      setTasks(prev => (JSON.stringify(prev) === JSON.stringify(nextTasks) ? prev : nextTasks));
      const nextTeam = StorageService.getTeam();
      setTeam(prev => (JSON.stringify(prev) === JSON.stringify(nextTeam) ? prev : nextTeam));
      const nextExtra = StorageService.getExtraWork();
      setExtraWork(prev => (JSON.stringify(prev) === JSON.stringify(nextExtra) ? prev : nextExtra));
      const nextDocs = StorageService.getDocuments();
      setDocuments(prev => (JSON.stringify(prev) === JSON.stringify(nextDocs) ? prev : nextDocs));
      const nextLogs = StorageService.getAuditLogs();
      setAuditLogs(prev => (JSON.stringify(prev) === JSON.stringify(nextLogs) ? prev : nextLogs));
      const nextAtt = StorageService.getAttendance();
      setAttendanceRecords(prev => (JSON.stringify(prev) === JSON.stringify(nextAtt) ? prev : nextAtt));
      const nextSettings = StorageService.getSettings();
      setSettings(prev => (JSON.stringify(prev) === JSON.stringify(nextSettings) ? prev : nextSettings));
      const nextReminders = StorageService.getClientReminders();
      setClientReminders(prev => (JSON.stringify(prev) === JSON.stringify(nextReminders) ? prev : nextReminders));
      try {
        const savedShift = localStorage.getItem('taskvaani_office_shift_state');
        if (savedShift) {
          const parsedShift = JSON.parse(savedShift);
          setOfficeShiftState(prev => (JSON.stringify(prev) === JSON.stringify(parsedShift) ? prev : parsedShift));
        }
      } catch {}
      queueMicrotask(() => {
        isExternalSyncRef.current = false;
      });
    };

    let bc: BroadcastChannel | null = null;
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel('TASK_VAANI_REALTIME_BUS');
        bc.onmessage = (event) => {
          // Only sync when message comes from ANOTHER tab/window, never echo within the same tab!
          if (event.data?.type === 'REALTIME_STATE_SYNC' && event.data?.senderTabId !== StorageService.TAB_INSTANCE_ID) {
            handleSync();
          }
        };
      } catch {}
    }

    const handleStorageEvent = (e: StorageEvent) => {
      if (!e.key || e.key.startsWith('tv_') || e.key.startsWith('taskvaani_')) {
        handleSync();
      }
    };
    window.addEventListener('storage', handleStorageEvent);

    return () => {
      window.removeEventListener('storage', handleStorageEvent);
      if (bc) bc.close();
    };
  }, []);

  // Reload isolated workspace whenever user session changes (Admin vs Guest Mobile Demo)
  useEffect(() => {
    setClients(StorageService.getClients());
    setTasks(StorageService.getTasks());
    setExtraWork(StorageService.getExtraWork());
    setDocuments(StorageService.getDocuments());
    setSettings(StorageService.getSettings());
  }, [currentUser?.id, currentUser?.phone, currentUser?.role]);

  // Guard for 15-Day Guest Trial Expiry (Read/View allowed, Write blocked after 15 days)
  const checkGuestWriteAllowed = (): boolean => {
    if (currentUser?.role === 'GUEST' && currentUser?.trialInfo?.isExpired) {
      alert(
        '🔒 15-Day Free Demo Expired (Read-Only Mode)!\n\nYour 15-day free demo has ended. You can still read and view all your saved tasks and records.\n\nTo continue adding or editing data, please contact Administration (+91-8982147763 / arya.taskmanagement@gmail.com).'
      );
      return false;
    }
    return true;
  };

  // On Startup: Pull All Live Online Data (Server online-db.json + Firebase Cloud) & attach Real-Time Listeners
  useEffect(() => {
    const isGuestDemo = currentUser?.role === 'GUEST' && !!currentUser?.phone;
    if (isGuestDemo) return;

    let unsubscribers: Array<() => void> = [];

    OnlineDataService.pullLiveOnlineData().then(onlineData => {
      if (onlineData) {
        const deletedTeam = new Set(StorageService.getDeletedTeamIds());
        const deletedClients = new Set(StorageService.getDeletedClientIds());
        const deletedTasks = new Set(StorageService.getDeletedTaskIds());
        const currentLocal = StorageService.getClients();
        const currentLocalTasks = StorageService.getTasks();
        const currentLocalTeam = StorageService.getTeam();

        // 1. CLIENTS: If local storage has 0 clients (first-time launch on fresh device), initialize from onlineData.
        // If local clients already exist, LOCAL IS MASTER. Never overwrite local client details with old snapshot!
        if (Array.isArray(onlineData.clients) && onlineData.clients.length > 0) {
          const cleanOnlineClients = onlineData.clients.filter(c => !deletedClients.has(c.id));
          if (currentLocal.length === 0) {
            const complete = syncMissingClientsFromTasks(cleanOnlineClients, onlineData.tasks || []).filter(c => !deletedClients.has(c.id));
            setClients(complete);
            StorageService.saveClients(complete);
          } else {
            // Local data already exists. Only enrich with any genuinely missing new client not deleted
            const localPanSet = new Set(currentLocal.map(c => (c.pan || '').trim().toUpperCase()).filter(Boolean));
            const localIdSet = new Set(currentLocal.map(c => c.id).filter(Boolean));
            const localNameSet = new Set(currentLocal.map(c => (c.tradeName || '').trim().toLowerCase()).filter(Boolean));

            const trulyNewClients = cleanOnlineClients.filter(c => {
              const pan = (c.pan || '').trim().toUpperCase();
              const name = (c.tradeName || '').trim().toLowerCase();
              if (c.id && localIdSet.has(c.id)) return false;
              if (pan && pan !== 'PAN-PENDING' && localPanSet.has(pan)) return false;
              if (name && localNameSet.has(name)) return false;
              return true;
            });

            if (trulyNewClients.length > 0) {
              const merged = [...currentLocal, ...trulyNewClients];
              const complete = syncMissingClientsFromTasks(merged, currentLocalTasks).filter(c => !deletedClients.has(c.id));
              setClients(complete);
              StorageService.saveClients(complete);
            }
          }
        }

        // 2. TASKS: Merge online tasks. If online snapshot has a newer updatedAt than local changes (or local is empty),
        // update existing tasks' statuses/edits cleanly so Mobile and Desktop always stay identical!
        if (Array.isArray(onlineData.tasks)) {
          const lastLocalStr = StorageService.getLastLocalModified();
          const lastLocalTime = lastLocalStr ? new Date(lastLocalStr).getTime() : 0;
          const onlineTime = onlineData.updatedAt ? new Date(onlineData.updatedAt).getTime() : 0;
          const isOnlineNewer = FirebaseService.isConfigured() || (onlineTime > 0 && onlineTime > lastLocalTime);
          const mergedClientsForTasks = StorageService.getClients().length > 0 ? StorageService.getClients() : (onlineData.clients || []);

          if (currentLocalTasks.length === 0) {
            const cleanTasks = deduplicateTasks(
              onlineData.tasks.filter(t => !deletedTasks.has(t.id)),
              mergedClientsForTasks
            );
            isExternalSyncRef.current = true;
            setTasks(cleanTasks);
            StorageService.runWithoutBroadcast(() => StorageService.saveTasks(cleanTasks));
            queueMicrotask(() => { isExternalSyncRef.current = false; });
          } else if (isOnlineNewer) {
            const localMap = new Map(currentLocalTasks.map(t => [t.id, t]));
            const incomingValid = onlineData.tasks.filter(t => t && t.id && !deletedTasks.has(t.id));
            incomingValid.forEach(t => localMap.set(t.id, t));
            const combined = deduplicateTasks(Array.from(localMap.values()), mergedClientsForTasks);
            isExternalSyncRef.current = true;
            setTasks(prev => (JSON.stringify(prev) === JSON.stringify(combined) ? prev : combined));
            StorageService.runWithoutBroadcast(() => StorageService.saveTasks(combined));
            queueMicrotask(() => { isExternalSyncRef.current = false; });
          } else {
            const localTaskIdSet = new Set(currentLocalTasks.map(t => t.id));
            const newTasks = onlineData.tasks.filter(t => !deletedTasks.has(t.id) && !localTaskIdSet.has(t.id));
            if (newTasks.length > 0) {
              const combined = deduplicateTasks([...currentLocalTasks, ...newTasks], currentLocal);
              isExternalSyncRef.current = true;
              setTasks(combined);
              StorageService.runWithoutBroadcast(() => StorageService.saveTasks(combined));
              queueMicrotask(() => { isExternalSyncRef.current = false; });
            }
          }
        }

        // 3. TEAM: If local team has 0 members, load from online.
        // Otherwise, keep local team and never bring back deleted members!
        if (Array.isArray(onlineData.team) && onlineData.team.length > 0) {
          const cleanOnlineTeam = onlineData.team.filter(m => !deletedTeam.has(m.id));
          if (currentLocalTeam.length === 0) {
            setTeam(cleanOnlineTeam);
            StorageService.saveTeam(cleanOnlineTeam);
          } else {
            const localIds = new Set(currentLocalTeam.map(m => m.id));
            const newMembers = cleanOnlineTeam.filter(m => !localIds.has(m.id));
            if (newMembers.length > 0) {
              const mergedTeam = [...currentLocalTeam, ...newMembers];
              setTeam(mergedTeam);
              StorageService.saveTeam(mergedTeam);
            }
          }
        }

        // 4. EXTRA WORK & DOCUMENTS & ATTENDANCE
        if (Array.isArray(onlineData.extraWork) && StorageService.getExtraWork().length === 0) {
          setExtraWork(onlineData.extraWork);
          StorageService.saveExtraWork(onlineData.extraWork);
        }
        if (Array.isArray(onlineData.documents) && StorageService.getDocuments().length === 0) {
          setDocuments(onlineData.documents);
          StorageService.saveDocuments(onlineData.documents);
        }
        if (Array.isArray(onlineData.attendanceRecords) && StorageService.getAttendance().length === 0) {
          setAttendanceRecords(onlineData.attendanceRecords);
          StorageService.saveAttendance(onlineData.attendanceRecords);
        }
        if (Array.isArray(onlineData.guestLeads)) {
          StorageService.saveGuestLeads(onlineData.guestLeads);
        }

        // 5. SETTINGS: Preserve all local settings, firm name, admin designation, master password!
        if (onlineData.settings) {
          const currentSavedSettings = StorageService.getSettings();
          const savedAdminPass = StorageService.getAdminPassword();
          const cleanSettings = { ...onlineData.settings };

          // Never revert a user-customized password back to default 'admin123' from static snapshot
          if (savedAdminPass && savedAdminPass !== 'admin123') {
            cleanSettings.adminPasswordHash = savedAdminPass;
          } else if (currentSavedSettings.adminPasswordHash && currentSavedSettings.adminPasswordHash !== 'admin123') {
            cleanSettings.adminPasswordHash = currentSavedSettings.adminPasswordHash;
          }

          if (currentSavedSettings.firmName && !currentSavedSettings.firmName.includes('VAANI')) {
            cleanSettings.firmName = currentSavedSettings.firmName;
          }
          if (currentSavedSettings.adminName) {
            cleanSettings.adminName = currentSavedSettings.adminName;
          }
          if (currentSavedSettings.adminDesignation) {
            cleanSettings.adminDesignation = currentSavedSettings.adminDesignation;
          }
          if (currentSavedSettings.selectedTaxYear) {
            cleanSettings.selectedTaxYear = currentSavedSettings.selectedTaxYear;
          }
          setSettings(cleanSettings);
          StorageService.saveSettings(cleanSettings);
        }
      }

      // Attach Real-Time Live Server Listener (/api/online-db across tabs & office devices)
      unsubscribers.push(
        OnlineDataService.subscribeToLiveServerUpdates((liveSnap) => {
          const deletedClients = new Set(StorageService.getDeletedClientIds());
          const deletedTasks = new Set(StorageService.getDeletedTaskIds());
          const deletedTeam = new Set(StorageService.getDeletedTeamIds());

          if (Array.isArray(liveSnap.clients) && liveSnap.clients.length > 0) {
            setClients(prev => {
              const currentLocal = StorageService.getClients();
              const clean = (liveSnap.clients || []).filter(c => !deletedClients.has(c.id));
              const merged = mergeClients(currentLocal, clean);
              if (JSON.stringify(prev) === JSON.stringify(merged)) return prev;
              StorageService.saveClients(merged);
              return merged;
            });
          }
          if (Array.isArray(liveSnap.tasks)) {
            const currentLocalTasks = StorageService.getTasks();
            const mergedMap = new Map(currentLocalTasks.map(t => [t.id, t]));
            (liveSnap.tasks || []).filter(t => t && t.id && !deletedTasks.has(t.id)).forEach(t => mergedMap.set(t.id, t));
            const clean = deduplicateTasks(
              Array.from(mergedMap.values()),
              StorageService.getClients()
            );
            isExternalSyncRef.current = true;
            setTasks(prev => {
              if (JSON.stringify(prev) === JSON.stringify(clean)) return prev;
              StorageService.runWithoutBroadcast(() => StorageService.saveTasks(clean));
              return clean;
            });
            queueMicrotask(() => { isExternalSyncRef.current = false; });
          }
          if (Array.isArray(liveSnap.team)) {
            const cleanTeam = (liveSnap.team || []).filter(m => !deletedTeam.has(m.id));
            setTeam(prev => {
              if (JSON.stringify(prev) === JSON.stringify(cleanTeam)) return prev;
              StorageService.saveTeam(cleanTeam);
              return cleanTeam;
            });
          }
          if (Array.isArray(liveSnap.extraWork)) {
            setExtraWork(prev => (JSON.stringify(prev) === JSON.stringify(liveSnap.extraWork) ? prev : liveSnap.extraWork!));
          }
          if (Array.isArray(liveSnap.documents)) {
            setDocuments(prev => (JSON.stringify(prev) === JSON.stringify(liveSnap.documents) ? prev : liveSnap.documents!));
          }
          if (Array.isArray(liveSnap.attendanceRecords)) {
            setAttendanceRecords(prev => (JSON.stringify(prev) === JSON.stringify(liveSnap.attendanceRecords) ? prev : liveSnap.attendanceRecords!));
          }
          if (liveSnap.settings) {
            const currentSavedSettings = StorageService.getSettings();
            const savedAdminPass = StorageService.getAdminPassword();
            const cleanSettings = { ...liveSnap.settings };

            if (savedAdminPass && savedAdminPass !== 'admin123') {
              cleanSettings.adminPasswordHash = savedAdminPass;
            } else if (currentSavedSettings.adminPasswordHash && currentSavedSettings.adminPasswordHash !== 'admin123') {
              cleanSettings.adminPasswordHash = currentSavedSettings.adminPasswordHash;
            }

            if (currentSavedSettings.firmName && !currentSavedSettings.firmName.includes('VAANI')) {
              cleanSettings.firmName = currentSavedSettings.firmName;
            }
            if (currentSavedSettings.adminName) {
              cleanSettings.adminName = currentSavedSettings.adminName;
            }
            if (currentSavedSettings.adminDesignation) {
              cleanSettings.adminDesignation = currentSavedSettings.adminDesignation;
            }
            if (currentSavedSettings.selectedTaxYear) {
              cleanSettings.selectedTaxYear = currentSavedSettings.selectedTaxYear;
            }
            setSettings(prev => (JSON.stringify(prev) === JSON.stringify(cleanSettings) ? prev : cleanSettings));
          }
        })
      );

      // Attach Real-Time Firebase Listeners if Firebase is configured
      if (FirebaseService.isConfigured()) {
        unsubscribers.push(
          FirebaseService.subscribeToCollection<Client>('clients', (items) => {
            const deletedClients = new Set(StorageService.getDeletedClientIds());
            const clean = items.filter(c => !deletedClients.has(c.id));
            if (clean.length > 0) {
              isExternalSyncRef.current = true;
              setClients(prev => {
                const currentLocal = StorageService.getClients();
                const merged = mergeClients(currentLocal, clean);
                if (JSON.stringify(prev) === JSON.stringify(merged)) return prev;
                StorageService.runWithoutBroadcast(() => StorageService.saveClients(merged));
                return merged;
              });
              queueMicrotask(() => { isExternalSyncRef.current = false; });
            }
          }),
          FirebaseService.subscribeToCollection<TaskItem>('tasks', (items) => {
            const deletedTasks = new Set(StorageService.getDeletedTaskIds());
            const clean = items.filter(t => !deletedTasks.has(t.id));
            if (clean.length > 0) {
              const deduped = deduplicateTasks(clean, StorageService.getClients());
              isExternalSyncRef.current = true;
              setTasks(prev => {
                if (JSON.stringify(prev) === JSON.stringify(deduped)) return prev;
                StorageService.runWithoutBroadcast(() => StorageService.saveTasks(deduped));
                return deduped;
              });
              queueMicrotask(() => { isExternalSyncRef.current = false; });
            }
          }),
          FirebaseService.subscribeToCollection<UserProfile>('team', (items) => {
            const deletedTeam = new Set(StorageService.getDeletedTeamIds());
            const clean = items.filter(m => !deletedTeam.has(m.id));
            isExternalSyncRef.current = true;
            setTeam(prev => {
              if (JSON.stringify(prev) === JSON.stringify(clean)) return prev;
              StorageService.runWithoutBroadcast(() => StorageService.saveTeam(clean));
              return clean;
            });
            queueMicrotask(() => { isExternalSyncRef.current = false; });
          }),
          FirebaseService.subscribeToCollection<ExtraWorkItem>('extraWork', (items) => {
            if (items.length > 0) {
              isExternalSyncRef.current = true;
              setExtraWork(prev => {
                if (JSON.stringify(prev) === JSON.stringify(items)) return prev;
                StorageService.runWithoutBroadcast(() => StorageService.saveExtraWork(items));
                return items;
              });
              queueMicrotask(() => { isExternalSyncRef.current = false; });
            }
          }),
          FirebaseService.subscribeToCollection<DocumentItem>('documents', (items) => {
            if (items.length > 0) {
              isExternalSyncRef.current = true;
              setDocuments(prev => {
                if (JSON.stringify(prev) === JSON.stringify(items)) return prev;
                StorageService.runWithoutBroadcast(() => StorageService.saveDocuments(items));
                return items;
              });
              queueMicrotask(() => { isExternalSyncRef.current = false; });
            }
          }),
          FirebaseService.subscribeToCollection<AttendanceRecord>('attendance', (items) => {
            if (items.length > 0) {
              isExternalSyncRef.current = true;
              setAttendanceRecords(prev => {
                if (JSON.stringify(prev) === JSON.stringify(items)) return prev;
                StorageService.runWithoutBroadcast(() => StorageService.saveAttendance(items));
                return items;
              });
              queueMicrotask(() => { isExternalSyncRef.current = false; });
            }
          })
        );
      }
    }).catch(err => {
      console.warn('Initial online data sync check:', err);
    });

    return () => {
      unsubscribers.forEach(unsub => unsub());
    };
  }, [currentUser?.role, currentUser?.phone]);

  // Office Shift & Lunch Break State
  const [officeShiftState, setOfficeShiftState] = useState<{
    status: 'LOGGED_OFF' | 'LOGGED_IN' | 'ON_LUNCH_BREAK';
    loginTime: string | null;
    lunchStartTime: string | null;
    totalLunchMinutes: number;
    lastDate: string;
  }>(() => {
    try {
      const saved = localStorage.getItem('taskvaani_office_shift_state');
      if (saved) {
        const parsed = JSON.parse(saved);
        const today = new Date().toISOString().split('T')[0];
        if (parsed.lastDate === today) {
          return parsed;
        }
      }
    } catch {}
    return {
      status: 'LOGGED_OFF',
      loginTime: null,
      lunchStartTime: null,
      totalLunchMinutes: 0,
      lastDate: new Date().toISOString().split('T')[0]
    };
  });

  const saveShiftState = (newState: typeof officeShiftState) => {
    setOfficeShiftState(newState);
    try {
      localStorage.setItem('taskvaani_office_shift_state', JSON.stringify(newState));
      StorageService.markLocalChange();
    } catch {}
  };

  // Synchronize local state changes to Storage + Live Online Database (skipping external sync echoes)
  useEffect(() => {
    if (isExternalSyncRef.current) return;
    StorageService.saveClients(clients);
  }, [clients]);
  useEffect(() => {
    if (isExternalSyncRef.current) return;
    StorageService.saveTasks(tasks);
  }, [tasks]);
  useEffect(() => {
    if (isExternalSyncRef.current) return;
    StorageService.saveTeam(team);
  }, [team]);
  useEffect(() => {
    if (isExternalSyncRef.current) return;
    StorageService.saveExtraWork(extraWork);
  }, [extraWork]);
  useEffect(() => {
    if (isExternalSyncRef.current) return;
    StorageService.saveDocuments(documents);
  }, [documents]);
  useEffect(() => {
    if (isExternalSyncRef.current) return;
    StorageService.saveAttendance(attendanceRecords);
  }, [attendanceRecords]);
  useEffect(() => {
    if (isExternalSyncRef.current) return;
    StorageService.saveSettings(settings);
  }, [settings]);
  useEffect(() => {
    if (isExternalSyncRef.current) return;
    StorageService.saveClientReminders(clientReminders);
  }, [clientReminders]);

  // Auto-sync all master data changes to Online Database in real time
  useEffect(() => {
    if (isExternalSyncRef.current) return;
    const isGuestDemo = currentUser?.role === 'GUEST' && !!currentUser?.phone;
    if (isGuestDemo) return;

    OnlineDataService.scheduleAutoOnlineSync({
      clients,
      tasks,
      team,
      extraWork,
      documents,
      attendanceRecords,
      settings,
      guestLeads: StorageService.getGuestLeads()
    });
  }, [clients, tasks, team, extraWork, documents, attendanceRecords, settings, currentUser?.role, currentUser?.phone]);

  // Auto-correct any existing clients with inaccurate category or complianceApplicability on startup, and sync tasks strictly with Tax ID columns
  useEffect(() => {
    // Permanently purge ISHAN (team-8) & VIJAY (team-9) from Team Directory & Firebase
    StorageService.recordDeletedTeamId('team-8');
    StorageService.recordDeletedTeamId('team-9');
    setTeam(prev => {
      const cleanedTeam = prev.filter(m => {
        const n = (m.name || '').trim().toLowerCase();
        return m.id !== 'team-8' && m.id !== 'team-9' && n !== 'ishan' && n !== 'vijay';
      });
      if (cleanedTeam.length !== prev.length) {
        StorageService.saveTeam(cleanedTeam);
        return cleanedTeam;
      }
      return prev;
    });
    if (FirebaseService.isConfigured()) {
      FirebaseService.deleteDoc('team', 'team-8');
      FirebaseService.deleteDoc('team', 'team-9');
    }

    let hasChanges = false;
    const corrected = clients.map(c => {
      const accurateCategory = detectEntityCategoryFromPANAndGSTIN(c.pan, c.gstin, c.tradeName, c.legalName);
      const nextCat = (c.category === 'PVT_LTD' && accurateCategory !== 'PVT_LTD') ? accurateCategory : c.category;
      const nextApp = resolveClientApplicability({ ...c, category: nextCat });
      if (
        nextCat !== c.category ||
        JSON.stringify(nextApp) !== JSON.stringify(c.complianceApplicability)
      ) {
        hasChanges = true;
        return { ...c, category: nextCat, complianceApplicability: nextApp };
      }
      return c;
    });
    if (hasChanges) {
      setClients(corrected);
      StorageService.saveClients(corrected);
    }

    const syncedTasks = deduplicateTasks(tasks, corrected);
    if (syncedTasks.length !== tasks.length || JSON.stringify(syncedTasks.map(t => t.id)) !== JSON.stringify(tasks.map(t => t.id))) {
      setTasks(syncedTasks);
      StorageService.saveTasks(syncedTasks);
    }

    // Live Background Watcher for Midnight (Daily Tasks) & Month-End / Quarter-End / Year-End Auto-Creation
    const autoCreateWatcher = setInterval(() => {
      setTasks(prevTasks => {
        let changed = false;
        const nextTasks = prevTasks.map(t => {
          if (!isTaskRepeated(t) || t.status !== 'DONE') return t;
          const info = computeAutoCreateTriggerInfo(t.dueDate, t.frequency, t.completedAt);
          if (info.shouldAutoCreateNow) {
            changed = true;
            const nextDue = computeNextCycleDueDate(t.dueDate, t.frequency, t.dueDayOrDate);
            return {
              ...t,
              status: 'PENDING' as const,
              lastCompletedDueDate: t.dueDate,
              dueDate: nextDue,
              nextAutoScheduledDate: computeNextCycleDueDate(nextDue, t.frequency, t.dueDayOrDate),
              completionCycleCount: (t.completionCycleCount || 0) + 1,
              completedAt: undefined,
              completedBy: undefined,
            };
          }
          return t;
        });
        if (changed) {
          StorageService.saveTasks(nextTasks);
          return nextTasks;
        }
        return prevTasks;
      });
    }, 60000);

    return () => clearInterval(autoCreateWatcher);
  }, []);

  // Clients
  const addClient = (clientData: Omit<Client, 'id' | 'createdAt'>): Client => {
    if (!checkGuestWriteAllowed()) {
      return clients[0] || ({ ...clientData, id: 'blocked', createdAt: '' } as Client);
    }
    // 1. Check if client already exists (Prioritizing GSTIN first, then PAN if no GSTIN, then Name)
    const normPan = clientData.pan?.trim().toUpperCase();
    const normGst = clientData.gstin?.trim().toUpperCase();
    const normName = clientData.tradeName?.trim().toLowerCase();
    const normLegalName = clientData.legalName?.trim().toLowerCase();

    // 2. Accurately resolve statutory entity constitution / category
    const resolvedCategory = clientData.category && clientData.category !== 'PVT_LTD'
      ? clientData.category
      : detectEntityCategoryFromPANAndGSTIN(normPan, normGst, clientData.tradeName, clientData.legalName);

    const existingIndex = findMatchingClientIndex(clients, clientData);

    if (existingIndex !== -1) {
      // Merge and update existing client record (NO DUPLICATES!)
      const existing = clients[existingIndex];
      const categoryToUse = (existing.category && existing.category !== 'PVT_LTD')
        ? existing.category
        : (clientData.category || detectEntityCategoryFromPANAndGSTIN(normPan || existing.pan, normGst || existing.gstin, clientData.tradeName || existing.tradeName, clientData.legalName || existing.legalName));

      const merged: Client = {
        ...existing,
        ...clientData,
        id: existing.id,
        createdAt: existing.createdAt,
        pan: (normPan && normPan !== 'PAN-PENDING') ? normPan : existing.pan,
        gstin: normGst || existing.gstin,
        tan: clientData.tan || existing.tan,
        tradeName: clientData.tradeName || existing.tradeName,
        legalName: clientData.legalName || existing.legalName || clientData.tradeName || existing.tradeName,
        category: categoryToUse,
        phone: clientData.phone || existing.phone,
        email: clientData.email || existing.email,
        contactPerson: clientData.contactPerson || existing.contactPerson,
        employeeName: clientData.employeeName || existing.employeeName,
        employeePhone: clientData.employeePhone || existing.employeePhone,
        formationDate: clientData.formationDate || existing.formationDate,
        googleDriveFolderId: clientData.googleDriveFolderId || existing.googleDriveFolderId,
        googleDriveFolderUrl: clientData.googleDriveFolderUrl || existing.googleDriveFolderUrl,
        repositoryDocs: clientData.repositoryDocs || existing.repositoryDocs || [],
        complianceApplicability: clientData.complianceApplicability || existing.complianceApplicability
      };

      const updated = [...clients];
      updated[existingIndex] = merged;
      const cleanClients = deduplicateClients(updated);
      setClients(cleanClients);
      StorageService.saveClients(cleanClients);

      // Synchronize existing tasks if client's name changed
      const oldTradeName = existing.tradeName?.trim().toLowerCase();
      const oldLegalName = existing.legalName?.trim().toLowerCase();
      let tasksChanged = false;
      const updatedTasks = tasks.map(t => {
        if ((t.clientId && t.clientId === existing.id) ||
            (oldTradeName && (t.clientName || '').trim().toLowerCase() === oldTradeName) ||
            (oldLegalName && (t.clientName || '').trim().toLowerCase() === oldLegalName)) {
          tasksChanged = true;
          return {
            ...t,
            clientId: existing.id,
            clientName: merged.tradeName,
            assignedTeamId: merged.assignedTeamId || t.assignedTeamId,
            assignedTeamName: merged.assignedTeamName || t.assignedTeamName
          };
        }
        return t;
      });

      const cleanTasks = deduplicateTasks(updatedTasks, cleanClients);
      setTasks(cleanTasks);
      StorageService.saveTasks(cleanTasks);

      OnlineDataService.scheduleAutoOnlineSync({
        clients: cleanClients,
        tasks: cleanTasks,
        team: StorageService.getTeam(),
        extraWork: StorageService.getExtraWork(),
        documents: StorageService.getDocuments(),
        attendanceRecords: StorageService.getAttendance(),
        settings: StorageService.getSettings(),
        guestLeads: StorageService.getGuestLeads()
      });

      if (FirebaseService.isConfigured()) {
        FirebaseService.upsertDoc('clients', existing.id, merged);
      }

      StorageService.addAuditLog({
        actorId: 'admin',
        actorName: 'Admin',
        role: 'ADMIN',
        action: 'UPDATE_CLIENT',
        category: 'CLIENT',
        details: `Updated/Merged client profile: ${merged.tradeName} (PAN: ${merged.pan})`
      });
      setAuditLogs(StorageService.getAuditLogs());
      return merged;
    }

    const currentClients = StorageService.getClients();
    const maxExistingSNo = currentClients.reduce((max, c) => Math.max(max, c.serialNumber || 0), currentClients.length);

    const newClient: Client = {
      ...clientData,
      id: 'cli-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      serialNumber: maxExistingSNo + 1,
      createdAt: new Date().toISOString().split('T')[0],
      status: clientData.status || 'ACTIVE',
      category: resolvedCategory,
      portalPassword: clientData.portalPassword || 'client123',
      complianceApplicability: resolveClientApplicability({ ...clientData, category: resolvedCategory })
    };
    const updated = [...clients, newClient];
    const cleanClients = deduplicateClients(updated);
    setClients(cleanClients);
    StorageService.saveClients(cleanClients);

    // Strictly generate compliance tasks ONLY for the Tax ID columns that have data in Client Master
    const deletedTaskSet = new Set(StorageService.getDeletedTaskIds());
    const sampleTasks = generateMissingTasksForClientTaxIds(
      newClient,
      tasks,
      deletedTaskSet,
      settings.selectedTaxYear || 'Tax Year 2026-27'
    );

    const cleanTasks = deduplicateTasks([...sampleTasks, ...tasks], cleanClients);
    setTasks(cleanTasks);
    StorageService.saveTasks(cleanTasks);

    const isGuestDemo = currentUser?.role === 'GUEST' && !!currentUser?.phone;
    if (!isGuestDemo && FirebaseService.isConfigured()) {
      FirebaseService.upsertDoc('clients', newClient.id, newClient);
      sampleTasks.forEach(st => FirebaseService.upsertDoc('tasks', st.id, st));
    }

    StorageService.addAuditLog({
      actorId: 'admin',
      actorName: 'Admin',
      role: 'ADMIN',
      action: 'ADD_CLIENT',
      category: 'CLIENT',
      details: `Created new client: ${newClient.tradeName} (PAN: ${newClient.pan})`
    });
    setAuditLogs(StorageService.getAuditLogs());
    return newClient;
  };

  const bulkImportClients = (
    rows: ParsedClientRow[]
  ): { createdCount: number; updatedCount: number; totalCount: number } => {
    if (!checkGuestWriteAllowed()) {
      return { createdCount: 0, updatedCount: 0, totalCount: clients.length };
    }

    const currentClients = StorageService.getClients();
    const existingTasks: TaskItem[] = StorageService.getTasks();
    const updatedClientList: Client[] = [...currentClients];
    let createdCount = 0;
    let updatedCount = 0;
    const newTasksToCreate: TaskItem[] = [];
    const nowIso = new Date().toISOString().split('T')[0];

    rows.forEach((row, idx) => {
      const normPan = row.pan?.trim().toUpperCase();
      const normGst = row.gstin?.trim().toUpperCase();
      const normName = row.tradeName?.trim().toLowerCase();
      const normLegalName = row.legalName?.trim().toLowerCase();
      const normTan = row.tan?.trim().toUpperCase();
      const normVat = row.vatNumber?.trim();

      // Check if client already exists (Prioritizing GSTIN first, then PAN if no GSTIN, then Name)
      const existingIndex = findMatchingClientIndex(updatedClientList, row);

      const categoryToUse = row.category || detectEntityCategoryFromPANAndGSTIN(normPan, normGst, row.tradeName, row.legalName);

      if (existingIndex !== -1) {
        // MERGE & UPDATE EXISTING CLIENT (ZERO DUPLICATES!)
        const existing = updatedClientList[existingIndex];
        const updatedPan = (normPan && normPan !== 'PAN-PENDING') ? normPan : (existing.pan && existing.pan !== 'PAN-PENDING' ? existing.pan : '');
        const updatedGst = normGst || existing.gstin || undefined;
        const updatedTan = row.tan || existing.tan || undefined;
        const updatedVat = (row.vatNumber && row.vatNumber.trim().length >= 4) ? row.vatNumber.trim() : undefined;

        const merged: Client = {
          ...existing,
          tradeName: row.tradeName || existing.tradeName,
          legalName: row.legalName || existing.legalName || row.tradeName || existing.tradeName,
          pan: updatedPan || (updatedGst && updatedGst.length === 15 ? updatedGst.substring(2, 12) : 'PAN-PENDING'),
          gstin: updatedGst,
          tan: updatedTan,
          vatNumber: updatedVat, // Accurately syncs real VAT or removes fake VAT
          category: categoryToUse || existing.category,
          contactPerson: row.contactPerson || existing.contactPerson,
          phone: row.phone || existing.phone,
          email: row.email || existing.email,
          dob: row.dob || existing.dob,
          aadharNumber: row.aadharNumber || existing.aadharNumber,
          formationDate: row.formationDate || existing.formationDate,
          employeeName: row.employeeName || existing.employeeName,
          employeePhone: row.employeePhone || existing.employeePhone,
          assignedTeamName: row.assignedTeamName || existing.assignedTeamName,
          googleDriveFolderId: row.googleDriveFolderId || existing.googleDriveFolderId,
          googleDriveFolderUrl: row.googleDriveFolderUrl || existing.googleDriveFolderUrl,
        };
        merged.complianceApplicability = resolveClientApplicability(merged);
        updatedClientList[existingIndex] = merged;
        updatedCount++;

        // Synchronize tasks if client's name changed
        const oldTradeName = existing.tradeName?.trim().toLowerCase();
        const oldLegalName = existing.legalName?.trim().toLowerCase();
        if (merged.tradeName && oldTradeName && merged.tradeName.trim().toLowerCase() !== oldTradeName) {
          existingTasks.forEach(t => {
            if ((t.clientId && t.clientId === existing.id) ||
                (oldTradeName && (t.clientName || '').trim().toLowerCase() === oldTradeName) ||
                (oldLegalName && (t.clientName || '').trim().toLowerCase() === oldLegalName)) {
              t.clientId = existing.id;
              t.clientName = merged.tradeName;
            }
          });
        }
      } else {
        // CREATE NEW CLIENT RECORD
        const clientId = 'cli-' + Date.now() + '-' + idx + '-' + Math.floor(Math.random() * 1000);
        const resolvedPan = (normPan && normPan !== 'PAN-PENDING') 
          ? normPan 
          : (normGst && normGst.length === 15 ? normGst.substring(2, 12) : 'PAN-PENDING');
        const resolvedVat = (row.vatNumber && row.vatNumber.trim().length >= 3) ? row.vatNumber.trim() : undefined;

        const nextSNo = updatedClientList.reduce((max, c) => Math.max(max, c.serialNumber || 0), updatedClientList.length) + 1;
        const newClient: Client = {
          id: clientId,
          serialNumber: nextSNo,
          createdAt: nowIso,
          tradeName: row.tradeName,
          legalName: row.legalName || row.tradeName,
          pan: resolvedPan,
          gstin: normGst,
          tan: row.tan,
          vatNumber: resolvedVat,
          category: categoryToUse,
          status: 'ACTIVE',
          contactPerson: row.contactPerson || '',
          phone: row.phone || '',
          email: row.email || '',
          employeeName: row.employeeName,
          employeePhone: row.employeePhone,
          aadharNumber: row.aadharNumber,
          dob: row.dob,
          formationDate: row.formationDate,
          assignedTeamId: '',
          assignedTeamName: row.assignedTeamName || 'Assigned Staff',
          portalPassword: 'client' + (row.phone ? row.phone.slice(-4) : '123'),
          googleDriveFolderId: row.googleDriveFolderId || '',
          googleDriveFolderUrl: row.googleDriveFolderUrl || '',
          customFields: []
        };
        newClient.complianceApplicability = resolveClientApplicability(newClient);
        updatedClientList.push(newClient);
        createdCount++;

        // Add standard statutory compliance tasks strictly for the Tax ID columns that have data in Client Master
        const deletedTaskSet = new Set(StorageService.getDeletedTaskIds());
        const generatedForNew = generateMissingTasksForClientTaxIds(
          newClient,
          existingTasks,
          deletedTaskSet,
          settings.selectedTaxYear || 'Tax Year 2026-27'
        );
        newTasksToCreate.push(...generatedForNew);
      }
    });

    // 1. Immediately deduplicate & write updated clients to state and LocalStorage
    const cleanClients = deduplicateClients(updatedClientList);
    setClients(cleanClients);
    StorageService.saveClients(cleanClients);

    // 2. Save tasks (Strictly Deduplicated)
    const combinedTasks = deduplicateTasks([...newTasksToCreate, ...existingTasks], cleanClients);
    setTasks(combinedTasks);
    StorageService.saveTasks(combinedTasks);

    // 3. Immediately trigger background auto-sync to online server & Firebase
    OnlineDataService.scheduleAutoOnlineSync({
      clients: cleanClients,
      tasks: combinedTasks,
      team: StorageService.getTeam(),
      extraWork: StorageService.getExtraWork(),
      documents: StorageService.getDocuments(),
      attendanceRecords: StorageService.getAttendance(),
      settings: StorageService.getSettings(),
      guestLeads: StorageService.getGuestLeads()
    });

    if (FirebaseService.isConfigured()) {
      cleanClients.forEach(c => FirebaseService.upsertDoc('clients', c.id, c));
      newTasksToCreate.forEach(t => FirebaseService.upsertDoc('tasks', t.id, t));
    }

    StorageService.addAuditLog({
      actorId: 'admin',
      actorName: 'Admin',
      role: 'ADMIN',
      action: 'BULK_IMPORT_CLIENTS',
      category: 'CLIENT',
      details: `Bulk imported clients: ${createdCount} new created, ${updatedCount} existing updated (Zero Duplicates). Total in directory: ${cleanClients.length}`
    });
    setAuditLogs(StorageService.getAuditLogs());

    return { createdCount, updatedCount, totalCount: cleanClients.length };
  };

  const updateClient = (id: string, updates: Partial<Client>) => {
    if (!checkGuestWriteAllowed()) return;

    // 1. Fetch previous client state before update
    const currentClients = StorageService.getClients();
    const oldClient = currentClients.find(c => c.id === id) || clients.find(c => c.id === id);
    const oldTradeName = oldClient?.tradeName?.trim().toLowerCase();
    const oldLegalName = oldClient?.legalName?.trim().toLowerCase();

    // 2. Compute updated clients list
    let targetUpdatedClient: Client | null = null;
    const updatedClientList = clients.map(c => {
      if (c.id === id) {
        const finalStatus = updates.status !== undefined ? updates.status : c.status;
        const updated: Client = {
          ...c,
          ...updates,
          status: finalStatus,
          inactiveDate: finalStatus === 'INACTIVE'
            ? (updates.inactiveDate !== undefined ? updates.inactiveDate : c.inactiveDate)
            : undefined,
          inactiveReason: finalStatus === 'INACTIVE'
            ? (updates.inactiveReason !== undefined ? updates.inactiveReason : c.inactiveReason)
            : undefined,
          tradeName: updates.tradeName !== undefined ? updates.tradeName.trim() : c.tradeName,
          legalName: updates.legalName !== undefined ? updates.legalName.trim() : (updates.tradeName !== undefined ? updates.tradeName.trim() : c.legalName),
          pan: updates.pan !== undefined ? updates.pan.trim().toUpperCase() : c.pan,
          gstin: updates.gstin !== undefined ? updates.gstin.trim().toUpperCase() : c.gstin,
          tan: updates.tan !== undefined ? updates.tan.trim().toUpperCase() : c.tan,
          vatNumber: updates.vatNumber !== undefined ? updates.vatNumber.trim().toUpperCase() : c.vatNumber,
        };
        updated.complianceApplicability = resolveClientApplicability(updated);
        targetUpdatedClient = updated;
        if (!(currentUser?.role === 'GUEST' && !!currentUser?.phone) && FirebaseService.isConfigured()) {
          FirebaseService.upsertDoc('clients', id, updated);
        }
        return updated;
      }
      return c;
    });

    // 3. Immediately deduplicate and persist clients list
    const cleanClients = deduplicateClients(updatedClientList);
    setClients(cleanClients);
    StorageService.saveClients(cleanClients);

    // 4. Synchronize all tasks referencing this client (by ID or old names) and enforce Tax ID task rules
    const newTradeName = updates.tradeName !== undefined ? updates.tradeName.trim() : oldClient?.tradeName;
    const updatedTasks = tasks.map(t => {
      const matchById = t.clientId && t.clientId === id;
      const matchByName = (oldTradeName && (t.clientName || '').trim().toLowerCase() === oldTradeName) ||
                          (oldLegalName && (t.clientName || '').trim().toLowerCase() === oldLegalName);

      if (matchById || matchByName) {
        const taskUpdate: TaskItem = {
          ...t,
          clientId: id,
          clientName: newTradeName || t.clientName,
          assignedTeamId: updates.assignedTeamId !== undefined ? (updates.assignedTeamId || '') : t.assignedTeamId,
          assignedTeamName: updates.assignedTeamName !== undefined ? (updates.assignedTeamName || '') : t.assignedTeamName,
        };
        if (!(currentUser?.role === 'GUEST' && !!currentUser?.phone) && FirebaseService.isConfigured()) {
          FirebaseService.upsertDoc('tasks', t.id, taskUpdate);
        }
        return taskUpdate;
      }
      return t;
    });

    const cleanTasks = deduplicateTasks(updatedTasks, cleanClients);
    setTasks(cleanTasks);
    StorageService.saveTasks(cleanTasks);

    // 5. Trigger Online Sync with updated data
    OnlineDataService.scheduleAutoOnlineSync({
      clients: cleanClients,
      tasks: cleanTasks,
      team: StorageService.getTeam(),
      extraWork: StorageService.getExtraWork(),
      documents: StorageService.getDocuments(),
      attendanceRecords: StorageService.getAttendance(),
      settings: StorageService.getSettings(),
      guestLeads: StorageService.getGuestLeads()
    });

    StorageService.addAuditLog({
      actorId: 'admin',
      actorName: 'Admin',
      role: 'ADMIN',
      action: 'UPDATE_CLIENT',
      category: 'CLIENT',
      details: `Updated details for client: ${newTradeName || id} (ID: ${id})`
    });
    setAuditLogs(StorageService.getAuditLogs());
  };

  const deleteClient = (id: string) => {
    if (!checkGuestWriteAllowed()) return;
    StorageService.recordDeletedClientId(id);
    const target = clients.find(c => c.id === id);
    const clientTaskIds = tasks.filter(t => t.clientId === id).map(t => t.id);
    clientTaskIds.forEach(tid => StorageService.recordDeletedTaskId(tid));
    setClients(prev => prev.filter(c => c.id !== id));
    setTasks(prev => prev.filter(t => t.clientId !== id));
    if (!(currentUser?.role === 'GUEST' && !!currentUser?.phone) && FirebaseService.isConfigured()) {
      FirebaseService.deleteDoc('clients', id);
      clientTaskIds.forEach(tid => FirebaseService.deleteDoc('tasks', tid));
    }
    StorageService.addAuditLog({
      actorId: 'admin',
      actorName: 'Admin',
      role: 'ADMIN',
      action: 'DELETE_CLIENT',
      category: 'CLIENT',
      details: `Deleted client: ${target?.tradeName || id}`
    });
    setAuditLogs(StorageService.getAuditLogs());
  };

  // Tasks
  const addTask = (rawTaskData: Omit<TaskItem, 'id'>): TaskItem => {
    if (!checkGuestWriteAllowed()) {
      return tasks[0] || ({ ...rawTaskData, id: 'blocked' } as TaskItem);
    }

    // Auto-calculate statutory Due Rule / Day if not explicitly filled:
    // Monthly tasks: 5 days prior to statutory due date (e.g. 7th -> 2nd, 11th -> 6th, 20th -> 15th)
    // Daily tasks: 'Daily'
    const taskData = { ...rawTaskData };
    if (!taskData.dueDayOrDate || taskData.dueDayOrDate.trim() === '') {
      if (taskData.frequency === 'DAILY') {
        taskData.dueDayOrDate = 'Daily';
      } else if ((taskData.frequency === 'MONTHLY' || taskData.frequency === 'QUARTERLY') && taskData.dueDate) {
        const day = parseInt(taskData.dueDate.split('-')[2] || '0', 10);
        if (day > 0) {
          taskData.dueDayOrDate = Math.max(1, day - 5).toString();
        }
      }
    }

    const normClient = (taskData.clientName || '').trim().toLowerCase();
    const normTitle = (taskData.title || '').trim().toLowerCase();
    const normDate = (taskData.dueDate || taskData.dueDayOrDate || taskData.financialYear || '').trim().toLowerCase();
    const isForwardedOrCopy =
      (taskData.description || '').includes('Forwarded by') ||
      (taskData.title || '').includes('Forwarded') ||
      normTitle.includes('(copy)');

    // Check if an identical active task already exists for this client and period (skip for Forwarded or Copy tasks so they are ALWAYS added as a new task!)
    const existingIdx = isForwardedOrCopy
      ? -1
      : tasks.findIndex(t =>
          t.status === (taskData.status || 'PENDING') &&
          ((t.clientId && t.clientId === taskData.clientId) || (t.clientName || '').trim().toLowerCase() === normClient) &&
          (t.title || '').trim().toLowerCase() === normTitle &&
          (t.dueDate || t.dueDayOrDate || t.financialYear || '').trim().toLowerCase() === normDate
        );

    if (existingIdx !== -1) {
      const repeated = isTaskRepeated(taskData);
      const targetId = tasks[existingIdx].id;
      const updated: TaskItem = {
        ...tasks[existingIdx],
        ...taskData,
        recurrenceMode: repeated ? 'REPEATED' : 'ONE_TIME',
        isRecurring: repeated,
        nextAutoScheduledDate: repeated
          ? computeNextCycleDueDate(taskData.dueDate, taskData.frequency, taskData.dueDayOrDate)
          : undefined,
      };
      StorageService.saveRecurringTaskTemplate(updated);
      setTasks(prev => {
        const nextList = prev.map(t => (t.id === targetId ? updated : t));
        const cleanList = deduplicateTasks(nextList, clients);
        StorageService.saveTasks(cleanList);
        return cleanList;
      });
      if (!(currentUser?.role === 'GUEST' && !!currentUser?.phone) && FirebaseService.isConfigured()) {
        FirebaseService.upsertDoc('tasks', updated.id, updated);
      }
      return updated;
    }

    const repeated = isTaskRepeated(taskData);
    const newTask: TaskItem = {
      ...taskData,
      id: 'tsk-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      status: taskData.status || 'PENDING',
      recurrenceMode: repeated ? 'REPEATED' : 'ONE_TIME',
      isRecurring: repeated,
      nextAutoScheduledDate: repeated
        ? computeNextCycleDueDate(taskData.dueDate, taskData.frequency, taskData.dueDayOrDate)
        : undefined,
    };
    StorageService.saveRecurringTaskTemplate(newTask);
    setTasks(prev => {
      const cleanList = deduplicateTasks([newTask, ...prev], clients);
      StorageService.saveTasks(cleanList);
      return cleanList;
    });
    if (!(currentUser?.role === 'GUEST' && !!currentUser?.phone) && FirebaseService.isConfigured()) {
      FirebaseService.upsertDoc('tasks', newTask.id, newTask);
    }
    StorageService.addAuditLog({
      actorId: 'system',
      actorName: 'CA CompliBot AI',
      role: 'ADMIN',
      action: 'CREATE_TASK',
      category: 'TASK',
      details: `Added ${repeated ? 'REPEATED (' + newTask.frequency + ')' : 'ONE-TIME'} compliance task "${newTask.title}" for ${newTask.clientName}${repeated ? ' (AI Next Auto-Setup: ' + newTask.nextAutoScheduledDate + ')' : ''}`
    });
    setAuditLogs(StorageService.getAuditLogs());
    return newTask;
  };

  const duplicateTaskCount = useMemo(
    () => analyzeAndCleanDuplicateTasks(tasks, clients).removedCount,
    [tasks, clients]
  );

  const cleanDuplicateTasks = (): number => {
    const current = StorageService.getTasks();
    const currentClients = StorageService.getClients();
    const { cleanedTasks, removedTasks, removedCount } = analyzeAndCleanDuplicateTasks(current, currentClients);

    // Record deleted IDs & purge from Firebase so duplicates never resurrect on cross-device sync
    removedTasks.forEach((removed) => {
      if (removed?.id) {
        StorageService.recordDeletedTaskId(removed.id);
        if (!(currentUser?.role === 'GUEST' && !!currentUser?.phone) && FirebaseService.isConfigured()) {
          FirebaseService.deleteDoc('tasks', removed.id);
        }
      }
    });

    setTasks(cleanedTasks);
    StorageService.saveTasks(cleanedTasks);
    OnlineDataService.scheduleAutoOnlineSync({
      clients: currentClients,
      tasks: cleanedTasks,
      team: StorageService.getTeam(),
      extraWork: StorageService.getExtraWork(),
      documents: StorageService.getDocuments(),
      attendanceRecords: StorageService.getAttendance(),
      settings: StorageService.getSettings(),
      guestLeads: StorageService.getGuestLeads()
    });
    StorageService.addAuditLog({
      actorId: currentUser?.id || 'system',
      actorName: currentUser?.name || 'System',
      role: (currentUser?.role as any) || 'ADMIN',
      action: 'BULK_UPDATE_TASKS',
      category: 'TASK',
      details: `Cleaned duplicate compliance tasks: Removed ${removedCount} duplicates. Unique remaining: ${cleanedTasks.length}`
    });
    setAuditLogs(StorageService.getAuditLogs());
    return removedCount;
  };

  const updateTaskStatus = (taskId: string, status: TaskStatus, completedBy = 'User') => {
    if (!checkGuestWriteAllowed()) return;
    setTasks(prev => {
      const nextList = prev.map(t => {
        if (t.id === taskId) {
          const isDone = status === 'DONE';
          if (isDone) AudioService.playSuccessSound();
          const repeated = isTaskRepeated(t);
          const nextDue = repeated ? computeNextCycleDueDate(t.dueDate, t.frequency, t.dueDayOrDate) : undefined;
          const updatedTask: TaskItem = {
            ...t,
            status,
            recurrenceMode: repeated ? 'REPEATED' : 'ONE_TIME',
            isRecurring: repeated,
            nextAutoScheduledDate: nextDue,
            completedAt: isDone ? new Date().toISOString() : undefined,
            completedBy: isDone ? completedBy : undefined
          };
          if (repeated) {
            StorageService.saveRecurringTaskTemplate(updatedTask);
          }
          if (!(currentUser?.role === 'GUEST' && !!currentUser?.phone) && FirebaseService.isConfigured()) {
            FirebaseService.upsertDoc('tasks', taskId, updatedTask);
          }
          return updatedTask;
        }
        return t;
      });
      StorageService.saveTasks(nextList);
      return nextList;
    });
    StorageService.addAuditLog({
      actorId: completedBy,
      actorName: completedBy,
      role: 'TEAM',
      action: 'UPDATE_TASK_STATUS',
      category: 'TASK',
      details: `Updated task ${taskId} status to ${status}`
    });
    setAuditLogs(StorageService.getAuditLogs());
  };

  const rollTaskToNextDueDate = (taskId: string): TaskItem | null => {
    if (!checkGuestWriteAllowed()) return null;
    let rolledTask: TaskItem | null = null;
    const updatedList = tasks.map(t => {
      if (t.id === taskId && isTaskRepeated(t)) {
        const nextDue = computeNextCycleDueDate(t.dueDate, t.frequency, t.dueDayOrDate);
        const afterNextDue = computeNextCycleDueDate(nextDue, t.frequency, t.dueDayOrDate);
        const updated: TaskItem = {
          ...t,
          status: 'PENDING',
          lastCompletedDueDate: t.dueDate,
          dueDate: nextDue,
          nextAutoScheduledDate: afterNextDue,
          completionCycleCount: (t.completionCycleCount || 0) + 1,
          recurrenceMode: 'REPEATED',
          isRecurring: true,
          completedAt: undefined,
          completedBy: undefined,
        };
        rolledTask = updated;
        StorageService.saveRecurringTaskTemplate(updated);
        if (!(currentUser?.role === 'GUEST' && !!currentUser?.phone) && FirebaseService.isConfigured()) {
          FirebaseService.upsertDoc('tasks', taskId, updated);
        }
        return updated;
      }
      return t;
    });

    if (rolledTask) {
      setTasks(updatedList);
      StorageService.saveTasks(updatedList);
      StorageService.addAuditLog({
        actorId: 'ca-complibot-ai',
        actorName: 'CA CompliBot AI',
        role: 'ADMIN',
        action: 'AUTO_REPEAT_TASK',
        category: 'TASK',
        details: `🤖 CA CompliBot AI auto-setup repeated task "${(rolledTask as TaskItem).title}" for ${(rolledTask as TaskItem).clientName} on Next Due Date: ${(rolledTask as TaskItem).dueDate} (Previous Due: ${(rolledTask as TaskItem).lastCompletedDueDate})`
      });
      setAuditLogs(StorageService.getAuditLogs());
    }
    return rolledTask;
  };

  const autoSetupNextCycleRecurringTasks = (): number => {
    if (!checkGuestWriteAllowed()) return 0;
    const todayIso = new Date().toISOString().split('T')[0];
    let rolledCount = 0;

    const updatedList = tasks.map(t => {
      if (!isTaskRepeated(t)) return t;
      // Roll over any REPEATED task that is marked DONE to its Next Due Date
      if (t.status === 'DONE') {
        const nextDue = computeNextCycleDueDate(t.dueDate, t.frequency, t.dueDayOrDate);
        const afterNextDue = computeNextCycleDueDate(nextDue, t.frequency, t.dueDayOrDate);
        rolledCount++;
        const updated: TaskItem = {
          ...t,
          status: 'PENDING',
          lastCompletedDueDate: t.dueDate,
          dueDate: nextDue,
          nextAutoScheduledDate: afterNextDue,
          completionCycleCount: (t.completionCycleCount || 0) + 1,
          recurrenceMode: 'REPEATED',
          isRecurring: true,
          completedAt: undefined,
          completedBy: undefined,
        };
        StorageService.saveRecurringTaskTemplate(updated);
        if (!(currentUser?.role === 'GUEST' && !!currentUser?.phone) && FirebaseService.isConfigured()) {
          FirebaseService.upsertDoc('tasks', t.id, updated);
        }
        return updated;
      }
      return t;
    });

    if (rolledCount > 0) {
      setTasks(updatedList);
      StorageService.saveTasks(updatedList);
      StorageService.addAuditLog({
        actorId: 'ca-complibot-ai',
        actorName: 'CA CompliBot AI',
        role: 'ADMIN',
        action: 'BULK_AUTO_REPEAT_TASKS',
        category: 'TASK',
        details: `🤖 CA CompliBot AI automatically setup ${rolledCount} completed Repeated compliance task(s) for their Next Due Dates.`
      });
      setAuditLogs(StorageService.getAuditLogs());
    }
    return rolledCount;
  };

  const updateTask = (id: string, updates: Partial<TaskItem>) => {
    if (!checkGuestWriteAllowed()) return;
    setTasks(prev => {
      const nextList = prev.map(t => {
        if (t.id === id) {
          const merged = { ...t, ...updates };
          const repeated = isTaskRepeated(merged);
          const updated: TaskItem = {
            ...merged,
            recurrenceMode: repeated ? 'REPEATED' : 'ONE_TIME',
            isRecurring: repeated,
            nextAutoScheduledDate: repeated
              ? computeNextCycleDueDate(merged.dueDate, merged.frequency, merged.dueDayOrDate)
              : undefined,
          };
          StorageService.saveRecurringTaskTemplate(updated);
          if (!(currentUser?.role === 'GUEST' && !!currentUser?.phone) && FirebaseService.isConfigured()) {
            FirebaseService.upsertDoc('tasks', id, updated);
          }
          return updated;
        }
        return t;
      });
      StorageService.saveTasks(nextList);
      return nextList;
    });
  };

  const deleteTask = (id: string, reason?: string) => {
    if (!checkGuestWriteAllowed()) return;
    StorageService.recordDeletedTaskId(id);
    const taskToDelete = tasks.find(t => t.id === id);
    if (taskToDelete) {
      StorageService.removeRecurringTaskTemplate(id, taskToDelete.clientId, taskToDelete.title);
    }
    if (taskToDelete && taskToDelete.clientId && taskToDelete.title) {
      const sig = `sig:${taskToDelete.clientId}::${taskToDelete.title.trim().toLowerCase().replace(/[^a-z0-9]/g, '')}`;
      StorageService.recordDeletedTaskId(sig);
    }
    const updatedTasks = tasks.filter(t => t.id !== id);
    setTasks(updatedTasks);
    StorageService.saveTasks(updatedTasks);

    if (!(currentUser?.role === 'GUEST' && !!currentUser?.phone) && FirebaseService.isConfigured()) {
      FirebaseService.deleteDoc('tasks', id);
    }

    OnlineDataService.scheduleAutoOnlineSync({
      clients: StorageService.getClients(),
      tasks: updatedTasks,
      team: StorageService.getTeam(),
      extraWork: StorageService.getExtraWork(),
      documents: StorageService.getDocuments(),
      attendanceRecords: StorageService.getAttendance(),
      settings: StorageService.getSettings(),
      guestLeads: StorageService.getGuestLeads()
    });

    const remarkText = reason?.trim() || 'No remark provided';
    StorageService.addAuditLog({
      actorId: currentUser?.id || 'admin',
      actorName: currentUser?.name || 'Admin',
      role: (currentUser?.role as any) || 'ADMIN',
      action: 'DELETE_TASK',
      category: 'TASK',
      details: `Deleted task "${taskToDelete?.title || id}" for client "${taskToDelete?.clientName || 'N/A'}" (Due: ${taskToDelete?.dueDate || 'N/A'}). Remark: ${remarkText}`
    });
    setAuditLogs(StorageService.getAuditLogs());
  };

  const bulkUpdateTasks = (taskIds: string[], status: TaskStatus) => {
    if (!checkGuestWriteAllowed()) return;
    setTasks(prev => {
      const nextList = prev.map(t => {
        if (taskIds.includes(t.id)) {
          const updated = { ...t, status, completedAt: status === 'DONE' ? new Date().toISOString() : undefined };
          if (!(currentUser?.role === 'GUEST' && !!currentUser?.phone) && FirebaseService.isConfigured()) {
            FirebaseService.upsertDoc('tasks', t.id, updated);
          }
          return updated;
        }
        return t;
      });
      StorageService.saveTasks(nextList);
      return nextList;
    });
  };

  // Team
  const addTeamMember = (memberData: Omit<UserProfile, 'id' | 'role'> & { role?: 'ADMIN' | 'TEAM' }): UserProfile => {
    const normEmail = memberData.email?.trim().toLowerCase();
    const normPhone = memberData.phone?.trim();
    const normName = memberData.name?.trim().toLowerCase();

    const existingIndex = team.findIndex(m => {
      if (normEmail && m.email?.trim().toLowerCase() === normEmail) return true;
      if (normPhone && m.phone?.trim() === normPhone) return true;
      if (normName && m.name?.trim().toLowerCase() === normName) return true;
      return false;
    });

    if (existingIndex !== -1) {
      const existing = team[existingIndex];
      const merged: UserProfile = {
        ...existing,
        ...memberData,
        id: existing.id,
        role: memberData.role || existing.role || 'TEAM',
        designation: memberData.designation || existing.designation,
        phone: memberData.phone || existing.phone,
        email: memberData.email || existing.email,
        pin: memberData.pin || existing.pin || '1234'
      };
      const updated = [...team];
      updated[existingIndex] = merged;
      setTeam(updated);
      return merged;
    }

    const newMember: UserProfile = {
      ...memberData,
      id: 'team-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      role: memberData.role || 'TEAM',
      pin: memberData.pin || (memberData.phone ? memberData.phone.slice(-4) : '1234'),
      assignedClientIds: memberData.assignedClientIds || []
    };
    setTeam(prev => [...prev, newMember]);
    return newMember;
  };

  const updateTeamMember = (id: string, updates: Partial<UserProfile>) => {
    setTeam(prev => prev.map(m => m.id === id ? { ...m, ...updates } : m));
  };

  const deleteTeamMember = (id: string) => {
    StorageService.recordDeletedTeamId(id);
    const target = team.find(m => m.id === id);
    setTeam(prev => prev.filter(m => m.id !== id));
    if (!(currentUser?.role === 'GUEST' && !!currentUser?.phone) && FirebaseService.isConfigured()) {
      FirebaseService.deleteDoc('team', id);
    }
    StorageService.addAuditLog({
      actorId: currentUser?.id || 'admin',
      actorName: currentUser?.name || 'Admin',
      role: (currentUser?.role as any) || 'ADMIN',
      action: 'DELETE_TEAM_MEMBER',
      category: 'SYSTEM',
      details: `Removed team member "${target?.name || id}" (ID: ${id}) from directory`
    });
    setAuditLogs(StorageService.getAuditLogs());
  };

  // Extra Work
  const addExtraWork = (workData: Omit<ExtraWorkItem, 'id' | 'createdDate'>): ExtraWorkItem => {
    const newWork: ExtraWorkItem = {
      ...workData,
      id: 'ew-' + Date.now(),
      createdDate: new Date().toISOString().split('T')[0],
    };
    setExtraWork(prev => [newWork, ...prev]);
    return newWork;
  };

  const updateExtraWork = (id: string, updates: Partial<ExtraWorkItem>) => {
    setExtraWork(prev => prev.map(w => w.id === id ? { ...w, ...updates } : w));
  };

  const deleteExtraWork = (id: string) => {
    setExtraWork(prev => prev.filter(w => w.id !== id));
  };

  // Documents
  const addDocument = (docData: Omit<DocumentItem, 'id' | 'uploadedAt'>): DocumentItem => {
    const newDoc: DocumentItem = {
      ...docData,
      id: 'doc-' + Date.now(),
      uploadedAt: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
    };
    setDocuments(prev => [newDoc, ...prev]);
    return newDoc;
  };

  const deleteDocument = (id: string) => {
    setDocuments(prev => prev.filter(d => d.id !== id));
  };

  // Attendance
  const recordPunchIn = (teamId: string, teamName: string, selfieDataUrl?: string, locationStamp?: string, notes = '', minutesWorked = 0): AttendanceRecord => {
    const isCompletedImmediately = minutesWorked > 0 || (!!selfieDataUrl && !notes.startsWith('[Live Session]'));
    const finalMinutes = minutesWorked > 0 ? minutesWorked : (isCompletedImmediately ? 1 : 0);
    
    const newRecord: AttendanceRecord = {
      id: 'att-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      teamId: teamId || 'admin',
      teamName: teamName || 'Staff Associate',
      date: new Date().toISOString().split('T')[0],
      punchInTime: new Date().toISOString(),
      punchOutTime: isCompletedImmediately ? new Date().toISOString() : undefined,
      totalMinutesWorked: finalMinutes,
      selfieDataUrl: selfieDataUrl || undefined,
      locationStamp: locationStamp || 'Office Geotag',
      workSessionNotes: notes || (selfieDataUrl ? 'Biometric camera attendance recorded' : 'Work session started'),
      status: 'PRESENT'
    };

    setAttendanceRecords(prev => {
      const updated = [newRecord, ...prev];
      StorageService.saveAttendance(updated);
    FirebaseService.upsertDoc('attendance', newRecord.id, newRecord);
      return updated;
    });

    StorageService.addAuditLog({
      actorId: teamId || 'admin',
      actorName: teamName || 'Staff Associate',
      role: 'TEAM',
      action: 'WORK_TIME_ON',
      category: 'ATTENDANCE',
      details: `🟢 WORKING TIME ON: ${newRecord.workSessionNotes} | Start Time: ${new Date().toLocaleTimeString('en-IN')}`
    });
    const allLogs = StorageService.getAuditLogs();
    setAuditLogs(allLogs);

    // Auto push audit record to Google Sheets in Google Drive
    GoogleDriveService.syncAuditLogsToGoogleSheets(
      allLogs,
      settings.cloudStorageEmail || 'arya.taskmanagement@gmail.com',
      settings.googleWebhookUrl
    );

    return newRecord;
  };

  const recordPunchOut = (recordId: string, minutesWorked: number, notes = '') => {
    let actorId = 'admin';
    let actorName = 'Staff Associate';
    let sessionTitle = '';

    setAttendanceRecords(prev => {
      const updated = prev.map(r => {
        if (r.id === recordId) {
          actorId = r.teamId;
          actorName = r.teamName;
          sessionTitle = r.workSessionNotes || 'Work session';
          return {
            ...r,
            punchOutTime: new Date().toISOString(),
            totalMinutesWorked: minutesWorked,
            workSessionNotes: notes || r.workSessionNotes
          };
        }
        return r;
      });
      StorageService.saveAttendance(updated);
      return updated;
    });

    StorageService.addAuditLog({
      actorId,
      actorName,
      role: 'TEAM',
      action: 'WORK_TIME_OFF',
      category: 'ATTENDANCE',
      details: `🔴 WORKING TIME OFF: ${notes || sessionTitle} | Duration: ${minutesWorked} mins | End Time: ${new Date().toLocaleTimeString('en-IN')}`
    });
    const allLogs = StorageService.getAuditLogs();
    setAuditLogs(allLogs);

    // Auto push audit record to Google Sheets in Google Drive
    GoogleDriveService.syncAuditLogsToGoogleSheets(
      allLogs,
      settings.cloudStorageEmail || 'arya.taskmanagement@gmail.com',
      settings.googleWebhookUrl
    );
  };


  const loginOffice = (teamId = 'admin', teamName = 'Staff Associate') => {
    const nowIso = new Date().toISOString();
    const today = nowIso.split('T')[0];
    const timeStr = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });

    const newState = {
      status: 'LOGGED_IN' as const,
      loginTime: nowIso,
      lunchStartTime: null,
      totalLunchMinutes: officeShiftState.lastDate === today ? officeShiftState.totalLunchMinutes : 0,
      lastDate: today
    };
    saveShiftState(newState);

    // Record in Attendance System
    const newAttRecord: AttendanceRecord = {
      id: 'att-shift-' + Date.now(),
      teamId,
      teamName,
      date: today,
      punchInTime: nowIso,
      totalMinutesWorked: 0,
      locationStamp: 'Office Geotag',
      workSessionNotes: `Office Shift In at ${timeStr}`,
      status: 'PRESENT'
    };

    setAttendanceRecords(prev => {
      const updated = [newAttRecord, ...prev];
      StorageService.saveAttendance(updated);
      return updated;
    });

    // Add Audit Log
    StorageService.addAuditLog({
      actorId: teamId,
      actorName: teamName,
      role: 'TEAM',
      action: 'OFFICE_LOGIN',
      category: 'ATTENDANCE',
      details: `🟢 OFFICE LOGIN (PUNCH-IN): Official office shift started at ${timeStr}`
    });
    const allLogs = StorageService.getAuditLogs();
    setAuditLogs(allLogs);

    GoogleDriveService.syncAuditLogsToGoogleSheets(
      allLogs,
      settings.cloudStorageEmail || 'arya.taskmanagement@gmail.com',
      settings.googleWebhookUrl
    );
  };

  const startLunchBreak = (teamId = 'admin', teamName = 'Staff Associate') => {
    const nowIso = new Date().toISOString();
    const timeStr = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });

    const newState = {
      ...officeShiftState,
      status: 'ON_LUNCH_BREAK' as const,
      lunchStartTime: nowIso
    };
    saveShiftState(newState);

    StorageService.addAuditLog({
      actorId: teamId,
      actorName: teamName,
      role: 'TEAM',
      action: 'LUNCH_BREAK_ON',
      category: 'ATTENDANCE',
      details: `🍽️ LUNCH BREAK ON (STARTED): Employee went on lunch break at ${timeStr}`
    });
    const allLogs = StorageService.getAuditLogs();
    setAuditLogs(allLogs);

    GoogleDriveService.syncAuditLogsToGoogleSheets(
      allLogs,
      settings.cloudStorageEmail || 'arya.taskmanagement@gmail.com',
      settings.googleWebhookUrl
    );
  };

  const endLunchBreak = (teamId = 'admin', teamName = 'Staff Associate') => {
    const now = Date.now();
    const start = officeShiftState.lunchStartTime ? new Date(officeShiftState.lunchStartTime).getTime() : now;
    const durationMinutes = Math.max(1, Math.round((now - start) / 60000));
    const timeStr = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });

    const newTotalLunch = officeShiftState.totalLunchMinutes + durationMinutes;

    const newState = {
      ...officeShiftState,
      status: 'LOGGED_IN' as const,
      lunchStartTime: null,
      totalLunchMinutes: newTotalLunch
    };
    saveShiftState(newState);

    StorageService.addAuditLog({
      actorId: teamId,
      actorName: teamName,
      role: 'TEAM',
      action: 'LUNCH_BREAK_OFF',
      category: 'ATTENDANCE',
      details: `🍽️ LUNCH BREAK OFF (ENDED): Employee resumed work at ${timeStr} | Break Duration: ${durationMinutes} mins (Total Lunch Today: ${newTotalLunch} mins)`
    });
    const allLogs = StorageService.getAuditLogs();
    setAuditLogs(allLogs);

    GoogleDriveService.syncAuditLogsToGoogleSheets(
      allLogs,
      settings.cloudStorageEmail || 'arya.taskmanagement@gmail.com',
      settings.googleWebhookUrl
    );
  };

  const logoffOffice = (teamId = 'admin', teamName = 'Staff Associate') => {
    const now = Date.now();
    const login = officeShiftState.loginTime ? new Date(officeShiftState.loginTime).getTime() : now;
    const totalShiftMinutes = Math.max(1, Math.round((now - login) / 60000));
    const netWorkMinutes = Math.max(0, totalShiftMinutes - officeShiftState.totalLunchMinutes);
    const timeStr = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });

    const shiftHrs = Math.floor(totalShiftMinutes / 60);
    const shiftMins = totalShiftMinutes % 60;
    const netHrs = Math.floor(netWorkMinutes / 60);
    const netMins = netWorkMinutes % 60;

    const newState = {
      status: 'LOGGED_OFF' as const,
      loginTime: null,
      lunchStartTime: null,
      totalLunchMinutes: 0,
      lastDate: new Date().toISOString().split('T')[0]
    };
    saveShiftState(newState);

    // Update Attendance Record
    const today = new Date().toISOString().split('T')[0];
    setAttendanceRecords(prev => {
      let found = false;
      const updated = prev.map(r => {
        if (r.date === today && (r.teamId === teamId || r.teamName === teamName) && !r.punchOutTime) {
          found = true;
          return {
            ...r,
            punchOutTime: new Date().toISOString(),
            totalMinutesWorked: netWorkMinutes,
            workSessionNotes: `${r.workSessionNotes || 'Office Shift'} | Out at ${timeStr} (Shift: ${shiftHrs}h ${shiftMins}m, Lunch: ${officeShiftState.totalLunchMinutes}m, Net Work: ${netHrs}h ${netMins}m)`
          };
        }
        return r;
      });

      if (!found) {
        updated.unshift({
          id: 'att-shift-out-' + Date.now(),
          teamId,
          teamName,
          date: today,
          punchInTime: officeShiftState.loginTime || new Date().toISOString(),
          punchOutTime: new Date().toISOString(),
          totalMinutesWorked: netWorkMinutes,
          locationStamp: 'Office Geotag',
          workSessionNotes: `Office Shift Out at ${timeStr} (Shift: ${shiftHrs}h ${shiftMins}m, Lunch: ${officeShiftState.totalLunchMinutes}m, Net: ${netHrs}h ${netMins}m)`,
          status: 'PRESENT'
        });
      }

      StorageService.saveAttendance(updated);
      return updated;
    });

    StorageService.addAuditLog({
      actorId: teamId,
      actorName: teamName,
      role: 'TEAM',
      action: 'OFFICE_LOGOFF',
      category: 'ATTENDANCE',
      details: `🔴 OFFICE LOG-OFF (PUNCH-OUT): Shift ended at ${timeStr} | Total Shift: ${shiftHrs}h ${shiftMins}m | Lunch Break: ${officeShiftState.totalLunchMinutes}m | Net Working Time: ${netHrs}h ${netMins}m`
    });
    const allLogs = StorageService.getAuditLogs();
    setAuditLogs(allLogs);

    GoogleDriveService.syncAuditLogsToGoogleSheets(
      allLogs,
      settings.cloudStorageEmail || 'arya.taskmanagement@gmail.com',
      settings.googleWebhookUrl
    );
  };

  const sendClientReminder = (reminderData: Omit<ClientReminder, 'id' | 'sentDate' | 'status'>): ClientReminder => {
    const newReminder: ClientReminder = {
      ...reminderData,
      id: 'rem-' + Date.now(),
      sentDate: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      status: 'PENDING_DOCS'
    };
    setClientReminders(prev => [newReminder, ...prev]);

    StorageService.addAuditLog({
      actorId: reminderData.senderId,
      actorName: reminderData.senderName,
      role: 'TEAM',
      action: 'CLIENT_REMINDER_SENT',
      category: 'CLIENT',
      details: `Sent document request to ${reminderData.clientName} & Employee ${reminderData.employeeName || 'Accountant'} for ${reminderData.complianceTitle}`
    });
    setAuditLogs(StorageService.getAuditLogs());
    return newReminder;
  };

  const resolveClientReminder = (id: string) => {
    setClientReminders(prev => prev.map(r => r.id === id ? { ...r, status: 'RECEIVED' } : r));
  };

  const updateSettings = (updates: Partial<SystemSettings>) => {
    setSettings((prev: SystemSettings) => {
      const updated = { ...prev, ...updates };
      StorageService.saveSettings(updated);
      if (FirebaseService.isConfigured()) {
        FirebaseService.upsertDoc('system', 'settings', updated);
      }
      return updated;
    });
  };

  const purgeAuditLogs = () => {
    StorageService.saveAuditLogs([]);
    setAuditLogs([]);
  };

  const resetAllData = () => {
    StorageService.resetToDefaults();
    setClients(StorageService.getClients());
    setTasks(StorageService.getTasks());
    setTeam(StorageService.getTeam());
    setExtraWork(StorageService.getExtraWork());
    setDocuments(StorageService.getDocuments());
    setAuditLogs(StorageService.getAuditLogs());
    setAttendanceRecords([]);
    setSettings(StorageService.getSettings());
  };

  const fullAppReset = () => {
    StorageService.fullCleanWipe();
    setClients([]);
    setTasks([]);
    const cleanTeam = StorageService.getTeam();
    setTeam(cleanTeam);
    setExtraWork([]);
    setDocuments([]);
    setAuditLogs([]);
    setAttendanceRecords([]);
    const preservedSettings = StorageService.getSettings();
    setSettings(preservedSettings);

    // Immediately trigger auto-sync of this 0-data state to server / Firebase
    OnlineDataService.scheduleAutoOnlineSync({
      clients: [],
      tasks: [],
      team: cleanTeam,
      extraWork: [],
      documents: [],
      attendanceRecords: [],
      settings: preservedSettings,
      guestLeads: StorageService.getGuestLeads()
    });
  };

  const resetToBlankForGuestDemo = () => {
    setClients([]);
    setTasks([]);
    setExtraWork([]);
    setDocuments([]);
    StorageService.saveClients([]);
    StorageService.saveTasks([]);
    StorageService.saveExtraWork([]);
    StorageService.saveDocuments([]);
  };

  const loadSampleForGuestDemo = () => {
    setClients(SEED_CLIENTS);
    setTasks(SEED_TASKS);
    setExtraWork(SEED_EXTRA_WORK);
    setDocuments(SEED_DOCUMENTS);
    StorageService.saveClients(SEED_CLIENTS);
    StorageService.saveTasks(SEED_TASKS);
    StorageService.saveExtraWork(SEED_EXTRA_WORK);
    StorageService.saveDocuments(SEED_DOCUMENTS);
  };

  return (
    <TaskContext.Provider value={{
      clients,
      tasks,
      team,
      extraWork,
      documents,
      auditLogs,
      attendanceRecords,
      settings,
      addClient,
      bulkImportClients,
      updateClient,
      deleteClient,
      addTask,
      updateTaskStatus,
      updateTask,
      deleteTask,
      bulkUpdateTasks,
      duplicateTaskCount,
      cleanDuplicateTasks,
      rollTaskToNextDueDate,
      autoSetupNextCycleRecurringTasks,
      addTeamMember,
      updateTeamMember,
      deleteTeamMember,
      addExtraWork,
      updateExtraWork,
      deleteExtraWork,
      addDocument,
      deleteDocument,
      recordPunchIn,
      recordPunchOut,
      updateSettings,
      purgeAuditLogs,
      clientReminders,
      sendClientReminder,
      resolveClientReminder,
      officeStatus: officeShiftState.status,
      officeLoginTime: officeShiftState.loginTime,
      lunchStartTime: officeShiftState.lunchStartTime,
      totalLunchMinutesToday: officeShiftState.totalLunchMinutes,
      loginOffice,
      logoffOffice,
      startLunchBreak,
      endLunchBreak,
      resetAllData,
      fullAppReset,
      resetToBlankForGuestDemo,
      loadSampleForGuestDemo
    }}>
      {children}
    </TaskContext.Provider>
  );
};

export const useTasks = () => {
  const context = useContext(TaskContext);
  if (!context) throw new Error('useTasks must be used within a TaskProvider');
  return context;
};
