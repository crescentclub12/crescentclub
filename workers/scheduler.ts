interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = Record<string, unknown>>(columnName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[]; success: boolean }>;
  run(): Promise<{ success: boolean; meta?: { changes?: number } }>;
}

interface D1Database {
  prepare(query: string): D1Statement;
}

interface SchedulerEnv {
  DB?: D1Database;
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  SITE_URL?: string;
}

interface ScheduleRow {
  id: string;
  launch_name: string;
  passcode: string;
  scheduled_at_iso: string;
  enabled: number;
  status: string;
  email_subject: string;
  email_message: string;
  from_email: string;
  brand_name: string;
  brand_tagline: string;
  recipients_json: string;
  selected_count: number;
  sent_count: number;
  failed_count: number;
  last_error: string | null;
  last_run_at: string | null;
}

interface Recipient {
  subscriberId: string;
  email: string;
  status: 'pending' | 'sent' | 'failed';
  sentAt?: string;
  error?: string;
  messageId?: string;
}

const DEFAULT_FROM_EMAIL = 'CRESCENT CLUB® <onboarding@resend.dev>';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function getSettingJson<T>(db: D1Database, key: string, fallback: T): Promise<T> {
  try {
    const row = await db
      .prepare('SELECT value_json FROM club_settings WHERE key = ?')
      .bind(key)
      .first<{ value_json: string }>();
    return safeJsonParse(row?.value_json, fallback);
  } catch {
    return fallback;
  }
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderScheduleEmailHtml(params: {
  emailMessage: string;
  passcode: string;
  brandName: string;
  brandTagline: string;
  storeUrl?: string;
}): string {
  const bodyText = (
    params.emailMessage || 'Your private Early Access Passcode is: {{code}}'
  ).replace(/\{\{\s*code\s*\}\}/gi, params.passcode);
  const paragraphs = bodyText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map(
      (line) =>
        `<p style="margin:0 0 12px;color:#d4d4d4;font-size:14px;line-height:1.6;">${escapeHtml(line)}</p>`
    )
    .join('');

  const cta = params.storeUrl
    ? `<div style="margin-top:20px;text-align:center;"><a href="${escapeHtml(params.storeUrl)}" style="display:inline-block;padding:12px 24px;background:#ffffff;color:#050507;text-decoration:none;font-size:11px;font-weight:700;letter-spacing:0.22em;text-transform:uppercase;">Enter Crescent Club</a></div>`
    : '';

  return `
  <div style="background:#000000;color:#ffffff;padding:40px 24px;font-family:Helvetica,Arial,sans-serif;">
    <div style="max-width:520px;margin:0 auto;border:1px solid #1f1f1f;background:#0d0d0d;padding:32px;">
      <div style="font-size:16px;letter-spacing:0.22em;text-transform:uppercase;color:#ffffff;font-weight:700;margin-bottom:6px;">
        ${escapeHtml(params.brandName || 'CRESCENT CLUB®')}
      </div>
      <div style="font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:#888888;margin-bottom:28px;">
        ${escapeHtml(params.brandTagline || 'NOT MADE TO BLEND.')}
      </div>
      ${paragraphs}
      <div style="margin-top:24px;padding:18px;border:1px solid #2b2b2b;background:#000000;text-align:center;">
        <div style="font-size:10px;letter-spacing:0.2em;text-transform:uppercase;color:#888888;margin-bottom:8px;">
          EARLY ACCESS PASSCODE
        </div>
        <div style="font-size:22px;letter-spacing:0.28em;font-weight:700;color:#ffffff;">
          ${escapeHtml(params.passcode)}
        </div>
      </div>
      ${cta}
    </div>
  </div>`;
}

async function runDueSchedules(env: SchedulerEnv): Promise<void> {
  if (!env.DB) return;
  const apiKey = (env.RESEND_API_KEY || '').trim();
  if (!apiKey) return;

  const settings = await getSettingJson<{
    globalEnabled?: boolean;
    defaultStoreUrl?: string;
  }>(env.DB, 'scheduler_settings', { globalEnabled: true });

  if (settings.globalEnabled === false) return;

  const integrations = await getSettingJson<{ resendFromEmail?: string }>(
    env.DB,
    'integrations',
    {}
  );

  const nowIso = new Date().toISOString();
  const dueRows = await env.DB.prepare(
    `SELECT * FROM delivery_schedules
     WHERE enabled = 1
       AND status IN ('scheduled', 'pending')
       AND scheduled_at_iso <= ?
     ORDER BY scheduled_at_iso ASC
     LIMIT 10`
  )
    .bind(nowIso)
    .all<ScheduleRow>();

  for (const schedule of dueRows.results || []) {
    const recipients = safeJsonParse<Recipient[]>(schedule.recipients_json, []);
    const pendingRecipients = recipients.filter((r) => r.status === 'pending');
    if (pendingRecipients.length === 0) {
      await env.DB.prepare(
        `UPDATE delivery_schedules SET status = 'completed', last_run_at = ?, updated_at = ? WHERE id = ?`
      )
        .bind(nowIso, nowIso, schedule.id)
        .run();
      continue;
    }

    await env.DB.prepare(
      `UPDATE delivery_schedules SET status = 'sending', last_run_at = ?, updated_at = ? WHERE id = ?`
    )
      .bind(nowIso, nowIso, schedule.id)
      .run();

    const fromEmail =
      (env.RESEND_FROM_EMAIL || '').trim() ||
      (schedule.from_email || '').trim() ||
      (integrations.resendFromEmail || '').trim() ||
      DEFAULT_FROM_EMAIL;

    const subject = (schedule.email_subject || 'CRESCENT CLUB® — Your Private Early Access Code').replace(
      /\{\{\s*code\s*\}\}/gi,
      schedule.passcode
    );
    const plainText = (schedule.email_message || '').replace(/\{\{\s*code\s*\}\}/gi, schedule.passcode);
    const html = renderScheduleEmailHtml({
      emailMessage: schedule.email_message,
      passcode: schedule.passcode,
      brandName: schedule.brand_name,
      brandTagline: schedule.brand_tagline,
      storeUrl: env.SITE_URL || settings.defaultStoreUrl || '',
    });

    let lastError = '';

    for (const recipient of recipients) {
      if (recipient.status === 'sent') continue;
      if (!recipient.email || !recipient.email.includes('@')) {
        recipient.status = 'failed';
        recipient.sentAt = new Date().toISOString();
        recipient.error = 'Invalid recipient email address.';
        lastError = recipient.error;
        continue;
      }

      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [recipient.email],
            subject,
            html,
            text: plainText || undefined,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
        if (res.ok) {
          recipient.status = 'sent';
          recipient.sentAt = new Date().toISOString();
          recipient.messageId = data.id || 'OK';
          recipient.error = undefined;
        } else {
          recipient.status = 'failed';
          recipient.sentAt = new Date().toISOString();
          recipient.error = data.message || `HTTP ${res.status}`;
          lastError = recipient.error;
        }
      } catch (err) {
        recipient.status = 'failed';
        recipient.sentAt = new Date().toISOString();
        recipient.error = err instanceof Error ? err.message : 'Resend request failed';
        lastError = recipient.error;
      }
    }

    const sentCount = recipients.filter((r) => r.status === 'sent').length;
    const failedCount = recipients.filter((r) => r.status === 'failed').length;
    const finalStatus = failedCount > 0 ? 'partially_failed' : 'completed';
    const finishedAt = new Date().toISOString();

    await env.DB.prepare(
      `UPDATE delivery_schedules
       SET status = ?, selected_count = ?, sent_count = ?, failed_count = ?, recipients_json = ?, last_error = ?, last_run_at = ?, updated_at = ?
       WHERE id = ?`
    )
      .bind(
        finalStatus,
        recipients.length,
        sentCount,
        failedCount,
        JSON.stringify(recipients),
        lastError || null,
        finishedAt,
        finishedAt,
        schedule.id
      )
      .run();

    // Best-effort D1 notification creation for scheduled Early Access drops
    try {
      const notifId = `notif-sched-${Date.now()}-${Math.floor(100 + Math.random() * 899)}`;
      const isFailure = failedCount > 0;
      await env.DB.prepare(
        `INSERT INTO notifications (
          id, type, category, title, description, created_at, target_role,
          is_read_owner, is_read_admin, is_test, target_section, dedupe_key
        ) VALUES (?, ?, ?, ?, ?, ?, 'both', 0, 0, 0, 'early_access', ?)
        ON CONFLICT(dedupe_key) DO NOTHING`
      )
        .bind(
          notifId,
          isFailure ? 'early_access_email_failed' : 'early_access_email_sent',
          isFailure ? 'email_errors' : 'early_access',
          isFailure
            ? `Scheduled Drop Partially Failed — ${schedule.launch_name}`
            : `Scheduled Drop Sent — ${schedule.launch_name}`,
          `${sentCount} sent, ${failedCount} failed (Code ${schedule.passcode})${
            lastError ? ` • ${lastError}` : ''
          }`,
          finishedAt,
          `sched:${schedule.id}:${sentCount}:${failedCount}`
        )
        .run();
    } catch {
      // Notifications table might not yet exist before migration 0003; safe no-op
    }
  }
}

export default {
  async scheduled(
    _controller: unknown,
    env: SchedulerEnv,
    ctx: { waitUntil: (p: Promise<unknown>) => void }
  ) {
    ctx.waitUntil(runDueSchedules(env));
  },
};
