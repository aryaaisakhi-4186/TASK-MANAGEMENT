import { Client, ClientComplianceApplicability, ComplianceApplicabilityKey, TaskItem, TaskFrequency } from '../types';

export function isTaskRepeated(task?: Partial<TaskItem> | null): boolean {
  if (!task) return true;
  if (task.recurrenceMode === 'ONE_TIME' || task.isRecurring === false || task.frequency === 'ONE_TIME') {
    return false;
  }
  return true;
}

/**
 * Computes the Next Statutory Due Date (YYYY-MM-DD) for a Repeated Compliance Task
 * based on its frequency (DAILY, WEEKLY, MONTHLY, QUARTERLY, YEARLY).
 */
export function computeNextCycleDueDate(
  currentDueDate?: string | null,
  frequency: TaskFrequency = 'MONTHLY',
  dueDayOrDate?: string
): string {
  const baseStr = (currentDueDate || '').trim();
  let year = 2026;
  let month = 9; // 1-12
  let day = 20;

  const isoMatch = baseStr.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    year = parseInt(isoMatch[1], 10);
    month = parseInt(isoMatch[2], 10);
    day = parseInt(isoMatch[3], 10);
  } else {
    const now = new Date();
    year = now.getFullYear();
    month = now.getMonth() + 1;
    const ruleDay = parseInt(dueDayOrDate || '15', 10);
    day = !isNaN(ruleDay) && ruleDay >= 1 && ruleDay <= 28 ? Math.min(30, ruleDay + 5) : 20;
  }

  if (frequency === 'ONE_TIME') {
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  if (frequency === 'DAILY') {
    const dt = new Date(Date.UTC(year, month - 1, day + 1));
    return dt.toISOString().split('T')[0];
  }

  if (frequency === 'WEEKLY') {
    const dt = new Date(Date.UTC(year, month - 1, day + 7));
    return dt.toISOString().split('T')[0];
  }

  let nextYear = year;
  let nextMonth = month;

  if (frequency === 'MONTHLY') {
    nextMonth = month + 1;
    if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
  } else if (frequency === 'QUARTERLY') {
    nextMonth = month + 3;
    while (nextMonth > 12) {
      nextMonth -= 12;
      nextYear += 1;
    }
  } else if (frequency === 'YEARLY') {
    nextYear = year + 1;
  }

  // Clamp day to max days in target month (e.g. 31 -> 28/29/30)
  const maxDaysInTargetMonth = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDaysInTargetMonth);

  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

/**
 * Computes the exact Frequency-Based Automatic Task Creation Schedule for a Repeated Compliance Task:
 * - DAILY     -> Created at Midnight (00:00 AM of next day)
 * - WEEKLY    -> Created on Week-End Last Date (Sunday)
 * - MONTHLY   -> Created on Month-End Last Date (28th/29th/30th/31st of the month)
 * - QUARTERLY -> Created on Quarter-End Last Date (30 Jun / 30 Sep / 31 Dec / 31 Mar)
 * - YEARLY    -> Created on Financial Year-End Last Date (31 Mar)
 */
