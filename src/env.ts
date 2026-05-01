import populateEnv from 'populate-env'
import { config } from 'dotenv'

config()

export let env = {
}

populateEnv(env, { mode: 'halt' })
