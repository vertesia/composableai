/**
 * @vertesia/create-plugin as a library: the scaffolding engine of the `create-plugin` command, for tools
 * that create Vertesia plugin projects themselves.
 */

export { config as createPluginConfig } from './configuration.js';
export {
    type CreateProjectOptions,
    type CreateProjectResult,
    createProject,
    type DependencyMode,
    validateProjectName,
} from './create-project.js';
export { parseModuleOption } from './modules.js';
export type { PackageManager } from './package-manager.js';
export { getCliVersion as getCreatePluginVersion, getTemplateVersions } from './version.js';
