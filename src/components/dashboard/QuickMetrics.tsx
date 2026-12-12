import React from 'react';
import { useTasks } from '../../context/TaskContext';
import { useAuth } from '../../context/AuthContext';
import { CheckCircle2, Clock, AlertTriangle, Users, IndianRupee, ArrowUpRight } from 'lucide-react';
import { GlassCard } from '../common/GlassCard';
import { MetricReportType } from './MetricReportModal';

interface Props {
  onSelectMetricReport?: (type: MetricReportType) => void;
}

export const QuickMetrics: React.FC<Props> = ({ onSelectMetricReport }) => {
  const { tasks, clients, extraWork } = useTasks();
  const { currentRole, currentUser } = useAuth();

  const visibleTasks = (currentRole === 'TEAM' && currentUser)
    ? tasks.filter(t =>
        t.assignedTeamId === currentUser.id ||
        (t.assignedTeamName || '').trim().toLowerCase() === (currentUser.name || '').trim().toLowerCase() ||
        (t.description || '').toLowerCase().includes(`forwarded by ${(currentUser.name || '').trim().toLowerCase()}`)
      )
    : tasks;

  const totalTasks = visibleTasks.length;
  const completedTasks = visibleTasks.filter(t => t.status === 'DONE').length;
  const inProgressTasks = visibleTasks.filter(t => t.status === 'IN_PROGRESS').length;
  const pendingTasks = visibleTasks.filter(t => t.status === 'PENDING').length;
  const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

  const totalExtraReceivable = extraWork.reduce((acc, curr) => acc + curr.balanceDue, 0);

  const compactMetrics: {
    key: MetricReportType;
    shortLabel: string;
    value: string | number;
    icon: React.ReactNode;
    cardCls: string;
    textCls: string;
    barCls: string;
  }[] = [
    {
      key: 'COMPLIANCE_DONE',
      shortLabel: 'Done',
      value: completedTasks,
      icon: <CheckCircle2 size={12} className="shrink-0" />,
      cardCls: 'bg-emerald-500/10 border-emerald-500/35 text-emerald-700 dark:text-emerald-300',
      textCls: 'text-emerald-700 dark:text-emerald-300',
      barCls: 'bg-emerald-500',
    },
    {
      key: 'IN_PROGRESS',
      shortLabel: 'Process',
      value: inProgressTasks,
      icon: <Clock size={12} className="shrink-0" />,
      cardCls: 'bg-amber-500/10 border-amber-500/35 text-amber-800 dark:text-amber-300',
      textCls: 'text-amber-700 dark:text-amber-300',
      barCls: 'bg-amber-500',
    },
    {
      key: 'ACTION_PENDING',
      shortLabel: 'Pending',
      value: pendingTasks,
      icon: <AlertTriangle size={12} className="shrink-0" />,
      cardCls: 'bg-red-500/10 border-red-500/35 text-red-700 dark:text-red-300',
      textCls: 'text-red-600 dark:text-red-400',
      barCls: 'bg-red-500',
    },
    {
      key: 'EXTRA_FEES',
      shortLabel: currentRole === 'ADMIN' ? 'Fees' : 'Clients',
      value: currentRole === 'ADMIN' ? `₹${totalExtraReceivable.toLocaleString('en-IN')}` : clients.length,
      icon: currentRole === 'ADMIN' ? <IndianRupee size={12} className="shrink-0" /> : <Users size={12} className="shrink-0" />,
      cardCls: 'bg-blue-500/10 border-blue-500/35 text-blue-700 dark:text-blue-300',
      textCls: 'text-blue-700 dark:text-blue-300',
      barCls: 'bg-blue-500',
    },
  ];

  return (
    <>
      {/* Mobile Compact Single-Line 4-Tab Bar (< md) */}
      <div className="grid grid-cols-4 gap-1.5 md:hidden">
        {compactMetrics.map((m) => (
          <button
            key={m.key}
            type="button"
            onClick={() => onSelectMetricReport && onSelectMetricReport(m.key)}
            className={`px-1.5 py-2 rounded-xl border shadow-xs flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-all min-w-0 ${m.cardCls}`}
          >
            <div className="flex items-center gap-1 max-w-full">
              {m.icon}
              <span className="text-[10px] font-bold uppercase tracking-tight truncate">{m.shortLabel}</span>
            </div>
            <span className={`text-sm font-black font-mono leading-tight truncate max-w-full ${m.textCls}`}>
              {m.value}
            </span>
            <span className={`w-8 h-0.5 rounded-full opacity-75 ${m.barCls}`}></span>
          </button>
        ))}
      </div>

      {/* Desktop Single-Row Compact KPI Cards (md+) */}
      <div className="hidden md:grid grid-cols-4 gap-3">
        
        {/* 1. Completed Compliance */}
        <GlassCard 
          onClick={() => onSelectMetricReport && onSelectMetricReport('COMPLIANCE_DONE')}
          className="p-3 relative overflow-hidden cursor-pointer hover:border-emerald-500/60 hover:shadow-md hover:scale-[1.01] transition-all group" 
          glow="emerald"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider group-hover:text-emerald-700 dark:group-hover:text-emerald-300 transition-colors flex items-center gap-1 truncate">
                Compliance Done <ArrowUpRight size={11} className="opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
              </p>
              <div className="flex items-baseline gap-1.5 mt-0.5">
                <h3 className="text-xl font-black text-slate-900 dark:text-white">{completedTasks}</h3>
                <span className="text-[11px] text-slate-500 font-normal">/ {totalTasks} ({completionRate}%)</span>
              </div>
            </div>
            <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 group-hover:bg-emerald-500 group-hover:text-white transition-all shrink-0">
              <CheckCircle2 size={16} />
            </div>
          </div>
          <div className="w-full bg-slate-200 dark:bg-slate-800 h-1 rounded-full mt-2 overflow-hidden">
            <div className="bg-emerald-500 h-full rounded-full transition-all duration-500" style={{ width: `${completionRate}%` }}></div>
          </div>
        </GlassCard>

        {/* 2. In Progress Work */}
        <GlassCard 
          onClick={() => onSelectMetricReport && onSelectMetricReport('IN_PROGRESS')}
          className="p-3 relative overflow-hidden cursor-pointer hover:border-amber-500/60 hover:shadow-md hover:scale-[1.01] transition-all group" 
          glow="gold"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider group-hover:text-amber-700 dark:group-hover:text-amber-300 transition-colors flex items-center gap-1 truncate">
                In Progress <ArrowUpRight size={11} className="opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
              </p>
              <div className="flex items-baseline gap-1.5 mt-0.5">
                <h3 className="text-xl font-black text-amber-700 dark:text-amber-300">{inProgressTasks}</h3>
                <span className="text-[11px] text-amber-600 dark:text-amber-400/80 font-medium truncate">Active filings</span>
              </div>
            </div>
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30 group-hover:bg-amber-500 group-hover:text-slate-950 transition-all shrink-0">
              <Clock size={16} />
            </div>
          </div>
          <div className="w-full bg-slate-200 dark:bg-slate-800 h-1 rounded-full mt-2 overflow-hidden">
            <div className="bg-amber-500 h-full rounded-full transition-all duration-500" style={{ width: `${totalTasks > 0 ? (inProgressTasks/totalTasks)*100 : 0}%` }}></div>
          </div>
        </GlassCard>

        {/* 3. Pending / Overdue */}
        <GlassCard 
          onClick={() => onSelectMetricReport && onSelectMetricReport('ACTION_PENDING')}
          className="p-3 relative overflow-hidden cursor-pointer hover:border-red-500/60 hover:shadow-md hover:scale-[1.01] transition-all group"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider group-hover:text-red-700 dark:group-hover:text-red-400 transition-colors flex items-center gap-1 truncate">
                Action Pending <ArrowUpRight size={11} className="opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
              </p>
              <div className="flex items-baseline gap-1.5 mt-0.5">
                <h3 className="text-xl font-black text-red-600 dark:text-red-400">{pendingTasks}</h3>
                <span className="text-[11px] text-red-500 dark:text-red-400/80 font-medium truncate">Challans due</span>
              </div>
            </div>
            <div className="p-2 rounded-xl bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/30 group-hover:bg-red-500 group-hover:text-white transition-all shrink-0">
              <AlertTriangle size={16} />
            </div>
          </div>
          <div className="w-full bg-slate-200 dark:bg-slate-800 h-1 rounded-full mt-2 overflow-hidden">
            <div className="bg-red-500 h-full rounded-full transition-all duration-500" style={{ width: `${totalTasks > 0 ? (pendingTasks/totalTasks)*100 : 0}%` }}></div>
          </div>
        </GlassCard>

        {/* 4. Active Clients or Extra Work Fee */}
        <GlassCard 
          onClick={() => onSelectMetricReport && onSelectMetricReport('EXTRA_FEES')}
          className="p-3 relative overflow-hidden cursor-pointer hover:border-blue-500/60 hover:shadow-md hover:scale-[1.01] transition-all group"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors flex items-center gap-1 truncate">
                {currentRole === 'ADMIN' ? 'Extra Fees Due' : 'Active Retainers'} <ArrowUpRight size={11} className="opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
              </p>
              <div className="flex items-baseline gap-1.5 mt-0.5">
                <h3 className="text-xl font-black text-slate-900 dark:text-white">
                  {currentRole === 'ADMIN' ? `₹${totalExtraReceivable.toLocaleString('en-IN')}` : clients.length}
                </h3>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate">
                  {currentRole === 'ADMIN' ? `${extraWork.length} items` : 'clients'}
                </span>
              </div>
            </div>
            <div className="p-2 rounded-xl bg-blue-500/15 text-blue-600 dark:text-blue-400 border border-blue-500/30 group-hover:bg-blue-500 group-hover:text-white transition-all shrink-0">
              {currentRole === 'ADMIN' ? <IndianRupee size={16} /> : <Users size={16} />}
            </div>
          </div>
          <div className="w-full bg-slate-200 dark:bg-slate-800 h-1 rounded-full mt-2 overflow-hidden">
            <div className="bg-blue-500 h-full rounded-full" style={{ width: '85%' }}></div>
          </div>
        </GlassCard>

      </div>
    </>
  );
};
