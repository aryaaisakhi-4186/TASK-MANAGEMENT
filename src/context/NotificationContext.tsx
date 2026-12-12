import React, { createContext, useContext, useState } from 'react';

interface NotificationContextType {
  isAlarmOpen: boolean;
  setIsAlarmOpen: (open: boolean) => void;
  triggerMorningAlarm: () => void;
  snoozeAlarm: (minutes: number) => void;
  dismissAlarm: () => void;
  bulkDismissAlarms: () => void;
}

const NotificationContext = createContext<NotificationContextType | undefined>(undefined);

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isAlarmOpen, setIsAlarmOpen] = useState(false);

  const triggerMorningAlarm = () => {
    // 10:30 AM Chime removed by user preference
  };

  const snoozeAlarm = () => {
    setIsAlarmOpen(false);
  };

  const dismissAlarm = () => {
    setIsAlarmOpen(false);
  };

  const bulkDismissAlarms = () => {
    setIsAlarmOpen(false);
  };

  return (
    <NotificationContext.Provider value={{
      isAlarmOpen,
      setIsAlarmOpen,
      triggerMorningAlarm,
      snoozeAlarm,
      dismissAlarm,
      bulkDismissAlarms
    }}>
      {children}
    </NotificationContext.Provider>
  );
};

export const useNotification = () => {
  const context = useContext(NotificationContext);
  if (!context) throw new Error('useNotification must be used within a NotificationProvider');
  return context;
};