export function computeAutoCreateTriggerInfo(
  currentDueDate?: string | null,
  frequency: TaskFrequency = 'MONTHLY',
  completedAt?: string | null
): {
  triggerDateIso: string;
  triggerShortLabel: string;
  triggerRuleDescription: string;
  shouldAutoCreateNow: boolean;
} {
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const completedDay = completedAt ? completedAt.split('T')[0] : '';
  const dueDay = (currentDueDate || '').trim().substring(0, 10);

  // Use the later of completedDay and dueDay (or todayIso if neither valid) as the cycle anchor
  let anchorIso = todayIso;
  if (/^\d{4}-\d{2}-\d{2}$/.test(completedDay) && /^\d{4}-\d{2}-\d{2}$/.test(dueDay)) {
    anchorIso = completedDay > dueDay ? completedDay : dueDay;
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(completedDay)) {
    anchorIso = completedDay;
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(dueDay)) {
    anchorIso = dueDay;
  }

  const parts = anchorIso.split('-');
  const y = parseInt(parts[0], 10) || now.getFullYear();
  const m = parseInt(parts[1], 10) || (now.getMonth() + 1); // 1-12
  const d = parseInt(parts[2], 10) || now.getDate();

  if (frequency === 'DAILY') {
    // Next Midnight (00:00 AM of the next calendar day after completion/anchor)
    const refForDaily = /^\d{4}-\d{2}-\d{2}$/.test(completedDay) ? completedDay : anchorIso;
    const dp = refForDaily.split('-').map(n => parseInt(n, 10));
    const nextDt = new Date(Date.UTC(dp[0], dp[1] - 1, dp[2] + 1));
    const triggerDateIso = nextDt.toISOString().split('T')[0];
    const shouldAutoCreateNow = Boolean(completedDay && todayIso >= triggerDateIso) || (!completedDay && todayIso > anchorIso);

    return {
      triggerDateIso,
      triggerShortLabel: `Midnight 00:00 (${triggerDateIso})`,
      triggerRuleDescription: `Daily Task: Next task will be automatically created at Midnight (12:00 AM • ${triggerDateIso})`,
      shouldAutoCreateNow,
    };
  }

  if (frequency === 'WEEKLY') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    const dayOfWeek = dt.getUTCDay(); // 0 = Sunday
    const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
    const sunDt = new Date(Date.UTC(y, m - 1, d + daysUntilSunday));
    const triggerDateIso = sunDt.toISOString().split('T')[0];
    const shouldAutoCreateNow =
      (Boolean(completedDay) && ((todayIso >= triggerDateIso && completedDay < triggerDateIso) || todayIso > triggerDateIso)) ||
      (!completedDay && todayIso > triggerDateIso);

    return {
      triggerDateIso,
      triggerShortLabel: `Week-End (${triggerDateIso})`,
      triggerRuleDescription: `Weekly Task: Next task will be automatically created on the Week-End Date (Sunday • ${triggerDateIso})`,
      shouldAutoCreateNow,
    };
  }

  if (frequency === 'MONTHLY') {
    // Month-End Last Date of the cycle month (28/29/30/31)
    const lastDayOfMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const triggerDateIso = `${y}-${String(m).padStart(2, '0')}-${String(lastDayOfMonth).padStart(2, '0')}`;
    const shouldAutoCreateNow =
      (Boolean(completedDay) && ((todayIso >= triggerDateIso && completedDay < triggerDateIso) || todayIso > triggerDateIso)) ||
      (!completedDay && todayIso > triggerDateIso);

    return {
      triggerDateIso,
      triggerShortLabel: `Month-End (${triggerDateIso})`,
      triggerRuleDescription: `Monthly Task: Next month's task will be automatically created on the Month-End Last Date (${triggerDateIso})`,
      shouldAutoCreateNow,
    };
  }

  if (frequency === 'QUARTERLY') {
    // Indian FY Quarters: Q1 -> 30 Jun, Q2 -> 30 Sep, Q3 -> 31 Dec, Q4 -> 31 Mar
    let qMonth = 6;
    let qDay = 30;
    let qYear = y;
    if (m >= 4 && m <= 6) {
      qMonth = 6; qDay = 30;
    } else if (m >= 7 && m <= 9) {
      qMonth = 9; qDay = 30;
    } else if (m >= 10 && m <= 12) {
      qMonth = 12; qDay = 31;
    } else {
      qMonth = 3; qDay = 31;
    }
    const triggerDateIso = `${qYear}-${String(qMonth).padStart(2, '0')}-${String(qDay).padStart(2, '0')}`;
    const shouldAutoCreateNow =
      (Boolean(completedDay) && ((todayIso >= triggerDateIso && completedDay < triggerDateIso) || todayIso > triggerDateIso)) ||
      (!completedDay && todayIso > triggerDateIso);

    return {
      triggerDateIso,
      triggerShortLabel: `Quarter-End (${triggerDateIso})`,
      triggerRuleDescription: `Quarterly Task: Next quarter's task will be automatically created on the Quarter-End Last Date (${triggerDateIso})`,
      shouldAutoCreateNow,
    };
  }

  if (frequency === 'YEARLY') {
    // Financial Year End: 31st March
    const fyEndYear = m >= 4 ? y + 1 : y;
    const triggerDateIso = `${fyEndYear}-03-31`;
    const shouldAutoCreateNow =
      (Boolean(completedDay) && ((todayIso >= triggerDateIso && completedDay < triggerDateIso) || todayIso > triggerDateIso)) ||
      (!completedDay && todayIso > triggerDateIso);

    return {
      triggerDateIso,
      triggerShortLabel: `FY-End (${triggerDateIso})`,
      triggerRuleDescription: `Yearly Task: Next year's task will be automatically created on the Financial Year-End Date (${triggerDateIso})`,
      shouldAutoCreateNow,
    };
  }

  return {
    triggerDateIso: anchorIso,
    triggerShortLabel: 'One-Time Only',
    triggerRuleDescription: 'One-Time Task: Will not automatically repeat',
    shouldAutoCreateNow: false,
  };
}

