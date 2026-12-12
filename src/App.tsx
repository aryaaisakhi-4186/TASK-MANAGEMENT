import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { TaskProvider } from './context/TaskContext';
import { NotificationProvider } from './context/NotificationContext';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { Navbar } from './components/common/Navbar';
import { Sidebar } from './components/common/Sidebar';
import { MobileBottomNav } from './components/common/MobileBottomNav';
import { RoleSelectorModal } from './components/auth/RoleSelectorModal';
import { DashboardOverview } from './components/dashboard/DashboardOverview';
import { TaskMatrixGrid } from './components/tasks/TaskMatrixGrid';
import { TaskModal } from './components/tasks/TaskModal';
import { ClientMasterTable } from './components/clients/ClientMasterTable';
import { ClientPortalView } from './components/clients/ClientPortalView';
import { TeamMasterTable } from './components/team/TeamMasterTable';
import { DocumentVault } from './components/documents/DocumentVault';
import { ExtraWorkTracker } from './components/finance/ExtraWorkTracker';
import { AuditLogViewer } from './components/audit/AuditLogViewer';
import { CACompliBot } from './components/ai/CACompliBot';
import { FirmSettingsModal } from './components/settings/FirmSettingsModal';
import { FirebaseSyncModal } from './components/settings/FirebaseSyncModal';
import { InstallPWAModal } from './components/common/InstallPWAModal';
import { HomePageLogin } from './components/auth/HomePageLogin';
import { TrialBanner } from './components/common/TrialBanner';
import { GuestOnboardingModal } from './components/auth/GuestOnboardingModal';
import { GuestLeadsModal } from './components/settings/GuestLeadsModal';
import { OnlineUpdateModal } from './components/common/OnlineUpdateModal';
import { MobilePreviewModal } from './components/common/MobilePreviewModal';
import { TaskItem } from './types';
import { Smartphone, Download } from 'lucide-react';
import { usePWAInstall } from './hooks/usePWAInstall';

