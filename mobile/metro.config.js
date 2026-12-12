const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
const project = path.dirname(__dirname)
const web = path.join(project, 'src')
const native = path.join(__dirname, 'src')
const adapters = new Map([
  [path.join(web, 'data', 'db'), path.join(native, 'store.ts')],
  [path.join(web, 'data', 'sync'), path.join(native, 'firebase.ts')],
  [path.join(web, 'lib', 'facultyReminders'), path.join(native, 'facultyReminders.ts')],
])

config.watchFolders = [web, path.join(project, 'assets'), path.join(project, 'public', 'data')]
config.resolver.nodeModulesPaths = [path.join(__dirname, 'node_modules')]
config.resolver.resolveRequest = (context, name, platform) => {
  if (name.startsWith('.') && context.originModulePath.startsWith(web + path.sep)) {
    const absolute = path.resolve(path.dirname(context.originModulePath), name)
    const adapter = adapters.get(absolute)
    if (adapter) return context.resolveRequest(context, adapter, platform)
  }
  return context.resolveRequest(context, name, platform)
}

module.exports = config