export const COMPLIANCE_APPLICABILITY_ITEMS: {
  key: ComplianceApplicabilityKey;
  label: string;
  fullTitle: string;
}[] = [
  { key: 'AUDIT', label: 'AUDIT', fullTitle: 'Statutory / Tax Audit (44AB)' },
  { key: 'GST', label: 'GST', fullTitle: 'GST Regular Returns (GSTR-1 / 3B)' },
  { key: 'GSTR_9', label: 'GSTR-9', fullTitle: 'GSTR-9 (GST Annual Return)' },
  { key: 'GSTR_9C', label: 'GSTR-9C', fullTitle: 'GSTR-9C (Reconciliation Statement / Audit)' },
  { key: 'TDS', label: 'TDS', fullTitle: 'TDS / TCS Compliance (24Q / 26Q)' },
  { key: 'ITR', label: 'ITR', fullTitle: 'Income Tax Return (ITR Filing)' },
  { key: 'VAT', label: 'VAT', fullTitle: 'VAT / State Tax (Return & Tax Payment)' },
  { key: 'E_INVOICE', label: 'E-INVOICE', fullTitle: 'GST E-Invoicing Mandate' },
  { key: 'RCM', label: 'RCM', fullTitle: 'Reverse Charge Mechanism (RCM)' },
  { key: 'RULE_86B', label: '86B', fullTitle: 'Rule 86B (1% Cash Ledger GST Rule)' },
];

export function hasValidPan(pan?: string | null): boolean {
  if (!pan) return false;
  const clean = pan.trim().toUpperCase();
  if (!clean || clean === 'PAN-PENDING' || clean === 'N/A' || clean === 'NA' || clean === 'NONE' || clean === '-') return false;
  return clean.length >= 5;
}

export function hasValidGstin(gstin?: string | null): boolean {
  if (!gstin) return false;
  const clean = gstin.trim().toUpperCase();
  if (!clean || clean === 'N/A' || clean === 'NA' || clean === 'NONE' || clean === 'PENDING' || clean === '-') return false;
  return clean.length >= 5;
}

export function hasValidTan(tan?: string | null): boolean {
  if (!tan) return false;
  const clean = tan.trim().toUpperCase();
  if (!clean || clean === 'N/A' || clean === 'NA' || clean === 'NONE' || clean === 'PENDING' || clean === '-') return false;
  return clean.length >= 4;
}

export function hasValidVat(vat?: string | null): boolean {
  if (!vat) return false;
  const clean = vat.trim().toUpperCase();
  if (!clean || clean === 'N/A' || clean === 'NA' || clean === 'NONE' || clean === 'PENDING' || clean === '-') return false;
  return clean.length >= 3;
}

