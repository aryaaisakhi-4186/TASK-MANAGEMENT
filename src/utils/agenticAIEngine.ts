import { extractDocumentDataDirectly, extractBinaryPdfText, parseRawTextToClientData } from '../services/documentOCRService';
import { Client, TaskItem, ExtraWorkItem, UserProfile, ComplianceCategory, ClientCategory, AIMemoryItem } from '../types';
import { StorageService } from '../services/storage';
import { detectEntityCategoryFromPANAndGSTIN } from './masterImportExport';
import { callClientGeminiAI, AppContextData } from '../services/clientAIService';
import {
  computeTurnoverComplianceApplicability,
  formatTurnoverShort,
  parseNaturalTurnoverToRupees,
  COMPLIANCE_APPLICABILITY_ITEMS,
  resolveClientApplicability,
  computeNextCycleDueDate,
  isTaskRepeated
} from './complianceApplicability';

export interface AgenticAction {
  type: 
    | 'PREVIEW_CLIENT'
    | 'CREATE_CLIENT' 
    | 'UPDATE_CLIENT'
    | 'STORE_VAULT'
    | 'IMPORT_TEAM'
    | 'CREATE_TASK' 
    | 'UPDATE_TASK_STATUS'
    | 'AUTO_REPEAT_TASKS'
    | 'RECORD_EXTRA_WORK' 
    | 'OFFICE_SHIFT' 
    | 'CREATE_FOLDER' 
    | 'ADD_TEAM_MEMBER' 
    | 'SEND_REMINDER' 
    | 'LEARN_MEMORY'
    | 'INFO_SUMMARY';
  title: string;
  description: string;
  data: any;
  executed: boolean;
  targetTab?: string;
}

export interface AgenticResponse {
  replyText: string;
  action?: AgenticAction;
}

// Check PAN Format: 5 uppercase letters + 4 digits + 1 uppercase letter
export const isValidPAN = (pan?: string): boolean => {
  if (!pan) return false;
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan.trim().toUpperCase());
};

// Check GSTIN Format: 2 digits + 10-char PAN + 1 char + Z + 1 char
export const isValidGSTIN = (gstin?: string): boolean => {
  if (!gstin) return false;
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(gstin.trim().toUpperCase());
};

// Accurate PDF Text Extractor using Server Endpoint (pdf-parse & Gemini OCR)
export const extractPdfTextFromServer = async (file: File): Promise<string> => {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const base64Data = (reader.result as string).split(',')[1];
        const res = await fetch('/api/reports/parse-pdf-text', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pdfBase64: base64Data, filename: file.name })
        });

        if (res.ok) {
          const data = await res.json();
          resolve(data.rawText || '');
        } else {
          resolve('');
        }
      } catch (err) {
        console.warn('PDF server parse error:', err);
        resolve('');
      }
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
};

// Intelligent GST / Tax Document Field Parser
export const parseDocumentTextToClient = (rawText: string, fileName?: string): Partial<Client> => {
  const text = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const gstinMatch = text.match(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z])\b/i);
  const gstin = gstinMatch ? gstinMatch[1].toUpperCase() : undefined;

  let pan: string | undefined = undefined;
  if (gstin && gstin.length === 15) {
    pan = gstin.substring(2, 12);
  } else {
    const panMatch = text.match(/\b([A-Z]{5}[0-9]{4}[A-Z])\b/i);
    if (panMatch) pan = panMatch[1].toUpperCase();
  }

  let tan: string | undefined = undefined;
  const tanMatch = text.match(/\bTAN\s*[:\-\n]*\s*([A-Z]{4}[0-9]{5}[A-Z])\b/i);
  if (tanMatch && tanMatch[1].toUpperCase() !== pan) {
    tan = tanMatch[1].toUpperCase();
  }

  let legalName = '';
  const legalNamePatterns = [
    /(?:1\.?\s*)?Legal\s*Name(?:\s*of\s*Business)?[\s:\-\n]+([^\n]+)/i,
    /Name\s*of\s*(?:the)?\s*Enterprise[\s:\-\n]+([^\n]+)/i,
    /M\/s\.?\s*([^\n,]+)/i
  ];
  for (const pat of legalNamePatterns) {
    const match = text.match(pat);
    if (match && match[1]?.trim().length > 2 && !match[1].toLowerCase().includes('trade name')) {
      legalName = match[1].trim().replace(/^[:\-\s]+/, '').replace(/[;,.]*$/, '').trim();
      break;
    }
  }

  let tradeName = '';
  const tradeNamePatterns = [
    /(?:2\.?\s*)?Trade\s*Name(?:,\s*if\s*any)?[\s:\-\n]+([^\n]+)/i,
    /Trade\s*Name[\s:\-\n]+([^\n]+)/i
  ];
  for (const pat of tradeNamePatterns) {
    const match = text.match(pat);
    if (match && match[1]?.trim().length > 2 && !match[1].toLowerCase().includes('constitution')) {
      const candidate = match[1].trim().replace(/^[:\-\s]+/, '').replace(/[;,.]*$/, '').trim();
      if (candidate && candidate.toUpperCase() !== 'NA' && candidate.toUpperCase() !== 'N/A' && candidate !== '-') {
        tradeName = candidate;
        break;
      }
    }
  }

  if (!tradeName && legalName) tradeName = legalName;
  if (!legalName && tradeName) legalName = tradeName;
  if (!tradeName && fileName) {
    const cleanFile = fileName.replace(/\.(pdf|png|jpg|jpeg|xlsx|csv)$/i, '').replace(/[_-]/g, ' ').trim();
    if (cleanFile.length > 3 && !cleanFile.toLowerCase().includes('scan') && !cleanFile.toLowerCase().includes('document')) {
      tradeName = cleanFile;
      legalName = cleanFile;
    }
  }

  const constMatch = text.match(/(?:3\.?\s*)?Constitution\s*of\s*Business[\s:\-\n]+([^\n]+)/i);
  const rawConst = constMatch ? constMatch[1] : '';
  const category: ClientCategory = detectEntityCategoryFromPANAndGSTIN(pan, gstin, tradeName, legalName, rawConst);

  let formationDate = '';
  const datePatterns = [
    /(?:5\.?\s*)?Date\s*of\s*Liability[\s:\-\n]+(\d{2}[\/\-]\d{2}[\/\-]\d{4})/i,
    /Period\s*of\s*Validity[\s:\-\n]*From[\s:\-\n]+(\d{2}[\/\-]\d{2}[\/\-]\d{4})/i,
    /Date\s*of\s*(?:Incorporation|Registration|Formation)[\s:\-\n]+(\d{2}[\/\-]\d{2}[\/\-]\d{4}|\d{4}[\/\-]\d{2}[\/\-]\d{2})/i
  ];
  for (const pat of datePatterns) {
    const match = text.match(pat);
    if (match && match[1]) {
      const raw = match[1].trim();
      if (raw.includes('/')) {
        const parts = raw.split('/');
        formationDate = parts.length === 3 && parts[2].length === 4 
          ? `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}` 
          : raw;
      } else {
        formationDate = raw;
      }
      break;
    }
  }

  let contactPerson = '';
  const contactPatterns = [
    /(?:Name\s*of\s*(?:the)?\s*(?:Authorized\s*Signatory|Proprietor|Director|Partner))[\s:\-\n]+([A-Za-z\s.]{3,40})(?=\n|$)/i,
    /(?:Proprietor|Director|Partner)[\s:\-\n]+([A-Za-z\s.]{3,40})(?=\n|$)/i
  ];
  for (const pat of contactPatterns) {
    const match = text.match(pat);
    if (match && match[1]?.trim().length > 2 && !match[1].toLowerCase().includes('date') && !match[1].toLowerCase().includes('place')) {
      contactPerson = match[1].trim();
      break;
    }
  }

  const phoneMatch = text.match(/(?:\+91[\-\s]?)?([6-9]\d{9})/);
  const phone = phoneMatch ? `+91 ${phoneMatch[1]}` : '';

  const emailMatch = text.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  const email = emailMatch ? emailMatch[1].toLowerCase() : '';

  return {
    tradeName: tradeName || '',
    legalName: legalName || tradeName || '',
    pan: pan || '',
    gstin: gstin || '',
    tan: tan || '',
    category,
    status: 'ACTIVE',
    contactPerson: contactPerson || '',
    phone: phone || '',
    email: email || '',
    formationDate: formationDate || '',
    assignedTeamName: '',
    googleDriveFolderId: '',
    googleDriveFolderUrl: ''
  };
};

