import type { Plugin, PluginCleanup } from '../plugins/Plugin'
import { PluginError } from '../plugins/PluginError'

interface InstalledPlugin {
  plugin: Plugin
  cleanup: PluginCleanup
}

export class PluginRegistry extends Map<string, InstalledPlugin> {
  validate(plugin: Plugin): void {
    const missingDependency = plugin.requires?.find(name => {
      return !this.has(name)
    })

    if (missingDependency !== undefined) {
      throw new PluginError(
        `Plugin "${plugin.name}" requires "${missingDependency}"`,
        {
          code: 'MISSING_DEPENDENCY',
          plugin: plugin.name,
          relatedPlugin: missingDependency
        }
      )
    }

    const directConflict = plugin.conflicts?.find(name => {
      return this.has(name)
    })

    if (directConflict !== undefined) {
      throw new PluginError(
        `Plugin "${plugin.name}" conflicts with "${directConflict}"`,
        {
          code: 'PLUGIN_CONFLICT',
          plugin: plugin.name,
          relatedPlugin: directConflict
        }
      )
    }

    for (const installed of this.values()) {
      if (installed.plugin.conflicts?.includes(plugin.name)) {
        throw new PluginError(
          `Plugin "${plugin.name}" conflicts with "${installed.plugin.name}"`,
          {
            code: 'PLUGIN_CONFLICT',
            plugin: plugin.name,
            relatedPlugin: installed.plugin.name
          }
        )
      }
    }
  }

  findDependent(pluginName: string): string | undefined {
    for (const installed of this.values()) {
      if (installed.plugin.requires?.includes(pluginName)) {
        return installed.plugin.name
      }
    }

    return undefined
  }
}