/**
 * Checks whether a compliance task is valid for a client based on the Tax ID columns populated in Client Master:
 * - TDS tasks require TAN number in Client Master
 * - GST tasks require GSTIN number in Client Master
 * - VAT tasks require VAT number in Client Master
 * - Income Tax (ITR) tasks require PAN number in Client Master
 */
export function isTaskAllowedForClientTaxIds(task: TaskItem, client?: Partial<Client> | null): boolean {
  if (!client) return true;
  if ((task.description || '').includes('Forwarded') || (task.notes || '').includes('Forwarded')) {
    return true;
  }
  const cat = (task.category || '').toUpperCase().trim();
  const title = (task.title || '').toUpperCase().trim();

  const isTdsTask = cat === 'TDS' || title.includes('TDS') || title.includes('CHALLAN 281') || title.includes('24Q') || title.includes('26Q');
  if (isTdsTask) {
    return hasValidTan(client.tan);
  }

  const isGstTask = cat === 'GST' || title.includes('GSTR') || title.includes('3B');
  if (isGstTask) {
    return hasValidGstin(client.gstin);
  }

  const isVatTask = cat === 'VAT' || title.includes('VAT');
  if (isVatTask) {
    return hasValidVat(client.vatNumber);
  }

  const isPanTask = cat === 'INCOME_TAX' || cat === 'ADVANCE_TAX' || title.includes('ITR') || title.includes('INCOME TAX');
  if (isPanTask) {
    return hasValidPan(client.pan);
  }

  return true;
}

