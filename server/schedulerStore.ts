import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  DeliveryScheduleStatus,
  EarlyAccessDeliverySchedule,
  ScheduledRecipientResult,
} from '../src/types.ts';
import { emitOwnerNotification } from './notificationStore.ts';

interface SchedulerStoreData {
  globalEnabled: boolean;
  schedules: EarlyAccessDeliverySchedule[];
}

const DATA_DIR = path.resolve(process.env.CLUB_DATA_DIR || path.join(process.cwd(), '.data'));
const SCHEDULES_FILE = path.join(DATA_DIR, 'early-access-schedules.json');

const executingScheduleIds = new Set<string>();

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function emptyStore(): SchedulerStoreData {
  return {
    globalEnabled: true,
    schedules: [],
  };
}

export function loadSchedulerStore(): SchedulerStoreData {
  ensureDataDir();
  if (!fs.existsSync(SCHEDULES_FILE)) {
    const initial = emptyStore();
    saveSchedulerStore(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(SCHEDULES_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SchedulerStoreData>;
    return {
      globalEnabled: typeof parsed.globalEnabled === 'boolean' ? parsed.globalEnabled : true,
      schedules: Array.isArray(parsed.schedules) ? parsed.schedules : [],
    };
  } catch {
    return emptyStore();
  }
}

export function saveSchedulerStore(data: SchedulerStoreData): void {
  ensureDataDir();
  const tmp = `${SCHEDULES_FILE}.${process.pid}.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, SCHEDULES_FILE);
}

export function mapTimezoneAliasServer(tz: string): string {
  const cleaned = (tz || '').trim();
  if (!cleaned || cleaned.toLowerCase() === 'morocco/casablanca') {
    return 'Africa/Casablanca';
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: cleaned }).format(new Date());
    return cleaned;
  } catch {
    return 'Africa/Casablanca';
  }
}

function getTimezoneOffsetMs(utcMs: number, timeZone: string): number {
  const probe = new Date(utcMs);
  const utcParts = new Date(probe.toLocaleString('en-US', { timeZone: 'UTC' }));
  const tzParts = new Date(probe.toLocaleString('en-US', { timeZone }));
  return utcParts.getTime() - tzParts.getTime();
}

export function zonedDateTimeToIso(
  dateStr: string,
  timeStr: string,
  timezone: string
): string {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
  if (!dateMatch || !timeMatch) {
    throw new Error('Valid delivery date (YYYY-MM-DD) and time (HH:mm) are required.');
  }
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) {
    throw new Error('Invalid date or time values.');
  }

  const resolvedTz = mapTimezoneAliasServer(timezone);
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const offset1 = getTimezoneOffsetMs(utcGuess, resolvedTz);
  const candidate = utcGuess + offset1;
  const offset2 = getTimezoneOffsetMs(candidate, resolvedTz);
  const resolvedMs = offset1 === offset2 ? candidate : utcGuess + offset2;

  const dateObj = new Date(resolvedMs);
  if (Number.isNaN(dateObj.getTime())) {
    throw new Error('Could not resolve scheduled timestamp.');
  }
  return dateObj.toISOString();
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderEarlyAccessEmailHtml(
  template: string,
  code: string,
  brandName: string,
  tagline: string
): string {
  const bodyText = (template || 'Your Early Access Code is: {{code}}').replace(
    /\{\{\s*code\s*\}\}/gi,
    code
  );
  const paragraphs = bodyText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map(
      (line) =>
        `<p style="margin:0 0 12px;color:#d4d4d4;font-size:14px;line-height:1.6;">${escapeHtml(
          line
        )}</p>`
    )
    .join('');

  return `
  <div style="background:#000000;color:#ffffff;padding:40px 24px;font-family:Helvetica,Arial,sans-serif;">
    <div style="max-width:520px;margin:0 auto;border:1px solid #1f1f1f;background:#0d0d0d;padding:32px;">
      <div style="font-size:16px;letter-spacing:0.22em;text-transform:uppercase;color:#ffffff;font-weight:700;margin-bottom:6px;">
        ${escapeHtml(brandName || 'CRESCENT CLUB®')}
      </div>
      <div style="font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:#888888;margin-bottom:28px;">
        ${escapeHtml(tagline || 'NOT MADE TO BLEND.')}
      </div>
      ${paragraphs}
      <div style="margin-top:24px;padding:18px;border:1px solid #2b2b2b;background:#000000;text-align:center;">
        <div style="font-size:10px;letter-spacing:0.2em;text-transform:uppercase;color:#888888;margin-bottom:8px;">
          EARLY ACCESS PASSCODE
        </div>
        <div style="font-size:22px;letter-spacing:0.28em;font-weight:700;color:#ffffff;">
          ${escapeHtml(code)}
        </div>
      </div>
    </div>
  </div>`;
}

function summarizeRecipients(recipients: ScheduledRecipientResult[]) {
  const selectedCount = recipients.length;
  const sentCount = recipients.filter((r) => r.status === 'sent').length;
  const failedCount = recipients.filter((r) => r.status === 'failed').length;
  const pendingCount = recipients.filter((r) => r.status === 'pending').length;
  return { selectedCount, sentCount, failedCount, pendingCount };
}

function computeStatusFromRecipients(
  currentStatus: DeliveryScheduleStatus,
  recipients: ScheduledRecipientResult[]
): DeliveryScheduleStatus {
  if (currentStatus === 'cancelled') return 'cancelled';
  const { selectedCount, sentCount, failedCount, pendingCount } = summarizeRecipients(recipients);
  if (selectedCount === 0) return 'scheduled';
  if (pendingCount > 0 && sentCount === 0 && failedCount === 0) return 'scheduled';
  if (failedCount > 0) return 'partially_failed';
  if (pendingCount > 0 && sentCount > 0) return 'partially_failed';
  return 'completed';
}

export function sanitizeRecipientsInput(
  rawRecipients: unknown
): ScheduledRecipientResult[] {
  if (!Array.isArray(rawRecipients)) return [];
  const seen = new Set<string>();
  const clean: ScheduledRecipientResult[] = [];
  for (const item of rawRecipients) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { subscriberId?: unknown; email?: unknown };
    const subscriberId = typeof rec.subscriberId === 'string' ? rec.subscriberId.trim() : '';
    const email = typeof rec.email === 'string' ? rec.email.trim() : '';
    if (!subscriberId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    const key = subscriberId.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({
      subscriberId,
      email,
      status: 'pending',
    });
  }
  return clean;
}

export interface CreateScheduleInput {
  launchName: string;
  passcode: string;
  scheduledDate: string;
  scheduledTime: string;
  timezone: string;
  enabled: boolean;
  targetMode: 'all_approved' | 'selected';
  recipients: ScheduledRecipientResult[];
  emailSubject: string;
  emailMessage: string;
  fromEmail: string;
  brandName: string;
  brandTagline: string;
}

export function createScheduleRecord(input: CreateScheduleInput): EarlyAccessDeliverySchedule {
  const passcode = input.passcode.trim().toUpperCase();
  if (!passcode) {
    throw new Error('Please select an Early Access passcode.');
  }
  if (input.recipients.length === 0) {
    throw new Error('Select at least one approved email customer.');
  }

  const scheduledAtIso = zonedDateTimeToIso(
    input.scheduledDate,
    input.scheduledTime,
    input.timezone
  );
  const now = new Date().toISOString();

  const schedule: EarlyAccessDeliverySchedule = {
    id: `sched-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    launchName: input.launchName.trim() || `Drop Launch — ${passcode}`,
    passcode,
    scheduledDate: input.scheduledDate.trim(),
    scheduledTime: input.scheduledTime.trim(),
    timezone: input.timezone.trim() || 'Morocco/Casablanca',
    scheduledAtIso,
    enabled: Boolean(input.enabled),
    targetMode: input.targetMode === 'selected' ? 'selected' : 'all_approved',
    selectedSubscriberIds: input.recipients.map((r) => r.subscriberId),
    emailSubject:
      input.emailSubject.trim() || 'CRESCENT CLUB® — Your Private Early Access Code',
    emailMessage:
      input.emailMessage.trim() ||
      'Welcome to CRESCENT CLUB® — NOT MADE TO BLEND.\n\nYour private Early Access Passcode is: {{code}}\n\nEnter it at the gate to enter the boutique and unlock the drop.',
    fromEmail: input.fromEmail.trim() || 'CRESCENT CLUB® <onboarding@resend.dev>',
    brandName: input.brandName.trim() || 'CRESCENT CLUB®',
    brandTagline: input.brandTagline.trim() || 'NOT MADE TO BLEND.',
    status: 'scheduled',
    selectedCount: input.recipients.length,
    sentCount: 0,
    failedCount: 0,
    recipients: input.recipients,
    createdAt: now,
    updatedAt: now,
  };

  const store = loadSchedulerStore();
  store.schedules = [schedule, ...store.schedules];
  saveSchedulerStore(store);
  return schedule;
}

export function updateScheduleRecord(
  scheduleId: string,
  input: Partial<CreateScheduleInput> & { resetDeliveryResults?: boolean }
): EarlyAccessDeliverySchedule {
  const store = loadSchedulerStore();
  const idx = store.schedules.findIndex((s) => s.id === scheduleId);
  if (idx === -1) {
    throw new Error('Schedule not found.');
  }
  if (executingScheduleIds.has(scheduleId) || store.schedules[idx].status === 'sending') {
    throw new Error('Cannot modify a schedule while delivery is currently sending.');
  }

  const existing = store.schedules[idx];
  const nextDate = input.scheduledDate !== undefined ? input.scheduledDate.trim() : existing.scheduledDate;
  const nextTime = input.scheduledTime !== undefined ? input.scheduledTime.trim() : existing.scheduledTime;
  const nextTz = input.timezone !== undefined ? input.timezone.trim() : existing.timezone;
  const scheduledAtIso = zonedDateTimeToIso(nextDate, nextTime, nextTz);

  const nextPasscode =
    input.passcode !== undefined ? input.passcode.trim().toUpperCase() : existing.passcode;
  if (!nextPasscode) {
    throw new Error('Please select an Early Access passcode.');
  }

  let nextRecipients = existing.recipients;
  if (Array.isArray(input.recipients)) {
    if (input.recipients.length === 0) {
      throw new Error('Select at least one approved email customer.');
    }
    const existingBySub = new Map(existing.recipients.map((r) => [r.subscriberId, r]));
    nextRecipients = input.recipients.map((r) => {
      const prev = existingBySub.get(r.subscriberId);
      if (prev && !input.resetDeliveryResults) {
        return { ...prev, email: r.email };
      }
      return {
        subscriberId: r.subscriberId,
        email: r.email,
        status: 'pending',
      };
    });
  } else if (input.resetDeliveryResults) {
    nextRecipients = existing.recipients.map((r) => ({
      subscriberId: r.subscriberId,
      email: r.email,
      status: 'pending',
    }));
  }

  const nextEnabled = input.enabled !== undefined ? Boolean(input.enabled) : existing.enabled;
  const nextStatus: DeliveryScheduleStatus =
    input.resetDeliveryResults || existing.status === 'cancelled'
      ? 'scheduled'
      : computeStatusFromRecipients('scheduled', nextRecipients);

  const counts = summarizeRecipients(nextRecipients);
  const updated: EarlyAccessDeliverySchedule = {
    ...existing,
    launchName:
      input.launchName !== undefined
        ? input.launchName.trim() || existing.launchName
        : existing.launchName,
    passcode: nextPasscode,
    scheduledDate: nextDate,
    scheduledTime: nextTime,
    timezone: nextTz || existing.timezone,
    scheduledAtIso,
    enabled: nextEnabled,
    targetMode:
      input.targetMode !== undefined
        ? input.targetMode === 'selected'
          ? 'selected'
          : 'all_approved'
        : existing.targetMode,
    selectedSubscriberIds: nextRecipients.map((r) => r.subscriberId),
    emailSubject:
      input.emailSubject !== undefined
        ? input.emailSubject.trim() || existing.emailSubject
        : existing.emailSubject,
    emailMessage:
      input.emailMessage !== undefined
        ? input.emailMessage.trim() || existing.emailMessage
        : existing.emailMessage,
    fromEmail:
      input.fromEmail !== undefined
        ? input.fromEmail.trim() || existing.fromEmail
        : existing.fromEmail,
    brandName:
      input.brandName !== undefined
        ? input.brandName.trim() || existing.brandName
        : existing.brandName,
    brandTagline:
      input.brandTagline !== undefined
        ? input.brandTagline.trim() || existing.brandTagline
        : existing.brandTagline,
    status: nextStatus,
    selectedCount: counts.selectedCount,
    sentCount: counts.sentCount,
    failedCount: counts.failedCount,
    recipients: nextRecipients,
    updatedAt: new Date().toISOString(),
  };

  store.schedules[idx] = updated;
  saveSchedulerStore(store);
  return updated;
}

export function cancelScheduleRecord(scheduleId: string): EarlyAccessDeliverySchedule {
  const store = loadSchedulerStore();
  const idx = store.schedules.findIndex((s) => s.id === scheduleId);
  if (idx === -1) {
    throw new Error('Schedule not found.');
  }
  if (executingScheduleIds.has(scheduleId) || store.schedules[idx].status === 'sending') {
    throw new Error('Schedule is currently sending.');
  }
  const updated: EarlyAccessDeliverySchedule = {
    ...store.schedules[idx],
    enabled: false,
    status: 'cancelled',
    updatedAt: new Date().toISOString(),
  };
  store.schedules[idx] = updated;
  saveSchedulerStore(store);
  return updated;
}

export function deleteScheduleRecord(scheduleId: string): void {
  if (executingScheduleIds.has(scheduleId)) {
    throw new Error('Cannot delete a schedule while delivery is currently sending.');
  }
  const store = loadSchedulerStore();
  store.schedules = store.schedules.filter((s) => s.id !== scheduleId);
  saveSchedulerStore(store);
}

export async function sendViaResendServer(params: {
  apiKey: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<{ sent: boolean; id?: string; error?: string }> {
  if (!params.apiKey) {
    return {
      sent: false,
      error: 'RESEND_API_KEY is not configured in server Secrets.',
    };
  }
  try {
    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: params.from,
        to: [params.to],
        subject: params.subject,
        html: params.html,
        text: params.text,
      }),
    });
    const data = (await resendRes.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
    };
    if (!resendRes.ok) {
      return {
        sent: false,
        error: data.message || `Resend returned ${resendRes.status}`,
      };
    }
    return {
      sent: true,
      id: data.id || '',
    };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Failed to reach Resend API.',
    };
  }
}

