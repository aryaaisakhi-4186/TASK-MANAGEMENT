import React, { createContext, useContext, useState, useEffect } from 'react';
import { UserProfile, UserRole } from '../types';
import { StorageService } from '../services/storage';

interface AuthContextType {
  currentUser: UserProfile | null;
  currentRole: UserRole;
  loginAsAdmin: (password: string) => boolean;
  loginAsTeam: (teamId: string, pin?: string) => boolean;
  loginAsClient: (pan: string, password?: string) => boolean;
  loginAsGuest: () => void;
  loginAsGuestWithMobile: (mobile: string, password: string, name: string, firmName?: string, city?: string, email?: string) => { success: boolean; error?: string };
  updateGuestDemoSetup: (firmName: string, city: string, email?: string) => void;
  refreshAdminSession: () => void;
  logout: () => void;
  isAuthenticated: boolean;
}

const GUEST_USER: UserProfile = {
  id: 'guest',
  name: 'Guest Observer',
  role: 'GUEST',
  designation: 'Read-Only Viewer',
};

const ADMIN_USER: UserProfile = {
  id: 'admin',
  name: 'RAVI KATARA',
  role: 'ADMIN',
  designation: 'Senior Partner (Tax & Audit)',
  email: 'arya.taskmanagement@gmail.com',
  phone: '+91-8815052555',
  avatar: 'https://images.unsplash.com/photo-1560250097-0b93528c311a?auto=format&fit=crop&q=80&w=250',
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => {
    return StorageService.getAuthSession() || null;
  });

  const currentRole: UserRole = currentUser ? currentUser.role : 'GUEST';

  const refreshAdminSession = () => {
    const settings = StorageService.getSettings();
    const team = StorageService.getTeam();
    const memberName = settings.adminName || (team.length > 0 ? team[0].name : 'RAVI KATARA');
    const memberPost = settings.adminDesignation || (team.length > 0 ? team[0].designation : 'Senior Partner (Tax & Audit)');

    setCurrentUser(prev => {
      if (prev && prev.role === 'ADMIN') {
        const updated: UserProfile = {
          ...prev,
          name: memberName,
          designation: memberPost,
          email: settings.firmEmail || settings.cloudStorageEmail || 'arya.taskmanagement@gmail.com',
          phone: settings.firmPhone || '+91-8815052555'
        };
        StorageService.saveAuthSession(updated);
        return updated;
      }
      return prev;
    });
  };

  useEffect(() => {
    refreshAdminSession();

    const syncSession = () => {
      const latest = StorageService.getAuthSession() || null;
      setCurrentUser(prev => (JSON.stringify(prev) === JSON.stringify(latest) ? prev : latest));
    };

    const handleStorage = (e: StorageEvent) => {
      if (!e.key || e.key === 'taskvaani_auth_session_v1') {
        syncSession();
      }
    };
    window.addEventListener('storage', handleStorage);

    let bc: BroadcastChannel | null = null;
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel('TASK_VAANI_REALTIME_BUS');
        bc.onmessage = (event) => {
          if (event.data?.type === 'REALTIME_STATE_SYNC' && event.data?.senderTabId !== StorageService.TAB_INSTANCE_ID) {
            syncSession();
          }
        };
      } catch {}
    }

    return () => {
      window.removeEventListener('storage', handleStorage);
      if (bc) bc.close();
    };
  }, []);

  const loginAsAdmin = (password: string): boolean => {
    const settings = StorageService.getSettings();
    const validPassword = StorageService.getAdminPassword() || settings.adminPasswordHash || 'admin123';
    const isMatched = password === validPassword;
    if (isMatched) {
      const team = StorageService.getTeam();
      const memberName = settings.adminName || (team.length > 0 ? team[0].name : 'RAVI KATARA');
      const memberPost = settings.adminDesignation || (team.length > 0 ? team[0].designation : 'Senior Partner (Tax & Audit)');

      const adminUser: UserProfile = {
        ...ADMIN_USER,
        name: memberName,
        designation: memberPost,
        email: settings.firmEmail || settings.cloudStorageEmail || ADMIN_USER.email,
        phone: settings.firmPhone || '+91-8815052555'
      };
      setCurrentUser(adminUser);
      StorageService.saveAuthSession(adminUser);
      StorageService.addAuditLog({
        actorId: 'admin',
        actorName: adminUser.name,
        role: 'ADMIN',
        action: 'LOGIN_ADMIN',
        category: 'AUTH',
        details: 'Admin authenticated successfully via password.'
      });
      return true;
    }
    return false;
  };

  const loginAsTeam = (teamId: string, _pin?: string): boolean => {
    const teamMembers = StorageService.getTeam();
    const member = teamMembers.find(t => t.id === teamId || t.phone === teamId || t.name.toLowerCase() === teamId.toLowerCase());
    if (member) {
      const user: UserProfile = {
        ...member,
        role: 'TEAM',
      };
      setCurrentUser(user);
      StorageService.saveAuthSession(user);
      StorageService.addAuditLog({
        actorId: user.id,
        actorName: user.name,
        role: 'TEAM',
        action: 'LOGIN_TEAM',
        category: 'AUTH',
        details: `Team member ${user.name} logged in.`
      });
      return true;
    }
    return false;
  };

  const loginAsClient = (pan: string, _password = 'client123'): boolean => {
    const clients = StorageService.getClients();
    const formattedPan = pan.toUpperCase().trim();
    const client = clients.find(c => c.pan.toUpperCase() === formattedPan);
    if (client) {
      const clientUser: UserProfile = {
        id: client.id,
        name: client.tradeName,
        role: 'CLIENT',
        pan: client.pan,
        email: client.email,
        phone: client.phone,
        designation: `Client Portal (${client.category})`,
      };
      setCurrentUser(clientUser);
      StorageService.saveAuthSession(clientUser);
      StorageService.addAuditLog({
        actorId: client.id,
        actorName: client.tradeName,
        role: 'CLIENT',
        action: 'LOGIN_CLIENT',
        category: 'AUTH',
        details: `Client ${client.tradeName} logged in with PAN ${client.pan}.`
      });
      return true;
    }
    return false;
  };

  const loginAsGuest = () => {
    setCurrentUser(GUEST_USER);
    StorageService.saveAuthSession(GUEST_USER);
    StorageService.addAuditLog({
      actorId: 'guest',
      actorName: 'Guest Observer',
      role: 'GUEST',
      action: 'LOGIN_GUEST',
      category: 'AUTH',
      details: 'Guest user accessed read-only mode.'
    });
  };

  const loginAsGuestWithMobile = (
    mobile: string, 
    password: string, 
    name: string,
    firmName?: string,
    city?: string,
    email?: string
  ): { success: boolean; error?: string } => {
    const cleanMobile = mobile.replace(/[^0-9]/g, '').trim();
    if (cleanMobile.length !== 10) {
      return { success: false, error: 'Please enter a valid 10-digit Mobile Number.' };
    }
    if (!name || !name.trim()) {
      return { success: false, error: 'Please enter your Name (Required).' };
    }
    const expectedPin = cleanMobile.slice(-4);
    if (password !== expectedPin && password !== '1234') {
      return { 
        success: false, 
        error: `Invalid password! For mobile ${cleanMobile}, the password must be the last 4 digits (${expectedPin}).` 
      };
    }

    // Register or fetch Guest Lead record with 15-day trial
    const lead = StorageService.addOrUpdateGuestLead({
      name: name.trim(),
      phone: cleanMobile,
      firmName: firmName || '',
      city: city || '',
      email: email || ''
    });

    if (lead.approvalStatus === 'REJECTED') {
      return { 
        success: false, 
        error: `Your Guest Demo access has been deactivated by Admin.${lead.remark ? ` Reason: "${lead.remark}"` : ''} Please contact Administration.` 
      };
    }

    // Calculate trial days remaining
    const expiryMs = new Date(lead.trialEndDate).getTime();
    const nowMs = Date.now();
    const daysRemaining = Math.max(0, Math.ceil((expiryMs - nowMs) / (1000 * 60 * 60 * 24)));
    const isExpired = daysRemaining <= 0;

    const guestUser: UserProfile = {
      id: `guest-${cleanMobile}`,
      name: lead.name,
      role: 'GUEST',
      phone: cleanMobile,
      email: lead.email,
      designation: isExpired 
        ? 'Guest (15-Day Free Demo Expired — Read Only)' 
        : `Guest (${daysRemaining} Days Free Demo Active)`,
      trialInfo: {
        startDate: lead.trialStartDate,
        endDate: lead.trialEndDate,
        daysRemaining,
        isExpired,
        firmName: lead.firmName,
        city: lead.city,
        isDemoSetup: lead.isDemoSetup
      }
    };

    setCurrentUser(guestUser);
    StorageService.saveAuthSession(guestUser);
    StorageService.addAuditLog({
      actorId: guestUser.id,
      actorName: guestUser.name,
      role: 'GUEST',
      action: 'LOGIN_GUEST_MOBILE',
      category: 'AUTH',
      details: `Guest ${guestUser.name} (${cleanMobile}) logged in. 15-Day Trial Status: ${daysRemaining} days remaining.`
    });

    return { success: true };
  };

  const updateGuestDemoSetup = (firmName: string, city: string, email?: string) => {
    if (!currentUser || currentUser.role !== 'GUEST' || !currentUser.phone) return;
    const updatedLead = StorageService.addOrUpdateGuestLead({
      name: currentUser.name,
      phone: currentUser.phone,
      firmName: firmName.trim(),
      city: city.trim(),
      email: email?.trim() || currentUser.email || '',
      isDemoSetup: true
    });

    const expiryMs = new Date(updatedLead.trialEndDate).getTime();
    const nowMs = Date.now();
    const daysRemaining = Math.max(0, Math.ceil((expiryMs - nowMs) / (1000 * 60 * 60 * 24)));

    const updatedUser: UserProfile = {
      ...currentUser,
      email: updatedLead.email,
      trialInfo: {
        startDate: updatedLead.trialStartDate,
        endDate: updatedLead.trialEndDate,
        daysRemaining,
        isExpired: daysRemaining <= 0,
        firmName: updatedLead.firmName,
        city: updatedLead.city,
        isDemoSetup: true
      }
    };

    setCurrentUser(updatedUser);
    StorageService.saveAuthSession(updatedUser);
  };

  const logout = () => {
    if (currentUser) {
      StorageService.addAuditLog({
        actorId: currentUser.id,
        actorName: currentUser.name,
        role: currentUser.role,
        action: 'LOGOUT',
        category: 'AUTH',
        details: `User ${currentUser.name} logged out from portal.`
      });
    }
    setCurrentUser(null);
    StorageService.saveAuthSession(null);
  };

  return (
    <AuthContext.Provider value={{
      currentUser,
      currentRole,
      loginAsAdmin,
      loginAsTeam,
      loginAsClient,
      loginAsGuest,
      loginAsGuestWithMobile,
      updateGuestDemoSetup,
      refreshAdminSession,
      logout,
      isAuthenticated: !!currentUser
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within an AuthProvider');
  return context;
};