const normKey = (s?: string) => (s || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Generates missing statutory compliance tasks for a client strictly for the Tax ID columns
 * that have data in Client Master (PAN -> ITR, GSTIN -> GSTR-1 & GSTR-3B, TAN -> TDS Challan 281, VAT -> VAT Returns).
 */
export function generateMissingTasksForClientTaxIds(
  client: Client,
  existingClientTasks: TaskItem[],
  deletedTaskIds: Set<string>,
  defaultTaxYear: string = 'Tax Year 2026-27'
): TaskItem[] {
  const created: TaskItem[] = [];
  if (!client || !client.id) return created;

  const hasPan = hasValidPan(client.pan);
  const hasGst = hasValidGstin(client.gstin);
  const hasTan = hasValidTan(client.tan);
  const hasVat = hasValidVat(client.vatNumber);

  const staffId = client.assignedTeamId || '';
  const staffName = client.assignedTeamName || 'Assigned Staff';

  const hasTaskOrDeleted = (autoId: string, fullTitle: string, matchFn: (t: TaskItem) => boolean): boolean => {
    if (deletedTaskIds.has(autoId) || deletedTaskIds.has(`sig:${client.id}::${normKey(fullTitle)}`)) {
      return true;
    }
    return existingClientTasks.some(matchFn);
  };

  // 1. TAN Column -> TDS Compliance Task
  if (hasTan) {
    const autoId = `tsk-auto-${client.id}-tds`;
    const fullTitle = 'Monthly TDS Payment (Challan 281)';
    const exists = hasTaskOrDeleted(autoId, fullTitle, t => {
      const cat = (t.category || '').toUpperCase();
      const ttl = (t.title || '').toUpperCase();
      return cat === 'TDS' || ttl.includes('TDS') || ttl.includes('CHALLAN 281');
    });
    if (!exists) {
      created.push({
        id: autoId,
        clientId: client.id,
        clientName: client.tradeName,
        title: fullTitle,
        category: 'TDS',
        frequency: 'MONTHLY',
        dueDayOrDate: '2',
        dueDate: '2026-09-07',
        status: 'PENDING',
        assignedTeamId: staffId,
        assignedTeamName: staffName,
        priority: 'HIGH',
        financialYear: defaultTaxYear,
      });
    }
  }

  // 2. GSTIN Column -> GST Compliance Tasks (GSTR-1 & GSTR-3B)
  if (hasGst) {
    const autoIdGstr1 = `tsk-auto-${client.id}-gstr1`;
    const titleGstr1 = 'GSTR-1 Monthly Outward Return';
    const existsGstr1 = hasTaskOrDeleted(autoIdGstr1, titleGstr1, t =>
      (t.title || '').toUpperCase().includes('GSTR-1') || (t.title || '').toUpperCase().includes('GSTR 1')
    );
    if (!existsGstr1) {
      created.push({
        id: autoIdGstr1,
        clientId: client.id,
        clientName: client.tradeName,
        title: titleGstr1,
        category: 'GST',
        frequency: 'MONTHLY',
        dueDayOrDate: '6',
        dueDate: '2026-09-11',
        status: 'PENDING',
        assignedTeamId: staffId,
        assignedTeamName: staffName,
        priority: 'CRITICAL',
        financialYear: defaultTaxYear,
      });
    }

    const autoIdGstr3b = `tsk-auto-${client.id}-gstr3b`;
    const titleGstr3b = 'GSTR-3B Monthly Return & Tax Settlement';
    const existsGstr3b = hasTaskOrDeleted(autoIdGstr3b, titleGstr3b, t =>
      (t.title || '').toUpperCase().includes('GSTR-3B') || (t.title || '').toUpperCase().includes('3B')
    );
    if (!existsGstr3b) {
      created.push({
        id: autoIdGstr3b,
        clientId: client.id,
        clientName: client.tradeName,
        title: titleGstr3b,
        category: 'GST',
        frequency: 'MONTHLY',
        dueDayOrDate: '15',
        dueDate: '2026-09-20',
        status: 'PENDING',
        assignedTeamId: staffId,
        assignedTeamName: staffName,
        priority: 'CRITICAL',
        financialYear: defaultTaxYear,
      });
    }

    if (client.complianceApplicability?.GSTR_9) {
      const autoIdGstr9 = `tsk-auto-${client.id}-gstr9`;
      const titleGstr9 = 'GSTR-9 Annual Return';
      const existsGstr9 = hasTaskOrDeleted(autoIdGstr9, titleGstr9, t => {
        const u = (t.title || '').toUpperCase();
        return u.includes('GSTR-9') && !u.includes('GSTR-9C');
      });
      if (!existsGstr9) {
        created.push({
          id: autoIdGstr9,
          clientId: client.id,
          clientName: client.tradeName,
          title: titleGstr9,
          category: 'GST',
          frequency: 'YEARLY',
          dueDayOrDate: '26',
          dueDate: '2026-12-31',
          status: 'PENDING',
          assignedTeamId: staffId,
          assignedTeamName: staffName,
          priority: 'HIGH',
          financialYear: defaultTaxYear,
        });
      }
    }

    if (client.complianceApplicability?.GSTR_9C) {
      const autoIdGstr9c = `tsk-auto-${client.id}-gstr9c`;
      const titleGstr9c = 'GSTR-9C Reconciliation Statement & Audit Certification';
      const existsGstr9c = hasTaskOrDeleted(autoIdGstr9c, titleGstr9c, t =>
        (t.title || '').toUpperCase().includes('GSTR-9C')
      );
      if (!existsGstr9c) {
        created.push({
          id: autoIdGstr9c,
          clientId: client.id,
          clientName: client.tradeName,
          title: titleGstr9c,
          category: 'GST',
          frequency: 'YEARLY',
          dueDayOrDate: '26',
          dueDate: '2026-12-31',
          status: 'PENDING',
          assignedTeamId: staffId,
          assignedTeamName: staffName,
          priority: 'HIGH',
          financialYear: defaultTaxYear,
        });
      }
    }
  }

  // 3. PAN Column -> Income Tax Return (ITR) Compliance Task
  if (hasPan) {
    const autoIdItr = `tsk-auto-${client.id}-itr`;
    const titleItr = 'Income Tax Return (ITR) Annual Filing';
    const existsItr = hasTaskOrDeleted(autoIdItr, titleItr, t => {
      const cat = (t.category || '').toUpperCase();
      const ttl = (t.title || '').toUpperCase();
      return cat === 'INCOME_TAX' || ttl.includes('ITR') || ttl.includes('INCOME TAX RETURN');
    });
    if (!existsItr) {
      created.push({
        id: autoIdItr,
        clientId: client.id,
        clientName: client.tradeName,
        title: titleItr,
        category: 'INCOME_TAX',
        frequency: 'YEARLY',
        dueDayOrDate: '26',
        dueDate: '2026-07-31',
        status: 'PENDING',
        assignedTeamId: staffId,
        assignedTeamName: staffName,
        priority: 'HIGH',
        financialYear: defaultTaxYear,
      });
    }
  }

  // 4. VAT Column -> VAT Compliance Tasks
  if (hasVat) {
    const autoIdVatQ = `tsk-auto-${client.id}-vat-q`;
    const titleVatQ = 'VAT Quarterly Return Filing';
    const existsVatQ = hasTaskOrDeleted(autoIdVatQ, titleVatQ, t =>
      (t.title || '').toUpperCase().includes('VAT') && (t.frequency === 'QUARTERLY' || (t.title || '').toUpperCase().includes('QUARTERLY'))
    );
    if (!existsVatQ) {
      created.push({
        id: autoIdVatQ,
        clientId: client.id,
        clientName: client.tradeName,
        title: titleVatQ,
        category: 'VAT',
        frequency: 'QUARTERLY',
        dueDayOrDate: '25',
        dueDate: '2026-10-30',
        status: 'PENDING',
        assignedTeamId: staffId,
        assignedTeamName: staffName,
        priority: 'HIGH',
        financialYear: defaultTaxYear,
      });
    }

    const autoIdVatM = `tsk-auto-${client.id}-vat-m`;
    const titleVatM = 'Monthly VAT Tax Payment & Challan Deposit';
    const existsVatM = hasTaskOrDeleted(autoIdVatM, titleVatM, t =>
      (t.title || '').toUpperCase().includes('VAT') && (t.frequency === 'MONTHLY' || (t.title || '').toUpperCase().includes('MONTHLY'))
    );
    if (!existsVatM) {
      created.push({
        id: autoIdVatM,
        clientId: client.id,
        clientName: client.tradeName,
        title: titleVatM,
        category: 'VAT',
        frequency: 'MONTHLY',
        dueDayOrDate: '5',
        dueDate: '2026-09-10',
        status: 'PENDING',
        assignedTeamId: staffId,
        assignedTeamName: staffName,
        priority: 'HIGH',
        financialYear: defaultTaxYear,
      });
    }
  }

  return created;
}

export function formatTurnoverShort(amount?: number | null): string {
  if (amount === undefined || amount === null || isNaN(amount) || amount <= 0) return '';
  if (amount >= 1_00_00_000) {
    const cr = amount / 1_00_00_000;
    return `₹${Number(cr.toFixed(2))} Cr`;
  }
  if (amount >= 1_00_000) {
    const lac = amount / 1_00_000;
    return `₹${Number(lac.toFixed(2))} L`;
  }
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export function parseNaturalTurnoverToRupees(rawText: string | number): number | null {
  if (typeof rawText === 'number') {
    return !isNaN(rawText) && rawText >= 0 ? rawText : null;
  }
  const s = (rawText || '').toString().trim().toLowerCase().replace(/,/g, '');
  if (!s) return null;

  const crMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:crore|crores|cr|c)\b/i);
  if (crMatch) {
    return Math.round(parseFloat(crMatch[1]) * 1_00_00_000);
  }

  const lakhMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:lakh|lakhs|lac|lacs|l)\b/i);
  if (lakhMatch) {
    return Math.round(parseFloat(lakhMatch[1]) * 1_00_000);
  }

  const kMatch = s.match(/(\d+(?:\.\d+)?)\s*(?:thousand|hazar|k)\b/i);
  if (kMatch) {
    return Math.round(parseFloat(kMatch[1]) * 1_000);
  }

  const numMatch = s.match(/(\d+(?:\.\d+)?)/);
  if (numMatch) {
    const val = parseFloat(numMatch[1]);
    return !isNaN(val) ? Math.round(val) : null;
  }
  return null;
}

