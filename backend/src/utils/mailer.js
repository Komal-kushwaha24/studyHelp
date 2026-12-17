import nodemailer from "nodemailer";

/**
 * Build a nodemailer SMTP transporter from environment variables when SMTP_HOST
 * is configured. Returns null when SMTP is not configured.
 */
export function createSmtpTransport(env = process.env) {
  const host = env.SMTP_HOST?.trim();
  if (!host) {
    return null;
  }

  const parsedPort = Number(env.SMTP_PORT || 587);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 587;
  const user = env.SMTP_USER?.trim();
  const pass = env.SMTP_PASS;

  return nodemailer.createTransport({
    host,
    port,
    // Port 465 uses implicit TLS; port 587 upgrades via STARTTLS.
    secure: port === 465,
    auth: user ? { user, pass } : undefined,
  });
}

/**
 * Create a password-reset email sender powered by nodemailer.
 *
 * In non-production environments without SMTP_HOST configured, falls back to
 * logging the reset URL to the server console so local development can be tested
 * without external SMTP credentials. In production, missing SMTP_HOST throws
 * safely rather than silently pretending an email was delivered.
 *
 * @param {{
 *   createTransport?: () => import("nodemailer").Transporter | null,
 *   env?: NodeJS.ProcessEnv,
 *   logDevLink?: (message: string) => void,
 * }} [deps]
 */
export function createPasswordResetMailer({
  createTransport = () => createSmtpTransport(process.env),
  env = process.env,
  logDevLink = (message) => console.info(message),
} = {}) {
  return async function sendPasswordResetEmail({ to, resetUrl }) {
    const transporter = createTransport();

    if (!transporter) {
      if (env.NODE_ENV === "production") {
        throw new Error("SMTP_HOST is not configured.");
      }

      if (env.NODE_ENV !== "test") {
        // Log only to the backend console in dev; never return resetUrl in HTTP JSON.
        logDevLink(`[StudyHelp Dev Mailer] Password reset link for ${to}: ${resetUrl}`);
      }
      return { delivered: false, mode: "dev-console" };
    }

    const from = env.SMTP_FROM?.trim() || "StudyHelp <no-reply@studyhelp.local>";

    await transporter.sendMail({
      from,
      to,
      subject: "Reset your StudyHelp password",
      text: [
        "We received a request to reset your StudyHelp password.",
        "",
        `Reset your password using this link (valid for 15 minutes): ${resetUrl}`,
        "",
        "If you did not request this change, you can safely ignore this email.",
      ].join("\n"),
      html: `
        <p>We received a request to reset your StudyHelp password.</p>
        <p>This link expires in <strong>15 minutes</strong>:</p>
        <p><a href="${resetUrl}">Reset your password</a></p>
        <p>If you did not request this change, you can safely ignore this email.</p>
      `,
    });

    return { delivered: true, mode: "smtp" };
  };
}

export const sendPasswordResetEmail = createPasswordResetMailer();