const MainPortal: React.FC = () => {
  const { currentRole, currentUser, logout, isAuthenticated } = useAuth();
  const { canDirectInstall, isInstalled, triggerInstall } = usePWAInstall();
  const [isMobilePreviewOpen, setIsMobilePreviewOpen] = useState(false);

  const isMobilePreviewMode =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('preview') === 'mobile';

  if (!isAuthenticated || !currentUser) {
    return <HomePageLogin />;
  }
  const [activeTab, setActiveTab] = useState<string>(() => {
    return currentRole === 'CLIENT' ? 'client-portal' : 'dashboard';
  });
  const [isRoleModalOpen, setIsRoleModalOpen] = useState(false);
  const [isFirebaseModalOpen, setIsFirebaseModalOpen] = useState(false);
  const [isInstallModalOpen, setIsInstallModalOpen] = useState(false);
  const [isGuestLeadsOpen, setIsGuestLeadsOpen] = useState(false);
  const [isOnlineUpdateOpen, setIsOnlineUpdateOpen] = useState(false);
  const [isGuestOnboardingOpen, setIsGuestOnboardingOpen] = useState(() => {
    return currentRole === 'GUEST' && !currentUser?.trialInfo?.isDemoSetup;
  });
  const [selectedTask, setSelectedTask] = useState<TaskItem | null | 'NEW'>(null);
  const [createTaskClientId, setCreateTaskClientId] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (currentRole === 'CLIENT') {
      setActiveTab('client-portal');
    } else if (activeTab === 'client-portal') {
      setActiveTab('dashboard');
    }
  }, [currentRole]);

  useEffect(() => {
    if (currentRole === 'GUEST' && !currentUser?.trialInfo?.isDemoSetup) {
      setIsGuestOnboardingOpen(true);
    }
  }, [currentRole, currentUser?.trialInfo?.isDemoSetup]);

  return (
    <div className="min-h-[100dvh] w-full max-w-full bg-slate-100/80 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col selection:bg-amber-500/30 selection:text-amber-800 transition-colors duration-200">
      
      {/* Top Corporate Navigation */}
      <Navbar 
        onOpenRoleModal={() => setIsRoleModalOpen(true)} 
        onOpenFirebaseModal={() => setIsFirebaseModalOpen(true)}
        onOpenGuestLeads={() => setIsGuestLeadsOpen(true)}
        onOpenOnlineUpdate={() => setIsOnlineUpdateOpen(true)}
        onOpenMobilePreview={!isMobilePreviewMode ? () => setIsMobilePreviewOpen(true) : undefined}
      />

      {/* Guest 15-Day Free Demo Lifecycle Banner */}
      <TrialBanner />

      {/* Mobile Install Quick Banner on Phones (hidden once installed) */}
      {!isInstalled && (
        <div className="md:hidden bg-gradient-to-r from-amber-500 to-amber-600 text-slate-950 px-3.5 py-2 flex items-center justify-between gap-2 text-xs font-bold shadow-sm">
          <div className="flex items-center gap-2 min-w-0">
            <Smartphone size={16} className="shrink-0" />
            <span className="truncate">Install TASK-VAANI App on Phone</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={async () => {
                if (canDirectInstall) {
                  const res = await triggerInstall();
                  if (res === 'unavailable') setIsInstallModalOpen(true);
                } else {
                  setIsInstallModalOpen(true);
                }
              }}
              className="px-2.5 py-1 rounded-lg bg-slate-950 text-white text-[11px] font-bold shadow flex items-center gap-1"
            >
              <Download size={12} />
              <span>{canDirectInstall ? 'Install Now' : 'Install'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Body */}
      <div className="flex-1 flex w-full max-w-full pb-24 md:pb-6 min-w-0">
        
        {/* Desktop Sidebar */}
        <Sidebar activeTab={activeTab} setActiveTab={setActiveTab} />

        {/* Content Viewport */}
        <main className="flex-1 p-2.5 sm:p-4 md:p-6 lg:p-8 min-w-0 w-full">
          {activeTab === 'dashboard' && (
            <DashboardOverview
              onOpenTaskModal={(task) => setSelectedTask(task)}
              setActiveTab={setActiveTab}
            />
          )}

          {activeTab === 'tasks' && (
            <TaskMatrixGrid
              onOpenCreateTask={(clientId) => {
                setCreateTaskClientId(clientId);
                setSelectedTask('NEW');
              }}
              onOpenEditTask={(task) => setSelectedTask(task)}
            />
          )}

          {activeTab === 'attendance' && <AuditLogViewer />}
          {activeTab === 'clients' && <ClientMasterTable />}

          {activeTab === 'client-portal' && <ClientPortalView />}

          {activeTab === 'team' && <TeamMasterTable />}

          {activeTab === 'documents' && <DocumentVault />}

          {activeTab === 'extra-work' && <ExtraWorkTracker />}

          {activeTab === 'audit' && <AuditLogViewer />}

          {activeTab === 'ai-bot' && <CACompliBot onNavigateTab={setActiveTab} />}

          {activeTab === 'settings' && <FirmSettingsModal />}
        </main>
      </div>

      {/* Mobile Native App Bottom Tab Bar */}
      <MobileBottomNav
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenRoleModal={() => setIsRoleModalOpen(true)}
      />

      {/* Modals */}
      <RoleSelectorModal
        isOpen={isRoleModalOpen}
        onClose={() => setIsRoleModalOpen(false)}
      />

      <InstallPWAModal
        isOpen={isInstallModalOpen}
        onClose={() => setIsInstallModalOpen(false)}
      />

      <FirebaseSyncModal
        isOpen={isFirebaseModalOpen}
        onClose={() => setIsFirebaseModalOpen(false)}
      />

      <GuestOnboardingModal
        isOpen={isGuestOnboardingOpen}
        onClose={() => setIsGuestOnboardingOpen(false)}
      />

      <GuestLeadsModal
        isOpen={isGuestLeadsOpen}
        onClose={() => setIsGuestLeadsOpen(false)}
      />

      <OnlineUpdateModal
        isOpen={isOnlineUpdateOpen}
        onClose={() => setIsOnlineUpdateOpen(false)}
      />

      {selectedTask && (
        <TaskModal
          isOpen={true}
          task={selectedTask === 'NEW' ? null : selectedTask}
          initialClientId={selectedTask === 'NEW' ? createTaskClientId : undefined}
          onClose={() => {
            setSelectedTask(null);
            setCreateTaskClientId(undefined);
          }}
        />
      )}

      <MobilePreviewModal
        isOpen={isMobilePreviewOpen}
        onClose={() => setIsMobilePreviewOpen(false)}
      />

    </div>
  );
};

export function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <TaskProvider>
            <NotificationProvider>
              <MainPortal />
            </NotificationProvider>
          </TaskProvider>
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

export default App;
