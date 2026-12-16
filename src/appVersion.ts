import { APP_VERSION } from '../shared/app-version'

export { APP_VERSION }

export const APP_BUILD = import.meta.env.VITE_GIT_COMMIT?.trim() || 'local'
