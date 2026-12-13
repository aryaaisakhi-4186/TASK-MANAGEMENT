import { Client, TaskItem, UserProfile, ExtraWorkItem, DocumentItem, AuditLog, SystemSettings, AttendanceRecord, AIMemoryItem, GuestLead } from '../types';
import { SEED_CLIENTS, SEED_TASKS, SEED_TEAM_MEMBERS, SEED_EXTRA_WORK, SEED_DOCUMENTS, SEED_AUDIT_LOGS, INITIAL_SYSTEM_SETTINGS } from '../data/seedData';
import { resolveClientApplicability, isTaskAllowedForClientTaxIds, generateMissingTasksForClientTaxIds, computeNextCycleDueDate, isTaskRepeated, computeAutoCreateTriggerInfo } from '../utils/complianceApplicability';

const KEYS = {
  CLIENTS: 'taskvaani_clients_v1',
  TASKS: 'taskvaani_tasks_v1',
  TEAM: 'taskvaani_team_v1',
  EXTRA_WORK: 'taskvaani_extra_work_v1',
  DOCUMENTS: 'taskvaani_documents_v1',
  AUDIT_LOGS: 'taskvaani_audit_logs_v1',
  ATTENDANCE: 'taskvaani_attendance_v1',
  SETTINGS: 'taskvaani_settings_v1',
  AUTH_SESSION: 'taskvaani_auth_session_v1',
  THEME: 'taskvaani_theme_v1',
  CLIENT_REMINDERS: 'taskvaani_client_reminders_v1',
  AI_LEARNED_MEMORY: 'taskvaani_ai_learned_memory_v1',
  AI_RECURRING_TEMPLATES: 'taskvaani_ai_recurring_task_templates_v1',
  GUEST_LEADS: 'taskvaani_guest_leads_v1',
  ADMIN_PASSWORD: 'taskvaani_admin_master_password_v1',
  DELETED_TEAM_IDS: 'taskvaani_deleted_team_ids_v1',
  DELETED_CLIENT_IDS: 'taskvaani_deleted_client_ids_v1',
  DELETED_TASK_IDS: 'taskvaani_deleted_task_ids_v1',
  LAST_LOCAL_MODIFIED: 'taskvaani_last_local_modified_v1',
};

// Safe JSON parser
function safeGet<T>(key: string, fallback: T): T {
  try {
    const item = localStorage.getItem(key);
    if (!item) return fallback;
    return JSON.parse(item) as T;
  } catch (err) {
    console.warn(`Error reading ${key} from localStorage, using fallback:`, err);
    return fallback;
  }
}

function safeSet<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error(`Error saving ${key} to localStorage:`, err);
  }
}

function getActiveGuestPhone(): string | null {
  try {
    const raw = localStorage.getItem(KEYS.AUTH_SESSION);
    if (!raw) return null;
    const session = JSON.parse(raw) as UserProfile | null;
    if (session && session.role === 'GUEST' && session.phone) {
      return session.phone.replace(/[^0-9]/g, '');
    }
  } catch {}
  return null;
}

function getScopedKey(baseKey: string): { key: string; isGuestWorkspace: boolean } {
  const guestPhone = getActiveGuestPhone();
  if (guestPhone) {
    return { key: `${baseKey}_guest_${guestPhone}`, isGuestWorkspace: true };
  }
  return { key: baseKey, isGuestWorkspace: false };
}

