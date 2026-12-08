import nodemailer from 'nodemailer';
import type { Request } from 'express';
import { isProductionRuntime } from './aiClient.js';
import { isLocalHostname } from './auth.js';

export interface PasswordResetEmailPayload {
  to: string;
  recipientName?: string;
  resetUrl: string;
  expiresMinutes: number;
}

export interface EmailSendResult {
  sent: boolean;
  mode: 'smtp' | 'unconfigured';
}

export interface EmailService {
  readonly isConfigured: boolean;
  sendPasswordResetEmail(payload: PasswordResetEmailPayload): Promise<EmailSendResult>;
}

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function resolveSmtpConfig(): SmtpConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) {
    return null;
  }

  const secureRaw = process.env.SMTP_SECURE?.trim().toLowerCase();
  const parsedPort = Number(process.env.SMTP_PORT);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
    ? parsedPort
    : secureRaw === 'true' || secureRaw === '1'
    ? 465
    : 587;
  const secure = secureRaw === 'true' || secureRaw === '1' || port === 465;

  const user = process.env.SMTP_USER?.trim() || undefined;
  const pass = process.env.SMTP_PASS?.trim() || undefined;
  const from =
    process.env.SMTP_FROM?.trim() ||
    process.env.EMAIL_FROM?.trim() ||
    'RoleSpring <no-reply@rolespring.com>';

  return {
    host,
    port,
    secure,
    ...(user ? { user } : {}),
    ...(pass ? { pass } : {}),
    from,
  };
}

function parseHttpOrigin(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Resolves the canonical frontend origin for password-reset links without trusting
 * arbitrary Host/Origin/Referer headers (preventing Host-header poisoning and open redirects).
 */
export function resolveAppBaseUrl(req?: Request, override?: string): string {
  const overrideOrigin = parseHttpOrigin(override);
  if (overrideOrigin) {
    return overrideOrigin;
  }

  const configuredAppUrl = parseHttpOrigin(process.env.APP_URL);
  if (configuredAppUrl) {
    return configuredAppUrl;
  }

  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl) {
    const withScheme = vercelUrl.startsWith('http://') || vercelUrl.startsWith('https://')
      ? vercelUrl
      : `https://${vercelUrl}`;
    const vercelOrigin = parseHttpOrigin(withScheme);
    if (vercelOrigin) {
      return vercelOrigin;
    }
  }

  if (!isProductionRuntime()) {
    const hostHeader = String(req?.headers['x-forwarded-host'] ?? req?.headers.host ?? '')
      .split(',')[0]
      .trim();
    if (hostHeader && isLocalHostname(hostHeader)) {
      return `http://${hostHeader}`;
    }
    return 'http://localhost:3000';
  }

  return '';
}

export function buildPasswordResetEmailContent(payload: PasswordResetEmailPayload): {
  subject: string;
  text: string;
  html: string;
} {
  const greetingName = payload.recipientName?.trim()
    ? `Hi ${payload.recipientName.trim()},`
    : 'Hi there,';
  const safeGreeting = escapeHtml(greetingName);
  const safeResetUrl = escapeHtml(payload.resetUrl);
  const expiresLabel = `${payload.expiresMinutes} minutes`;

  const subject = 'Reset your RoleSpring password';
  const text = [
    greetingName,
    '',
    'We received a request to reset the password for your RoleSpring account.',
    'Use the secure link below to choose a new password:',
    '',
    payload.resetUrl,
    '',
    `This link will expire in ${expiresLabel} and can only be used once.`,
    '',
    'If you did not request a password reset, you can safely ignore this email. Your password will remain unchanged.',
    '',
    '— RoleSpring Security',
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background-color:#f3e6d4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#12213c;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
      <tr>
        <td style="padding:24px 28px;background:#12213c;color:#ffffff;">
          <span style="display:inline-block;width:12px;height:12px;border-radius:999px;background:#ff7a3d;margin-right:10px;vertical-align:middle;"></span>
          <span style="font-size:20px;font-weight:800;letter-spacing:-0.02em;vertical-align:middle;">RoleSpring</span>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;">
          <h1 style="margin:0 0 12px;font-size:22px;line-height:1.25;color:#12213c;">Reset your password</h1>
          <p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#334155;">${safeGreeting}</p>
          <p style="margin:0 0 22px;font-size:15px;line-height:1.6;color:#334155;">
            We received a request to reset the password for your RoleSpring account. Click the button below to set a new password.
          </p>
          <p style="margin:0 0 22px;">
            <a href="${safeResetUrl}" style="display:inline-block;padding:13px 24px;background:#ff7a3d;color:#12213c;text-decoration:none;font-weight:700;font-size:15px;border-radius:10px;">
              Reset Password
            </a>
          </p>
          <p style="margin:0 0 14px;font-size:13px;line-height:1.55;color:#475569;">
            <strong>Expires in ${expiresLabel}:</strong> For your security, this link can only be used once and will expire automatically.
          </p>
          <p style="margin:0 0 18px;font-size:13px;line-height:1.55;color:#64748b;word-break:break-all;">
            If the button does not work, copy and paste this link into your browser:<br />
            <a href="${safeResetUrl}" style="color:#1b3852;">${safeResetUrl}</a>
          </p>
          <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;" />
          <p style="margin:0;font-size:13px;line-height:1.55;color:#64748b;">
            If you did not request a password reset, you can safely ignore this email. Your password will not be changed.
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, text, html };
}

export function createEmailService(configOverride?: SmtpConfig | null): EmailService {
  const smtp = configOverride === undefined ? resolveSmtpConfig() : configOverride;

  if (!smtp) {
    return {
      isConfigured: false,
      async sendPasswordResetEmail(): Promise<EmailSendResult> {
        console.warn(
          'SMTP_HOST is not configured; skipping password reset email delivery.'
        );
        return { sent: false, mode: 'unconfigured' };
      },
    };
  }

  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    ...(smtp.user && smtp.pass
      ? {
          auth: {
            user: smtp.user,
            pass: smtp.pass,
          },
        }
      : {}),
  });

  return {
    isConfigured: true,
    async sendPasswordResetEmail(payload: PasswordResetEmailPayload): Promise<EmailSendResult> {
      const { subject, text, html } = buildPasswordResetEmailContent(payload);
      await transporter.sendMail({
        from: smtp.from,
        to: payload.to,
        subject,
        text,
        html,
      });
      return { sent: true, mode: 'smtp' };
    },
  };
}
