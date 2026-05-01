import populateEnv from 'populate-env'
import { config } from 'dotenv'

config({ quiet: true })

export let env = {
  YOUTUBE_API_KEY: '',
  GOOGLE_OAUTH_CLIENT_ID: '',
  GOOGLE_OAUTH_CLIENT_SECRET: '',
  SERVER_PORT: 8080,
  GOOGLE_OAUTH_TOKEN_FILE: 'res/google-oauth-token.json',
}

populateEnv(env, { mode: 'halt' })