// Robust Fuzzy & Token Matcher to find any Client from natural query
export const findBestMatchingClient = (query: string, clients: Client[]): { client: Client; score: number } | null => {
  const qClean = query.toLowerCase().replace(/[^a-z0-9\s]/g, ' ');
  const stopWords = new Set([
    'batao', 'dikhao', 'profile', 'details', 'poori', 'karo', 'hai', 'hain', 'status', 'kya', 'info', 
    'check', 'ka', 'ki', 'ke', 'aur', 'ko', 'par', 'se', 'the', 'for', 'about', 'show', 'give', 
    'me', 'please', 'sir', 'madam', 'search', 'find', 'view', 'full', 'all', 'information',
    'extra', 'work', 'tracker', 'fee', 'total', 'payable', 'jod', 'do', 'add', 'provisional', 'balance', 'sheet',
    'turnover', 'crore', 'cr', 'lakh', 'lac', 'income', 'tax', 'paid', 'compliance', 'applicability', 'set', 'auto', 'on', 'off', 'einvoice', 'invoice'
  ]);
  const qTokens = qClean.split(/\s+/).filter(w => w.length >= 2 && !stopWords.has(w));

  if (qTokens.length === 0 && query.trim().length < 3) return null;

  let bestClient: Client | null = null;
  let highestScore = 0;

  for (const c of clients) {
    let score = 0;
    const tName = c.tradeName.toLowerCase();
    const lName = (c.legalName || '').toLowerCase();
    const pan = (c.pan || '').toLowerCase();
    const gstin = (c.gstin || '').toLowerCase();
    const contact = (c.contactPerson || '').toLowerCase();
    const phone = (c.phone || '').replace(/\D/g, '');

    // Full name direct containment
    if (query.toLowerCase().includes(tName) || (lName && query.toLowerCase().includes(lName))) {
      score += 150;
    }

    // Direct PAN / GSTIN match
    if (pan && pan.length === 10 && query.toLowerCase().includes(pan)) score += 120;
    if (gstin && gstin.length >= 10 && query.toLowerCase().includes(gstin)) score += 120;

    // Token matching
    let matchedTokenCount = 0;
    for (const token of qTokens) {
      if (tName.includes(token)) {
        score += 35;
        matchedTokenCount++;
      } else if (lName.includes(token)) {
        score += 25;
        matchedTokenCount++;
      } else if (contact.includes(token)) {
        score += 20;
        matchedTokenCount++;
      } else if (pan.includes(token)) {
        score += 35;
        matchedTokenCount++;
      } else if (token.length >= 4 && phone.includes(token)) {
        score += 40;
        matchedTokenCount++;
      }
    }

    // Boost if multiple tokens matched
    if (matchedTokenCount >= 2) {
      score += matchedTokenCount * 30;
    }

    if (score > highestScore) {
      highestScore = score;
      bestClient = c;
    }
  }

  return (bestClient && highestScore >= 20) ? { client: bestClient, score: highestScore } : null;
};

