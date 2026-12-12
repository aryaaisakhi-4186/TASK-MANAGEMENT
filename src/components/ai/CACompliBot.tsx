import { getStoredGeminiKey, setStoredGeminiKey } from '../../services/clientAIService';
import { extractDocumentDataDirectly, classifyAndExtractDocument, DocumentClassificationResult } from '../../services/documentOCRService';
import React, { useState, useRef, useEffect } from 'react';
import { 
  Bot,
  Brain,
  BrainCircuit,
  Copy,
  RotateCcw, 
  Key,
  Send, 
  Sparkles, 
  Paperclip, 
  Check, 
  FileText, 
  Building, 
  CalendarCheck2, 
  Clock, 
  Plus, 
  Mic, 
  MicOff, 
  Trash2,
  Download,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Folder,
  History,
  Edit3,
  ExternalLink,
  ShieldCheck,
  UserCheck
} from 'lucide-react';
import { GlassCard } from '../common/GlassCard';
import { useTasks } from '../../context/TaskContext';
import { useAuth } from '../../context/AuthContext';
import { 
  processAgenticCommand, 
  parseDocumentTextToClient, 
  extractPdfTextFromServer, 
  AgenticAction 
} from '../../utils/agenticAIEngine';
import { translateHindiToEnglish } from '../../utils/hindiEnglishTranslator';
import { Client, ClientCategory, AIMemoryItem, AIMemoryCategory } from '../../types';
import { StorageService } from '../../services/storage';

interface ChatMessage {
  id: string;
  sender: 'user' | 'bot';
  text: string;
  timestamp: string;
  action?: AgenticAction;
  attachedFileName?: string;
}

const CHAT_STORAGE_KEY = 'taskvaani_agentic_ai_chat_history';

const INITIAL_BOT_MESSAGE: ChatMessage = {
  id: '1',
  sender: 'bot',
  text: 'Hello! I am the **TASK-VAANI Agentic AI Assistant (CA CompliBot)**. I can execute tasks directly inside the app on your command:\n\n• **📊 Turnover-Based Auto Compliance Switch**: *"Set Rakhi Agency turnover to 6 crore"* (≥5 Cr automatically turns **E-Invoice & GSTR-9C** ON, ≥2 Cr turns **GSTR-9** ON, ≥1 Cr turns **TDS & Audit** ON, and switches OFF when below limits!).\n• **💰 Last Year Income Tax Paid**: *"Set Balaji Filling Station turnover to 1.5 crore and income tax paid to 1.2 lakh"*.\n• **📄 Create Client Profile from GST / PAN PDF**: Attach a GST certificate (REG-06) or PAN card PDF.\n• **✅ Create & Update Tasks**: *"Create GSTR-3B task for Apex Tools"* or *"Mark GST done"*.',
  timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
};