/**
 * CA CompliBot AI Turnover-Based Compliance Applicability Engine:
 * - Turnover >= 5 Crore (₹5,00,00,000): E_INVOICE = ON, GSTR_9C = ON (else OFF)
 * - Turnover >= 2 Crore (₹2,00,00,000): GSTR_9 = ON (else OFF)
 * - Turnover >= 1 Crore (₹1,00,00,000): TDS = ON, AUDIT = ON (else OFF unless TAN/Corporate)
 * - Turnover >= 6 Crore (₹6,00,00,000) & Last Year IT Paid < ₹1 Lakh: RULE_86B = ON (else OFF)
 * - Turnover >= 40 Lakh (₹40,00,000) or GSTIN exists: GST = ON
 */
export function computeTurnoverComplianceApplicability(
  turnoverRupees: number | undefined | null,
  client?: Partial<Client> | null,
  lastYearItPaid?: number | null
): {
  applicability: ClientComplianceApplicability;
  onList: ComplianceApplicabilityKey[];
  offList: ComplianceApplicabilityKey[];
  explanation: string[];
} {
  const hasPan = hasValidPan(client?.pan);
  const hasGst = hasValidGstin(client?.gstin);
  const hasTan = hasValidTan(client?.tan);
  const hasVat = hasValidVat(client?.vatNumber);
  const isCorp = client?.category === 'PVT_LTD' || client?.category === 'LLP';
  const turnover = typeof turnoverRupees === 'number' && !isNaN(turnoverRupees) ? turnoverRupees : 0;
  const itPaid = typeof lastYearItPaid === 'number' && !isNaN(lastYearItPaid)
    ? lastYearItPaid
    : (client?.previousYearIncomeTaxPaid || 0);

  const isAbove5Cr = turnover >= 5_00_00_000;
  const isAbove2Cr = turnover >= 2_00_00_000;
  const isAbove1Cr = turnover >= 1_00_00_000;
  const isAbove6Cr = turnover >= 6_00_00_000;
  const isAbove40L = turnover >= 40_00_000;

  const applicability: ClientComplianceApplicability = {
    AUDIT: isAbove1Cr || isCorp,
    GST: hasGst || isAbove40L,
    GSTR_9: isAbove2Cr,
    GSTR_9C: isAbove5Cr,
    TDS: isAbove1Cr || hasTan,
    ITR: hasPan || turnover > 0,
    VAT: hasVat,
    E_INVOICE: isAbove5Cr,
    RCM: isAbove5Cr || (hasGst && isCorp),
    RULE_86B: isAbove6Cr && itPaid < 1_00_000,
  };

  const explanation: string[] = [];
  if (isAbove5Cr) {
    explanation.push(`Turnover ${formatTurnoverShort(turnover)} (≥ ₹5 Cr) → E-INVOICE [ON], GSTR-9C [ON], RCM [ON]`);
  } else {
    explanation.push(`Turnover ${formatTurnoverShort(turnover) || '₹0'} (< ₹5 Cr) → E-INVOICE [OFF], GSTR-9C [OFF]`);
  }

  if (isAbove2Cr) {
    explanation.push(`Turnover ≥ ₹2 Cr → GSTR-9 Annual Return [ON]`);
  } else {
    explanation.push(`Turnover < ₹2 Cr → GSTR-9 Annual Return [OFF]`);
  }

  if (isAbove1Cr) {
    explanation.push(`Turnover ≥ ₹1 Cr → TDS [ON] & Tax Audit 44AB [ON]`);
  } else {
    explanation.push(`Turnover < ₹1 Cr → TDS [${hasTan ? 'ON (TAN Saved)' : 'OFF'}], Audit [${isCorp ? 'ON (Corporate)' : 'OFF'}]`);
  }

  if (isAbove6Cr) {
    if (itPaid >= 1_00_000) {
      explanation.push(`Income Tax Paid ${formatTurnoverShort(itPaid)} (≥ ₹1 Lakh) → Rule 86B Exempt [OFF]`);
    } else {
      explanation.push(`Turnover ≥ ₹6 Cr & IT Paid < ₹1 Lakh → Rule 86B [ON]`);
    }
  }

  const allKeys: ComplianceApplicabilityKey[] = ['AUDIT', 'GST', 'GSTR_9', 'GSTR_9C', 'TDS', 'ITR', 'VAT', 'E_INVOICE', 'RCM', 'RULE_86B'];
  const onList = allKeys.filter(k => Boolean(applicability[k]));
  const offList = allKeys.filter(k => !applicability[k]);

  return { applicability, onList, offList, explanation };
}

