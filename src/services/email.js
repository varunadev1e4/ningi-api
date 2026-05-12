import nodemailer from 'nodemailer'

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT || '587'),
  secure: false,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
})

export async function sendVerificationEmail(email, token) {
  const link = `${process.env.APP_URL}/api/auth/verify-email?token=${token}`
  await transporter.sendMail({
    from: process.env.EMAIL_FROM,
    to: email,
    subject: 'Verify your Ningi account',
    html: `
      <div style="font-family:sans-serif;max-width:480px;margin:auto">
        <h2 style="color:#FF3D00">Welcome to Ningi ☁️</h2>
        <p>Click the button below to verify your email address.</p>
        <a href="${link}" style="display:inline-block;background:#FF3D00;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:700;margin:16px 0">
          Verify Email
        </a>
        <p style="color:#888;font-size:12px">This link expires in 24 hours. If you didn't create an account, ignore this email.</p>
      </div>
    `,
  })
}

export async function sendPasswordResetEmail(email, token) {
  const link = `${process.env.APP_URL}/api/auth/reset-password?token=${token}`
  await transporter.sendMail({
    from: process.env.EMAIL_FROM,
    to: email,
    subject: 'Reset your Ningi password',
    html: `
      <div style="font-family:sans-serif;max-width:480px;margin:auto">
        <h2 style="color:#FF3D00">Password Reset</h2>
        <p>Click below to reset your password. This link expires in 1 hour.</p>
        <a href="${link}" style="display:inline-block;background:#FF3D00;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:700;margin:16px 0">
          Reset Password
        </a>
        <p style="color:#888;font-size:12px">If you didn't request a reset, ignore this email.</p>
      </div>
    `,
  })
}
