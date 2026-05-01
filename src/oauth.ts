import { mkdirSync, readFileSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { createServer } from 'http'
import { google } from 'googleapis'
import { Credentials } from 'google-auth-library'
import { env } from './env'

mkdirSync(dirname(env.GOOGLE_OAUTH_TOKEN_FILE), { recursive: true })

let oauth2Client = new google.auth.OAuth2({
  clientId: env.GOOGLE_OAUTH_CLIENT_ID,
  clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
  redirectUri: `http://localhost:${env.SERVER_PORT}`,
})

// restore oauth token from file
try {
  let text = readFileSync(env.GOOGLE_OAUTH_TOKEN_FILE, 'utf8')
  let token = JSON.parse(text)
  oauth2Client.setCredentials(token)
} catch (error) {
  // file not exists or invalid json, we will let the user authenticate later
}

function saveToken(token: Credentials) {
  let text = JSON.stringify(token, null, 2)
  writeFileSync(env.GOOGLE_OAUTH_TOKEN_FILE, text)
}

let youtube = google.youtube({ version: 'v3', auth: oauth2Client })

let buffer_interval_ms = 1000 * 60 // 1 minute

async function ensureAuthenticate() {
  let { credentials } = oauth2Client
  if (
    credentials.access_token &&
    credentials.expiry_date &&
    credentials.expiry_date > Date.now() + buffer_interval_ms
  ) {
    // token is still valid
    return
  }
  await authenticate()
}

async function authenticate() {
  let url = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: [
      'https://www.googleapis.com/auth/youtube',
      'https://www.googleapis.com/auth/youtube.force-ssl',
    ],
  })
  console.log('Open this URL in your browser:', url)
  let code = await new Promise<string>(resolve => {
    let server = createServer((req: any, res: any) => {
      let url = new URL(req.url!, `http://localhost:${env.SERVER_PORT}`)
      let code = url.searchParams.get('code')
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(
        code
          ? '<h1>Authorization complete! You can close this tab.</h1>'
          : '<h1>No code received.</h1>',
      )
      server.close()
      if (code) resolve(code)
    })
    server.listen(env.SERVER_PORT)
  })
  let { tokens } = await oauth2Client.getToken(code)
  oauth2Client.setCredentials(tokens)
  saveToken(tokens)
  console.log('Authentication complete')
}

export async function getYoutube() {
  await ensureAuthenticate()
  return youtube
}