// 3. Human-like Conversational & Action NLP Processor
export const processAgenticCommand = async (
  prompt: string,
  contextData: AppContextData,
  chatHistory: Array<{ sender: 'user' | 'bot'; text: string }> = []
): Promise<AgenticResponse> => {
  const q = prompt.trim();
  const lower = q.toLowerCase();

  // =========================================================================
  // 1. DIRECT ACTION RECOGNITION (COMMANDS TO EXECUTE IN APP)
  // =========================================================================

  // Action A0: CA CompliBot AI Turnover-Based Auto Compliance Switch & Income Tax Paid Update
  // Examples:
  // - "Rakhi Agency ka turnover 6 crore kar do"
  // - "Balaji Filling Station ka FY 2025-26 turnover 1.2 crore aur income tax paid 1.5 lakh set karo"
  // - "Sabhi clients ki compliance applicability turnover ke base par auto setup karo"
  if (
    lower.includes('turnover') ||
    lower.includes('turn over') ||
    lower.includes('income tax paid') ||
    lower.includes('tax paid') ||
    (lower.includes('compliance') && (lower.includes('auto') || lower.includes('turnover') || lower.includes('crore') || lower.includes('cr') || lower.includes('lakh'))) ||
    ((lower.includes('crore') || /\b\d+(?:\.\d+)?\s*cr\b/i.test(q)) && !lower.includes('extra work'))
  ) {
    // Check if user wants bulk auto-sync across all clients with turnover
    const isBulkSync =
      (lower.includes('sabhi') || lower.includes('all client') || lower.includes('sare client') || lower.includes('bulk')) &&
      (lower.includes('turnover') || lower.includes('compliance') || lower.includes('auto'));

    if (isBulkSync) {
      const clientsWithTo = contextData.clients.filter(c => typeof c.previousYearTurnover === 'number' && c.previousYearTurnover > 0);
      if (clientsWithTo.length === 0) {
        return {
          replyText: `🤖 **CA CompliBot AI — Turnover Compliance Engine:**\n\nNo clients have a Previous Year Turnover saved yet. You can set any client's turnover directly in chat, for example:\n• *"Set Rakhi Agency turnover to 6 crore"* (E-Invoice, GSTR-9C, GSTR-9, TDS, Audit → **ON**)\n• *"Set Balaji Filling Station turnover to 1.2 crore"* (TDS, Audit → **ON** | E-Invoice → **OFF**)\n• *"Set Kamakhya Filling Station turnover to 50 lakh"* (E-Invoice, GSTR-9, TDS → **OFF**)`
        };
      }

      const bulkClientUpdates = clientsWithTo.map(c => {
        const computed = computeTurnoverComplianceApplicability(c.previousYearTurnover, c, c.previousYearIncomeTaxPaid);
        return {
          id: c.id,
          tradeName: c.tradeName,
          turnover: c.previousYearTurnover,
          updates: {
            complianceApplicability: computed.applicability
          },
          onList: computed.onList
        };
      });

      const summaryLines = bulkClientUpdates.slice(0, 8).map((u, idx) =>
        `${idx + 1}. **${u.tradeName}** (${formatTurnoverShort(u.turnover)}) → 🟢 ON: \`${u.onList.join(', ')}\``
      ).join('\n');

      return {
        replyText: `🤖 **CA CompliBot AI — Bulk Turnover Compliance Auto-Sync Complete!**\n\nI have automatically updated Compliance Applicability for **${bulkClientUpdates.length} clients** based on their Previous Year Turnover:\n\n${summaryLines}\n\n**Applied Statutory Threshold Rules:**\n• **≥ ₹5 Crore:** E-INVOICE [ON], GSTR-9C [ON]\n• **≥ ₹2 Crore:** GSTR-9 Annual Return [ON]\n• **≥ ₹1 Crore:** TDS [ON] & Tax Audit 44AB [ON]\n• **Below Threshold:** Automatic [OFF]`,
        action: {
          type: 'UPDATE_CLIENT',
          title: `🤖 Auto-Synced ${bulkClientUpdates.length} Clients by Turnover`,
          description: `E-Invoice (≥5Cr), GSTR-9 (≥2Cr), TDS & Audit (≥1Cr) automatically switched ON/OFF`,
          data: { bulkClientUpdates },
          executed: false,
          targetTab: 'clients'
        }
      };
    }

    const match = findBestMatchingClient(q, contextData.clients);
    const targetClient = match ? match.client : contextData.clients[0];

    if (targetClient) {
      // Extract Financial Year if mentioned (e.g. 2025-26, 2024-25)
      const fyMatch = q.match(/\b(20\d{2}\s*-\s*\d{2,4})\b/);
      const detectedFy = fyMatch ? `FY ${fyMatch[1].replace(/\s+/g, '')}` : (targetClient.turnoverFinancialYear || 'FY 2025-26');

      // Extract Turnover and/or Income Tax Paid from query
      let newTurnover = targetClient.previousYearTurnover || 0;
      let newItPaid = targetClient.previousYearIncomeTaxPaid || 0;

      // Check if query has specific turnover clause and income tax clause
      const itPaidClauseMatch = q.match(/(?:income\s*tax(?:\s*paid)?|tax\s*paid|it\s*paid)[^0-9]*(\d+(?:\.\d+)?\s*(?:crore|cr|lakh|lac|thousand|k)?)/i);
      if (itPaidClauseMatch && itPaidClauseMatch[1]) {
        const parsedIt = parseNaturalTurnoverToRupees(itPaidClauseMatch[1]);
        if (parsedIt !== null) newItPaid = parsedIt;
      }

      // Remove FY and IT paid clause before parsing turnover so numbers don't collide
      let textForTurnover = q.replace(/\b20\d{2}\s*-\s*\d{2,4}\b/g, '');
      if (itPaidClauseMatch) {
        textForTurnover = textForTurnover.replace(itPaidClauseMatch[0], '');
      }

      const turnoverClauseMatch = textForTurnover.match(/(?:turnover|turn\s*over|to|sale|gross)?[^0-9]*(\d+(?:\.\d+)?\s*(?:crore|crores|cr|lakh|lakhs|lac|lacs|thousand|k)?)/i);
      if (turnoverClauseMatch && turnoverClauseMatch[1] && (lower.includes('turnover') || lower.includes('crore') || lower.includes('cr') || lower.includes('lakh') || lower.includes('lac'))) {
        let rawToStr = turnoverClauseMatch[1].trim();
        // If user just wrote "5.5" without unit but mentioned crore in sentence
        if (!/[a-z]/i.test(rawToStr)) {
          if (lower.includes('crore') || /\bcr\b/i.test(lower)) rawToStr += ' crore';
          else if (lower.includes('lakh') || lower.includes('lac')) rawToStr += ' lakh';
        }
        const parsedTo = parseNaturalTurnoverToRupees(rawToStr);
        if (parsedTo !== null && parsedTo > 0) {
          newTurnover = parsedTo;
        }
      }

      const computed = computeTurnoverComplianceApplicability(newTurnover, targetClient, newItPaid);
      const onLabels = COMPLIANCE_APPLICABILITY_ITEMS.filter(i => computed.applicability[i.key]).map(i => `🟢 **${i.label} [ON]**`).join(' • ');
      const offLabels = COMPLIANCE_APPLICABILITY_ITEMS.filter(i => !computed.applicability[i.key]).map(i => `🔴 ${i.label} [OFF]`).join(' • ');

      const updatedPayload: Partial<Client> & { id: string } = {
        id: targetClient.id,
        previousYearTurnover: newTurnover > 0 ? newTurnover : undefined,
        turnoverFinancialYear: detectedFy,
        previousYearIncomeTaxPaid: newItPaid > 0 ? newItPaid : undefined,
        incomeTaxPaidYear: `${detectedFy}`,
        complianceApplicability: computed.applicability
      };

      return {
        replyText: `🤖 **CA CompliBot AI — Turnover & Compliance Auto-Switch Executed!**\n\n` +
          `🏢 **Client:** **${targetClient.tradeName}** (PAN: \`${targetClient.pan}\`)\n` +
          `📊 **Previous Year Turnover (${detectedFy}):** **${newTurnover > 0 ? `${formatTurnoverShort(newTurnover)} (₹${newTurnover.toLocaleString('en-IN')})` : 'Not Set'}**\n` +
          `💰 **Last Year Income Tax Paid:** **${newItPaid > 0 ? `₹${newItPaid.toLocaleString('en-IN')} (${formatTurnoverShort(newItPaid)})` : '₹0'}**\n\n` +
          `⚡ **Automatic Compliance Applicability Buttons Updated:**\n` +
          `• **Turned ON:** ${onLabels || 'None'}\n` +
          `• **Turned OFF:** ${offLabels || 'None'}\n\n` +
          `⚖️ **AI Statutory Rules Applied:**\n` +
          computed.explanation.map(line => `  • ${line}`).join('\n'),
        action: {
          type: 'UPDATE_CLIENT',
          title: `🤖 Compliance Auto-Set: ${targetClient.tradeName} (${formatTurnoverShort(newTurnover) || 'Updated'})`,
          description: `ON: ${COMPLIANCE_APPLICABILITY_ITEMS.filter(i => computed.applicability[i.key]).map(i => i.label).join(', ')}`,
          data: updatedPayload,
          executed: false,
          targetTab: 'clients'
        }
      };
    }
  }

  // Action A: Record Financial Extra Work / Ad-hoc Billing (e.g. "cloud wave ka extra work provisional balance sheet ki fee total 10000 payable jod do")
  if (
    (lower.includes('extra work') || lower.includes('extra billing') || lower.includes('ad-hoc') || lower.includes('provisional balance sheet') || lower.includes('balance sheet') || lower.includes('cma') || lower.includes('notice reply') || lower.includes('project report') || (lower.includes('fee') && (lower.includes('jod') || lower.includes('add') || lower.includes('record')))) &&
    (lower.includes('jod') || lower.includes('add') || lower.includes('record') || lower.includes('create') || lower.includes('banao') || lower.includes('payable') || lower.includes('tracker') || /\b\d{3,7}\b/.test(q))
  ) {
    const match = findBestMatchingClient(q, contextData.clients);
    const targetClient = match ? match.client : contextData.clients[0];

    if (targetClient) {
      // Extract Fee Amount
      const feeMatch = q.match(/(?:rs\.?|inr|₹|amount|fee|total|payable)?\s*(\d{3,7})/i);
      const agreedFee = feeMatch ? parseInt(feeMatch[1], 10) : 10000;

      // Extract / Infer Assignment Title
      let taskTitle = 'Advisory & Financial Consulting Working';
      let category = 'Advisory & ROC';

      if (lower.includes('provisional balance sheet')) {
        taskTitle = 'Provisional Balance Sheet & Financial Statements';
        category = 'Accounting & CMA';
      } else if (lower.includes('balance sheet')) {
        taskTitle = 'Balance Sheet & Final Accounts Preparation';
        category = 'Accounting & CMA';
      } else if (lower.includes('cma') || lower.includes('project report')) {
        taskTitle = 'Bank CMA Data & Loan Project Report';
        category = 'Banking & Finance';
      } else if (lower.includes('notice') || lower.includes('scrutiny')) {
        taskTitle = 'GST / Income Tax Scrutiny Notice Reply';
        category = 'Litigation & Notice';
      } else if (lower.includes('roc') || lower.includes('mca')) {
        taskTitle = 'MCA ROC Compliance & Filing Working';
        category = 'ROC & Corporate';
      }

      const extraWorkData: Partial<ExtraWorkItem> = {
        clientId: targetClient.id,
        clientName: targetClient.tradeName,
        taskTitle,
        category,
        agreedFee,
        advanceReceived: 0,
        balanceDue: agreedFee,
        status: 'PENDING',
        assignedTeamName: targetClient.assignedTeamName || contextData.team[0]?.name || 'Assigned Staff',
        createdDate: new Date().toISOString().split('T')[0],
        targetCompletionDate: new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0]
      };

      return {
        replyText: `I have added **${extraWorkData.taskTitle}** for **${extraWorkData.clientName}** with a fee of ₹${extraWorkData.agreedFee?.toLocaleString('en-IN')} to the **Extra Work Tracker**!

• **Client:** ${extraWorkData.clientName}
• **Assignment:** ${extraWorkData.taskTitle}
• **Total Agreed Fee:** ₹${extraWorkData.agreedFee?.toLocaleString('en-IN')}
• **Balance Payable:** ₹${extraWorkData.balanceDue?.toLocaleString('en-IN')}
• **Status:** PENDING`,
        action: {
          type: 'RECORD_EXTRA_WORK',
          title: `Extra Work Logged: ₹${extraWorkData.agreedFee?.toLocaleString('en-IN')}`,
          description: `${extraWorkData.taskTitle} for ${extraWorkData.clientName}`,
          data: extraWorkData,
          executed: false,
          targetTab: 'extra-work'
        }
      };
    }
  }

  // Action B: Create New Client
  if (
    (lower.includes('create client') || lower.includes('add client') || lower.includes('naya client') || lower.includes('client banao') || lower.includes('client jodo')) &&
    !lower.includes('task') && !lower.includes('extra work')
  ) {
    const panMatch = q.match(/\b([A-Z]{5}[0-9]{4}[A-Z])\b/i);
    const gstinMatch = q.match(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z])\b/i);
    const pan = panMatch ? panMatch[1].toUpperCase() : (gstinMatch ? gstinMatch[1].substring(2, 12).toUpperCase() : undefined);
    const gstin = gstinMatch ? gstinMatch[1].toUpperCase() : undefined;

    let tradeName = q.replace(/(create|add|naya|new|client|banao|jodo|with|pan|gstin|having|for|ka|ki|ke)/gi, '').trim();
    if (panMatch) tradeName = tradeName.replace(panMatch[0], '').trim();
    if (gstinMatch) tradeName = tradeName.replace(gstinMatch[0], '').trim();

    if (!tradeName || tradeName.length < 3) {
      tradeName = pan ? `Client ${pan}` : 'New Client Enterprise';
    }

    const category = detectEntityCategoryFromPANAndGSTIN(pan, gstin, tradeName);

    const clientData: Partial<Client> = {
      tradeName,
      legalName: tradeName,
      pan: pan || '',
      gstin: gstin || undefined,
      category,
      status: 'ACTIVE',
      contactPerson: '',
      phone: '',
      email: '',
      formationDate: new Date().toISOString().split('T')[0],
      assignedTeamName: contextData.team[0]?.name || 'Assigned Staff',
      googleDriveFolderId: '',
      googleDriveFolderUrl: ''
    };

    return {
      replyText: `I have prepared a new client profile for **"${clientData.tradeName}"**. Please review the live preview below and click **"Confirm & Create Client"**:`,
      action: {
        type: 'PREVIEW_CLIENT',
        title: `Preview: ${clientData.tradeName}`,
        description: `PAN: ${clientData.pan || 'Pending'} • Type: ${clientData.category}`,
        data: clientData,
        executed: false,
        targetTab: 'clients'
      }
    };
  }

  // Action C0: Auto-Setup Repeated Compliance Tasks for Next Statutory Due Date
  if (
    (lower.includes('next due') || lower.includes('next cycle') || lower.includes('agla due') || lower.includes('agli due') || lower.includes('repeated task') || lower.includes('repeat task') || lower.includes('recurring task') || lower.includes('vapis setup') || lower.includes('wapas setup')) &&
    (lower.includes('setup') || lower.includes('set') || lower.includes('karo') || lower.includes('auto') || lower.includes('task') || lower.includes('due'))
  ) {
    const repeatedTasks = contextData.tasks.filter(t => isTaskRepeated(t));
    const completedRepeated = repeatedTasks.filter(t => t.status === 'DONE');
    const templates = StorageService.getRecurringTaskTemplates();

    return {
      replyText: `🤖 **CA CompliBot AI — Repeated Compliance Task Memory & Next Due Date Setup!**\n\n` +
        `• **Total Remembered Repeated Tasks:** **${repeatedTasks.length} Tasks** (${templates.length} Custom AI Templates saved in Long-Term Memory)\n` +
        `• **Completed Tasks Ready for Next Due Date Rollover:** **${completedRepeated.length} Tasks**\n\n` +
        (completedRepeated.length > 0
          ? `I have automatically rolled over these **${completedRepeated.length} completed Repeated tasks** to **PENDING** for their **Next Statutory Due Date**:\n` +
            completedRepeated.slice(0, 8).map((t, idx) =>
              `${idx + 1}. **${t.clientName}** — ${t.title} (\`${t.frequency}\`) → Next Due: **${computeNextCycleDueDate(t.dueDate, t.frequency, t.dueDayOrDate)}**`
            ).join('\n')
          : `All **${repeatedTasks.length} Repeated Tasks** are currently active (**PENDING / IN_PROGRESS**) for their current cycle. As soon as any Repeated task is marked **DONE** or reaches its cycle trigger date, it will automatically be set up for the next due date!`),
      action: {
        type: 'AUTO_REPEAT_TASKS',
        title: `🔁 AI Auto-Setup Next Cycle Tasks (${completedRepeated.length} Rolled Over)`,
        description: `Remembering ${repeatedTasks.length} Repeated compliance tasks for automatic next-due-date rollover`,
        data: {},
        executed: false,
        targetTab: 'tasks'
      }
    };
  }

  // Action C: Create Compliance Task (Supports Repeated vs One-Time Mode & AI Memory)
  if (
    (lower.includes('task') || lower.includes('compliance') || lower.includes('gstr') || lower.includes('itr') || lower.includes('tds') || lower.includes('audit')) &&
    (lower.includes('create') || lower.includes('add') || lower.includes('banao') || lower.includes('jodo') || lower.includes('assign') || lower.includes('schedule')) &&
    !lower.includes('extra work')
  ) {
    const match = findBestMatchingClient(q, contextData.clients);
    const targetClient = match ? match.client : contextData.clients[0];

    if (targetClient) {
      let category: ComplianceCategory = 'GST';
      if (lower.includes('tds')) category = 'TDS';
      else if (lower.includes('itr') || lower.includes('income tax')) category = 'INCOME_TAX';
      else if (lower.includes('roc')) category = 'ROC';
      else if (lower.includes('audit')) category = 'AUDIT';

      let taskTitle = `${category} Filing & Compliance Working`;
      if (lower.includes('gstr-3b') || lower.includes('3b')) taskTitle = 'GSTR-3B Monthly Return Filing';
      else if (lower.includes('gstr-1') || lower.includes('gstr1')) taskTitle = 'GSTR-1 Sales Return Filing';
      else if (lower.includes('26q') || lower.includes('tds return')) taskTitle = 'TDS 26Q Quarterly Return Filing';
      else if (lower.includes('itr-6') || lower.includes('itr 6')) taskTitle = 'ITR-6 Corporate Income Tax Return';
      else if (lower.includes('itr-7') || lower.includes('trust')) taskTitle = 'ITR-7 Trust / Society Return';
      else if (lower.includes('tax audit') || lower.includes('44ab')) taskTitle = 'Tax Audit Report Form 3CA-3CD';

      const isOneTime = lower.includes('one time') || lower.includes('one-time') || lower.includes('ek baar') || lower.includes('single');
      const freq = isOneTime
        ? 'ONE_TIME'
        : lower.includes('quarter') || lower.includes('26q')
        ? 'QUARTERLY'
        : lower.includes('year') || lower.includes('annual') || lower.includes('itr') || lower.includes('audit')
        ? 'YEARLY'
        : 'MONTHLY';
      const dueDateStr = new Date(Date.now() + 10 * 86400000).toISOString().split('T')[0];
      const nextDueStr = !isOneTime ? computeNextCycleDueDate(dueDateStr, freq, '15') : undefined;

      const newTaskData: Partial<TaskItem> = {
        clientId: targetClient.id,
        clientName: targetClient.tradeName,
        title: taskTitle,
        category,
        frequency: freq,
        recurrenceMode: isOneTime ? 'ONE_TIME' : 'REPEATED',
        isRecurring: !isOneTime,
        dueDayOrDate: '15',
        dueDate: dueDateStr,
        nextAutoScheduledDate: nextDueStr,
        priority: 'HIGH',
        assignedTeamName: targetClient.assignedTeamName || '',
        financialYear: 'Tax Year 2026-27',
        status: 'PENDING'
      };

      return {
        replyText: `I have scheduled **${newTaskData.title}** for **${newTaskData.clientName}** in **${isOneTime ? '1️⃣ One-Time Mode' : `🔁 Repeated (${freq}) Mode`}**!\n\n` +
          `• **Current Due Date:** ${newTaskData.dueDate}\n` +
          (!isOneTime
            ? `• **🤖 CA CompliBot AI Memory:** Saved in **Recurring Memory**. Once completed, this task will automatically be created again for the next due date (**${nextDueStr}**)!`
            : `• **📌 Mode:** One-Time Task (Will not repeat after completion).`),
        action: {
          type: 'CREATE_TASK',
          title: `Task Added (${isOneTime ? 'One-Time' : 'Repeated ' + freq}): ${newTaskData.title}`,
          description: `Assigned to ${newTaskData.clientName} • ${!isOneTime ? 'Next Auto-Due: ' + nextDueStr : 'One-Time Only'}`,
          data: newTaskData,
          executed: false
        }
      };
    }
  }

  // Action D: Update Task Status
  if (
    (lower.includes('complete') || lower.includes('done') || lower.includes('ho gaya') || lower.includes('khatam') || lower.includes('in progress') || lower.includes('shuru')) &&
    (lower.includes('task') || lower.includes('gst') || lower.includes('tds') || lower.includes('itr') || lower.includes('audit'))
  ) {
    const match = findBestMatchingClient(q, contextData.clients);
    let targetTask = match 
      ? contextData.tasks.find(t => (t.clientId === match.client.id || t.clientName.toLowerCase().includes(match.client.tradeName.toLowerCase())) && (t.status === 'PENDING' || t.status === 'IN_PROGRESS'))
      : contextData.tasks.find(t => t.status === 'PENDING' || t.status === 'IN_PROGRESS');

    if (!targetTask) {
      targetTask = contextData.tasks.find(t => t.status === 'PENDING' || t.status === 'IN_PROGRESS') || contextData.tasks[0];
    }

    const nextStatus = lower.includes('progress') || lower.includes('shuru') ? 'IN_PROGRESS' : 'DONE';

    if (targetTask) {
      return {
        replyText: `I have marked the task "**${targetTask.title}**" for **${targetTask.clientName}** as **${nextStatus}**.`,
        action: {
          type: 'UPDATE_TASK_STATUS',
          title: `Task Updated to ${nextStatus}`,
          description: `${targetTask.title} (${targetTask.clientName})`,
          data: { taskId: targetTask.id, status: nextStatus, taskTitle: targetTask.title, clientName: targetTask.clientName },
          executed: false,
          targetTab: 'tasks'
        }
      };
    }
  }

  // Action E: Office Shift / Attendance
  if (lower.includes('login') || lower.includes('shift in') || lower.includes('punch in') || lower.includes('lunch') || lower.includes('log off') || lower.includes('logoff')) {
    let shiftAction = 'LOGIN';
    let shiftTitle = '🟢 Office Login (Shift IN)';
    let replyMsg = 'Your office check-in (Shift IN) has been recorded. Have a productive day!';

    if (lower.includes('lunch') && (lower.includes('start') || lower.includes('shuru') || lower.includes('on') || lower.includes('le raha') || lower.includes('chala'))) {
      shiftAction = 'LUNCH_START';
      shiftTitle = '🍽️ Lunch Break [ON]';
      replyMsg = 'Your Lunch Break has started. The 45-minute timer is now active!';
    } else if (lower.includes('lunch') && (lower.includes('end') || lower.includes('khatam') || lower.includes('off') || lower.includes('resume') || lower.includes('aagaya'))) {
      shiftAction = 'LUNCH_END';
      shiftTitle = '▶ Lunch Break [OFF]';
      replyMsg = 'Welcome back! Your Lunch Break has been marked complete.';
    } else if (lower.includes('log off') || lower.includes('logoff') || lower.includes('shift out') || lower.includes('chhutti')) {
      shiftAction = 'LOGOFF';
      shiftTitle = '🔴 Office Log-Off (Shift OUT)';
      replyMsg = 'Your Office Shift OUT has been recorded. Have a good evening!';
    }

    return {
      replyText: replyMsg,
      action: {
        type: 'OFFICE_SHIFT',
        title: shiftTitle,
        description: `Recorded for ${contextData.currentUser?.name || 'Staff'}`,
        data: { action: shiftAction },
        executed: false,
        targetTab: 'dashboard'
      }
    };
  }

  // =========================================================================
  // ACTION F: LEARN & REMEMBER RULES INTO LONG-TERM AI MEMORY
  // (e.g. "yaad rakhna CloudWave ka GST filing Amit karega", "meri firm me notice reply ki fee 5000 hoti hai")
  // =========================================================================
  if (
    lower.includes('yaad rakhna') || 
    lower.includes('yaad rakho') || 
    lower.includes('remember this') || 
    lower.includes('remember that') || 
    lower.includes('note kar lo') || 
    lower.includes('ye rule hai') || 
    lower.includes('meri firm ka rule') || 
    lower.includes('rule jod do') || 
    lower.includes('hamesha yaad') ||
    lower.includes('future ke liye') ||
    (lower.includes('rule') && lower.includes('yaad'))
  ) {
    let cleanRule = q
      .replace(/^(yaad rakhna|yaad rakho|remember this|remember that|note kar lo|ye rule hai|meri firm ka rule hai|rule jod do|hamesha yaad rakhna|future ke liye yaad rakhna)s*[:,-]?s*/i, '')
      .trim();

    if (!cleanRule || cleanRule.length < 3) cleanRule = q;

    let category: 'PREFERENCE' | 'CLIENT_RULE' | 'STAFF_RULE' | 'FEE_RULE' | 'GENERAL_NOTE' = 'GENERAL_NOTE';
    let topic = 'Firm Custom Rule';

    if (lower.includes('fee') || lower.includes('billing') || lower.includes('rupaye') || lower.includes('charge') || lower.includes('paisa')) {
      category = 'FEE_RULE';
      topic = 'Billing & Fees Policy';
    } else if (lower.includes('staff') || lower.includes('team') || lower.includes('employee') || lower.includes('assign') || lower.includes('karega') || lower.includes('karegi')) {
      category = 'STAFF_RULE';
      topic = 'Staff Allocation Rule';
    } else {
      const clientMatch = findBestMatchingClient(cleanRule, contextData.clients);
      if (clientMatch) {
        category = 'CLIENT_RULE';
        topic = `Client Rule: ${clientMatch.client.tradeName}`;
      } else {
        category = 'PREFERENCE';
        topic = 'Operational Preference';
      }
    }

    const memoryItem = StorageService.addLearnedMemoryItem({
      category,
      topic,
      content: cleanRule,
      source: 'USER_CHAT'
    });

    return {
      replyText: `I have permanently saved this rule to my **Long-Term Memory**! 🧠✨\n\n` +
        `• **Topic:** ${topic}\n` +
        `• **Rule / Learned Instruction:** "${cleanRule}"\n` +
        `• **Category:** ${category}\n\n` +
        `From now on, I will automatically follow this rule in all future task assignments, billing, and conversations!\n\nYou can click the **🧠 AI Memory** button above anytime to view or edit your saved rules.`,
      action: {
        type: 'LEARN_MEMORY',
        title: `🧠 Rule Learned: ${topic}`,
        description: cleanRule,
        data: memoryItem,
        executed: true,
        targetTab: 'ai-bot'
      }
    };
  }

  // Inquiry: "learned rules", "ai memory", "firm rules"
  if (
    lower.includes('kya yaad') || 
    lower.includes('rules kya') || 
    lower.includes('learned memory') || 
    lower.includes('firm ke rules') || 
    lower.includes('firm rules') ||
    lower.includes('yaad hai kya') ||
    lower.includes('memory dikhao') ||
    lower.includes('show memory')
  ) {
    const memory = StorageService.getLearnedMemory();
    if (memory.length === 0) {
      return {
        replyText: 'No custom rules or memories have been saved yet. You can teach me new rules anytime by saying, for example: "Remember that Amit handles CloudWave GST filings" or "Remember that the minimum fee for notice replies is ₹5,000"!'
      };
    }
    const memList = memory.map((m, i) => `${i + 1}. **[${m.topic}]**: ${m.content} *(Learned: ${m.learnedAt})*`).join('\n');
    return {
      replyText: `🧠 **Here are the ${memory.length} rules and preferences saved in my Long-Term Memory:**\n\n${memList}\n\nI follow all of these rules automatically!`
    };
  }

  // =========================================================================
  // 2. CLIENT-SIDE GEMINI 3.7 FLASH DIRECT INVOCATION (For GitHub Pages & Web)
  // =========================================================================
  try {
    const directGeminiReply = await callClientGeminiAI(q, contextData, chatHistory);
    if (directGeminiReply) {
      return { replyText: directGeminiReply };
    }
  } catch (e) {
    console.warn('Direct client Gemini check note:', e);
  }

  // =========================================================================
  // 3. SERVER BACKEND /api/ai-assist INVOCATION (If running on localhost/server)
  // =========================================================================
  try {
    const res = await fetch('/api/ai-assist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: q,
        appData: {
          clients: contextData.clients,
          tasks: contextData.tasks,
          team: contextData.team,
          extraWork: contextData.extraWork
        }
      })
    });

    if (res.ok) {
      const data = await res.json();
      if (data.reply && data.reply.trim()) {
        return { replyText: data.reply.trim() };
      }
    }
  } catch {
    // Expected on static GitHub Pages
  }

  // =========================================================================
  // 4. NATURAL HUMAN CONVERSATIONAL NLP ENGINE (Instant, Contextual & Empathetic)
  // =========================================================================

  // A. Name, Identity & Introduction Queries (Handles all variations: "tumara name kya hai", "apka naam", "who are you", "tera name", etc.)
  const isNameOrIdentityInquiry = 
    ((lower.includes('name') || lower.includes('naam') || lower.includes('nam')) && (lower.includes('kya') || lower.includes('kaun') || lower.includes('koun') || lower.includes('kon') || lower.includes('batao') || lower.includes('bataye') || lower.includes('tell') || lower.includes('what'))) ||
    lower.includes('who are you') ||
    lower.includes('what is your name') ||
    lower.includes("what's your name") ||
    lower.includes('tum kaun ho') ||
    lower.includes('tum koun ho') ||
    lower.includes('tum kon ho') ||
    lower.includes('aap kaun ho') ||
    lower.includes('aap koun ho') ||
    lower.includes('aap kon ho') ||
    lower.includes('ap kaun ho') ||
    lower.includes('apna intro') ||
    lower.includes('apna parichay') ||
    lower.includes('apne bare me') ||
    lower.includes('apne baare me') ||
    lower.includes('tell me about yourself') ||
    lower.includes('introduce yourself') ||
    lower.includes('who created you') ||
    lower.includes('kisne banaya') ||
    lower.includes('kiski app hai');

  if (isNameOrIdentityInquiry) {
    return {
      replyText: `Hello! My name is **TASK-VAANI Agentic AI Assistant (CA CompliBot)**. 🤖✨

I am your dedicated **AI Practice Manager and Statutory Compliance Assistant**.

**Here is what I can do for you:**
• 📄 **GST / PAN / Bank Statement Reader**: Upload a PDF or Excel file to automatically extract Trade Name, GSTIN, PAN, and bank details and save them cleanly with zero duplicate records.
• 📋 **Statutory Task Matrix**: Create and track GSTR-3B, GSTR-1, PMT-06, TDS 24Q/26Q, Income Tax Returns, and ROC tasks.
• 💰 **Extra Billing**: Say *"Add ₹10,000 provisional balance sheet fee for Client X"* to log it directly in the Extra Work Tracker.
• ⏱️ **Office Shifts & Timers**: Manage office check-in, lunch breaks, and log-off.
• 🔍 **Client & Team Lookups**: Ask for any client's name to view their PAN, GSTIN, mobile number, or pending tasks.
• 🧠 **Long-Term Memory**: Teach me your firm's custom rules and policies, and I will remember them permanently!

Which client or compliance task can I help you with today?`
    };
  }

  // B. What is TASK-VAANI / App Overview Queries
  if (
    lower.includes('task vaani kya') || 
    lower.includes('taskvaani kya') || 
    lower.includes('app kya hai') || 
    lower.includes('ye app kya') || 
    lower.includes('kya software hai') ||
    lower.includes('software ke bare me') ||
    lower.includes('about task vaani') ||
    lower.includes('about this app')
  ) {
    return {
      replyText: `**TASK-VAANI — Statutory Compliance Hub** is a complete practice management platform built for Chartered Accountants, Tax Practitioners, and Compliance Teams.

**5 Key Features:**
1. 📊 **Compliance Matrix**: Live real-time dashboard for monthly, quarterly, and annual statutory due dates across GST, TDS, Income Tax, ROC, and Audit.
2. 🤖 **Autonomous Agentic AI**: PDF/Excel reading, OCR data extraction, automatic task creation, and natural English command support.
3. 📁 **Universal Document Vault**: Client-indexed Google Drive cloud storage for Bank Statements, Invoices, and Scrutiny Notices (DRC-01, ASMT-10).
4. 👥 **Staff Management & Shifts**: Office Shift Check-In, 10:30 AM Statutory Alarm, Lunch Break timers, and selfie attendance logs.
5. 💰 **Extra Billing Tracker**: Track ad-hoc project reports, CMA data, and advisory fees with pending balances.

Feel free to explore any section from the navigation menu!`
    };
  }

  // C. Document Vault, Bank Statements, PDF, Drive Storage, File Upload Inquiries
  if (
    lower.includes('bank statement') ||
    lower.includes('statement') ||
    lower.includes('document vault') ||
    lower.includes('vault') ||
    (lower.includes('pdf') && (lower.includes('save') || lower.includes('read') || lower.includes('padh') || lower.includes('upload') || lower.includes('du') || lower.includes('den') || lower.includes('rakh') || lower.includes('store'))) ||
    lower.includes('save kar loge') ||
    lower.includes('save karoge') ||
    lower.includes('save kar sakte') ||
    lower.includes('drive me save') ||
    lower.includes('cloud me save') ||
    lower.includes('folder me save') ||
    (lower.includes('document') && (lower.includes('save') || lower.includes('upload') || lower.includes('kaha') || lower.includes('kaise')))
  ) {
    const clientMatch = findBestMatchingClient(q, contextData.clients);
    const clientNameStr = clientMatch ? `**${clientMatch.client.tradeName}**` : 'the right client';

    return {
      replyText: `Yes, certainly! I can read your uploaded documents and save them directly to ${clientNameStr}'s **Document Vault**. 📂✨\n\n` +
        `**How it works:**\n` +
        `1. **📎 Upload PDF / Statement**: Click the **📎 Paperclip** icon below or the **"Read GST / PAN PDF"** button above to attach a Bank Statement, GST Certificate (REG-06), PAN Card, or Tax Invoice.\n` +
        `2. **🔍 Automatic Data Extraction**: I will extract the Trade Name, PAN, GSTIN, and key details and show you a **Live Preview**.\n` +
        `3. **📁 Save to Client Vault**: Once you confirm, the document is saved safely to ${clientNameStr}'s **Document Vault** and linked **Google Drive Folder** without creating duplicates.\n` +
        `4. **☁️ Zero Local Storage**: Files are archived in Google Drive cloud so your device storage stays clean!\n\n` +
        `Click the paperclip (📎) icon anytime to attach and test a file!`
    };
  }

  // D. Friendly Greetings & Small Talk
  if (
    lower === 'hi' || lower === 'hello' || lower === 'hey' || lower === 'namaste' || lower === 'pranam' || 
    lower === 'namaskar' || lower === 'satsriakal' || lower === 'good morning' || lower === 'good afternoon' || 
    lower === 'good evening' || lower.startsWith('hello ') || lower.startsWith('hi ') || lower.startsWith('hey ') ||
    lower.startsWith('namaste ')
  ) {
    return {
      replyText: `Hello! I am the **TASK-VAANI Agentic AI Assistant**. How are you today?

You can ask me to create compliance tasks, check any client profile, or attach a Bank Statement / GST PDF to save in the Document Vault.

Which client or task would you like to work on today?`
    };
  }

  // E. How are you
  if (
    lower.includes('kaise ho') || 
    lower.includes('how are you') || 
    lower.includes('kya haal') || 
    lower.includes('kya hal') || 
    lower.includes('sab theek') || 
    lower.includes('kaisa chal raha')
  ) {
    return {
      replyText: `I am doing great and ready to help! ✨

Your firm's records are synced in real time:
• **Clients in Master:** ${contextData.clients.length} Clients
• **Active Compliance Tasks:** ${contextData.tasks.length} Tasks
• **Staff Associates:** ${contextData.team.length} Members
• **Extra Billing Assignments:** ${contextData.extraWork.length} Items

Which task would you like to process today?`
    };
  }

  // F. Capabilities / "What can you do"
  if (
    lower.includes('tum kya') || 
    lower.includes('what can you do') || 
    lower.includes('help me') || 
    lower.includes('kya kaam') || 
    lower.includes('capabilities') || 
    lower.includes('kya kar sakte') || 
    lower.includes('kar sakte ho') || 
    lower.includes('kar loge') ||
    lower.includes('madad kar sakte')
  ) {
    return {
      replyText: `I work as a smart practice manager and tax compliance assistant for your firm:

1. **📄 Universal Document & OCR Reader**: Upload a GST Certificate (REG-06), PAN Card, Bank Statement, or Invoice — I extract accurate details and route them to the right folder (Duplicate-Safe).
2. **💰 Extra Billing & Ad-hoc Work**: Say *"Add ₹15,000 provisional balance sheet fee for CloudWave"* to record extra billing.
3. **✅ Task Scheduling & Completion**: Say *"Create GSTR-3B task for Apex Tools"* or *"Mark Bharat Logistics GST done"*.
4. **🔍 Instant Client Profile Lookups**: Enter any client's name to see their PAN, GSTIN, mobile number, turnover, or pending tasks.
5. **⏱️ Office Shift & Lunch Break**: Say *"Start office login"*, *"Start lunch break"*, or *"Log off"*.
6. **🧠 Continuous Rule Learning**: Say *"Remember that..."* to teach custom firm rules and policies.`
    };
  }

  // G. Guidance / How to do X in App
  if (
    (lower.includes('kaise') || lower.includes('how to') || lower.includes('kaha se')) &&
    (lower.includes('client') || lower.includes('task') || lower.includes('excel') || lower.includes('pdf') || lower.includes('vault') || lower.includes('team') || lower.includes('shift'))
  ) {
    if (lower.includes('client')) {
      return {
        replyText: `**3 Easy Ways to Add a Client:**
1. **📄 Auto-Setup from PDF**: Attach a GST REG-06 or PAN card PDF using the paperclip (📎) below. AI extracts all details into a live preview for 1-click saving.
2. **🌐 Google Sheet / Excel**: Open the **Client Master** tab, click **"Import Excel / PDF"**, and paste your Google Sheet link or drop an Excel file.
3. **💬 Using AI Chat**: Type *"Add new client XYZ Traders with PAN ABCDE1234F"*.`
      };
    }
    if (lower.includes('task')) {
      return {
        replyText: `**2 Easy Ways to Create a Compliance Task:**
1. **💬 Ask AI in Chat**: Type *"Create GSTR-3B task for Apex Tools"* or *"Add TDS 24Q task for Client X"*.
2. **📋 Dashboard / Compliance Matrix**: Click **"+ New Task"** on the Dashboard or **"+ New Compliance Task"** in the Compliance Matrix tab.`
      };
    }
    if (lower.includes('excel') || lower.includes('pdf')) {
      return {
        replyText: `**Ways to Upload Excel or PDF Files:**
• **Direct AI Chat**: Click the paperclip (📎) icon below to attach multiple PDFs or Excel files. AI will automatically detect and route them to Client Master, Team Directory, or Document Vault.
• **Client Master Tab**: Use the "Import Excel / PDF" button to import clients from Google Sheets or Excel.
• **Staff Directory Tab**: Use the "Import Team" button to import your staff list.`
      };
    }
  }

  // H. Client Profile Lookup
  const isProfileInquiry = lower.includes('profile') || lower.includes('detail') || lower.includes('phone') || lower.includes('number') || lower.includes('pan') || lower.includes('gstin') || lower.includes('address') || lower.includes('contact') || lower.includes('koun hai') || lower.includes('kya hai') || lower.includes('batao') || lower.includes('dikhao') || lower.includes('check');
  const clientMatch = findBestMatchingClient(q, contextData.clients);

  if (clientMatch && isProfileInquiry) {
    const c = clientMatch.client;
    const clientTasks = contextData.tasks.filter(t => t.clientId === c.id || (t.clientName && t.clientName.toLowerCase().includes(c.tradeName.toLowerCase())));
    const clientPending = clientTasks.filter(t => t.status === 'PENDING' || t.status === 'IN_PROGRESS');
    const clientExtra = contextData.extraWork.filter(e => e.clientId === c.id || (e.clientName && e.clientName.toLowerCase().includes(c.tradeName.toLowerCase())));

    let taskSummaryText = '';
    if (clientTasks.length > 0) {
      taskSummaryText = `\n\n📋 **Compliance Tasks (${clientTasks.length} Total | ${clientPending.length} Pending):**\n` + 
        clientTasks.map((t, i) => `  ${i + 1}. [${t.status}] ${t.title} *(Due: ${t.dueDate || '20th'})*`).join('\n');
    } else {
      taskSummaryText = `\n\n📋 **Compliance Tasks:** No tasks scheduled currently.`;
    }

    let extraWorkText = '';
    if (clientExtra.length > 0) {
      extraWorkText = `\n\n💰 **Ad-hoc Extra Work:**\n` +
        clientExtra.map(e => `  • ${e.taskTitle} (Agreed: ₹${e.agreedFee}, Balance: ₹${e.balanceDue})`).join('\n');
    }

    const app = resolveClientApplicability(c);
    const activeAppLabels = COMPLIANCE_APPLICABILITY_ITEMS.filter(i => app[i.key]).map(i => i.label).join(', ');

    return {
      replyText: `🏢 **Client Profile: ${c.tradeName}**
• **Legal Registered Name:** ${c.legalName || c.tradeName}
• **Constitution / Entity Type:** ${c.category}
• **PAN Number:** ${c.pan || 'Not provided'}
• **GSTIN Number:** ${c.gstin || 'Unregistered / None'}
• **TAN Number:** ${c.tan || 'None'}
• **Previous Year Turnover (${c.turnoverFinancialYear || 'FY 2025-26'}):** ${c.previousYearTurnover ? `${formatTurnoverShort(c.previousYearTurnover)} (₹${c.previousYearTurnover.toLocaleString('en-IN')})` : 'Not entered'}
• **Last Year Income Tax Paid:** ${c.previousYearIncomeTaxPaid ? `₹${c.previousYearIncomeTaxPaid.toLocaleString('en-IN')} (${formatTurnoverShort(c.previousYearIncomeTaxPaid)})` : 'Not entered'}
• **Active Compliances (ON):** ${activeAppLabels || 'None'}
• **Authorized Contact Person:** ${c.contactPerson || 'Not provided'}
• **Mobile / Phone:** ${c.phone ? `📞 ${c.phone}` : 'Not provided'}
• **Email Address:** ${c.email || 'Not provided'}
• **Date of Formation / Liability:** ${c.formationDate || 'Not specified'}
• **Assigned Staff / Partner:** ${c.assignedTeamName || 'Unassigned'}
• **Google Drive Cloud Vault:** ${c.googleDriveFolderId ? `🟢 Linked (${c.googleDriveFolderId})` : '⚪ Not Connected'}${taskSummaryText}${extraWorkText}

Would you like to update their Turnover to auto-set compliance applicability, or schedule a new task?`
    };
  }

  // I. Pending Tasks Inquiries
  if (lower.includes('pending') || lower.includes('baki') || lower.includes('due') || lower.includes('overdue') || (lower.includes('task') && (lower.includes('dikhao') || lower.includes('batao') || lower.includes('list') || lower.includes('show')))) {
    let pending = contextData.tasks.filter(t => t.status === 'PENDING' || t.status === 'IN_PROGRESS');

    if (lower.includes('gst') || lower.includes('3b') || lower.includes('gstr')) {
      pending = pending.filter(t => t.category === 'GST' || t.title.toLowerCase().includes('gst'));
    } else if (lower.includes('tds')) {
      pending = pending.filter(t => t.category === 'TDS' || t.title.toLowerCase().includes('tds'));
    } else if (lower.includes('itr') || lower.includes('income tax')) {
      pending = pending.filter(t => t.category === 'INCOME_TAX' || t.title.toLowerCase().includes('itr'));
    }

    if (pending.length === 0) {
      return {
        replyText: `🎉 Great news! There are currently no pending tasks in this category. All filings are up to date!`
      };
    }

    const taskItems = pending.slice(0, 6).map((t, i) => `${i + 1}. **${t.clientName}** — ${t.title} *(Due: ${t.dueDate || '20th'}, Status: ${t.status})*`).join('\n');

    return {
      replyText: `There are currently **${pending.length} pending tasks**:\n\n${taskItems}${pending.length > 6 ? `\n\n*(...and ${pending.length - 6} more tasks listed in the Task Matrix)*` : ''}`
    };
  }

  // J. Staff & Team Directory
  if (lower.includes('staff') || lower.includes('team') || lower.includes('member') || lower.includes('employee') || lower.includes('associates')) {
    if (contextData.team.length === 0) {
      return { replyText: 'No team members have been added yet. You can add staff from the Staff Directory tab.' };
    }
    const staffSummary = contextData.team.map((m, i) => `${i + 1}. **${m.name}** (${m.designation || m.role}) ${m.phone ? `• 📞 ${m.phone}` : ''}`).join('\n');
    return {
      replyText: `Here are the **${contextData.team.length} team members** registered in your office:\n\n${staffSummary}`
    };
  }

  // K. Billing & Balance Fees
  if (lower.includes('extra work') || lower.includes('billing') || lower.includes('fee') || lower.includes('balance') || lower.includes('fees') || lower.includes('paisa')) {
    if (contextData.extraWork.length === 0) {
      return { replyText: 'No Extra Work or ad-hoc billing has been recorded yet. You can say "Add ₹10,000 provisional balance sheet fee for CloudWave" to create a new billing entry.' };
    }
    const totalAgreed = contextData.extraWork.reduce((s, e) => s + (e.agreedFee || 0), 0);
    const totalBal = contextData.extraWork.reduce((s, e) => s + (e.balanceDue || 0), 0);
    return {
      replyText: `💰 **Financial Extra Billing Summary:**
• Total Assignments: **${contextData.extraWork.length}**
• Total Agreed Fees: **₹${totalAgreed.toLocaleString('en-IN')}**
• Total Pending Balance Due: **₹${totalBal.toLocaleString('en-IN')}**

Open the Extra Work Tracker tab to view client-wise billing details.`
    };
  }

  // L. Statutory Tax Knowledge (Income Tax 194Q, 206AB, 44AB, GST)
  if (lower.includes('194q') || lower.includes('206c') || lower.includes('44ab') || lower.includes('44ad') || lower.includes('115bac') || lower.includes('drc-01') || lower.includes('itc')) {
    if (lower.includes('194q')) {
      return {
        replyText: `⚖️ **Section 194Q (TDS on Purchase of Goods):**
• **Applicability:** Applies when the buyer's turnover exceeded **₹10 Crore** in the previous financial year.
• **Threshold:** Triggered when purchases of goods from a resident seller exceed **₹50 Lakh** in the current financial year.
• **TDS Rate:** **0.1%** on the amount above ₹50 Lakh (5% under Sec 206AA if the seller does not provide PAN).
• **Note:** Where Section 194Q applies, Section 206C(1H) TCS does not apply.`
      };
    }
    if (lower.includes('44ab')) {
      return {
        replyText: `⚖️ **Section 44AB (Tax Audit Limits for AY 2026-27):**
• **Business (Standard):** ₹1 Crore turnover.
• **Business (Digital Receipts & Payments ≥ 95%):** **₹10 Crore** limit.
• **Professionals:** ₹50 Lakh (₹75 Lakh under Presumptive Sec 44ADA if 95%+ receipts are digital).
• **Due Date:** 30th September of the Assessment Year.`
      };
    }
  }

  // M. Thank you / Pleasantries
  if (lower.includes('thank') || lower.includes('dhanyawad') || lower.includes('shukriya') || lower.includes('great') || lower.includes('good job') || lower.includes('shabash')) {
    return {
      replyText: `You're very welcome! ✨ I am always here to help with your office tasks and tax compliances. Let me know if you need anything else!`
    };
  }

  // N. Smart Human-like Contextual Fallback
  return {
    replyText: `I understand your request!

You asked: *"${q}"*

I am **TASK-VAANI Agentic AI**. I can take direct actions inside the app from simple English commands:
• 📄 **GST/PAN PDF or Bank Statement**: Attach it using 📎 below, and I will extract the details and save it to the Document Vault.
• 📋 **Task Scheduling**: *"Create GSTR-3B task for Apex Tools"* or *"Mark GST done"*.
• 💰 **Extra Billing**: *"Add ₹10,000 balance sheet fee for Client X"*.
• 🔍 **Client Info**: Type any client's name to check their PAN, GSTIN, or pending tasks.

Please tell me which client or task you would like me to handle!`
  };
};