export function resolveClientApplicability(client?: Partial<Client> | null): ClientComplianceApplicability {
  const hasPan = hasValidPan(client?.pan);
  const hasGst = hasValidGstin(client?.gstin);
  const hasTan = hasValidTan(client?.tan);
  const hasVat = hasValidVat(client?.vatNumber);
  const isCorp = client?.category === 'PVT_LTD' || client?.category === 'LLP';
  const turnover = typeof client?.previousYearTurnover === 'number' && client.previousYearTurnover > 0
    ? client.previousYearTurnover
    : 0;

  // If client has Previous Year Turnover entered, CA CompliBot AI rules auto-compute applicability
  // while still allowing manual overrides if explicitly present on complianceApplicability
  if (turnover > 0) {
    const auto = computeTurnoverComplianceApplicability(turnover, client, client?.previousYearIncomeTaxPaid).applicability;
    return {
      AUDIT: auto.AUDIT,
      GST: auto.GST || Boolean(client?.complianceApplicability?.GST),
      GSTR_9: auto.GSTR_9,
      GSTR_9C: auto.GSTR_9C,
      TDS: auto.TDS,
      ITR: auto.ITR,
      VAT: auto.VAT || Boolean(client?.complianceApplicability?.VAT),
      E_INVOICE: auto.E_INVOICE,
      RCM: auto.RCM || Boolean(client?.complianceApplicability?.RCM),
      RULE_86B: auto.RULE_86B,
    };
  }

  if (client?.complianceApplicability) {
    return {
      AUDIT: !!client.complianceApplicability.AUDIT,
      GST: client.complianceApplicability.GST !== undefined ? (!!client.complianceApplicability.GST || hasGst) : hasGst,
      GSTR_9: hasGst ? (client.complianceApplicability.GSTR_9 !== undefined ? !!client.complianceApplicability.GSTR_9 : false) : false,
      GSTR_9C: hasGst ? (client.complianceApplicability.GSTR_9C !== undefined ? !!client.complianceApplicability.GSTR_9C : false) : false,
      TDS: client.complianceApplicability.TDS !== undefined ? (!!client.complianceApplicability.TDS || hasTan) : hasTan,
      ITR: client.complianceApplicability.ITR !== undefined ? (!!client.complianceApplicability.ITR || hasPan) : hasPan,
      VAT: client.complianceApplicability.VAT !== undefined ? (!!client.complianceApplicability.VAT || hasVat) : hasVat,
      E_INVOICE: !!client.complianceApplicability.E_INVOICE,
      RCM: !!client.complianceApplicability.RCM,
      RULE_86B: !!client.complianceApplicability.RULE_86B,
    };
  }

  return {
    AUDIT: isCorp && hasPan,
    GST: hasGst,
    GSTR_9: false,
    GSTR_9C: false,
    TDS: hasTan,
    ITR: hasPan,
    VAT: hasVat,
    E_INVOICE: false,
    RCM: false,
    RULE_86B: false,
  };
}
