import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useTasks } from '../../context/TaskContext';
import { ShieldCheck, Sun, Moon, LogOut, Sparkles, Scale, Coffee, Utensils, Play, Power, Flame, Cloud, Users, Rocket, Smartphone } from 'lucide-react';
import { FirebaseService } from '../../services/firebaseService';

export const Navbar: React.FC<{ 
  onOpenRoleModal: () => void; 
  onOpenFirebaseModal?: () => void;
  onOpenGuestLeads?: () => void;
  onOpenOnlineUpdate?: () => void;
  onOpenMobilePreview?: () => void;
}> = ({ onOpenRoleModal, onOpenFirebaseModal, onOpenGuestLeads, onOpenOnlineUpdate, onOpenMobilePreview }) => {
  const { currentUser, currentRole, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { 
    officeStatus, 
    officeLoginTime, 
    lunchStartTime, 
    totalLunchMinutesToday, 
    loginOffice, 
    logoffOffice, 
    startLunchBreak, 
    endLunchBreak,
    autoSetupNextCycleRecurringTasks,
    settings
  } = useTasks();

  const getRoleBadge = () => {
    switch (currentRole) {
      case 'ADMIN':
        return <span className="bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/30 text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">Admin</span>;
      case 'TEAM':
        return <span className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">Team Member</span>;
      case 'CLIENT':
        return <span className="bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30 text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">Client View</span>;
      case 'GUEST':
      default:
        return <span className="bg-slate-500/15 text-slate-700 dark:text-slate-300 border border-slate-500/30 text-xs px-2.5 py-0.5 rounded-full font-bold uppercase tracking-wider">Guest Mode</span>;
    }
  };

  return (
    <header className="sticky top-0 z-30 w-full max-w-full bg-white/95 dark:bg-slate-950/90 backdrop-blur-xl border-b border-slate-200/90 dark:border-slate-800/80 px-2 sm:px-4 lg:px-6 py-2 transition-colors shadow-sm overflow-x-hidden">
      <div className="w-full max-w-full flex items-center justify-between gap-1.5 md:gap-4">
        
        {/* Logo & Branding */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 min-w-0">
          <div className="relative flex items-center justify-center w-7 h-7 sm:w-10 sm:h-10 rounded-lg sm:rounded-xl bg-gradient-to-br from-amber-500 via-amber-600 to-amber-700 text-white shadow-md shadow-amber-500/30 border border-amber-400 shrink-0">
            <Scale className="text-white w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs sm:text-lg font-black tracking-wider text-slate-900 dark:text-white font-serif whitespace-nowrap">TASK-VAANI</span>
            </div>
            <p className="hidden sm:block text-[10px] text-slate-500 dark:text-slate-400 tracking-wide font-medium whitespace-nowrap truncate">Statutory Compliance Hub</p>
          </div>
        </div>

        {/* Desktop Center Shift Status & Lunch Break Push Button Widget */}
        {currentRole !== 'CLIENT' && (
          <div className="hidden md:flex items-center gap-1.5 shrink-0">
            {officeStatus === 'LOGGED_OFF' && (
              <button
                onClick={() => loginOffice(currentUser?.id || 'admin', currentUser?.name || 'Staff')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-md shadow-emerald-600/20 active:scale-95 transition-all"
              >
                <span className="w-2 h-2 rounded-full bg-white animate-ping"></span>
                <Power size={13} />
                <span>🟢 Office Login (Shift IN)</span>
              </button>
            )}

            {officeStatus === 'LOGGED_IN' && (
              <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
                <div className="px-2.5 py-1 text-[11px] font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                  <span className="hidden sm:inline font-mono">Shift IN:</span>
                  <span className="font-mono">
                    {officeLoginTime ? new Date(officeLoginTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : 'Active'}
                  </span>
                </div>

                {/* Lunch Break Push Button (ON) */}
                <button
                  onClick={() => startLunchBreak(currentUser?.id || 'admin', currentUser?.name || 'Staff')}
                  title="Turn ON Lunch Break"
                  className="px-3 py-1 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs flex items-center gap-1.5 shadow-sm transition-all active:scale-95 border border-amber-400"
                >
                  <Utensils size={13} />
                  <span>🍽️ Lunch Break [PUSH ON]</span>
                </button>

                {/* Office Log Off Button */}
                <button
                  onClick={() => {
                    if (window.confirm('Are you sure you want to Log-Off from Office shift for the day? Your net working hours and shift report will be recorded.')) {
                      logoffOffice(currentUser?.id || 'admin', currentUser?.name || 'Staff');
                    }
                  }}
                  title="Office Shift Log-Off"
                  className="px-2.5 py-1 rounded-xl hover:bg-red-500/20 text-red-600 hover:text-red-700 dark:text-red-400 text-xs font-bold transition-all flex items-center gap-1"
                >
                  <Power size={12} />
                  <span className="hidden sm:inline">Log-off</span>
                </button>
              </div>
            )}

            {officeStatus === 'ON_LUNCH_BREAK' && (
              <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-amber-500/15 border border-amber-500/40">
                <div className="px-2.5 py-1 text-[11px] font-bold text-amber-900 dark:text-amber-300 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping"></span>
                  <span>🍽️ ON LUNCH BREAK</span>
                  <span className="font-mono text-[10px]">
                    (Since {lunchStartTime ? new Date(lunchStartTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : 'Now'})
                  </span>
                </div>

                {/* Resume Work / End Lunch Break Push Button (OFF) */}
                <button
                  onClick={() => endLunchBreak(currentUser?.id || 'admin', currentUser?.name || 'Staff')}
                  title="Turn OFF Lunch Break & Resume Work"
                  className="px-3.5 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center gap-1.5 shadow-md shadow-emerald-600/30 transition-all active:scale-95"
                >
                  <Play size={13} />
                  <span>▶ Break OFF (Resume Work)</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Right Action Icons & User Status */}
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          
          {/* AI Next-Due Setup Button (Desktop & Mobile) */}
          <button
            type="button"
            onClick={() => {
              const count = autoSetupNextCycleRecurringTasks();
              if (count > 0) {
                alert(`🤖 CA CompliBot AI:\n${count} completed Repeated Compliance Task(s) have been automatically set to PENDING for their Next Due Date!`);
              } else {
                alert('🤖 CA CompliBot AI:\nAll Repeated Compliance Tasks are already active for their current Due Date. Whenever a Repeated task is marked DONE, AI will automatically set it up for the next due date!');
              }
            }}
            title="CA CompliBot AI: Auto-setup completed Repeated tasks for their Next Due Date"
            className="px-1.5 sm:px-2.5 py-1 sm:py-2 rounded-lg sm:rounded-xl bg-blue-600/15 hover:bg-blue-600 text-blue-700 dark:text-blue-300 hover:text-white border border-blue-500/30 text-[10px] sm:text-xs font-bold transition-all cursor-pointer shadow-sm flex items-center gap-1 whitespace-nowrap"
          >
            <span>🔁</span>
            <span className="sm:hidden">AI Due</span>
            <span className="hidden sm:inline">AI Next-Due Setup</span>
          </button>

          {/* Desktop Mobile Screen Preview Toggle */}
          {onOpenMobilePreview && (
            <button
              onClick={onOpenMobilePreview}
              title="Preview App in Mobile Phone Mode"
              className="hidden md:flex p-2 sm:px-2.5 sm:py-2 rounded-xl bg-amber-500/15 dark:bg-amber-500/20 border border-amber-500/40 text-amber-800 dark:text-amber-300 hover:bg-amber-500 hover:text-slate-950 transition-all shadow-sm items-center gap-1.5 text-xs font-bold"
            >
              <Smartphone size={15} />
              <span className="hidden lg:inline">Mobile Mode</span>
            </button>
          )}

          {/* 1-Click Update Online Button */}
          {onOpenOnlineUpdate && (
            <button
              onClick={onOpenOnlineUpdate}
              title="1-Click Publish & Update App Changes Online"
              className="p-1.5 sm:px-2.5 sm:py-2 rounded-lg sm:rounded-xl bg-emerald-500/15 dark:bg-emerald-500/20 border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500 hover:text-slate-950 transition-all shadow-sm flex items-center gap-1.5 text-xs font-black"
            >
              <Rocket size={15} className="text-emerald-500" />
              <span className="hidden md:inline">Update Online</span>
            </button>
          )}

          {/* Admin Guest Leads Button */}
          {currentRole === 'ADMIN' && onOpenGuestLeads && (
            <button
              onClick={onOpenGuestLeads}
              title="View Guest Demo Leads & 15-Day Trial Records"
              className="hidden sm:flex p-2 rounded-xl bg-purple-500/10 dark:bg-purple-500/15 border border-purple-500/30 text-purple-600 dark:text-purple-400 hover:bg-purple-500 hover:text-white transition-all shadow-sm items-center gap-1.5 text-xs font-bold"
            >
              <Users size={16} className="text-purple-500" />
              <span className="hidden lg:inline">Guest Leads</span>
            </button>
          )}

          {/* Firebase Cloud Sync Button (Visible on both Desktop & Mobile) */}
          {onOpenFirebaseModal && (
            <button
              onClick={onOpenFirebaseModal}
              title={FirebaseService.isConfigured() ? 'Cloud Sync Active (Click for Phone Sync Link)' : 'Connect Cloud Sync for Real-Time Phone + PC Sync'}
              className="relative flex p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-orange-500/10 dark:bg-orange-500/15 border border-orange-500/30 text-orange-600 dark:text-orange-400 hover:bg-orange-500 hover:text-white transition-all shadow-sm items-center gap-1 text-xs font-bold"
            >
              <Flame size={15} className="text-orange-500" />
              <span className="hidden lg:inline">Cloud Sync</span>
              {FirebaseService.isConfigured() && (
                <span className="w-2 h-2 rounded-full bg-emerald-500 absolute -top-0.5 -right-0.5 border border-white dark:border-slate-950" title="Live Cloud Connected" />
              )}
            </button>
          )}

          {/* Theme Toggle */}
          <button
            onClick={toggleTheme}
            title="Toggle Day Light / Dark / High-Contrast Theme"
            className="p-1.5 sm:p-2 rounded-lg sm:rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700/60 text-slate-700 dark:text-slate-300 hover:text-amber-600 dark:hover:text-white hover:bg-amber-50 dark:hover:bg-slate-800 transition-all shadow-sm"
          >
            {theme === 'light' ? <Sun size={15} className="text-amber-500" /> : <Moon size={15} className="text-amber-400" />}
          </button>

          {/* Role Switcher Button */}
          <button
            onClick={onOpenRoleModal}
            className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 hover:border-amber-500/50 text-slate-800 dark:text-slate-200 hover:text-amber-600 dark:hover:text-white transition-all text-xs font-semibold shadow-sm"
          >
            <ShieldCheck size={16} className="text-amber-500" />
            <span>Switch Role</span>
            {getRoleBadge()}
          </button>

          {/* Current User Pill */}
          <div className="flex items-center gap-1 sm:gap-2 pl-1 sm:pl-2 border-l border-slate-200 dark:border-slate-800 shrink-0">
            <button
              type="button"
              onClick={onOpenRoleModal}
              title="Switch Role / Profile"
              className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-gradient-to-tr from-amber-500 to-amber-400 flex items-center justify-center text-slate-950 font-bold text-xs shadow-md shrink-0 cursor-pointer"
            >
              {currentUser?.avatar ? (
                <img src={currentUser.avatar} alt="User" className="w-full h-full rounded-full object-cover" />
              ) : (
                (currentUser?.name && !currentUser.name.includes('ARYA ASSOCIATES') ? currentUser.name : (settings.adminName || 'RAVI KATARA')).charAt(0) || 'U'
              )}
            </button>
            <div className="hidden md:block text-left">
              <p className="text-xs font-bold text-slate-900 dark:text-white line-clamp-1">
                {currentUser?.name && !currentUser.name.includes('ARYA ASSOCIATES') && !currentUser.name.includes('VAANI') 
                  ? currentUser.name 
                  : (settings.adminName || 'RAVI KATARA')}
              </p>
              <p className="text-[10px] text-slate-500 dark:text-slate-400">
                {currentUser?.designation && currentUser.designation !== 'Principal Partner'
                  ? currentUser.designation
                  : (settings.adminDesignation || currentUser?.designation || currentRole)}
              </p>
            </div>
            <button
              onClick={logout}
              title="Log Off / Logout"
              className="p-1.5 rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500 hover:text-white border border-red-500/25 transition-all shrink-0"
            >
              <LogOut size={15} />
            </button>
          </div>

        </div>

      </div>

      {/* Mobile Compact Office Shift & Lunch Break Bar (< md) */}
      {currentRole !== 'CLIENT' && (
        <div className="md:hidden mt-2 pt-2 border-t border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-2">
          {officeStatus === 'LOGGED_OFF' && (
            <button
              onClick={() => loginOffice(currentUser?.id || 'admin', currentUser?.name || 'Staff')}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow-sm active:scale-95 transition-all"
            >
              <span className="w-2 h-2 rounded-full bg-white animate-ping"></span>
              <Power size={13} />
              <span>🟢 Office Login (Shift IN)</span>
            </button>
          )}

          {officeStatus === 'LOGGED_IN' && (
            <div className="w-full flex items-center justify-between gap-1.5 p-1 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
              <div className="px-2 py-1 text-[11px] font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1 shrink-0">
                <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                <span className="font-mono">
                  IN {officeLoginTime ? new Date(officeLoginTime).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : 'Active'}
                </span>
              </div>

              <button
                onClick={() => startLunchBreak(currentUser?.id || 'admin', currentUser?.name || 'Staff')}
                className="flex-1 justify-center px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-[11px] flex items-center gap-1 shadow-xs active:scale-95"
              >
                <Utensils size={12} />
                <span>🍽️ Lunch Break</span>
              </button>

              <button
                onClick={() => {
                  if (window.confirm('Are you sure you want to Log-Off from Office shift for the day? Your net working hours and shift report will be recorded.')) {
                    logoffOffice(currentUser?.id || 'admin', currentUser?.name || 'Staff');
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-red-500/15 text-red-700 dark:text-red-300 text-[11px] font-bold flex items-center gap-1 shrink-0"
              >
                <Power size={12} />
                <span>Off</span>
              </button>
            </div>
          )}

          {officeStatus === 'ON_LUNCH_BREAK' && (
            <div className="w-full flex items-center justify-between gap-1.5 p-1 rounded-xl bg-amber-500/15 border border-amber-500/40">
              <div className="px-2 py-1 text-[11px] font-bold text-amber-900 dark:text-amber-300 flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-ping"></span>
                <span>🍽️ On Lunch</span>
              </div>

              <button
                onClick={() => endLunchBreak(currentUser?.id || 'admin', currentUser?.name || 'Staff')}
                className="flex-1 justify-center px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-black text-[11px] flex items-center gap-1 shadow-xs active:scale-95"
              >
                <Play size={12} />
                <span>▶ Resume Work</span>
              </button>
            </div>
          )}
        </div>
      )}
    </header>
  );
};