const normalizeTaskKey = (s?: string) => (s || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
const normalizeCleanTitle = (s?: string) =>
  (s || '')
    .replace(/\(copy\)/gi, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const statusRank = (st?: string): number => {
  if (st === 'DONE') return 3;
  if (st === 'IN_PROGRESS') return 2;
  if (st === 'PENDING') return 1;
  return 0;
};

/**
 * Thoroughly detect and remove duplicate compliance tasks:
 * - Level 1: Standard Tax-ID / recurring / period deduplication (`deduplicateTasks`)
 * - Level 2: Same Client + Normalized Task Title (ignoring "(Copy)" and minor spacing/date drift for non-forwarded tasks)
 * Keeps the highest-progress task (DONE > IN_PROGRESS > PENDING) and returns exact removed task objects.
 */
export const analyzeAndCleanDuplicateTasks = (
  taskList: TaskItem[],
  currentClients?: Client[]
): { cleanedTasks: TaskItem[]; removedTasks: TaskItem[]; removedCount: number } => {
  const safeList = Array.isArray(taskList) ? taskList : [];
  const step1 = deduplicateTasks(safeList, currentClients);
  const step1Ids = new Set(step1.map(t => t.id));
  const removedTasks: TaskItem[] = safeList.filter(t => t && t.id && !step1Ids.has(t.id));

  const grouped = new Map<string, TaskItem>();
  for (const t of step1) {
    const clientKey = normalizeTaskKey(t.clientId || t.clientName);
    const titleKey = normalizeCleanTitle(t.title);
    const catKey = normalizeTaskKey(t.category);
    const fyKey = normalizeTaskKey(t.financialYear || '2026-27');
    const isForwardedTask =
      (t.description || '').includes('Forwarded by') ||
      (t.title || '').includes('Forwarded');

    const groupKey = isForwardedTask
      ? `${clientKey}::fwd::${titleKey}::${normalizeTaskKey(t.assignedTeamName)}::${normalizeTaskKey(t.dueDate)}`
      : `${clientKey}::${catKey}::${titleKey}::${fyKey}`;

    if (!grouped.has(groupKey)) {
      grouped.set(groupKey, t);
    } else {
      const existing = grouped.get(groupKey)!;
      const rankNew = statusRank(t.status);
      const rankExisting = statusRank(existing.status);
      // Prefer DONE > IN_PROGRESS > PENDING; if tied, prefer one without "(Copy)" or with newer/populated dueDate
      const newIsCopy = /\(copy\)/i.test(t.title || '');
      const existingIsCopy = /\(copy\)/i.test(existing.title || '');
      const preferNew =
        rankNew > rankExisting ||
        (rankNew === rankExisting && existingIsCopy && !newIsCopy);

      if (preferNew) {
        removedTasks.push(existing);
        grouped.set(groupKey, t);
      } else {
        removedTasks.push(t);
      }
    }
  }

  const cleanedTasks = Array.from(grouped.values());
  return {
    cleanedTasks,
    removedTasks,
    removedCount: Math.max(0, safeList.length - cleanedTasks.length),
  };
};

/**
 * Deduplicate compliance tasks across clients and periods.
 * Preserves completed ('DONE') or 'IN_PROGRESS' tasks over 'PENDING' duplicates.
 * Links tasks to actual client.id if matching by client name.
 * Strictly enforces that compliance tasks only exist for the Tax ID columns populated in Client Master
 * (PAN -> ITR, GSTIN -> GSTR-1/3B, TAN -> TDS Challan 281, VAT -> VAT Returns).
 */
export const deduplicateTasks = (taskList: TaskItem[], currentClients?: Client[]): TaskItem[] => {
  if (!Array.isArray(taskList)) return [];

  const deletedClientSet = new Set(safeGet<string[]>(KEYS.DELETED_CLIENT_IDS, []));
  const rawClients = Array.isArray(currentClients)
    ? currentClients
    : safeGet<Client[]>(getScopedKey(KEYS.CLIENTS).key, []);
  const activeClients = rawClients.filter(c => c && !deletedClientSet.has(c.id));

  const nameToIdMap = new Map<string, string>();
  const clientByIdMap = new Map<string, Client>();
  const clientByNameMap = new Map<string, Client>();

  for (const c of activeClients) {
    if (c.id) clientByIdMap.set(c.id, c);
    if (c.tradeName) {
      const k = normalizeTaskKey(c.tradeName);
      nameToIdMap.set(k, c.id);
      clientByNameMap.set(k, c);
    }
    if (c.legalName) {
      const k = normalizeTaskKey(c.legalName);
      nameToIdMap.set(k, c.id);
      if (!clientByNameMap.has(k)) clientByNameMap.set(k, c);
    }
  }

  const uniqueMap = new Map<string, TaskItem>();

  for (const t of taskList) {
    if (!t || !t.title) continue;

    const normClientName = normalizeTaskKey(t.clientName);
    const normTitle = normalizeTaskKey(t.title);
    const normCategory = normalizeTaskKey(t.category);
    const normDate = normalizeTaskKey(t.dueDate || t.dueDayOrDate || t.financialYear);

    // Harmonize client ID if client name matches a registered client
    let targetClientId = t.clientId;
    if (normClientName && nameToIdMap.has(normClientName)) {
      targetClientId = nameToIdMap.get(normClientName)!;
    }

    const matchedClient =
      (targetClientId ? clientByIdMap.get(targetClientId) : undefined) ||
      (normClientName ? clientByNameMap.get(normClientName) : undefined);

    // STRICT CHECK: Only allow compliance tasks if the client has the corresponding Tax ID in Client Master
    if (matchedClient && !isTaskAllowedForClientTaxIds(t, matchedClient)) {
      continue;
    }

    const resolvedClientId = matchedClient?.id || targetClientId || t.clientId;
    const resolvedClientName = t.clientName || matchedClient?.tradeName || matchedClient?.legalName || 'Unknown Client';
    const resolvedTeamId = t.assignedTeamId || matchedClient?.assignedTeamId || '';
    const resolvedTeamName = t.assignedTeamName || matchedClient?.assignedTeamName || 'Assigned Staff';

    const clientKey = normalizeTaskKey(matchedClient?.tradeName || resolvedClientName) || normalizeTaskKey(resolvedClientId);
    
    // For standard recurring monthly tasks, ensure strictly one active task per client
    // Forwarded tasks are always kept as distinct pending tasks and never merged/dropped
    const isForwardedTask =
      (t.description || '').includes('Forwarded by') ||
      (t.title || '').includes('Forwarded');
    const isMonthly = t.frequency === 'MONTHLY' || normTitle.includes('monthly') || normTitle.includes('gstr') || normTitle.includes('challan 281');
    const dateKey = isMonthly ? '' : `::${normDate}`;
    const compositeKey = isForwardedTask
      ? `${clientKey}::forwarded::${t.id || normTitle + '::' + normDate}`
      : `${clientKey}::${normCategory}::${normTitle}${dateKey}`;

    const taskWithHarmonizedId: TaskItem = {
      ...t,
      clientId: resolvedClientId,
      clientName: resolvedClientName,
      assignedTeamId: resolvedTeamId,
      assignedTeamName: resolvedTeamName,
    };

    if (!uniqueMap.has(compositeKey)) {
      uniqueMap.set(compositeKey, taskWithHarmonizedId);
    } else {
      const existing = uniqueMap.get(compositeKey)!;
      // Prefer task with progress (DONE > IN_PROGRESS > PENDING)
      if (taskWithHarmonizedId.status === 'DONE' && existing.status !== 'DONE') {
        uniqueMap.set(compositeKey, taskWithHarmonizedId);
      } else if (taskWithHarmonizedId.status === 'IN_PROGRESS' && existing.status === 'PENDING') {
        uniqueMap.set(compositeKey, taskWithHarmonizedId);
      }
    }
  }

  // Ensure every active client has compliance tasks for the Tax ID columns that have data in Client Master
  if (activeClients.length > 0 && (taskList.length > 0 || activeClients.length > 0)) {
    const deletedTaskSet = new Set(safeGet<string[]>(KEYS.DELETED_TASK_IDS, []));
    const savedSettings = safeGet<SystemSettings>(KEYS.SETTINGS, INITIAL_SYSTEM_SETTINGS);
    const defaultTaxYear = savedSettings?.selectedTaxYear || 'Tax Year 2026-27';
    const currentValidTasks = Array.from(uniqueMap.values());

    for (const c of activeClients) {
      const normTrade = normalizeTaskKey(c.tradeName);
      const clientTasks = currentValidTasks.filter(
        t => (t.clientId && t.clientId === c.id) || normalizeTaskKey(t.clientName) === normTrade
      );
      const missingTasks = generateMissingTasksForClientTaxIds(c, clientTasks, deletedTaskSet, defaultTaxYear);
      for (const mt of missingTasks) {
        const normTitle = normalizeTaskKey(mt.title);
        const normCategory = normalizeTaskKey(mt.category);
        const normDate = normalizeTaskKey(mt.dueDate || mt.dueDayOrDate || mt.financialYear);
        const isMonthly = mt.frequency === 'MONTHLY' || normTitle.includes('monthly') || normTitle.includes('gstr') || normTitle.includes('challan 281');
        const dateKey = isMonthly ? '' : `::${normDate}`;
        const compositeKey = `${normTrade || normalizeTaskKey(c.id)}::${normCategory}::${normTitle}${dateKey}`;
        if (!uniqueMap.has(compositeKey)) {
          uniqueMap.set(compositeKey, mt);
        }
      }
    }

    // Restore any CA CompliBot AI remembered Repeated compliance tasks if missing
    const savedRecurringTemplates = safeGet<TaskItem[]>(KEYS.AI_RECURRING_TEMPLATES, []);
    for (const tpl of savedRecurringTemplates) {
      if (!tpl || !tpl.title || !isTaskRepeated(tpl)) continue;
      if (deletedTaskSet.has(tpl.id)) continue;
      const matchedClient =
        (tpl.clientId ? clientByIdMap.get(tpl.clientId) : undefined) ||
        (tpl.clientName ? clientByNameMap.get(normalizeTaskKey(tpl.clientName)) : undefined);
      if (!matchedClient) continue;
      const sig = `sig:${matchedClient.id}::${normalizeTaskKey(tpl.title)}`;
      if (deletedTaskSet.has(sig)) continue;
      if (!isTaskAllowedForClientTaxIds(tpl, matchedClient)) continue;

      const normTitle = normalizeTaskKey(tpl.title);
      const normCategory = normalizeTaskKey(tpl.category);
      const normDate = normalizeTaskKey(tpl.dueDate || tpl.dueDayOrDate || tpl.financialYear);
      const isMonthly = tpl.frequency === 'MONTHLY' || normTitle.includes('monthly') || normTitle.includes('gstr') || normTitle.includes('challan 281');
      const dateKey = isMonthly ? '' : `::${normDate}`;
      const compositeKey = `${normalizeTaskKey(matchedClient.tradeName) || normalizeTaskKey(matchedClient.id)}::${normCategory}::${normTitle}${dateKey}`;

      if (!uniqueMap.has(compositeKey)) {
        const nextDue = tpl.status === 'DONE'
          ? computeNextCycleDueDate(tpl.dueDate, tpl.frequency, tpl.dueDayOrDate)
          : tpl.dueDate;
        uniqueMap.set(compositeKey, {
          ...tpl,
          clientId: matchedClient.id,
          clientName: matchedClient.tradeName,
          status: 'PENDING',
          dueDate: nextDue,
          recurrenceMode: 'REPEATED',
          isRecurring: true,
          nextAutoScheduledDate: computeNextCycleDueDate(nextDue, tpl.frequency, tpl.dueDayOrDate),
        });
      }
    }
  }

  // CA CompliBot AI Frequency-Based Automatic Task Creation / Rollover for Repeated Tasks:
  // - DAILY     -> Automatically re-created at Midnight (00:00 AM of next day)
  // - WEEKLY    -> Automatically re-created on Week-End Last Date (Sunday)
  // - MONTHLY   -> Automatically re-created on Month-End Last Date (28th/29th/30th/31st)
  // - QUARTERLY -> Automatically re-created on Quarter-End Last Date (30 Jun / 30 Sep / 31 Dec / 31 Mar)
  // - YEARLY    -> Automatically re-created on Financial Year-End Last Date (31 Mar)
  const finalTasks = Array.from(uniqueMap.values()).map(t => {
    const repeated = isTaskRepeated(t);
    const nextSched = repeated ? computeNextCycleDueDate(t.dueDate, t.frequency, t.dueDayOrDate) : undefined;
    if (repeated && t.status === 'DONE') {
      const triggerInfo = computeAutoCreateTriggerInfo(t.dueDate, t.frequency, t.completedAt);
      if (triggerInfo.shouldAutoCreateNow) {
        const rolledDue = computeNextCycleDueDate(t.dueDate, t.frequency, t.dueDayOrDate);
        return {
          ...t,
          status: 'PENDING' as const,
          lastCompletedDueDate: t.dueDate,
          dueDate: rolledDue,
          nextAutoScheduledDate: computeNextCycleDueDate(rolledDue, t.frequency, t.dueDayOrDate),
          completionCycleCount: (t.completionCycleCount || 0) + 1,
          completedAt: undefined,
          completedBy: undefined,
        };
      }
    }
    return {
      ...t,
      recurrenceMode: repeated ? ('REPEATED' as const) : ('ONE_TIME' as const),
      isRecurring: repeated,
      nextAutoScheduledDate: nextSched,
    };
  });

  return finalTasks;
};

/**
 * Deduplicate clients list strictly by ID, PAN, GSTIN, and Trade/Legal Name.
 * If duplicates exist, merges them together and ensures zero duplicate entries.
 */
export const deduplicateClients = (clients: Client[]): Client[] => {
  if (!Array.isArray(clients) || clients.length <= 1) return clients || [];

  const uniqueClients: Client[] = [];

  for (const c of clients) {
    if (!c) continue;
    const normId = (c.id || '').trim();
    const normPan = (c.pan || '').trim().toUpperCase();
    const normGst = (c.gstin || '').trim().toUpperCase();
    const normName = (c.tradeName || '').trim().toLowerCase();
    const normLegalName = (c.legalName || '').trim().toLowerCase();

    // Check if client already exists in uniqueClients (Prioritizing GSTIN first, then PAN if no GSTIN)
    const existingIdx = uniqueClients.findIndex(u => {
      // 1. Exact ID match
      if (normId && u.id && u.id === normId) return true;
      // 2. FIRST PREFERENCE: GSTIN match
      if (normGst && (u.gstin || '').trim().toUpperCase() === normGst) return true;
      // 3. SECOND PREFERENCE: PAN match (only when target has no GSTIN or existing has no GSTIN, or GSTIN matches)
      if (normPan && normPan !== 'PAN-PENDING' && (u.pan || '').trim().toUpperCase() === normPan) {
        const uGst = (u.gstin || '').trim().toUpperCase();
        if (!normGst || !uGst || normGst === uGst) return true;
      }
      // 4. Fallback to Name match (only if GSTIN and PAN do not conflict)
      const uGst = (u.gstin || '').trim().toUpperCase();
      const uPan = (u.pan || '').trim().toUpperCase();
      if (normGst && uGst && normGst !== uGst) return false;
      if (normPan && normPan !== 'PAN-PENDING' && uPan && uPan !== 'PAN-PENDING' && normPan !== uPan) return false;

      if (normName && (u.tradeName || '').trim().toLowerCase() === normName) return true;
      if (normLegalName && (u.legalName || '').trim().toLowerCase() === normLegalName) return true;
      if (normName && (u.legalName || '').trim().toLowerCase() === normName) return true;
      if (normLegalName && (u.tradeName || '').trim().toLowerCase() === normLegalName) return true;
      return false;
    });

    if (existingIdx === -1) {
      uniqueClients.push({
        ...c,
        complianceApplicability: resolveClientApplicability(c)
      });
    } else {
      const u = uniqueClients[existingIdx];
      const resolvedPan = (c.pan && c.pan !== 'PAN-PENDING')
        ? c.pan
        : (u.pan && u.pan !== 'PAN-PENDING' ? u.pan : (c.pan || u.pan || 'PAN-PENDING'));
      const resolvedGst = c.gstin || u.gstin || undefined;
      const resolvedTan = c.tan || u.tan || undefined;
      const resolvedVat = (c.vatNumber && c.vatNumber.trim().length >= 3)
        ? c.vatNumber.trim()
        : (u.vatNumber && u.vatNumber.trim().length >= 3 ? u.vatNumber.trim() : undefined);

      const resolvedStatus = c.status || u.status || 'ACTIVE';

      const mergedClient: Client = {
        ...u,
        ...c,
        id: u.id || c.id,
        serialNumber: u.serialNumber || c.serialNumber,
        createdAt: u.createdAt || c.createdAt,
        tradeName: c.tradeName || u.tradeName,
        legalName: c.legalName || u.legalName || c.tradeName || u.tradeName,
        pan: resolvedPan,
        gstin: resolvedGst,
        tan: resolvedTan,
        vatNumber: resolvedVat,
        category: (c.category && c.category !== 'PVT_LTD') ? c.category : (u.category || c.category),
        status: resolvedStatus,
        inactiveDate: resolvedStatus === 'INACTIVE' ? (c.inactiveDate || u.inactiveDate) : undefined,
        inactiveReason: resolvedStatus === 'INACTIVE' ? (c.inactiveReason || u.inactiveReason) : undefined,
        phone: c.phone || u.phone,
        email: c.email || u.email,
        contactPerson: c.contactPerson || u.contactPerson,
        employeeName: c.employeeName || u.employeeName,
        employeePhone: c.employeePhone || u.employeePhone,
        dob: c.dob || u.dob,
        formationDate: c.formationDate || u.formationDate,
        aadharNumber: c.aadharNumber || u.aadharNumber,
        assignedTeamId: c.assignedTeamId || u.assignedTeamId,
        assignedTeamName: c.assignedTeamName || u.assignedTeamName,
        googleDriveFolderId: c.googleDriveFolderId || u.googleDriveFolderId,
        googleDriveFolderUrl: c.googleDriveFolderUrl || u.googleDriveFolderUrl,
        previousYearTurnover: c.previousYearTurnover !== undefined ? c.previousYearTurnover : u.previousYearTurnover,
        turnoverFinancialYear: c.turnoverFinancialYear || u.turnoverFinancialYear,
        previousYearIncomeTaxPaid: c.previousYearIncomeTaxPaid !== undefined ? c.previousYearIncomeTaxPaid : u.previousYearIncomeTaxPaid,
        incomeTaxPaidYear: c.incomeTaxPaidYear || u.incomeTaxPaidYear,
        incomeTaxChallanNo: c.incomeTaxChallanNo || u.incomeTaxChallanNo,
        incomeTaxPaymentDate: c.incomeTaxPaymentDate || u.incomeTaxPaymentDate,
        incomeTaxHistory: (c.incomeTaxHistory && c.incomeTaxHistory.length > 0) ? c.incomeTaxHistory : u.incomeTaxHistory,
        repositoryDocs: (c.repositoryDocs && c.repositoryDocs.length > 0) ? c.repositoryDocs : u.repositoryDocs,
        customFields: (c.customFields && c.customFields.length > 0) ? c.customFields : u.customFields,
      };
      mergedClient.complianceApplicability = resolveClientApplicability(mergedClient);
      uniqueClients[existingIdx] = mergedClient;
    }
  }

  return uniqueClients;
};

/**
 * Merge two client lists safely without dropping any clients.
 * Updates matching clients (by ID, PAN, GSTIN, or Trade/Legal Name) and appends non-existing ones.
 */
export const mergeClients = (localClients: Client[], incomingClients: Client[]): Client[] => {
  if (!Array.isArray(incomingClients) || incomingClients.length === 0) return deduplicateClients(localClients || []);
  if (!Array.isArray(localClients) || localClients.length === 0) return deduplicateClients(incomingClients || []);

  const cleanLocal = deduplicateClients(localClients);
  const cleanIncoming = deduplicateClients(incomingClients);
  const mergedList: Client[] = [...cleanLocal];

  for (const inc of cleanIncoming) {
    if (!inc || !inc.tradeName) continue;
    const normId = (inc.id || '').trim();
    const normPan = (inc.pan || '').trim().toUpperCase();
    const normGst = (inc.gstin || '').trim().toUpperCase();
    const normName = (inc.tradeName || '').trim().toLowerCase();
    const normLegalName = (inc.legalName || '').trim().toLowerCase();

    const existingIdx = mergedList.findIndex(c => {
      // 1. Match by ID first
      if (normId && c.id && c.id === normId) return true;
      // 2. FIRST PREFERENCE: GSTIN match
      if (normGst && (c.gstin || '').trim().toUpperCase() === normGst) return true;
      // 3. SECOND PREFERENCE: PAN match (only when incoming has no GSTIN or existing has no GSTIN, or GSTIN matches)
      if (normPan && normPan !== 'PAN-PENDING' && (c.pan || '').trim().toUpperCase() === normPan) {
        const cGst = (c.gstin || '').trim().toUpperCase();
        if (!normGst || !cGst || normGst === cGst) return true;
      }
      // 4. Fallback to Name match (only if GSTIN and PAN do not conflict)
      const cGst = (c.gstin || '').trim().toUpperCase();
      const cPan = (c.pan || '').trim().toUpperCase();
      if (normGst && cGst && normGst !== cGst) return false;
      if (normPan && normPan !== 'PAN-PENDING' && cPan && cPan !== 'PAN-PENDING' && normPan !== cPan) return false;

      if (normName && (c.tradeName || '').trim().toLowerCase() === normName) return true;
      if (normLegalName && (c.legalName || '').trim().toLowerCase() === normLegalName) return true;
      if (normName && (c.legalName || '').trim().toLowerCase() === normName) return true;
      if (normLegalName && (c.tradeName || '').trim().toLowerCase() === normLegalName) return true;
      return false;
    });

    if (existingIdx !== -1) {
      const existing = mergedList[existingIdx];
      // Keep local changes as primary, enrich with any missing fields from incoming
      const resolvedPan = (existing.pan && existing.pan !== 'PAN-PENDING') 
        ? existing.pan 
        : (inc.pan && inc.pan !== 'PAN-PENDING' ? inc.pan : (existing.pan || inc.pan || 'PAN-PENDING'));
      const resolvedGst = existing.gstin || inc.gstin || undefined;
      const resolvedTan = existing.tan || inc.tan || undefined;
      const resolvedVat = (existing.vatNumber && existing.vatNumber.trim().length >= 4)
        ? existing.vatNumber.trim()
        : ((inc.vatNumber && inc.vatNumber.trim().length >= 4) ? inc.vatNumber.trim() : undefined);

      const resolvedStatus = existing.status || inc.status || 'ACTIVE';

      const mergedRecord: Client = {
        ...inc,
        ...existing,
        serialNumber: existing.serialNumber || inc.serialNumber,
        tradeName: existing.tradeName || inc.tradeName,
        legalName: existing.legalName || existing.tradeName || inc.legalName || inc.tradeName,
        pan: resolvedPan,
        gstin: resolvedGst,
        tan: resolvedTan,
        vatNumber: resolvedVat,
        status: resolvedStatus,
        inactiveDate: resolvedStatus === 'INACTIVE' ? (existing.inactiveDate || inc.inactiveDate) : undefined,
        inactiveReason: resolvedStatus === 'INACTIVE' ? (existing.inactiveReason || inc.inactiveReason) : undefined,
        phone: existing.phone || inc.phone,
        email: existing.email || inc.email,
        contactPerson: existing.contactPerson || inc.contactPerson,
        employeeName: existing.employeeName || inc.employeeName,
        employeePhone: existing.employeePhone || inc.employeePhone,
        dob: existing.dob || inc.dob,
        formationDate: existing.formationDate || inc.formationDate,
        aadharNumber: existing.aadharNumber || inc.aadharNumber,
        assignedTeamName: existing.assignedTeamName || inc.assignedTeamName,
        googleDriveFolderId: existing.googleDriveFolderId || inc.googleDriveFolderId,
        googleDriveFolderUrl: existing.googleDriveFolderUrl || inc.googleDriveFolderUrl,
        previousYearTurnover: existing.previousYearTurnover !== undefined ? existing.previousYearTurnover : inc.previousYearTurnover,
        turnoverFinancialYear: existing.turnoverFinancialYear || inc.turnoverFinancialYear,
        previousYearIncomeTaxPaid: existing.previousYearIncomeTaxPaid !== undefined ? existing.previousYearIncomeTaxPaid : inc.previousYearIncomeTaxPaid,
        incomeTaxPaidYear: existing.incomeTaxPaidYear || inc.incomeTaxPaidYear,
        incomeTaxChallanNo: existing.incomeTaxChallanNo || inc.incomeTaxChallanNo,
        incomeTaxPaymentDate: existing.incomeTaxPaymentDate || inc.incomeTaxPaymentDate,
        incomeTaxHistory: (existing.incomeTaxHistory && existing.incomeTaxHistory.length > 0) ? existing.incomeTaxHistory : inc.incomeTaxHistory,
      };
      mergedRecord.complianceApplicability = resolveClientApplicability(mergedRecord);
      mergedList[existingIdx] = mergedRecord;
    } else {
      mergedList.push({
        ...inc,
        complianceApplicability: resolveClientApplicability(inc)
      });
    }
  }

  return deduplicateClients(mergedList);
};

/**
 * Ensures clients have consistent sequential S.No. (1, 2, 3...)
 * Preserves already assigned serial numbers and gives next sequential numbers to any new ones without disturbing previous ones.
 */
export const normalizeClientSerialNumbers = (clients: Client[]): Client[] => {
  if (!Array.isArray(clients) || clients.length === 0) return [];

  // Track max assigned serial number
  let maxSNo = 0;
  clients.forEach(c => {
    if (typeof c.serialNumber === 'number' && c.serialNumber > maxSNo) {
      maxSNo = c.serialNumber;
    }
  });

  let counter = maxSNo;
  return clients.map((c, idx) => {
    if (typeof c.serialNumber === 'number' && c.serialNumber > 0) {
      return c;
    }
    const assigned = idx + 1;
    if (assigned > counter) counter = assigned;
    return {
      ...c,
      serialNumber: assigned
    };
  });
};

const TAB_INSTANCE_ID = 'tv-tab-' + Date.now() + '-' + Math.random().toString(36).substring(2, 8);
let suppressLocalBroadcast = false;

export const StorageService = {
  TAB_INSTANCE_ID,

  runWithoutBroadcast: (fn: () => void) => {
    suppressLocalBroadcast = true;
    try {
      fn();
    } finally {
      suppressLocalBroadcast = false;
    }
  },

  // Local Modification & Tombstone tracking
  markLocalChange: () => {
    if (suppressLocalBroadcast) return;
    try {
      localStorage.setItem(KEYS.LAST_LOCAL_MODIFIED, new Date().toISOString());
      if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
        const bc = new BroadcastChannel('TASK_VAANI_REALTIME_BUS');
        bc.postMessage({ type: 'REALTIME_STATE_SYNC', timestamp: Date.now(), senderTabId: TAB_INSTANCE_ID });
        bc.close();
      }
    } catch {}
  },
  getLastLocalModified: (): string => {
    return safeGet<string>(KEYS.LAST_LOCAL_MODIFIED, '');
  },

  getDeletedTeamIds: (): string[] => {
    const saved = safeGet<string[]>(KEYS.DELETED_TEAM_IDS, []);
    const permanentDeleted = ['team-8', 'team-9']; // ISHAN & VIJAY permanently deleted
    const merged = Array.from(new Set([...saved, ...permanentDeleted]));
    if (merged.length !== saved.length) {
      safeSet(KEYS.DELETED_TEAM_IDS, merged);
    }
    return merged;
  },
  recordDeletedTeamId: (id: string) => {
    const list = safeGet<string[]>(KEYS.DELETED_TEAM_IDS, []);
    if (!list.includes(id)) {
      list.push(id);
      safeSet(KEYS.DELETED_TEAM_IDS, list);
    }
    StorageService.markLocalChange();
  },
  unmarkDeletedTeamId: (id: string) => {
    const list = safeGet<string[]>(KEYS.DELETED_TEAM_IDS, []);
    safeSet(KEYS.DELETED_TEAM_IDS, list.filter(i => i !== id));
    StorageService.markLocalChange();
  },

  getDeletedClientIds: (): string[] => safeGet<string[]>(KEYS.DELETED_CLIENT_IDS, []),
  recordDeletedClientId: (id: string) => {
    const list = safeGet<string[]>(KEYS.DELETED_CLIENT_IDS, []);
    if (!list.includes(id)) {
      list.push(id);
      safeSet(KEYS.DELETED_CLIENT_IDS, list);
    }
    StorageService.markLocalChange();
  },
  unmarkDeletedClientId: (id: string) => {
    const list = safeGet<string[]>(KEYS.DELETED_CLIENT_IDS, []);
    safeSet(KEYS.DELETED_CLIENT_IDS, list.filter(i => i !== id));
    StorageService.markLocalChange();
  },

  getDeletedTaskIds: (): string[] => safeGet<string[]>(KEYS.DELETED_TASK_IDS, []),
  recordDeletedTaskId: (id: string) => {
    const list = safeGet<string[]>(KEYS.DELETED_TASK_IDS, []);
    if (!list.includes(id)) {
      list.push(id);
      safeSet(KEYS.DELETED_TASK_IDS, list);
    }
    StorageService.markLocalChange();
  },
  unmarkDeletedTaskId: (id: string) => {
    const list = safeGet<string[]>(KEYS.DELETED_TASK_IDS, []);
    safeSet(KEYS.DELETED_TASK_IDS, list.filter(i => i !== id));
    StorageService.markLocalChange();
  },

  // Clients (Defaults to 0 for Clean Production Practice Start, Always Deduplicated & Normalized S.No.)
  getClients: (): Client[] => {
    const { key } = getScopedKey(KEYS.CLIENTS);
    const deleted = new Set(StorageService.getDeletedClientIds());
    const raw = safeGet<Client[]>(key, []);
    const filtered = raw.filter(c => !deleted.has(c.id));
    return normalizeClientSerialNumbers(deduplicateClients(filtered));
  },
  saveClients: (clients: Client[]) => {
    const { key } = getScopedKey(KEYS.CLIENTS);
    const deleted = new Set(StorageService.getDeletedClientIds());
    const filtered = clients.filter(c => !deleted.has(c.id));
    safeSet(key, normalizeClientSerialNumbers(deduplicateClients(filtered)));
    StorageService.markLocalChange();
  },

  // Tasks (Defaults to 0 for Clean Production Practice Start, Always Deduplicated)
  getTasks: (): TaskItem[] => {
    const { key } = getScopedKey(KEYS.TASKS);
    const deleted = new Set(StorageService.getDeletedTaskIds());
    const raw = safeGet<TaskItem[]>(key, []);
    const filtered = raw.filter(t => !deleted.has(t.id));
    return deduplicateTasks(filtered);
  },
  saveTasks: (tasks: TaskItem[]) => {
    const { key } = getScopedKey(KEYS.TASKS);
    const deleted = new Set(StorageService.getDeletedTaskIds());
    const filtered = tasks.filter(t => !deleted.has(t.id));
    safeSet(key, deduplicateTasks(filtered));
    StorageService.markLocalChange();
  },

  // Team (Defaults to Partner Ravi Katara; ISHAN & VIJAY permanently excluded)
  getTeam: (): UserProfile[] => {
    const deleted = new Set(StorageService.getDeletedTeamIds());
    const permanentlyRemovedNames = new Set(['ishan', 'vijay']);
    const raw = safeGet<UserProfile[]>(KEYS.TEAM, [
      {
        id: 'team-1',
        name: 'RAVI KATARA',
        role: 'ADMIN',
        email: 'arya4186@gmail.com',
        phone: '+91 8982147763',
        pin: '1517',
        designation: 'Head of Department / Senior Partner',
        assignedClientIds: []
      }
    ]);
    return raw.filter(m => m && !deleted.has(m.id) && !permanentlyRemovedNames.has((m.name || '').trim().toLowerCase()));
  },
  saveTeam: (team: UserProfile[]) => {
    const deleted = new Set(StorageService.getDeletedTeamIds());
    const permanentlyRemovedNames = new Set(['ishan', 'vijay']);
    const filtered = team.filter(m => m && !deleted.has(m.id) && !permanentlyRemovedNames.has((m.name || '').trim().toLowerCase()));
    safeSet(KEYS.TEAM, filtered);
    StorageService.markLocalChange();
  },

  // Extra Work (Defaults to 0)
  getExtraWork: (): ExtraWorkItem[] => {
    const { key } = getScopedKey(KEYS.EXTRA_WORK);
    return safeGet<ExtraWorkItem[]>(key, []);
  },
  saveExtraWork: (work: ExtraWorkItem[]) => {
    const { key } = getScopedKey(KEYS.EXTRA_WORK);
    safeSet(key, work);
    StorageService.markLocalChange();
  },

  // Documents (Defaults to 0)
  getDocuments: (): DocumentItem[] => {
    const { key } = getScopedKey(KEYS.DOCUMENTS);
    return safeGet<DocumentItem[]>(key, []);
  },
  saveDocuments: (docs: DocumentItem[]) => {
    const { key } = getScopedKey(KEYS.DOCUMENTS);
    safeSet(key, docs);
    StorageService.markLocalChange();
  },

  // Audit Logs (Defaults to 0)
  getAuditLogs: (): AuditLog[] => safeGet<AuditLog[]>(KEYS.AUDIT_LOGS, []),
  saveAuditLogs: (logs: AuditLog[]) => {
    safeSet(KEYS.AUDIT_LOGS, logs);
    StorageService.markLocalChange();
  },
  addAuditLog: (log: Omit<AuditLog, 'id' | 'timestamp'>) => {
    const current = StorageService.getAuditLogs();
    const newLog: AuditLog = {
      ...log,
      id: 'log-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      timestamp: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
    };
    const updated = [newLog, ...current].slice(0, 500); // keep last 500
    StorageService.saveAuditLogs(updated);
    return newLog;
  },

  // Attendance
  getAttendance: (): AttendanceRecord[] => safeGet<AttendanceRecord[]>(KEYS.ATTENDANCE, []),
  saveAttendance: (records: AttendanceRecord[]) => {
    safeSet(KEYS.ATTENDANCE, records);
    StorageService.markLocalChange();
  },

  // Client Reminders
  getClientReminders: (): any[] => safeGet<any[]>(KEYS.CLIENT_REMINDERS, []),
  saveClientReminders: (reminders: any[]) => {
    safeSet(KEYS.CLIENT_REMINDERS, reminders);
    StorageService.markLocalChange();
  },

  // Settings
  getAdminPassword: (): string => {
    try {
      const raw = localStorage.getItem(KEYS.ADMIN_PASSWORD);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (typeof parsed === 'string' && parsed.trim()) return parsed.trim();
        } catch {
          if (raw.trim()) return raw.trim();
        }
      }
    } catch {}
    const settings = safeGet<SystemSettings>(KEYS.SETTINGS, INITIAL_SYSTEM_SETTINGS);
    return settings.adminPasswordHash || 'admin123';
  },
  saveAdminPassword: (password: string): void => {
    const clean = password.trim() || 'admin123';
    try {
      localStorage.setItem(KEYS.ADMIN_PASSWORD, JSON.stringify(clean));
    } catch {}
    const settings = safeGet<SystemSettings>(KEYS.SETTINGS, INITIAL_SYSTEM_SETTINGS);
    settings.adminPasswordHash = clean;
    safeSet(KEYS.SETTINGS, settings);
    StorageService.markLocalChange();
  },
  getSettings: (): SystemSettings => {
    const settings = safeGet<SystemSettings>(KEYS.SETTINGS, INITIAL_SYSTEM_SETTINGS);
    const customPassword = StorageService.getAdminPassword();
    if (customPassword) {
      settings.adminPasswordHash = customPassword;
    }
    if (!settings.firmName || settings.firmName.includes('VAANI') || settings.firmName.includes('Vaani')) {
      settings.firmName = 'M/S. ARYA ASSOCIATES, ACCOUNTS & TAXATION';
      if (!settings.firmEmail || settings.firmEmail.includes('vaaniassociates')) {
        settings.firmEmail = 'arya.taskmanagement@gmail.com';
      }
      if (!settings.cloudStorageEmail || settings.cloudStorageEmail.includes('vaaniassociates')) {
        settings.cloudStorageEmail = 'arya.taskmanagement@gmail.com';
      }
      safeSet(KEYS.SETTINGS, settings);
    }
    if (!settings.selectedTaxYear || settings.selectedTaxYear.includes('AY') || settings.selectedTaxYear.includes('/')) {
      settings.selectedTaxYear = 'Tax Year 2026-27';
      safeSet(KEYS.SETTINGS, settings);
    }
    return settings;
  },
  saveSettings: (settings: SystemSettings) => {
    // Preserve custom admin password: NEVER allow external data to revert custom password to 'admin123'
    const customPassword = StorageService.getAdminPassword();
    const cleanPassword = (customPassword && customPassword !== 'admin123')
      ? customPassword
      : (settings.adminPasswordHash || customPassword || 'admin123');

    settings.adminPasswordHash = cleanPassword;
    safeSet(KEYS.ADMIN_PASSWORD, cleanPassword);
    safeSet(KEYS.SETTINGS, settings);
    StorageService.markLocalChange();
  },

  // Auth Session
  getAuthSession: (): UserProfile | null => {
    const session = safeGet<UserProfile | null>(KEYS.AUTH_SESSION, null);
    if (session && session.role === 'ADMIN') {
      let changed = false;
      const settings = safeGet<SystemSettings>(KEYS.SETTINGS, INITIAL_SYSTEM_SETTINGS);
      const team = safeGet<UserProfile[]>(KEYS.TEAM, []);
      const memberName = settings.adminName || (team.length > 0 ? team[0].name : 'RAVI KATARA');
      const memberPost = settings.adminDesignation || (team.length > 0 ? team[0].designation : 'Senior Partner (Tax & Audit)');

      // If session name was incorrectly set to firm name or placeholder, set to member name & post
      if (!session.name || session.name.includes('VAANI') || session.name.includes('Vaani') || session.name.includes('ARYA ASSOCIATES') || session.name === 'Managing Partner (Admin)') {
        session.name = memberName;
        session.designation = memberPost;
        changed = true;
      }
      if (!session.designation) {
        session.designation = memberPost;
        changed = true;
      }
      if (!session.email || session.email.includes('vaaniassociates')) {
        session.email = settings.firmEmail || 'arya.taskmanagement@gmail.com';
        changed = true;
      }
      if (!session.phone) {
        session.phone = settings.firmPhone || '+91-8815052555';
        changed = true;
      }
      if (changed) {
        safeSet(KEYS.AUTH_SESSION, session);
      }
    }
    return session;
  },
  saveAuthSession: (user: UserProfile | null) => {
    safeSet(KEYS.AUTH_SESSION, user);
    StorageService.markLocalChange();
  },

  // Guest Leads & 15-Day Trial Records
  getGuestLeads: (): GuestLead[] => safeGet<GuestLead[]>(KEYS.GUEST_LEADS, []),
  saveGuestLeads: (leads: GuestLead[]) => {
    safeSet(KEYS.GUEST_LEADS, leads);
    StorageService.markLocalChange();
  },
  getGuestLeadByPhone: (phone: string): GuestLead | undefined => {
    const leads = StorageService.getGuestLeads();
    const clean = phone.replace(/[^0-9]/g, '');
    return leads.find(l => l.phone.replace(/[^0-9]/g, '') === clean);
  },
  addOrUpdateGuestLead: (leadData: Partial<GuestLead> & { phone: string; name: string }): GuestLead => {
    const leads = StorageService.getGuestLeads();
    const cleanPhone = leadData.phone.replace(/[^0-9]/g, '');
    const existingIndex = leads.findIndex(l => l.phone.replace(/[^0-9]/g, '') === cleanPhone);

    const now = new Date();
    const expiry = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000); // 15 days trial

    if (existingIndex >= 0) {
      const existing = leads[existingIndex];
      const updated: GuestLead = {
        ...existing,
        name: leadData.name.trim() || existing.name,
        email: leadData.email || existing.email,
        firmName: leadData.firmName || existing.firmName,
        city: leadData.city || existing.city,
        notes: leadData.notes || existing.notes,
        remark: leadData.remark !== undefined ? leadData.remark : existing.remark,
        approvalStatus: leadData.approvalStatus || existing.approvalStatus || 'ACCEPTED',
        isDemoSetup: leadData.isDemoSetup !== undefined ? leadData.isDemoSetup : existing.isDemoSetup,
        trialStatus: leadData.trialStatus || existing.trialStatus,
      };
      leads[existingIndex] = updated;
      StorageService.saveGuestLeads(leads);
      return updated;
    } else {
      const newLead: GuestLead = {
        id: 'lead-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
        name: leadData.name.trim(),
        phone: cleanPhone,
        email: leadData.email || '',
        firmName: leadData.firmName || '',
        city: leadData.city || '',
        registeredAt: now.toISOString(),
        trialStartDate: now.toISOString(),
        trialEndDate: expiry.toISOString(),
        trialStatus: 'ACTIVE_DEMO',
        approvalStatus: 'ACCEPTED',
        remark: '',
        isDemoSetup: leadData.isDemoSetup || false,
        notes: leadData.notes || 'Registered via Home Page Guest Demo.'
      };
      leads.unshift(newLead);
      StorageService.saveGuestLeads(leads);
      return newLead;
    }
  },
  extendGuestTrial: (leadId: string, extraDays: number = 15): boolean => {
    const leads = StorageService.getGuestLeads();
    const index = leads.findIndex(l => l.id === leadId);
    if (index >= 0) {
      const currentExpiry = new Date(leads[index].trialEndDate);
      const baseDate = currentExpiry.getTime() > Date.now() ? currentExpiry : new Date();
      const newExpiry = new Date(baseDate.getTime() + extraDays * 24 * 60 * 60 * 1000);
      leads[index].trialEndDate = newExpiry.toISOString();
      leads[index].trialStatus = 'ACTIVE_DEMO';
      StorageService.saveGuestLeads(leads);
      return true;
    }
    return false;
  },
  updateGuestLeadApproval: (leadId: string, status: 'ACCEPTED' | 'REJECTED' | 'PENDING', remark?: string): boolean => {
    const leads = StorageService.getGuestLeads();
    const index = leads.findIndex(l => l.id === leadId);
    if (index >= 0) {
      leads[index].approvalStatus = status;
      if (remark !== undefined) {
        leads[index].remark = remark;
      }
      StorageService.saveGuestLeads(leads);
      return true;
    }
    return false;
  },
  updateGuestLeadRemark: (leadId: string, remark: string): boolean => {
    const leads = StorageService.getGuestLeads();
    const index = leads.findIndex(l => l.id === leadId);
    if (index >= 0) {
      leads[index].remark = remark;
      StorageService.saveGuestLeads(leads);
      return true;
    }
    return false;
  },
  deleteGuestLead: (leadId: string): boolean => {
    const leads = StorageService.getGuestLeads();
    const filtered = leads.filter(l => l.id !== leadId);
    if (filtered.length !== leads.length) {
      StorageService.saveGuestLeads(filtered);
      return true;
    }
    return false;
  },


  // AI Learned Memory & Long-Term Knowledge
  getLearnedMemory: (): AIMemoryItem[] => safeGet<AIMemoryItem[]>(KEYS.AI_LEARNED_MEMORY, [
    {
      id: 'mem-1',
      category: 'GENERAL_NOTE',
      topic: 'Statutory Deadlines Priority',
      content: 'Statutory GST, TDS, and Tax Audit deadlines are given utmost priority with zero late filing penalty.',
      source: 'MANUAL',
      learnedAt: 'System Master'
    },
    {
      id: 'mem-2',
      category: 'PREFERENCE',
      topic: 'Tone & Communication',
      content: 'Always respond like a senior human CA partner with empathy, precision, and clear step-by-step guidance.',
      source: 'MANUAL',
      learnedAt: 'System Master'
    }
  ]),
  saveLearnedMemory: (memory: AIMemoryItem[]) => safeSet(KEYS.AI_LEARNED_MEMORY, memory),
  addLearnedMemoryItem: (item: Omit<AIMemoryItem, 'id' | 'learnedAt'>): AIMemoryItem => {
    const current = StorageService.getLearnedMemory();
    const newItem: AIMemoryItem = {
      ...item,
      id: 'mem-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      learnedAt: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    };
    StorageService.saveLearnedMemory([newItem, ...current]);
    return newItem;
  },
  deleteLearnedMemoryItem: (id: string) => {
    const current = StorageService.getLearnedMemory();
    const updated = current.filter(m => m.id !== id);
    StorageService.saveLearnedMemory(updated);
  },
  clearLearnedMemory: () => {
    StorageService.saveLearnedMemory([]);
  },

  // CA CompliBot AI Recurring Compliance Task Templates Memory
  getRecurringTaskTemplates: (): TaskItem[] => {
    return safeGet<TaskItem[]>(KEYS.AI_RECURRING_TEMPLATES, []);
  },
  saveRecurringTaskTemplate: (task: TaskItem) => {
    if (!task || !task.title) return;
    if (!isTaskRepeated(task)) {
      StorageService.removeRecurringTaskTemplate(task.id, task.clientId, task.title);
      return;
    }
    const list = safeGet<TaskItem[]>(KEYS.AI_RECURRING_TEMPLATES, []);
    const normTitle = normalizeTaskKey(task.title);
    const normClient = normalizeTaskKey(task.clientId || task.clientName);
    const sigId = `mem-rec-${normClient}-${normTitle}`;
    const nextDue = computeNextCycleDueDate(task.dueDate, task.frequency, task.dueDayOrDate);

    const enriched: TaskItem = {
      ...task,
      recurrenceMode: 'REPEATED',
      isRecurring: true,
      nextAutoScheduledDate: nextDue,
    };

    const existingIdx = list.findIndex(item =>
      item.id === task.id ||
      (normalizeTaskKey(item.clientId || item.clientName) === normClient && normalizeTaskKey(item.title) === normTitle)
    );

    if (existingIdx >= 0) {
      list[existingIdx] = enriched;
    } else {
      list.unshift(enriched);
    }
    safeSet(KEYS.AI_RECURRING_TEMPLATES, list);

    // Also store in CA CompliBot AI Learned Memory so it is visible in 🧠 AI Memory Hub
    const triggerInfo = computeAutoCreateTriggerInfo(task.dueDate, task.frequency, task.completedAt);
    const memList = StorageService.getLearnedMemory();
    const memEntry: AIMemoryItem = {
      id: sigId,
      category: 'CLIENT_RULE',
      topic: `🔁 Auto-Repeat Task: ${task.clientName}`,
      content: `"${task.title}" [${task.frequency}] • Due Rule: ${task.dueDayOrDate} • Auto-Create Trigger: ${triggerInfo.triggerShortLabel} → Next Due Date: ${nextDue}`,
      source: 'USER_CHAT',
      learnedAt: new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
    };
    const memIdx = memList.findIndex(m => m.id === sigId);
    if (memIdx >= 0) {
      memList[memIdx] = memEntry;
      StorageService.saveLearnedMemory(memList);
    } else {
      StorageService.saveLearnedMemory([memEntry, ...memList]);
    }
  },
  removeRecurringTaskTemplate: (taskId: string, clientId?: string, title?: string) => {
    const list = safeGet<TaskItem[]>(KEYS.AI_RECURRING_TEMPLATES, []);
    const normTitle = title ? normalizeTaskKey(title) : '';
    const normClient = clientId ? normalizeTaskKey(clientId) : '';
    const filtered = list.filter(item => {
      if (item.id === taskId) return false;
      if (normClient && normTitle && normalizeTaskKey(item.clientId || item.clientName) === normClient && normalizeTaskKey(item.title) === normTitle) {
        return false;
      }
      return true;
    });
    safeSet(KEYS.AI_RECURRING_TEMPLATES, filtered);

    if (normClient && normTitle) {
      const sigId = `mem-rec-${normClient}-${normTitle}`;
      const memList = StorageService.getLearnedMemory().filter(m => m.id !== sigId);
      StorageService.saveLearnedMemory(memList);
    }
  },
  // Reset to initial seed data (App Reset)
  resetToDefaults: () => {
    safeSet(KEYS.CLIENTS, SEED_CLIENTS);
    safeSet(KEYS.TASKS, SEED_TASKS);
    safeSet(KEYS.TEAM, SEED_TEAM_MEMBERS);
    safeSet(KEYS.EXTRA_WORK, SEED_EXTRA_WORK);
    safeSet(KEYS.DOCUMENTS, SEED_DOCUMENTS);
    safeSet(KEYS.AUDIT_LOGS, SEED_AUDIT_LOGS);
    safeSet(KEYS.ATTENDANCE, []);
    safeSet(KEYS.CLIENT_REMINDERS, []);
    safeSet(KEYS.SETTINGS, INITIAL_SYSTEM_SETTINGS);
  },

  // Full clean factory wipeout (Full App Reset - 0 Data)
  fullCleanWipe: () => {
    safeSet(KEYS.CLIENTS, []);
    safeSet(KEYS.TASKS, []);
    safeSet(KEYS.EXTRA_WORK, []);
    safeSet(KEYS.DOCUMENTS, []);
    safeSet(KEYS.AUDIT_LOGS, []);
    safeSet(KEYS.ATTENDANCE, []);
    safeSet(KEYS.CLIENT_REMINDERS, []);
    
    // PRESERVE active Team member (Partner Ravi Katara)
    const currentTeam = StorageService.getTeam();
    safeSet(KEYS.TEAM, currentTeam.length > 0 ? currentTeam : [
      {
        id: 'team-1',
        name: 'RAVI KATARA',
        role: 'TEAM',
        email: 'arya4186@gmail.com',
        phone: '+91-8815052555',
        pin: '1517',
        designation: 'Senior Partner (Tax & Audit)',
        assignedClientIds: []
      }
    ]);

    // STRICTLY PRESERVE firm settings & custom admin password!
    const currentSettings = StorageService.getSettings();
    const currentAdminPass = StorageService.getAdminPassword();
    currentSettings.adminPasswordHash = currentAdminPass;
    safeSet(KEYS.SETTINGS, currentSettings);
    try {
      localStorage.setItem(KEYS.ADMIN_PASSWORD, JSON.stringify(currentAdminPass));
    } catch {}

    try {
      localStorage.removeItem('taskvaani_agentic_ai_chat_history');
    } catch {}
  }
};