export const CACompliBot: React.FC<{
  onNavigateTab?: (tab: string) => void;
}> = ({ onNavigateTab }) => {
  const { 
    clients, 
    tasks, 
    team, 
    extraWork, 
    addClient, 
    updateClient, 
    addDocument, 
    addTask, 
    updateTaskStatus, 
    autoSetupNextCycleRecurringTasks,
    addExtraWork, 
    addTeamMember,
    loginOffice,
    startLunchBreak,
    endLunchBreak,
    logoffOffice
  } = useTasks();

  const { currentRole, currentUser } = useAuth();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Load chat history from localStorage (and upgrade any legacy non-English initial welcome message)
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const saved = localStorage.getItem(CHAT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((m: ChatMessage, idx: number) =>
            idx === 0 && m.sender === 'bot' && typeof m.text === 'string' && m.text.includes('Main **TASK-VAANI')
              ? { ...m, text: INITIAL_BOT_MESSAGE.text }
              : m
          );
        }
      }
    } catch (e) {
      console.warn('Failed to load chat history:', e);
    }
    return [INITIAL_BOT_MESSAGE];
  });

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [showMemoryModal, setShowMemoryModal] = useState(false);
  const [learnedMemories, setLearnedMemories] = useState<AIMemoryItem[]>(() => StorageService.getLearnedMemory());
  const [newRuleTopic, setNewRuleTopic] = useState('');
  const [newRuleContent, setNewRuleContent] = useState('');
  const [newRuleCategory, setNewRuleCategory] = useState<AIMemoryCategory>('GENERAL_NOTE');
  const [apiKeyInput, setApiKeyInput] = useState(getStoredGeminiKey());
  const [keySavedMessage, setKeySavedMessage] = useState(false);

  // Editable form state for preview cards
  const [editingPreviewId, setEditingPreviewId] = useState<string | null>(null);
  const [previewFormData, setPreviewFormData] = useState<{ [msgId: string]: Partial<Client> }>({});

  // Persist chat history on every update
  useEffect(() => {
    try {
      localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages));
    } catch (e) {
      console.warn('Failed to save chat history:', e);
    }
  }, [messages]);

  const getTabDisplayName = (tabKey?: string): string => {
    switch (tabKey) {
      case 'clients': return 'Client Master';
      case 'tasks': return 'Compliance Matrix';
      case 'extra-work': return 'Extra Work Tracker';
      case 'documents': return 'Document Vault';
      case 'attendance': return 'Attendance & Shifts';
      case 'team': return 'Staff Directory';
      case 'dashboard': return 'Dashboard';
      default: return 'App Tab';
    }
  };

  const handleAddManualRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleContent.trim()) return;
    const added = StorageService.addLearnedMemoryItem({
      topic: newRuleTopic.trim() || 'Custom Firm Rule',
      content: newRuleContent.trim(),
      category: newRuleCategory,
      source: 'MANUAL'
    });
    setLearnedMemories(StorageService.getLearnedMemory());
    setNewRuleTopic('');
    setNewRuleContent('');
  };

  const handleDeleteMemory = (id: string) => {
    StorageService.deleteLearnedMemoryItem(id);
    setLearnedMemories(StorageService.getLearnedMemory());
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, loading]);

  // Clear Chat History
  const handleClearHistory = () => {
    localStorage.removeItem(CHAT_STORAGE_KEY);
    setMessages([
      {
        ...INITIAL_BOT_MESSAGE,
        id: Date.now().toString(),
        timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
      }
    ]);
    setPreviewFormData({});
    setShowClearConfirm(false);
  };

  // Export Chat Log
  const handleExportChatLog = () => {
    const logText = messages.map(m => `[${m.timestamp}] ${m.sender === 'user' ? 'USER' : 'AGENTIC_AI'}:\n${m.text}\n${m.action ? '-> ACTION: ' + m.action.title + ' (' + m.action.description + ')\n' : ''}`).join('\n---\n\n');
    const blob = new Blob([logText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `TASK-VAANI_AI_Chat_Log_${new Date().toISOString().split('T')[0]}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Execute Agentic Action directly inside app state
  const executeAction = (action: AgenticAction) => {
    try {
      if (action.type === 'CREATE_CLIENT' || action.type === 'PREVIEW_CLIENT') {
        addClient(action.data);
      } else if (action.type === 'UPDATE_CLIENT') {
        if (Array.isArray(action.data?.bulkClientUpdates)) {
          action.data.bulkClientUpdates.forEach((item: { id: string; updates: Partial<Client> }) => {
            if (item.id && item.updates) {
              updateClient(item.id, item.updates);
            }
          });
        } else {
          const clientId = action.data.id || action.data.matchedClientId;
          if (clientId) {
            updateClient(clientId, action.data);
          } else {
            addClient(action.data);
          }
        }
      } else if (action.type === 'STORE_VAULT') {
        addDocument({
          title: action.data.documentTitle || action.data.title || 'Archived Document',
          category: action.data.category || 'General Documents',
          clientId: action.data.matchedClientId || '',
          clientName: action.data.matchedClientName || 'General Vault',
          fileUrl: '',
          fileSize: '1.2 MB',
          fileType: 'PDF',
          uploadedBy: currentUser?.name || 'Agentic AI',
          tags: [action.data.category || 'Vault', 'AI-Classified']
        });
      } else if (action.type === 'IMPORT_TEAM') {
        if (Array.isArray(action.data)) {
          action.data.forEach((member: any) => {
            addTeamMember({
              name: member.name,
              role: member.role || 'TEAM',
              designation: member.designation || 'Staff Associate',
              phone: member.phone || '',
              email: member.email || '',
              pin: member.pin || '1234',
              assignedClientIds: []
            });
          });
        } else if (action.data) {
          addTeamMember({
            name: action.data.name,
            role: action.data.role || 'TEAM',
            designation: action.data.designation || 'Staff Associate',
            phone: action.data.phone || '',
            email: action.data.email || '',
            pin: action.data.pin || '1234',
            assignedClientIds: []
          });
        }
      } else if (action.type === 'CREATE_TASK') {
        addTask(action.data);
      } else if (action.type === 'UPDATE_TASK_STATUS') {
        updateTaskStatus(action.data.taskId, action.data.status);
      } else if (action.type === 'AUTO_REPEAT_TASKS') {
        autoSetupNextCycleRecurringTasks();
      } else if (action.type === 'RECORD_EXTRA_WORK') {
        addExtraWork(action.data);
      } else if (action.type === 'OFFICE_SHIFT') {
        if (action.data.action === 'LOGIN') loginOffice();
        else if (action.data.action === 'LUNCH_START') startLunchBreak();
        else if (action.data.action === 'LUNCH_END') endLunchBreak();
        else if (action.data.action === 'LOGOFF') logoffOffice();
      } else if (action.type === 'ADD_TEAM_MEMBER') {
        addTeamMember(action.data);
      }
      action.executed = true;
    } catch (e) {
      console.warn('Action execution error:', e);
    }
  };

  // Confirm and Commit Preview Client to Master Directory (with duplicate protection)
  const handleConfirmPreviewImport = (msgId: string, clientData: Partial<Client>, isUpdate: boolean = false, existingId?: string) => {
    const currentData = previewFormData[msgId] || clientData;
    const targetId = existingId || (currentData as any).id;
    
    if (isUpdate && targetId) {
      updateClient(targetId, currentData);
    } else {
      addClient({
        tradeName: currentData.tradeName || 'New Client',
        legalName: currentData.legalName || currentData.tradeName || 'New Client',
        pan: currentData.pan || 'PAN-PENDING',
        gstin: currentData.gstin,
        tan: currentData.tan,
        category: currentData.category || 'PVT_LTD',
        status: 'ACTIVE',
        contactPerson: currentData.contactPerson || 'Authorized Representative',
        phone: currentData.phone || '+91 98000 00000',
        email: currentData.email || 'accounts@client.com',
        formationDate: currentData.formationDate || new Date().toISOString().split('T')[0],
        assignedTeamId: '',
        assignedTeamName: currentData.assignedTeamName || 'Assigned Staff',
        portalPassword: 'client' + (currentData.phone ? currentData.phone.slice(-4) : '123'),
        googleDriveFolderId: currentData.googleDriveFolderId || '',
        googleDriveFolderUrl: currentData.googleDriveFolderUrl || '',
        customFields: []
      });
    }

    setMessages(prev => prev.map(m => {
      if (m.id === msgId && m.action) {
        return {
          ...m,
          action: {
            ...m.action,
            executed: true,
            title: isUpdate ? `Client Profile Updated: ${currentData.tradeName}` : `Client Created: ${currentData.tradeName}`,
            description: `PAN: ${currentData.pan} • GSTIN: ${currentData.gstin || 'None'} • Type: ${currentData.category}`
          }
        };
      }
      return m;
    }));
  };

  // Process Multiple Document Files (PDF, Images, Excel) with Universal Document Intelligence
  const handleMultipleFilesUpload = async (files: File[]) => {
    if (!files || files.length === 0) return;
    setLoading(true);

    try {
      const fileNames = files.map(f => f.name).join(', ');
      const userMsg: ChatMessage = {
        id: Date.now().toString(),
        sender: 'user',
        text: files.length === 1
          ? `Please analyze "${files[0].name}" with Universal Document Classifier and route to the correct destination.`
          : `Please analyze these ${files.length} uploaded files (${fileNames}) with Universal Document Classifier and route each file properly.`,
        attachedFileName: files.length === 1 ? files[0].name : `${files.length} Files Attached`,
        timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
      };

      setMessages(prev => [...prev, userMsg]);

      const newBotMessages: ChatMessage[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const classification: DocumentClassificationResult = await classifyAndExtractDocument(file, clients, team);
        const msgId = (Date.now() + i + 1).toString();

        if (classification.domain === 'CLIENT_MASTER') {
          const clientData = classification.clientData || {};
          const isExisting = !!classification.isExistingClient;
          const matchedClientId = classification.matchedClientId;

          const action: AgenticAction = {
            type: isExisting ? 'UPDATE_CLIENT' : 'PREVIEW_CLIENT',
            title: isExisting 
              ? `🔄 Update Profile: ${classification.matchedClientName || clientData.tradeName || file.name}` 
              : `✨ New Client: ${clientData.tradeName || file.name}`,
            description: `PAN: ${clientData.pan || 'Pending'} • GSTIN: ${clientData.gstin || 'None'} • Type: ${clientData.category || 'PVT_LTD'} • Contact: ${clientData.contactPerson || 'N/A'}`,
            data: {
              ...clientData,
              id: matchedClientId
            },
            executed: false,
            targetTab: 'clients'
          };

          setPreviewFormData(prev => ({ ...prev, [msgId]: clientData }));

          const botReply: ChatMessage = {
            id: msgId,
            sender: 'bot',
            text: isExisting
              ? `🔄 [${i + 1}/${files.length}] **${file.name}** is a **Client Master Document** for **${classification.matchedClientName || clientData.tradeName}**!\n\n` +
                `• **Status:** 🛡️ Client already exists in database (PAN: \`${clientData.pan || 'N/A'}\`).\n` +
                `• **Action:** Updating existing profile (Zero duplicate records created).\n` +
                `• **Trade Name:** ${clientData.tradeName || 'N/A'}\n` +
                `• **GSTIN:** ${clientData.gstin || 'None / Unregistered'}\n` +
                `• **Constitution:** ${clientData.category || 'PVT_LTD'}\n` +
                `• **Contact / Phone:** ${clientData.contactPerson || 'N/A'} • ${clientData.phone || 'N/A'}\n\n` +
                `Please verify the details in the Live Preview below and click **"🔄 Merge & Update Profile"**:`
              : `📄 [${i + 1}/${files.length}] **${file.name}** is a **New Client Registration Document**! ✨\n\n` +
                `• **Status:** ✨ New client detected.\n` +
                `• **Trade Name:** ${clientData.tradeName || 'N/A'}\n` +
                `• **Legal Name:** ${clientData.legalName || clientData.tradeName || 'N/A'}\n` +
                `• **PAN Number:** ${clientData.pan ? clientData.pan : '⚠️ Not detected'}\n` +
                `• **GSTIN Number:** ${clientData.gstin ? clientData.gstin : '⚪ None / Unregistered'}\n` +
                `• **Constitution:** ${clientData.category || 'PVT_LTD'}\n` +
                `• **Contact Person:** ${clientData.contactPerson || 'Authorized Representative'}\n` +
                `• **Phone / Email:** ${clientData.phone || 'None'} • ${clientData.email || 'None'}\n\n` +
                `Please verify the details in the Live Preview below and click **"✨ Confirm & Create Client"**:`,
            action,
            timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
          };

          newBotMessages.push(botReply);
        } else if (classification.domain === 'DOCUMENT_VAULT') {
          const action: AgenticAction = {
            type: 'STORE_VAULT',
            title: `📂 Archive to Vault: ${classification.title}`,
            description: `${classification.vaultData?.category || 'General'} • Linked to: ${classification.matchedClientName || 'General Firm Vault'}`,
            data: {
              ...classification.vaultData,
              matchedClientId: classification.matchedClientId,
              matchedClientName: classification.matchedClientName,
              fileName: file.name
            },
            executed: false,
            targetTab: 'documents'
          };

          const botReply: ChatMessage = {
            id: msgId,
            sender: 'bot',
            text: `📂 [${i + 1}/${files.length}] **${file.name}** classified as **Document Vault File** (${classification.title})!\n\n` +
              `• **Document Type:** ${classification.title} (${classification.subType})\n` +
              `• **Category:** 📁 ${classification.vaultData?.category || 'General Documents'}\n` +
              `• **Linked Client:** ${classification.matchedClientName ? `🏢 **${classification.matchedClientName}** (Matched by AI)` : '⚪ General Firm Vault'}\n` +
              `• **AI Summary:** ${classification.summary}\n\n` +
              `This file belongs in the **Document Vault** rather than Client Master or Team Directory. Click **"📁 Save to Document Vault"** below to store it in the appropriate folder:`,
            action,
            timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
          };

          newBotMessages.push(botReply);
        } else if (classification.domain === 'TEAM_DIRECTORY') {
          const teamCount = classification.teamData?.length || 0;
          const action: AgenticAction = {
            type: 'IMPORT_TEAM',
            title: `👥 Import Team: ${classification.title}`,
            description: `${teamCount} Staff Member(s) ready to import to Team Directory`,
            data: classification.teamData,
            executed: false,
            targetTab: 'team'
          };

          const memberPreview = (classification.teamData || []).slice(0, 3).map(m => `• **${m.name}** (${m.designation || 'Staff'} • ${m.role})`).join('\n');

          const botReply: ChatMessage = {
            id: msgId,
            sender: 'bot',
            text: `👥 [${i + 1}/${files.length}] **${file.name}** classified as **Team / Staff Directory Document**!\n\n` +
              `• **Document Type:** ${classification.title}\n` +
              `• **Staff Detected:** ${teamCount} Team Member(s)\n` +
              (memberPreview ? `${memberPreview}${teamCount > 3 ? `\n• ...and ${teamCount - 3} more members` : ''}\n\n` : '\n') +
              `• **AI Summary:** ${classification.summary}\n\n` +
              `This file belongs in the **Team Directory** rather than Client Master. Click **"👥 Import to Team Directory"** below to register these staff members:`,
            action,
            timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
          };

          newBotMessages.push(botReply);
        }
      }

      setMessages(prev => [...prev, ...newBotMessages]);
      setAttachedFile(null);
    } catch (err: any) {
      console.warn('Doc process error:', err);
    } finally {
      setLoading(false);
    }
  };

  // Voice Recognition Handler
  const toggleVoiceInput = () => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognition) {
      alert('Speech Recognition is not supported by your current browser. Please use Google Chrome or Microsoft Edge.');
      return;
    }

    if (isListening) {
      setIsListening(false);
    } else {
      const recognition = new SpeechRecognition();
      recognition.lang = 'en-IN';
      recognition.continuous = false;
      recognition.interimResults = false;

      recognition.onstart = () => setIsListening(true);
      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        const translated = translateHindiToEnglish(transcript);
        setInput(prev => (prev ? prev + ' ' + translated : translated));
      };
      recognition.onerror = () => setIsListening(false);
      recognition.onend = () => setIsListening(false);

      recognition.start();
    }
  };

  const handleCopyMessage = (text: string, msgId: string) => {
    try {
      navigator.clipboard.writeText(text);
      setCopiedMsgId(msgId);
      setTimeout(() => setCopiedMsgId(null), 2000);
    } catch (e) {
      console.warn('Clipboard write error:', e);
    }
  };

  const handleEditMessage = (text: string) => {
    setInput(text);
    inputRef.current?.focus();
    scrollToBottom();
  };

  const sendUserPrompt = async (userText: string) => {
    if (!userText.trim() && !attachedFile) return;

    const textToSend = userText.trim();
    setInput('');

    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      sender: 'user',
      text: textToSend,
      timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
    };

    setMessages(prev => [...prev, userMsg]);
    setLoading(true);

    try {
      const response = await processAgenticCommand(textToSend, {
        clients,
        tasks,
        team,
        extraWork,
        currentUser: currentUser ? {
          id: currentUser.id,
          name: currentUser.name,
          role: currentRole as 'ADMIN' | 'TEAM',
          designation: currentUser.designation,
          pin: '1234'
        } : undefined
      }, messages);

      const msgId = (Date.now() + 1).toString();

      if (response.action) {
        if (response.action.type === 'PREVIEW_CLIENT') {
          setPreviewFormData(prev => ({ ...prev, [msgId]: response.action!.data }));
        } else {
          executeAction(response.action);
        }
      }

      const botReply: ChatMessage = {
        id: msgId,
        sender: 'bot',
        text: response.replyText,
        action: response.action,
        timestamp: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
      };

      setMessages(prev => [...prev, botReply]);
    } catch (err: any) {
      console.warn('Agentic command error:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleResendMessage = (text: string) => {
    sendUserPrompt(text);
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() && !attachedFile) return;
    await sendUserPrompt(input);
  };

  const updatePreviewField = (msgId: string, field: keyof Client, value: any) => {
    setPreviewFormData(prev => ({
      ...prev,
      [msgId]: {
        ...(prev[msgId] || {}),
        [field]: value
      }
    }));
  };

  return (
    <div className="space-y-6">
      
      {/* Header with Clear History & Action Buttons */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-2xl font-black text-slate-900 dark:text-white font-serif tracking-tight flex items-center gap-2">
              <Sparkles className="text-amber-500" /> TASK-VAANI Agentic AI
            </h2>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300 font-mono text-[10px] font-bold">
              <History size={11} /> {messages.length} Messages in History
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 font-medium">
            Autonomous app assistant • Accurate GST/PAN PDF Reader with Live Preview • Zero Duplication
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* AI Learned Memory Button */}
          <button
            onClick={() => {
              setLearnedMemories(StorageService.getLearnedMemory());
              setShowMemoryModal(true);
            }}
            title="View rules and context the AI has learned from conversations"
            className="px-3 py-2 rounded-xl bg-gradient-to-r from-emerald-500/15 to-teal-500/15 hover:from-emerald-500 hover:to-teal-500 text-emerald-800 dark:text-emerald-300 hover:text-white border border-emerald-500/30 text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm"
          >
            <BrainCircuit size={15} />
            <span>🧠 AI Memory ({learnedMemories.length})</span>
          </button>

          {/* Gemini Cloud AI Key Button */}
          <button
            onClick={() => setShowKeyModal(true)}
            title="Configure Google Gemini 3.7 Flash Cloud AI Key"
            className="px-3 py-2 rounded-xl bg-purple-600/15 hover:bg-purple-600 text-purple-700 dark:text-purple-300 hover:text-white border border-purple-500/30 text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm"
          >
            <Key size={14} /> {getStoredGeminiKey() ? '✨ Gemini AI Connected' : '🔑 Connect Gemini Key'}
          </button>

          {/* Read PDF Button */}
          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold shadow-md shadow-amber-500/20 flex items-center gap-1.5 transition-all"
          >
            <Paperclip size={14} /> Read GST / PAN PDF
          </button>

          {/* Export Chat Log */}
          <button
            onClick={handleExportChatLog}
            title="Download full chat log as text file"
            className="p-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-amber-500 text-xs transition-all shadow-sm"
          >
            <Download size={15} />
          </button>

          {/* Clear History Button */}
          <button
            onClick={() => setShowClearConfirm(true)}
            title="Clear persistent AI chat history"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-500/10 hover:bg-red-500 text-red-700 dark:text-red-300 hover:text-white border border-red-500/30 text-xs font-bold transition-all shadow-sm"
          >
            <Trash2 size={14} /> Clear History
          </button>
        </div>
      </div>

      {/* Gemini API Key Configuration Modal */}
      {showKeyModal && (
        <div className="p-4 rounded-2xl bg-purple-500/10 border border-purple-500/30 text-xs flex flex-col gap-3 animate-in fade-in">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-purple-950 dark:text-purple-200 font-bold text-sm">
              <Sparkles size={16} className="text-purple-600" />
              <span>Google Gemini 3.7 Flash AI Cloud Integration</span>
            </div>
            <button
              onClick={() => setShowKeyModal(false)}
              className="text-slate-400 hover:text-slate-600 text-xs font-bold"
            >
              ✕ Close
            </button>
          </div>
          <p className="text-slate-600 dark:text-slate-300 text-xs">
            Enter your free Google Gemini API Key to enable unlimited human-like natural reasoning and conversational AI directly on GitHub Pages and mobile devices.
          </p>
          <div className="flex flex-col sm:flex-row items-center gap-2">
            <input
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder="Paste your Gemini API Key (e.g. AIzaSy...)"
              className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-purple-500/30 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
            <button
              onClick={() => {
                setStoredGeminiKey(apiKeyInput);
                setKeySavedMessage(true);
                setTimeout(() => {
                  setKeySavedMessage(false);
                  setShowKeyModal(false);
                }, 1500);
              }}
              className="w-full sm:w-auto shrink-0 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs shadow-md shadow-purple-600/30 transition-all"
            >
              Save Key
            </button>
          </div>
          {keySavedMessage && (
            <div className="text-emerald-600 dark:text-emerald-400 font-bold text-xs flex items-center gap-1">
              <Check size={14} /> Gemini 3.7 Flash Cloud AI successfully connected!
            </div>
          )}
        </div>
      )}

      {/* AI Long-Term Memory Hub Modal */}
      {showMemoryModal && (
        <div className="p-5 rounded-3xl bg-slate-50 dark:bg-slate-900 border-2 border-emerald-500/40 text-xs flex flex-col gap-4 animate-in zoom-in-95 shadow-2xl">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2 text-emerald-950 dark:text-emerald-200 font-bold text-sm">
              <BrainCircuit size={20} className="text-emerald-600" />
              <span>🧠 AI Long-Term Memory & Continuous Learning Hub</span>
            </div>
            <button
              onClick={() => setShowMemoryModal(false)}
              className="px-3 py-1 rounded-xl bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-300 text-xs font-bold transition-all"
            >
              ✕ Close
            </button>
          </div>

          <p className="text-slate-600 dark:text-slate-300 text-xs leading-relaxed">
            Any rules or preferences you teach the AI in chat (for example, <em>"Remember that Amit handles CloudWave's work"</em> or <em>"Our firm charges ₹5,000 for notice replies"</em>) are saved in permanent memory and applied automatically to future tasks.
          </p>

          {/* Add Custom Rule Form */}
          <form onSubmit={handleAddManualRule} className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-3">
            <h4 className="font-bold text-xs text-emerald-900 dark:text-emerald-300 flex items-center gap-1.5">
              <Plus size={14} /> Add New Rule / Practice Policy
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <input
                type="text"
                value={newRuleTopic}
                onChange={(e) => setNewRuleTopic(e.target.value)}
                placeholder="Topic (e.g. Notice Reply Fees)"
                className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-emerald-500/30 font-semibold text-xs focus:outline-none"
              />
              <select
                value={newRuleCategory}
                onChange={(e) => setNewRuleCategory(e.target.value as AIMemoryCategory)}
                className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-emerald-500/30 font-semibold text-xs focus:outline-none"
              >
                <option value="GENERAL_NOTE">General Policy</option>
                <option value="CLIENT_RULE">Client Specific Rule</option>
                <option value="FEE_RULE">Billing & Fee Rule</option>
                <option value="STAFF_RULE">Staff Assignment Rule</option>
                <option value="PREFERENCE">Operational Preference</option>
              </select>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md shadow-emerald-600/30 transition-all"
              >
                + Save Memory Rule
              </button>
            </div>
            <textarea
              rows={2}
              value={newRuleContent}
              onChange={(e) => setNewRuleContent(e.target.value)}
              placeholder="Rule description (e.g. Always request 50% advance for ROC ad-hoc work)..."
              className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-emerald-500/30 text-xs focus:outline-none"
            />
          </form>

          {/* List of Learned Rules */}
          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            <h4 className="font-bold text-xs text-slate-700 dark:text-slate-300">
              Active Learned Memory Rules ({learnedMemories.length}):
            </h4>
            {learnedMemories.length === 0 ? (
              <p className="text-slate-500 text-xs italic">No rules saved yet. Teach the AI in chat or use the form above.</p>
            ) : (
              learnedMemories.map((m) => (
                <div key={m.id} className="p-3 rounded-2xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 text-xs shadow-sm">
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">{m.topic}</span>
                      <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 font-mono text-[9px] font-bold">
                        {m.category}
                      </span>
                      <span className="text-[9px] text-slate-400">({m.learnedAt})</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300">{m.content}</p>
                  </div>
                  <button
                    onClick={() => handleDeleteMemory(m.id)}
                    title="Delete this memory rule"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-all shrink-0"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Confirmation Modal for Clearing History */}
      {showClearConfirm && (
        <div className="p-4 rounded-2xl bg-red-500/15 border border-red-500/30 text-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-in fade-in">
          <div className="flex items-center gap-2 text-red-900 dark:text-red-200 font-semibold">
            <AlertCircle size={18} className="shrink-0 text-red-600" />
            <span>Are you sure you want to clear the entire Agentic AI chat history?</span>
          </div>
          <div className="flex items-center gap-2 self-end sm:self-auto">
            <button
              onClick={() => setShowClearConfirm(false)}
              className="px-3 py-1.5 rounded-xl bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 text-xs font-bold border border-slate-200 dark:border-slate-800"
            >
              Cancel
            </button>
            <button
              onClick={handleClearHistory}
              className="px-3.5 py-1.5 rounded-xl bg-red-600 text-white text-xs font-bold shadow-md shadow-red-600/30"
            >
              Yes, Clear History
            </button>
          </div>
        </div>
      )}

      <GlassCard className="flex flex-col h-[calc(100dvh-235px)] min-h-[430px] max-h-[680px] p-3 sm:p-4" variant="elevated" glow="gold">
        
        {/* Chat Messages Log */}
        <div className="flex-1 overflow-y-auto space-y-4 p-2">
          {messages.map(msg => {
            const isClientPreviewAction = (msg.action?.type === 'PREVIEW_CLIENT' || msg.action?.type === 'UPDATE_CLIENT') && !msg.action?.executed;
            const isVaultAction = msg.action?.type === 'STORE_VAULT' && !msg.action?.executed;
            const isTeamAction = msg.action?.type === 'IMPORT_TEAM' && !msg.action?.executed;
            const currentPreview = previewFormData[msg.id] || msg.action?.data || {};
            const isUpdate = msg.action?.type === 'UPDATE_CLIENT';

            return (
              <div
                key={msg.id}
                className={`flex items-start gap-3 ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {msg.sender === 'bot' && (
                  <div className="w-9 h-9 rounded-2xl bg-amber-500/20 text-amber-700 dark:text-amber-400 border border-amber-500/40 flex items-center justify-center shrink-0 shadow-sm">
                    <Bot size={20} />
                  </div>
                )}

                <div className="max-w-2xl space-y-2.5 w-full">
                  <div
                    className={`p-4 rounded-3xl text-xs leading-relaxed shadow-sm ${
                      msg.sender === 'user'
                        ? 'bg-amber-500 text-slate-950 font-semibold rounded-tr-none ml-auto max-w-xl'
                        : 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-200 border border-slate-200 dark:border-slate-800 rounded-tl-none font-medium'
                    }`}
                  >
                    {msg.attachedFileName && (
                      <div className="mb-2 p-2 rounded-xl bg-slate-900/10 dark:bg-slate-800/60 border border-amber-500/30 flex items-center gap-2 text-[11px] font-bold">
                        <FileText size={14} className="text-amber-600" />
                        <span>Attached: {msg.attachedFileName}</span>
                      </div>
                    )}

                    <div className="whitespace-pre-line">{msg.text}</div>
                    <div className={`text-[9px] mt-1.5 ${msg.sender === 'user' ? 'text-slate-800' : 'text-slate-500'}`}>
                      {msg.timestamp}
                    </div>
                  </div>

                  {/* Message Action Toolbar: Copy, Edit, Retry */}
                  {msg.sender === 'user' ? (
                    <div className="flex items-center justify-end gap-1.5 pt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                      <button
                        type="button"
                        onClick={() => handleCopyMessage(msg.text, msg.id)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-semibold transition-all shadow-sm"
                        title="Copy message prompt"
                      >
                        {copiedMsgId === msg.id ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                        <span>{copiedMsgId === msg.id ? 'Copied!' : 'Copy'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEditMessage(msg.text)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-300 border border-amber-500/30 font-semibold transition-all shadow-sm"
                        title="Edit prompt in input bar"
                      >
                        <Edit3 size={11} />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleResendMessage(msg.text)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-semibold transition-all shadow-sm"
                        title="Resend this message"
                      >
                        <RotateCcw size={11} />
                        <span>Retry</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-start gap-1.5 pt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                      <button
                        type="button"
                        onClick={() => handleCopyMessage(msg.text, msg.id)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-semibold transition-all shadow-sm"
                        title="Copy AI response"
                      >
                        {copiedMsgId === msg.id ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
                        <span>{copiedMsgId === msg.id ? 'Copied Response!' : 'Copy Response'}</span>
                      </button>
                    </div>
                  )}

                  {/* 1. Interactive Live Editable Preview Card for Client Setup / Update */}
                  {isClientPreviewAction && (
                    <div className="p-4 rounded-3xl bg-slate-50 dark:bg-slate-900/90 border-2 border-amber-500/40 shadow-xl space-y-3.5 animate-in zoom-in-95">
                      <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
                        <div className="flex items-center gap-2">
                          <Building className="text-amber-500" size={16} />
                          <span className="font-bold text-xs text-slate-900 dark:text-white">
                            {isUpdate ? '🔄 Update Existing Client Profile' : '✨ New Client Registration'}
                          </span>
                        </div>
                        <span className={`text-[10px] px-2.5 py-0.5 rounded-full font-bold border ${
                          isUpdate 
                            ? 'bg-blue-500/20 text-blue-700 dark:text-blue-300 border-blue-500/30' 
                            : 'bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/30'
                        }`}>
                          {isUpdate ? '🔄 Existing Profile Merge' : '✨ New Client'}
                        </span>
                      </div>

                      {/* Extracted Form Inputs */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase">Trade Name</label>
                          <input
                            type="text"
                            value={currentPreview.tradeName || ''}
                            onChange={(e) => updatePreviewField(msg.id, 'tradeName', e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-bold text-slate-900 dark:text-white text-xs focus:border-amber-500"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase">Legal Name</label>
                          <input
                            type="text"
                            value={currentPreview.legalName || ''}
                            onChange={(e) => updatePreviewField(msg.id, 'legalName', e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs focus:border-amber-500"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-amber-600 uppercase">PAN Number</label>
                          <input
                            type="text"
                            value={currentPreview.pan || ''}
                            onChange={(e) => updatePreviewField(msg.id, 'pan', e.target.value.toUpperCase())}
                            className="w-full px-2.5 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/40 font-mono font-black text-amber-800 dark:text-amber-300 text-xs focus:border-amber-500"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase">GSTIN Number</label>
                          <input
                            type="text"
                            value={currentPreview.gstin || ''}
                            onChange={(e) => updatePreviewField(msg.id, 'gstin', e.target.value.toUpperCase())}
                            placeholder="Optional / Pending"
                            className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono text-slate-900 dark:text-white text-xs focus:border-amber-500"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase">Entity Constitution</label>
                          <select
                            value={currentPreview.category || 'PVT_LTD'}
                            onChange={(e) => updatePreviewField(msg.id, 'category', e.target.value as ClientCategory)}
                            className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-semibold text-slate-900 dark:text-white text-xs focus:border-amber-500"
                          >
                            <option value="PVT_LTD">Private Limited</option>
                            <option value="LLP">LLP</option>
                            <option value="PARTNERSHIP">Partnership</option>
                            <option value="PROPRIETOR">Proprietorship</option>
                            <option value="INDIVIDUAL">Individual</option>
                            <option value="TRUST">Trust / NGO</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase">Contact Person</label>
                          <input
                            type="text"
                            value={currentPreview.contactPerson || ''}
                            onChange={(e) => updatePreviewField(msg.id, 'contactPerson', e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs focus:border-amber-500"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase">Mobile Phone</label>
                          <input
                            type="text"
                            value={currentPreview.phone || ''}
                            onChange={(e) => updatePreviewField(msg.id, 'phone', e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs focus:border-amber-500"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 uppercase">Email</label>
                          <input
                            type="text"
                            value={currentPreview.email || ''}
                            onChange={(e) => updatePreviewField(msg.id, 'email', e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white text-xs focus:border-amber-500"
                          />
                        </div>
                      </div>

                      {/* Action Commit Button */}
                      <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                        <span className="text-[11px] text-slate-500 flex items-center gap-1 font-medium">
                          <ShieldCheck size={13} className="text-emerald-500" /> Duplicate Safe (Zero Duplication)
                        </span>

                        <button
                          onClick={() => handleConfirmPreviewImport(msg.id, currentPreview, isUpdate, (msg.action?.data as any)?.id)}
                          className={`px-5 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-md transition-all active:scale-95 ${
                            isUpdate
                              ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-blue-600/25'
                              : 'bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-amber-500/25'
                          }`}
                        >
                          <Check size={14} /> {isUpdate ? '🔄 Merge & Update Profile' : '✨ Confirm & Create Client'}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 2. Interactive Document Vault Staging Card */}
                  {isVaultAction && msg.action && (
                    <div className="p-4 rounded-3xl bg-blue-50/80 dark:bg-slate-900/90 border-2 border-blue-500/40 shadow-xl space-y-3 animate-in zoom-in-95">
                      <div className="flex items-center justify-between pb-2 border-b border-blue-200 dark:border-slate-800">
                        <div className="flex items-center gap-2">
                          <Folder className="text-blue-500" size={16} />
                          <span className="font-bold text-xs text-slate-900 dark:text-white">
                            📂 Document Vault Staging
                          </span>
                        </div>
                        <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-blue-500/20 text-blue-700 dark:text-blue-300 font-bold border border-blue-500/30">
                          {msg.action.data?.category || 'General Documents'}
                        </span>
                      </div>

                      <div className="p-3 rounded-2xl bg-white dark:bg-slate-950 border border-blue-200 dark:border-slate-800 text-xs space-y-1.5">
                        <div className="flex items-center justify-between font-semibold">
                          <span className="text-slate-500 text-[11px]">Title:</span>
                          <span className="text-slate-900 dark:text-white font-bold">{msg.action.data?.documentTitle || msg.action.data?.fileName}</span>
                        </div>
                        <div className="flex items-center justify-between font-semibold">
                          <span className="text-slate-500 text-[11px]">Matched Client:</span>
                          <span className="text-blue-600 dark:text-blue-400 font-bold">{msg.action.data?.matchedClientName || 'General Firm Vault'}</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[10px] text-slate-500">
                          Correct domain: Document Vault
                        </span>
                        <button
                          onClick={() => {
                            executeAction(msg.action!);
                            setMessages(prev => prev.map(m => m.id === msg.id && m.action ? { ...m, action: { ...m.action, executed: true } } : m));
                            if (onNavigateTab) onNavigateTab('documents');
                          }}
                          className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-blue-600/25 transition-all active:scale-95"
                        >
                          <Check size={14} /> 📁 Save to Document Vault
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 3. Interactive Team Directory Staging Card */}
                  {isTeamAction && msg.action && (
                    <div className="p-4 rounded-3xl bg-indigo-50/80 dark:bg-slate-900/90 border-2 border-indigo-500/40 shadow-xl space-y-3 animate-in zoom-in-95">
                      <div className="flex items-center justify-between pb-2 border-b border-indigo-200 dark:border-slate-800">
                        <div className="flex items-center gap-2">
                          <UserCheck className="text-indigo-500" size={16} />
                          <span className="font-bold text-xs text-slate-900 dark:text-white">
                            👥 Team Directory Staging
                          </span>
                        </div>
                        <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 font-bold border border-indigo-500/30">
                          {Array.isArray(msg.action.data) ? `${msg.action.data.length} Member(s)` : '1 Member'}
                        </span>
                      </div>

                      <div className="p-2.5 rounded-2xl bg-white dark:bg-slate-950 border border-indigo-200 dark:border-slate-800 text-xs space-y-1 max-h-32 overflow-y-auto">
                        {Array.isArray(msg.action.data) && msg.action.data.map((m: any, idx: number) => (
                          <div key={idx} className="flex items-center justify-between py-0.5 border-b border-slate-100 dark:border-slate-900 last:border-0 text-[11px]">
                            <span className="font-bold text-slate-800 dark:text-slate-200">{m.name}</span>
                            <span className="text-indigo-600 dark:text-indigo-400 font-semibold">{m.designation || 'Staff'} ({m.role})</span>
                          </div>
                        ))}
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[10px] text-slate-500">
                          Correct domain: Team Directory
                        </span>
                        <button
                          onClick={() => {
                            executeAction(msg.action!);
                            setMessages(prev => prev.map(m => m.id === msg.id && m.action ? { ...m, action: { ...m.action, executed: true } } : m));
                            if (onNavigateTab) onNavigateTab('team');
                          }}
                          className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-md shadow-indigo-600/25 transition-all active:scale-95"
                        >
                          <Check size={14} /> 👥 Import to Team Directory
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 2. Standard Executed Action Card with Direct Right-Tab Navigation */}
                  {msg.action && msg.action.executed && (
                    <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs animate-in zoom-in-95">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                          {msg.action.type === 'LEARN_MEMORY' ? <Brain size={18} className="text-emerald-600" /> : <CheckCircle2 size={18} />}
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold text-emerald-900 dark:text-emerald-300 truncate">
                            {msg.action.title}
                          </p>
                          <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                            {msg.action.description}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                        {msg.action.targetTab && onNavigateTab && (
                          <button
                            type="button"
                            onClick={() => onNavigateTab(msg.action!.targetTab!)}
                            className="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold text-[11px] shadow-md shadow-amber-500/20 flex items-center gap-1.5 transition-all active:scale-95"
                          >
                            <span>👉 Open in {getTabDisplayName(msg.action.targetTab)}</span>
                            <ExternalLink size={12} />
                          </button>
                        )}
                        <span className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[10px] shadow-sm">
                          {msg.action.type === 'LEARN_MEMORY' ? '🧠 Saved to Memory' : 'Saved in App'}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {loading && (
            <div className="flex items-center gap-2 text-xs text-amber-600 dark:text-amber-400 font-bold animate-pulse">
              <Sparkles size={16} className="animate-spin" /> Agentic AI parsing document & extracting tax fields...
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Suggested Quick Agentic Commands */}
        <div className="flex flex-wrap gap-1.5 py-2 border-t border-slate-200 dark:border-slate-800">
          {[
            '🔁 Auto-setup repeated tasks for next due date',
            '🤖 Set Rakhi Agency turnover to 6 crore (Auto E-Invoice ON)',
            '📊 Set Balaji Filling Station turnover to 1.2 crore and income tax paid to 1.5 lakh (TDS ON)',
            '⚡ Auto-setup compliance applicability for all clients by turnover',
            '✅ Create GSTR-3B Task for Client',
            '💰 Record ₹15,000 Extra ROC Work'
          ].map((q, idx) => (
            <button
              key={idx}
              onClick={() => { sendUserPrompt(q.replace(/^[^\s]+\s/, '')); }}
              className="text-[10px] px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-amber-600 hover:border-amber-400 font-semibold transition-all shadow-sm cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>

        {/* Hidden File Input for PDF / Excel */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.xlsx,.xls,.csv,image/*"
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            if (files.length > 0) handleMultipleFilesUpload(files);
            e.target.value = "";
          }}
          className="hidden"
        />

        {/* Input Bar with Voice Mic & File Attachment */}
        <form onSubmit={handleSend} className="flex items-center gap-2 pt-2">
          
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="Attach GST Registration PDF or PAN Image"
            className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-amber-500 hover:border-amber-400 transition-all shadow-sm"
          >
            <Paperclip size={16} />
          </button>

          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask Agentic AI to do something (e.g. create client from GST PDF, add task, start office shift)..."
            className="flex-1 px-4 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white text-xs focus:border-amber-500 focus:outline-none shadow-sm placeholder:text-slate-400 font-medium"
          />

          {/* Voice Mic Button */}
          <button
            type="button"
            onClick={toggleVoiceInput}
            title="Speak command in English"
            className={`p-2.5 rounded-xl transition-all flex items-center justify-center ${
              isListening
                ? 'bg-red-500 text-white animate-pulse shadow-md shadow-red-500/30'
                : 'bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:text-amber-500 hover:border-amber-400'
            }`}
          >
            {isListening ? <MicOff size={16} /> : <Mic size={16} />}
          </button>

          <button
            type="submit"
            disabled={loading}
            className="p-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-bold transition-all shadow-md shadow-amber-500/20 active:scale-95 disabled:opacity-50"
          >
            <Send size={16} />
          </button>
        </form>

      </GlassCard>

    </div>
  );
};
