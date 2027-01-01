import net from 'node:net'

export interface MailMessage {
  to: string
  subject: string
  text: string
}

function smtpHost() {
  const host = process.env.SMTP_HOST?.trim() ?? ''
  return host === 'localhost' ? '127.0.0.1' : host
}

function smtpPort() {
  return Number(process.env.SMTP_PORT ?? 1025)
}

function smtpFrom() {
  return process.env.SMTP_FROM?.trim() || 'Dealer Catalog <catalog@localhost>'
}

function encodeAddress(value: string) {
  const match = value.match(/<([^>]+)>/)
  return match?.[1] ?? value
}

class SmtpSession {
  private buffer = ''
  private waiters: Array<(reply: { code: number; text: string }) => void> = []
  private failure: Error | null = null

  constructor(private readonly socket: net.Socket) {
    socket.setEncoding('utf8')
    socket.setTimeout(5_000)
    socket.on('data', (chunk: string) => {
      this.buffer += chunk
      this.flush()
    })
    socket.on('timeout', () => this.fail(new Error('Mail server timed out')))
    socket.on('error', (error) => this.fail(error))
  }

  private fail(error: Error) {
    this.failure = error
    this.waiters.splice(0).forEach((waiter) => waiter({ code: 0, text: error.message }))
  }

  private flush() {
    while (this.waiters.length > 0) {
      const lines = this.buffer.split(/\r?\n/)
      const complete = lines.findIndex((line) => /^\d{3} /.test(line))
      if (complete < 0) return
      const consumed = lines.slice(0, complete + 1)
      this.buffer = lines.slice(complete + 1).join('\n')
      const last = consumed[complete] ?? ''
      this.waiters.shift()?.({ code: Number(last.slice(0, 3)), text: consumed.join('\n') })
    }
  }

  read() {
    if (this.failure) return Promise.reject(this.failure)
    return new Promise<{ code: number; text: string }>((resolve, reject) => {
      this.waiters.push((reply) => {
        if (reply.code === 0) reject(this.failure ?? new Error(reply.text))
        else resolve(reply)
      })
      this.flush()
    })
  }

  async command(line: string, expected: number) {
    this.socket.write(`${line}\r\n`)
    const reply = await this.read()
    if (reply.code !== expected) throw new Error(`Mail server rejected the message (${reply.text})`)
  }
}

async function sendSmtp(message: MailMessage) {
  const socket = net.connect({ host: smtpHost(), port: smtpPort() })
  const session = new SmtpSession(socket)
  try {
    const greeting = await session.read()
    if (greeting.code !== 220) throw new Error(`Mail server rejected the message (${greeting.text})`)
    await session.command('EHLO dealer-catalog', 250)
    await session.command(`MAIL FROM:<${encodeAddress(smtpFrom())}>`, 250)
    await session.command(`RCPT TO:<${message.to}>`, 250)
    await session.command('DATA', 354)
    await session.command([
      `From: ${smtpFrom()}`,
      `To: ${message.to}`,
      `Subject: ${message.subject}`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      message.text.replace(/^\./gm, '..'),
      '.',
    ].join('\r\n'), 250)
    socket.write('QUIT\r\n')
  } finally {
    socket.end()
  }
}

export async function sendMail(message: MailMessage, log: { info: (data: unknown, msg?: string) => void; error: (data: unknown, msg?: string) => void }) {
  log.info({ to: message.to, subject: message.subject, text: message.text }, 'Onboarding email')
  if (!smtpHost()) return { delivered: false }
  try {
    await sendSmtp(message)
    return { delivered: true }
  } catch (error) {
    log.error({ err: error, to: message.to }, 'Onboarding email could not be delivered')
    return { delivered: false }
  }
}
