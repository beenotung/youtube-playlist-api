import populateEnv from 'populate-env'
import { config } from 'dotenv'

config()

export let env = {
  YOUTUBE_API_KEY: '',
}

populateEnv(env, { mode: 'halt' })
