import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  EyeOff,
  Mail,
  PauseCircle,
  PlayCircle,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import {
  cancelAdminSchedule,
  createAdminSchedule,
  deleteAdminSchedule,
  fetchAdminSchedules,
  resendAdminScheduleSelected,
  retryAdminScheduleFailed,
  sendAdminScheduleNow,
  triggerAdminSchedulerTick,
  updateAdminSchedule,
  updateSchedulerGlobalEnabled,
} from '../lib/api.ts';
import { mapTimezoneAlias } from '../lib/clubData.ts';
import type {
  DeliveryScheduleStatus,
  EarlyAccessDeliverySchedule,
  EarlyAccessPassword,
  EarlyAccessSubscriber,
  IntegrationsConfig,
  StoreSettings,
} from '../types.ts';

interface EarlyAccessSchedulerPanelProps {
  settings: StoreSettings;
  integrations: IntegrationsConfig;
  accessPasswords: EarlyAccessPassword[];
  subscribers: EarlyAccessSubscriber[];
  activePasscode: string;
  onSyncResults: (schedules: EarlyAccessDeliverySchedule[]) => void;
  onToast: (message: string) => void;
}

const TIMEZONE_OPTIONS = [
  { value: 'Morocco/Casablanca', label: 'Morocco/Casablanca (Africa/Casablanca)' },
  { value: 'Europe/Paris', label: 'Europe/Paris (CET/CEST)' },
  { value: 'Europe/London', label: 'Europe/London (GMT/BST)' },
  { value: 'America/New_York', label: 'America/New_York (EST/EDT)' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles (PST/PDT)' },
  { value: 'Asia/Dubai', label: 'Asia/Dubai (GST)' },
  { value: 'UTC', label: 'UTC (Coordinated Universal Time)' },
];

function getDefaultDateAndTime(): { date: string; time: string } {
  const future = new Date(Date.now() + 60 * 60 * 1000);
  const year = future.getFullYear();
  const month = String(future.getMonth() + 1).padStart(2, '0');
  const day = String(future.getDate()).padStart(2, '0');
  const hours = String(future.getHours()).padStart(2, '0');
  const minutes = String(future.getMinutes()).padStart(2, '0');
  return {
    date: `${year}-${month}-${day}`,
    time: `${hours}:${minutes}`,
  };
}

function getStatusBadgeProps(status: DeliveryScheduleStatus): {
  label: string;
  classes: string;
} {
  switch (status) {
    case 'scheduled':
      return {
        label: 'Scheduled',
        classes: 'border-sky-500/40 bg-sky-500/10 text-sky-300',
      };
    case 'sending':
      return {
        label: 'Sending',
        classes: 'border-[#B85C5F]/50 bg-[#8A3B3E]/20 text-[#D48285]',
      };
    case 'completed':
      return {
        label: 'Completed',
        classes: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
      };
    case 'partially_failed':
      return {
        label: 'Partially Failed',
        classes: 'border-[#A64B4E]/50 bg-[#7A2E31]/25 text-[#D89496]',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        classes: 'border-red-500/40 bg-red-500/10 text-red-300',
      };
  }
}

export function EarlyAccessSchedulerPanel({
  settings,
  integrations,
  accessPasswords,
  subscribers,
  activePasscode,
  onSyncResults,
  onToast,
}: EarlyAccessSchedulerPanelProps) {
  const initialDefaults = useMemo(() => getDefaultDateAndTime(), []);

  const [loading, setLoading] = useState(true);
  const [globalEnabled, setGlobalEnabled] = useState(true);
  const [resendConfigured, setResendConfigured] = useState(false);
  const [schedules, setSchedules] = useState<EarlyAccessDeliverySchedule[]>([]);

  // Form state (create or edit/reschedule)
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [launchName, setLaunchName] = useState('Drop 01 — Private Launch');
  const [selectedPasscode, setSelectedPasscode] = useState(activePasscode);
  const [scheduledDate, setScheduledDate] = useState(initialDefaults.date);
  const [scheduledTime, setScheduledTime] = useState(initialDefaults.time);
  const [timezone, setTimezone] = useState(settings.countdownTimezone || 'Morocco/Casablanca');
  const [scheduleEnabled, setScheduleEnabled] = useState(true);
  const [targetMode, setTargetMode] = useState<'all_approved' | 'selected'>('all_approved');
  const [selectedCustomerIds, setSelectedCustomerIds] = useState<string[]>([]);
  const [customerSearch, setCustomerSearch] = useState('');
  const [emailSubject, setEmailSubject] = useState(
    integrations.resendSubject || 'CRESCENT CLUB® — Your Private Early Access Code'
  );
  const [emailMessage, setEmailMessage] = useState(
    integrations.resendTemplate ||
      'Welcome to CRESCENT CLUB® — NOT MADE TO BLEND.\n\nYour private Early Access Passcode is: {{code}}\n\nEnter it at the gate to enter the boutique and unlock the drop.'
  );
  const [resetOnReschedule, setResetOnReschedule] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [submitting, setSubmitting] = useState<'save' | 'send_now' | null>(null);

  // Delivery management view state
  const [expandedScheduleId, setExpandedScheduleId] = useState<string | null>(null);
  const [resendSelectionBySchedule, setResendSelectionBySchedule] = useState<
    Record<string, string[]>
  >({});
  const [busyScheduleAction, setBusyScheduleAction] = useState<string | null>(null);

  const approvedEmailCustomers = useMemo(
    () => subscribers.filter((s) => s.type === 'email' && s.status === 'approved'),
    [subscribers]
  );

  const pendingEmailCount = useMemo(
    () => subscribers.filter((s) => s.type === 'email' && s.status === 'pending').length,
    [subscribers]
  );

  const filteredApprovedCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return approvedEmailCustomers;
    return approvedEmailCustomers.filter((c) => c.contact.toLowerCase().includes(q));
  }, [approvedEmailCustomers, customerSearch]);

  const effectiveTargetRecipients = useMemo(() => {
    if (targetMode === 'all_approved') {
      return approvedEmailCustomers.map((s) => ({
        subscriberId: s.id,
        email: s.contact,
      }));
    }
    const picked = new Set(selectedCustomerIds);
    return approvedEmailCustomers
      .filter((s) => picked.has(s.id))
      .map((s) => ({
        subscriberId: s.id,
        email: s.contact,
      }));
  }, [approvedEmailCustomers, selectedCustomerIds, targetMode]);

  const applyServerState = useCallback(
    (data: {
      globalEnabled: boolean;
      resendConfigured: boolean;
      schedules: EarlyAccessDeliverySchedule[];
    }) => {
      setGlobalEnabled(data.globalEnabled);
      setResendConfigured(data.resendConfigured);
      setSchedules(data.schedules);
      onSyncResults(data.schedules);
    },
    [onSyncResults]
  );

  const loadSchedules = useCallback(async () => {
    const res = await fetchAdminSchedules();
    if (res.ok) {
      applyServerState(res.data);
    }
    setLoading(false);
  }, [applyServerState]);

  useEffect(() => {
    void loadSchedules();
    const timer = window.setInterval(() => {
      void loadSchedules();
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [loadSchedules]);

  // Keep passcode selection valid if passcodes list changes
  useEffect(() => {
    if (
      selectedPasscode &&
      accessPasswords.some((p) => p.code.toUpperCase() === selectedPasscode.toUpperCase())
    ) {
      return;
    }
    if (activePasscode) {
      setSelectedPasscode(activePasscode);
    } else if (accessPasswords[0]?.code) {
      setSelectedPasscode(accessPasswords[0].code);
    }
  }, [accessPasswords, activePasscode, selectedPasscode]);

  const resetFormToCreate = () => {
    const nextDefaults = getDefaultDateAndTime();
    setEditingScheduleId(null);
    setLaunchName(`Drop Launch #${schedules.length + 1}`);
    setSelectedPasscode(activePasscode || accessPasswords[0]?.code || '');
    setScheduledDate(nextDefaults.date);
    setScheduledTime(nextDefaults.time);
    setTimezone(settings.countdownTimezone || 'Morocco/Casablanca');
    setScheduleEnabled(true);
    setTargetMode('all_approved');
    setSelectedCustomerIds([]);
    setEmailSubject(
      integrations.resendSubject || 'CRESCENT CLUB® — Your Private Early Access Code'
    );
    setEmailMessage(
      integrations.resendTemplate ||
        'Welcome to CRESCENT CLUB® — NOT MADE TO BLEND.\n\nYour private Early Access Passcode is: {{code}}\n\nEnter it at the gate to enter the boutique and unlock the drop.'
    );
    setResetOnReschedule(false);
  };

  const handleToggleGlobal = async () => {
    setBusyScheduleAction('global-toggle');
    try {
      const res = await updateSchedulerGlobalEnabled(!globalEnabled);
      if (res.ok) {
        applyServerState(res.data);
        onToast(
          !globalEnabled
            ? 'Automatic Early Access delivery enabled.'
            : 'Automatic Early Access delivery paused.'
        );
      } else {
        onToast(res.data.error || 'Could not toggle automatic delivery.');
      }
    } finally {
      setBusyScheduleAction(null);
    }
  };

  const handleSaveOrSend = async (sendImmediately: boolean) => {
    if (!selectedPasscode.trim()) {
      onToast('Select an Early Access passcode first.');
      return;
    }
    if (!scheduledDate || !scheduledTime) {
      onToast('Select both delivery date and exact time.');
      return;
    }
    if (effectiveTargetRecipients.length === 0) {
      onToast(
        approvedEmailCustomers.length === 0
          ? 'Approve at least one email subscriber above before scheduling.'
          : 'Select at least one approved customer.'
      );
      return;
    }

    setSubmitting(sendImmediately ? 'send_now' : 'save');
    try {
      const payload = {
        launchName: launchName.trim() || `Drop Launch — ${selectedPasscode}`,
        passcode: selectedPasscode.trim().toUpperCase(),
        scheduledDate,
        scheduledTime,
        timezone,
        enabled: scheduleEnabled,
        targetMode,
        recipients: effectiveTargetRecipients,
        emailSubject: emailSubject.trim(),
        emailMessage: emailMessage.trim(),
        fromEmail: integrations.resendFromEmail,
        brandName: settings.brandName,
        brandTagline: settings.brandTagline,
        sendImmediately,
        resetDeliveryResults: editingScheduleId ? resetOnReschedule : undefined,
      };

      if (editingScheduleId && !sendImmediately) {
        const res = await updateAdminSchedule(editingScheduleId, payload);
        if (res.ok) {
          applyServerState(res.data);
          onToast('Schedule updated and saved.');
          resetFormToCreate();
        } else {
          onToast(res.data.error || 'Could not update schedule.');
        }
      } else if (editingScheduleId && sendImmediately) {
        const upd = await updateAdminSchedule(editingScheduleId, payload);
        if (!upd.ok) {
          onToast(upd.data.error || 'Could not update schedule before sending.');
          return;
        }
        const sentRes = await sendAdminScheduleNow(editingScheduleId);
        if (sentRes.ok) {
          applyServerState(sentRes.data);
          const s = sentRes.data.schedule;
          onToast(
            s
              ? `Immediate delivery finished: ${s.sentCount} sent, ${s.failedCount} failed.`
              : 'Immediate delivery executed.'
          );
          setExpandedScheduleId(editingScheduleId);
          resetFormToCreate();
        } else {
          onToast(sentRes.data.error || 'Immediate delivery failed.');
        }
      } else {
        const res = await createAdminSchedule(payload);
        if (res.ok) {
          applyServerState(res.data);
          if (sendImmediately && res.data.schedule) {
            onToast(
              `Sent immediately: ${res.data.schedule.sentCount} sent, ${res.data.schedule.failedCount} failed.`
            );
            setExpandedScheduleId(res.data.schedule.id);
          } else {
            onToast('Scheduled delivery saved.');
          }
          resetFormToCreate();
        } else {
          onToast(res.data.error || 'Failed to save scheduled delivery.');
        }
      }
    } finally {
      setSubmitting(null);
    }
  };

  const handleLoadEditSchedule = (sched: EarlyAccessDeliverySchedule) => {
    setEditingScheduleId(sched.id);
    setLaunchName(sched.launchName);
    setSelectedPasscode(sched.passcode);
    setScheduledDate(sched.scheduledDate);
    setScheduledTime(sched.scheduledTime);
    setTimezone(sched.timezone);
    setScheduleEnabled(sched.enabled);
    setTargetMode(sched.targetMode);
    setSelectedCustomerIds(sched.selectedSubscriberIds || []);
    setEmailSubject(sched.emailSubject);
    setEmailMessage(sched.emailMessage);
    setResetOnReschedule(sched.status !== 'scheduled');
    onToast(`Editing "${sched.launchName}" — update date/time or settings and save.`);
  };

  const handleToggleScheduleEnabled = async (sched: EarlyAccessDeliverySchedule) => {
    setBusyScheduleAction(`toggle-${sched.id}`);
    try {
      const res = await updateAdminSchedule(sched.id, { enabled: !sched.enabled });
      if (res.ok) {
        applyServerState(res.data);
        onToast(
          !sched.enabled
            ? `Enabled schedule "${sched.launchName}".`
            : `Paused schedule "${sched.launchName}".`
        );
      } else {
        onToast(res.data.error || 'Could not update schedule state.');
      }
    } finally {
      setBusyScheduleAction(null);
    }
  };

  const handleCancelSchedule = async (sched: EarlyAccessDeliverySchedule) => {
    setBusyScheduleAction(`cancel-${sched.id}`);
    try {
      const res = await cancelAdminSchedule(sched.id);
      if (res.ok) {
        applyServerState(res.data);
        onToast(`Cancelled "${sched.launchName}".`);
      } else {
        onToast(res.data.error || 'Could not cancel schedule.');
      }
    } finally {
      setBusyScheduleAction(null);
    }
  };

  const handleSendNow = async (sched: EarlyAccessDeliverySchedule) => {
    setBusyScheduleAction(`send-${sched.id}`);
    try {
      const res = await sendAdminScheduleNow(sched.id);
      if (res.ok) {
        applyServerState(res.data);
        const updated = res.data.schedule;
        onToast(
          updated
            ? `Dispatched "${sched.launchName}": ${updated.sentCount} sent, ${updated.failedCount} failed.`
            : 'Delivery completed.'
        );
        setExpandedScheduleId(sched.id);
      } else {
        onToast(res.data.error || 'Failed to send immediately.');
      }
    } finally {
      setBusyScheduleAction(null);
    }
  };

  const handleRetryFailed = async (sched: EarlyAccessDeliverySchedule) => {
    setBusyScheduleAction(`retry-${sched.id}`);
    try {
      const res = await retryAdminScheduleFailed(sched.id);
      if (res.ok) {
        applyServerState(res.data);
        const updated = res.data.schedule;
        onToast(
          updated
            ? `Retry complete: ${updated.sentCount} sent, ${updated.failedCount} failed.`
            : 'Retry completed.'
        );
        setExpandedScheduleId(sched.id);
      } else {
        onToast(res.data.error || 'Failed to retry failed emails.');
      }
    } finally {
      setBusyScheduleAction(null);
    }
  };

  const handleResendSelected = async (sched: EarlyAccessDeliverySchedule) => {
    const picked = resendSelectionBySchedule[sched.id] || [];
    if (picked.length === 0) {
      onToast('Tick one or more customers in this schedule first.');
      return;
    }
    setBusyScheduleAction(`resend-${sched.id}`);
    try {
      const res = await resendAdminScheduleSelected(sched.id, picked);
      if (res.ok) {
        applyServerState(res.data);
        onToast(`Resent passcode to ${picked.length} selected customer(s).`);
      } else {
        onToast(res.data.error || 'Could not resend to selected customers.');
      }
    } finally {
      setBusyScheduleAction(null);
    }
  };

  const handleDeleteSchedule = async (sched: EarlyAccessDeliverySchedule) => {
    setBusyScheduleAction(`delete-${sched.id}`);
    try {
      const res = await deleteAdminSchedule(sched.id);
      if (res.ok) {
        applyServerState(res.data);
        if (editingScheduleId === sched.id) resetFormToCreate();
        if (expandedScheduleId === sched.id) setExpandedScheduleId(null);
        onToast(`Deleted schedule "${sched.launchName}".`);
      } else {
        onToast(res.data.error || 'Could not delete schedule.');
      }
    } finally {
      setBusyScheduleAction(null);
    }
  };

  const handleManualTick = async () => {
    setBusyScheduleAction('manual-tick');
    try {
      const res = await triggerAdminSchedulerTick();
      if (res.ok) {
        applyServerState(res.data);
        onToast(
          res.data.processedCount
            ? `Scheduler processed ${res.data.processedCount} due launch(es).`
            : 'Scheduler checked — no pending launches are due yet.'
        );
      } else {
        onToast(res.data.error || 'Scheduler check failed.');
      }
    } finally {
      setBusyScheduleAction(null);
    }
  };

  const previewLines = useMemo(() => {
    const code = selectedPasscode || activePasscode || 'ACCESS-CODE';
    return (emailMessage || '')
      .replace(/\{\{\s*code\s*\}\}/gi, code)
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  }, [activePasscode, emailMessage, selectedPasscode]);

  const previewSubject = useMemo(() => {
    const code = selectedPasscode || activePasscode || 'ACCESS-CODE';
    return (emailSubject || 'CRESCENT CLUB® — Your Private Early Access Code').replace(
      /\{\{\s*code\s*\}\}/gi,
      code
    );
  }, [activePasscode, emailSubject, selectedPasscode]);

  return (
    <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-6">
      {/* Header + Global Enable / Disable Control */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#1D1D24] pb-5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-editorial text-2xl text-white">
              Early Access Delivery Scheduler
            </h2>
            <span
              className={`px-2 py-0.5 text-[9px] uppercase tracking-[0.16em] border ${
                globalEnabled
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                  : 'border-[#A64B4E]/45 bg-[#8A3B3E]/15 text-[#D48285]'
              }`}
            >
              {globalEnabled ? 'AUTO-DELIVERY ON' : 'AUTO-DELIVERY PAUSED'}
            </span>
          </div>
          <p className="text-xs text-[#8E8E99]">
            Schedule exact drop release dates or queue future Early Access reminders via Resend. Individual requests are never emailed on signup and dispatch automatically upon Admin approval.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyScheduleAction === 'manual-tick'}
            onClick={() => void handleManualTick()}
            className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-2 text-[10px] uppercase tracking-[0.15em] text-[#D4D4DC] hover:text-white cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3 w-3 ${busyScheduleAction === 'manual-tick' ? 'animate-spin' : ''}`}
            />
            <span>CHECK DUE JOBS</span>
          </button>

          <button
            type="button"
            disabled={busyScheduleAction === 'global-toggle'}
            onClick={() => void handleToggleGlobal()}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-[10px] font-semibold uppercase tracking-[0.15em] border cursor-pointer transition-colors ${
              globalEnabled
                ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                : 'border-[#33333E] bg-black text-[#A0A0AC] hover:border-white hover:text-white'
            }`}
          >
            <Power className="h-3.5 w-3.5" />
            <span>{globalEnabled ? 'DISABLE AUTO DELIVERY' : 'ENABLE AUTO DELIVERY'}</span>
          </button>
        </div>
      </div>

      {/* Infrastructure & Resend Readiness Disclosure */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div
          className={`flex items-start gap-2.5 border px-3.5 py-2.5 text-[11px] ${
            resendConfigured
              ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-200'
              : 'border-[#4D2325] bg-[#140B0C] text-[#D89A9C]'
          }`}
        >
          <Mail className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>
            {resendConfigured
              ? 'Resend email integration is connected from server Secrets and ready for scheduled dispatch.'
              : 'RESEND_API_KEY is not configured in server Secrets. Schedules can be saved, but email sends will fail until RESEND_API_KEY is added in Secrets.'}
          </span>
        </div>

        <div className="flex items-start gap-2.5 border border-[#22222C] bg-black px-3.5 py-2.5 text-[11px] text-[#9A9AA6]">
          <Clock className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#D4D4DC]" />
          <span>
            Server worker persists schedules in <code className="text-white">.data/early-access-schedules.json</code> and checks every 10s while running. If hosted in an environment that sleeps when idle, ping <code className="text-white">POST /api/club/scheduler/tick</code> via external cron with <code className="text-white">CRON_SECRET</code>.
          </span>
        </div>
      </div>

      {/* Scheduler Form + Delivery Queue Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* LEFT: Configure & Schedule Delivery */}
        <div className="xl:col-span-5 bg-black border border-[#1E1E24] p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-[#18181F] pb-3">
            <div>
              <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                {editingScheduleId ? 'EDIT / RESCHEDULE DELIVERY' : 'NEW SCHEDULED DELIVERY'}
              </p>
              <h3 className="text-sm font-medium text-white mt-0.5">
                {editingScheduleId ? launchName : 'Configure Launch Timing & Recipients'}
              </h3>
            </div>
            {editingScheduleId && (
              <button
                type="button"
                onClick={resetFormToCreate}
                className="text-[10px] uppercase tracking-[0.15em] text-[#A0A0AC] hover:text-white underline cursor-pointer"
              >
                CANCEL EDIT
              </button>
            )}
          </div>

          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-[10px] uppercase tracking-[0.16em] text-[#888892]">
                LAUNCH / DROP NAME
              </span>
              <input
                type="text"
                value={launchName}
                onChange={(e) => setLaunchName(e.target.value)}
                placeholder="e.g. Drop 02 — VIP Wave 1"
                className="w-full bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-[10px] uppercase tracking-[0.16em] text-[#888892]">
                  PASSCODE TO SEND
                </span>
                <select
                  value={selectedPasscode}
                  onChange={(e) => setSelectedPasscode(e.target.value)}
                  className="w-full bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                >
                  {accessPasswords.map((pw) => (
                    <option key={pw.id} value={pw.code}>
                      {pw.code} — {pw.label}
                      {!pw.active ? ' (Inactive)' : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[10px] uppercase tracking-[0.16em] text-[#888892]">
                  TIMEZONE
                </span>
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="w-full bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                >
                  {TIMEZONE_OPTIONS.map((tz) => (
                    <option key={tz.value} value={tz.value}>
                      {tz.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-[10px] uppercase tracking-[0.16em] text-[#888892]">
                  DELIVERY DATE
                </span>
                <input
                  type="date"
                  value={scheduledDate}
                  onChange={(e) => setScheduledDate(e.target.value)}
                  className="w-full bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[10px] uppercase tracking-[0.16em] text-[#888892]">
                  EXACT TIME (24H)
                </span>
                <input
                  type="time"
                  value={scheduledTime}
                  onChange={(e) => setScheduledTime(e.target.value)}
                  className="w-full bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#09090C] border border-[#1D1D24] px-3 py-2">
              <label className="inline-flex items-center gap-2 text-xs text-[#D4D4DC] cursor-pointer">
                <input
                  type="checkbox"
                  checked={scheduleEnabled}
                  onChange={(e) => setScheduleEnabled(e.target.checked)}
                  className="accent-white"
                />
                <span>Enable automatic dispatch for this launch</span>
              </label>

              {editingScheduleId && (
                <label className="inline-flex items-center gap-2 text-[11px] text-[#A0A0AC] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={resetOnReschedule}
                    onChange={(e) => setResetOnReschedule(e.target.checked)}
                    className="accent-white"
                  />
                  <span>Reset status to Scheduled (re-send all)</span>
                </label>
              )}
            </div>

            {/* Target Approved Customers */}
            <div className="space-y-2.5 border-t border-[#18181F] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] uppercase tracking-[0.16em] text-[#888892]">
                  APPROVED CUSTOMERS ({approvedEmailCustomers.length} APPROVED EMAILS
                  {pendingEmailCount > 0 ? ` • ${pendingEmailCount} PENDING` : ''})
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5 bg-[#09090C] border border-[#1E1E24] p-1">
                <button
                  type="button"
                  onClick={() => setTargetMode('all_approved')}
                  className={`py-1.5 text-[10px] uppercase tracking-[0.14em] cursor-pointer transition-colors ${
                    targetMode === 'all_approved'
                      ? 'bg-white text-black font-semibold'
                      : 'text-[#8E8E99] hover:text-white'
                  }`}
                >
                  ALL APPROVED ({approvedEmailCustomers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTargetMode('selected')}
                  className={`py-1.5 text-[10px] uppercase tracking-[0.14em] cursor-pointer transition-colors ${
                    targetMode === 'selected'
                      ? 'bg-white text-black font-semibold'
                      : 'text-[#8E8E99] hover:text-white'
                  }`}
                >
                  SELECTED ONLY ({selectedCustomerIds.length})
                </button>
              </div>

              {approvedEmailCustomers.length === 0 ? (
                <div className="border border-[#22222A] bg-[#09090C] p-3 text-[11px] text-[#9A9AA6]">
                  No approved email customers yet. Approve requests in the Early Access Requests list above before scheduling delivery.
                </div>
              ) : targetMode === 'selected' ? (
                <div className="border border-[#22222A] bg-[#09090C] p-2.5 space-y-2">
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="h-3 w-3 text-[#7A7A86] absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={customerSearch}
                        onChange={(e) => setCustomerSearch(e.target.value)}
                        placeholder="Filter approved emails..."
                        className="w-full bg-black border border-[#22222C] pl-7 pr-2.5 py-1.5 text-[11px] text-white focus:border-white focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedCustomerIds(approvedEmailCustomers.map((c) => c.id))
                      }
                      className="border border-[#26262E] hover:border-white px-2 py-1.5 text-[9px] uppercase tracking-[0.14em] text-[#D4D4DC] cursor-pointer"
                    >
                      ALL
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedCustomerIds([])}
                      className="border border-[#26262E] hover:border-white px-2 py-1.5 text-[9px] uppercase tracking-[0.14em] text-[#8E8E99] cursor-pointer"
                    >
                      CLEAR
                    </button>
                  </div>

                  <div className="max-h-36 overflow-y-auto space-y-1 pr-1">
                    {filteredApprovedCustomers.map((sub) => {
                      const checked = selectedCustomerIds.includes(sub.id);
                      return (
                        <label
                          key={sub.id}
                          className="flex items-center justify-between gap-2 px-2 py-1.5 bg-black border border-[#191920] hover:border-[#2C2C38] cursor-pointer text-[11px]"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setSelectedCustomerIds((prev) =>
                                    prev.includes(sub.id) ? prev : [...prev, sub.id]
                                  );
                                } else {
                                  setSelectedCustomerIds((prev) =>
                                    prev.filter((id) => id !== sub.id)
                                  );
                                }
                              }}
                              className="accent-white shrink-0"
                            />
                            <span className="text-white truncate">{sub.contact}</span>
                          </span>
                          <span className="text-[9px] uppercase tracking-[0.12em] text-[#7E7E8A] shrink-0">
                            {sub.codeSent ? 'Sent before' : 'Not sent'}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-[#9A9AA6]">
                  Targeting all <span className="text-white font-medium">{approvedEmailCustomers.length}</span> approved email customer(s) from the Early Access list.
                </p>
              )}
            </div>

            {/* Email Subject & Message */}
            <div className="space-y-2.5 border-t border-[#18181F] pt-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-[0.16em] text-[#888892]">
                  EMAIL CONTENT (USE {'{{code}}'} FOR PASSCODE)
                </span>
                <button
                  type="button"
                  onClick={() => setShowPreview((v) => !v)}
                  className="inline-flex items-center gap-1 border border-[#282832] hover:border-white px-2.5 py-1 text-[10px] uppercase tracking-[0.14em] text-white cursor-pointer"
                >
                  {showPreview ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  <span>{showPreview ? 'HIDE PREVIEW' : 'PREVIEW EMAIL'}</span>
                </button>
              </div>

              <input
                type="text"
                value={emailSubject}
                onChange={(e) => setEmailSubject(e.target.value)}
                placeholder="Email Subject"
                aria-label="Email subject"
                className="w-full bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
              />

              <textarea
                rows={4}
                value={emailMessage}
                onChange={(e) => setEmailMessage(e.target.value)}
                placeholder="Email message body with {{code}}..."
                aria-label="Email message"
                className="w-full bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white leading-relaxed focus:border-white focus:outline-none"
              />

              {showPreview && (
                <div className="border border-[#2A2A35] bg-[#050507] p-3 space-y-3">
                  <div className="space-y-1 border-b border-[#1A1A22] pb-2 text-[11px]">
                    <p className="text-[#888892]">
                      Subject: <span className="text-white">{previewSubject}</span>
                    </p>
                    <p className="text-[#888892]">
                      Recipients:{' '}
                      <span className="text-white">{effectiveTargetRecipients.length} approved customer(s)</span>
                      {' • '}
                      Scheduled:{' '}
                      <span className="text-white">
                        {scheduledDate} {scheduledTime} ({mapTimezoneAlias(timezone)})
                      </span>
                    </p>
                  </div>

                  {/* Safe React preview mirroring renderEarlyAccessEmailHtml */}
                  <div className="bg-black border border-[#1F1F1F] p-5 space-y-4">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-white">
                        {settings.brandName || 'CRESCENT CLUB®'}
                      </div>
                      <div className="text-[10px] uppercase tracking-[0.18em] text-[#888888] mt-1">
                        {settings.brandTagline || 'NOT MADE TO BLEND.'}
                      </div>
                    </div>
                    <div className="space-y-2">
                      {previewLines.map((line, i) => (
                        <p key={i} className="text-xs text-[#D4D4D4] leading-relaxed">
                          {line}
                        </p>
                      ))}
                    </div>
                    <div className="border border-[#2B2B2B] bg-[#060608] p-4 text-center">
                      <div className="text-[9px] uppercase tracking-[0.2em] text-[#888888] mb-1">
                        EARLY ACCESS PASSCODE
                      </div>
                      <div className="text-lg font-bold tracking-[0.28em] text-white">
                        {selectedPasscode || activePasscode || 'ACCESS-CODE'}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
              <button
                type="button"
                disabled={submitting !== null}
                onClick={() => void handleSaveOrSend(false)}
                className="inline-flex items-center justify-center gap-1.5 bg-white text-black hover:bg-[#E5E5E5] py-2.5 px-4 text-[10px] font-semibold uppercase tracking-[0.18em] cursor-pointer disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>
                  {submitting === 'save'
                    ? 'SAVING...'
                    : editingScheduleId
                    ? 'SAVE RESCHEDULE'
                    : 'SAVE SCHEDULE'}
                </span>
              </button>

              <button
                type="button"
                disabled={submitting !== null}
                onClick={() => void handleSaveOrSend(true)}
                className="inline-flex items-center justify-center gap-1.5 border border-white text-white hover:bg-white hover:text-black py-2.5 px-4 text-[10px] font-semibold uppercase tracking-[0.18em] transition-colors cursor-pointer disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>
                  {submitting === 'send_now' ? 'SENDING NOW...' : 'SEND IMMEDIATELY'}
                </span>
              </button>
            </div>
          </div>
        </div>

        {/* RIGHT: Delivery Management & Individual Results */}
        <div className="xl:col-span-7 bg-black border border-[#1E1E24] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#18181F] pb-3">
            <div>
              <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                DELIVERY MANAGEMENT
              </p>
              <h3 className="text-sm font-medium text-white mt-0.5">
                Scheduled & Completed Launch Deliveries ({schedules.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={() => void loadSchedules()}
              className="inline-flex items-center gap-1.5 border border-[#26262E] hover:border-white px-2.5 py-1.5 text-[10px] uppercase tracking-[0.14em] text-[#A0A0AC] hover:text-white cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              <span>REFRESH</span>
            </button>
          </div>

          {loading ? (
            <p className="py-10 text-center text-xs text-[#7E7E8A]">
              Loading scheduled deliveries...
            </p>
          ) : schedules.length === 0 ? (
            <div className="py-12 px-4 text-center border border-dashed border-[#22222A] space-y-2">
              <Calendar className="h-6 w-6 text-[#666672] mx-auto" />
              <p className="text-xs text-[#A0A0AC]">
                No Early Access deliveries scheduled yet.
              </p>
              <p className="text-[11px] text-[#7A7A86]">
                Approve email subscribers above, pick your drop passcode, date, exact time, and save a schedule on the left.
              </p>
            </div>
          ) : (
            <div className="space-y-3 max-h-[760px] overflow-y-auto pr-1">
              {schedules.map((sched) => {
                const badge = getStatusBadgeProps(sched.status);
                const isExpanded = expandedScheduleId === sched.id;
                const selectedRecIds = resendSelectionBySchedule[sched.id] || [];
                const isBusy = Boolean(
                  busyScheduleAction && busyScheduleAction.endsWith(sched.id)
                );

                return (
                  <div
                    key={sched.id}
                    className="bg-[#09090C] border border-[#22222C] p-4 space-y-3"
                  >
                    {/* Card Header & Counters */}
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-sm font-semibold text-white">
                            {sched.launchName}
                          </h4>
                          <span
                            className={`px-2 py-0.5 text-[9px] uppercase tracking-[0.14em] border ${badge.classes}`}
                          >
                            {badge.label}
                          </span>
                          {!sched.enabled && sched.status === 'scheduled' && (
                            <span className="px-2 py-0.5 text-[9px] uppercase tracking-[0.14em] border border-[#33333E] text-[#8E8E99]">
                              PAUSED
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#A0A0AC]">
                          Passcode:{' '}
                          <span className="text-white font-semibold tracking-[0.14em]">
                            {sched.passcode}
                          </span>
                          {' • '}
                          <span className="text-white">
                            {sched.scheduledDate} {sched.scheduledTime}
                          </span>{' '}
                          ({sched.timezone})
                        </p>
                        {sched.lastRunAt && (
                          <p className="text-[10px] text-[#7A7A86]">
                            Last run: {new Date(sched.lastRunAt).toLocaleString()}
                          </p>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center shrink-0">
                        <div className="bg-black border border-[#1E1E24] px-2.5 py-1.5">
                          <div className="text-xs font-semibold text-white tabular-nums">
                            {sched.selectedCount}
                          </div>
                          <div className="text-[8px] uppercase tracking-[0.14em] text-[#7E7E8A]">
                            SELECTED
                          </div>
                        </div>
                        <div className="bg-black border border-[#1E1E24] px-2.5 py-1.5">
                          <div className="text-xs font-semibold text-emerald-400 tabular-nums">
                            {sched.sentCount}
                          </div>
                          <div className="text-[8px] uppercase tracking-[0.14em] text-[#7E7E8A]">
                            SENT
                          </div>
                        </div>
                        <div className="bg-black border border-[#1E1E24] px-2.5 py-1.5">
                          <div className="text-xs font-semibold text-red-400 tabular-nums">
                            {sched.failedCount}
                          </div>
                          <div className="text-[8px] uppercase tracking-[0.14em] text-[#7E7E8A]">
                            FAILED
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Action Bar */}
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#18181F]">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedScheduleId(isExpanded ? null : sched.id)
                        }
                        className="inline-flex items-center gap-1 border border-[#2C2C36] hover:border-white px-2.5 py-1.5 text-[10px] uppercase tracking-[0.13em] text-white cursor-pointer"
                      >
                        <Users className="h-3 w-3" />
                        <span>{isExpanded ? 'HIDE DETAILS' : 'VIEW SCHEDULE'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isBusy || sched.status === 'sending'}
                        onClick={() => handleLoadEditSchedule(sched)}
                        className="inline-flex items-center gap-1 border border-[#2C2C36] hover:border-white px-2.5 py-1.5 text-[10px] uppercase tracking-[0.13em] text-[#D4D4DC] hover:text-white cursor-pointer disabled:opacity-40"
                      >
                        <Edit3 className="h-3 w-3" />
                        <span>EDIT SCHEDULE</span>
                      </button>

                      {sched.status === 'scheduled' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleScheduleEnabled(sched)}
                          className="inline-flex items-center gap-1 border border-[#2C2C36] hover:border-white px-2.5 py-1.5 text-[10px] uppercase tracking-[0.13em] text-[#D4D4DC] hover:text-white cursor-pointer disabled:opacity-40"
                        >
                          {sched.enabled ? (
                            <PauseCircle className="h-3 w-3" />
                          ) : (
                            <PlayCircle className="h-3 w-3" />
                          )}
                          <span>{sched.enabled ? 'PAUSE' : 'ENABLE'}</span>
                        </button>
                      )}

                      {sched.status !== 'cancelled' && sched.status !== 'sending' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSendNow(sched)}
                          className="inline-flex items-center gap-1 bg-white text-black hover:bg-[#E5E5E5] px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.13em] cursor-pointer disabled:opacity-40"
                        >
                          <Send className="h-3 w-3" />
                          <span>SEND NOW</span>
                        </button>
                      )}

                      {sched.failedCount > 0 && sched.status !== 'sending' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRetryFailed(sched)}
                          className="inline-flex items-center gap-1 border border-[#B85C5F]/60 text-[#D48285] hover:bg-[#8A3B3E]/20 px-2.5 py-1.5 text-[10px] uppercase tracking-[0.13em] cursor-pointer disabled:opacity-40"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>RETRY FAILED ({sched.failedCount})</span>
                        </button>
                      )}

                      {sched.status === 'scheduled' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleCancelSchedule(sched)}
                          className="inline-flex items-center gap-1 border border-red-500/40 text-red-300 hover:bg-red-500/15 px-2.5 py-1.5 text-[10px] uppercase tracking-[0.13em] cursor-pointer disabled:opacity-40"
                        >
                          <XCircle className="h-3 w-3" />
                          <span>CANCEL SCHEDULE</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy || sched.status === 'sending'}
                        onClick={() => void handleDeleteSchedule(sched)}
                        aria-label="Delete schedule"
                        className="ml-auto border border-[#26262E] hover:border-red-400 p-1.5 text-[#7E7E8A] hover:text-red-400 cursor-pointer disabled:opacity-40"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>

                    {/* Expanded View Schedule + Individual Customer Delivery Results */}
                    {isExpanded && (
                      <div className="border-t border-[#1D1D24] pt-3 space-y-3">
                        <div className="bg-black border border-[#1A1A22] p-3 text-[11px] space-y-1 text-[#A0A0AC]">
                          <p>
                            <span className="text-[#7A7A86] uppercase tracking-[0.14em] text-[9px] mr-2">
                              SUBJECT:
                            </span>
                            <span className="text-white">{sched.emailSubject}</span>
                          </p>
                          <p>
                            <span className="text-[#7A7A86] uppercase tracking-[0.14em] text-[9px] mr-2">
                              RESOLVED UTC:
                            </span>
                            <span className="text-white">{sched.scheduledAtIso}</span>
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10px] uppercase tracking-[0.16em] text-[#888892]">
                            INDIVIDUAL CUSTOMER DELIVERY RESULTS ({sched.recipients.length})
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setResendSelectionBySchedule((prev) => ({
                                  ...prev,
                                  [sched.id]: sched.recipients.map((r) => r.subscriberId),
                                }))
                              }
                              className="border border-[#26262E] hover:border-white px-2 py-1 text-[9px] uppercase tracking-[0.14em] text-[#D4D4DC] cursor-pointer"
                            >
                              SELECT ALL
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || selectedRecIds.length === 0}
                              onClick={() => void handleResendSelected(sched)}
                              className="inline-flex items-center gap-1 border border-white/60 hover:border-white px-2.5 py-1 text-[9px] uppercase tracking-[0.14em] text-white cursor-pointer disabled:opacity-40"
                            >
                              <Send className="h-2.5 w-2.5" />
                              <span>
                                RESEND TO SELECTED ({selectedRecIds.length})
                              </span>
                            </button>
                          </div>
                        </div>

                        <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                          {sched.recipients.map((rec) => {
                            const checked = selectedRecIds.includes(rec.subscriberId);
                            return (
                              <div
                                key={rec.subscriberId}
                                className="flex flex-wrap items-center justify-between gap-2 bg-black border border-[#18181F] px-3 py-2 text-[11px]"
                              >
                                <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      setResendSelectionBySchedule((prev) => {
                                        const curr = prev[sched.id] || [];
                                        const next = e.target.checked
                                          ? Array.from(new Set([...curr, rec.subscriberId]))
                                          : curr.filter((id) => id !== rec.subscriberId);
                                        return { ...prev, [sched.id]: next };
                                      });
                                    }}
                                    className="accent-white shrink-0"
                                  />
                                  <span className="text-white truncate">{rec.email}</span>
                                </label>

                                <div className="flex flex-wrap items-center gap-2 text-[10px]">
                                  {rec.status === 'sent' && (
                                    <span className="inline-flex items-center gap-1 text-emerald-400">
                                      <CheckCircle2 className="h-3 w-3" />
                                      <span>
                                        Sent
                                        {rec.sentAt
                                          ? ` • ${new Date(rec.sentAt).toLocaleTimeString()}`
                                          : ''}
                                        {rec.messageId ? ` (${rec.messageId})` : ''}
                                      </span>
                                    </span>
                                  )}
                                  {rec.status === 'failed' && (
                                    <span className="inline-flex items-center gap-1 text-red-400">
                                      <AlertTriangle className="h-3 w-3" />
                                      <span>Failed: {rec.error || 'Delivery error'}</span>
                                    </span>
                                  )}
                                  {rec.status === 'pending' && (
                                    <span className="inline-flex items-center gap-1 text-[#8E8E99]">
                                      <Clock className="h-3 w-3" />
                                      <span>Queued for schedule</span>
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