export async function executeScheduleDeliveries(
  scheduleId: string,
  options: {
    mode: 'all_pending' | 'retry_failed' | 'resend_selected' | 'send_all';
    subscriberIds?: string[];
  },
  getResendApiKey: () => string
): Promise<EarlyAccessDeliverySchedule> {
  if (executingScheduleIds.has(scheduleId)) {
    throw new Error('Delivery for this schedule is already in progress.');
  }

  const initialStore = loadSchedulerStore();
  const initialIdx = initialStore.schedules.findIndex((s) => s.id === scheduleId);
  if (initialIdx === -1) {
    throw new Error('Schedule not found.');
  }

  executingScheduleIds.add(scheduleId);

  try {
    const schedule = initialStore.schedules[initialIdx];
    const selectedSet = new Set((options.subscriberIds || []).map((id) => id.trim()));

    const targetIds = new Set(
      schedule.recipients
        .filter((r) => {
          if (options.mode === 'send_all') return true;
          if (options.mode === 'all_pending') return r.status === 'pending';
          if (options.mode === 'retry_failed') return r.status === 'failed';
          if (options.mode === 'resend_selected') return selectedSet.has(r.subscriberId);
          return false;
        })
        .map((r) => r.subscriberId)
    );

    if (targetIds.size === 0) {
      return schedule;
    }

    // Mark state as 'sending' on disk before network calls
    initialStore.schedules[initialIdx] = {
      ...schedule,
      status: 'sending',
      lastRunAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      lastError: undefined,
    };
    saveSchedulerStore(initialStore);

    const apiKey = getResendApiKey();
    const envFrom = (process.env.RESEND_FROM_EMAIL || '').trim();
    const sender = envFrom || schedule.fromEmail || 'CRESCENT CLUB® <onboarding@resend.dev>';
    const subject = schedule.emailSubject.replace(/\{\{\s*code\s*\}\}/gi, schedule.passcode);
    const plainText = schedule.emailMessage.replace(/\{\{\s*code\s*\}\}/gi, schedule.passcode);
    const html = renderEarlyAccessEmailHtml(
      schedule.emailMessage,
      schedule.passcode,
      schedule.brandName,
      schedule.brandTagline
    );

    const updatedRecipients: ScheduledRecipientResult[] = [];
    for (const recipient of schedule.recipients) {
      if (!targetIds.has(recipient.subscriberId)) {
        updatedRecipients.push(recipient);
        continue;
      }

      const sendRes = await sendViaResendServer({
        apiKey,
        from: sender,
        to: recipient.email,
        subject,
        html,
        text: plainText,
      });

      if (sendRes.sent) {
        updatedRecipients.push({
          subscriberId: recipient.subscriberId,
          email: recipient.email,
          status: 'sent',
          sentAt: new Date().toISOString(),
          messageId: sendRes.id || 'OK',
          error: undefined,
        });
      } else {
        updatedRecipients.push({
          subscriberId: recipient.subscriberId,
          email: recipient.email,
          status: 'failed',
          sentAt: new Date().toISOString(),
          error: sendRes.error || 'Email delivery failed.',
        });
      }
    }

    const latestStore = loadSchedulerStore();
    const latestIdx = latestStore.schedules.findIndex((s) => s.id === scheduleId);
    if (latestIdx !== -1) {
      const counts = summarizeRecipients(updatedRecipients);
      const finalStatus = computeStatusFromRecipients('scheduled', updatedRecipients);
      const firstError = updatedRecipients.find((r) => r.status === 'failed')?.error;

      const finalized: EarlyAccessDeliverySchedule = {
        ...latestStore.schedules[latestIdx],
        status: finalStatus,
        selectedCount: counts.selectedCount,
        sentCount: counts.sentCount,
        failedCount: counts.failedCount,
        recipients: updatedRecipients,
        lastRunAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastError: firstError,
      };
      latestStore.schedules[latestIdx] = finalized;
      saveSchedulerStore(latestStore);

      if (finalized.sentCount > 0) {
        emitOwnerNotification({
          type: 'schedule_completed',
          title: `Scheduled Drop Sent: ${finalized.launchName}`,
          description: `Delivered passcode ${finalized.passcode} to ${finalized.sentCount}/${finalized.selectedCount} approved customer(s).`,
          targetSection: 'early_access',
        });
      }
      if (finalized.failedCount > 0) {
        emitOwnerNotification({
          type: 'email_failed',
          title: `Scheduled Email Failures (${finalized.failedCount})`,
          description: `${finalized.launchName}: ${finalized.lastError || 'One or more Resend deliveries failed.'}`,
          targetSection: 'early_access',
        });
      }

      return finalized;
    }

    return schedule;
  } finally {
    executingScheduleIds.delete(scheduleId);
  }
}

export async function processDueSchedules(getResendApiKey: () => string): Promise<number> {
  const store = loadSchedulerStore();
  if (!store.globalEnabled) {
    return 0;
  }

  const nowMs = Date.now();
  const dueSchedules = store.schedules.filter((s) => {
    if (!s.enabled || s.status !== 'scheduled') return false;
    if (executingScheduleIds.has(s.id)) return false;
    const targetMs = Date.parse(s.scheduledAtIso);
    if (Number.isNaN(targetMs)) return false;
    return nowMs >= targetMs;
  });

  let processed = 0;
  for (const job of dueSchedules) {
    try {
      await executeScheduleDeliveries(job.id, { mode: 'all_pending' }, getResendApiKey);
      processed += 1;
    } catch (err) {
      console.error(`Failed processing scheduled delivery ${job.id}:`, err);
    }
  }
  return processed;
}
