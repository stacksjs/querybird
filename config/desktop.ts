import type { DesktopConfig } from '@stacksjs/types'
import { productionOrigin } from './address'

/**
 * QueryBird as a desktop app: a compiled agent on this computer and a Craft
 * window pointed at it, the same on macOS, Windows and Linux.
 */
export default {
  webview: {
    appName: 'QueryBird',
    appId: 'org.querybird.app',
    publisher: 'Stacks.js, Inc.',
    description: 'A database app that understands your Stacks models.',
    homepage: productionOrigin(),
    // 1024 pixels square; the build makes each platform's icon (.icns/.ico/.png) from it.
    icon: 'resources/brand/app-icon.png',
    window: {
      width: 1360,
      height: 860,
      // The sidebar runs to the top edge, with the window buttons over it.
      titlebarHidden: true,
      frameAutosave: 'querybird-main',
      // On a Mac the app stays in the Dock when its last window closes. Windows and Linux quit.
      keepRunning: true,
      // One store for every window, or a second one opens without the session.
      // Craft paints the material; the page draws its own sidebar button.
      arguments: ['--persistent-storage', '--web-window-material', '--no-web-chrome-controls'],
    },
    agent: {
      runtime: 'home',
      entry: 'app/Desktop/Agent.ts',
      // Every open database runs outside the app, so a query can be stopped and cannot take the window with it.
      processes: { engine: 'app/Desktop/Engine.ts' },
      views: 'resources/desktop',
      // The library first: the framework's dashboard has components with the same names.
      components: ['resources/components', 'node_modules/@stacksjs/components/src/ui'],
      appRoutes: true,
      config: true,
      publicPaths: ['/api/desktop/mcp'],
      database: { filename: 'querybird.sqlite', migrations: 'database/desktop' },
    },
    urlSchemes: ['querybird'],
    appStore: {
      teamId: '3JJRNQW6B7',
      bundleId: 'com.stacksjs.querybird',
      testflightGroups: ['Internal Testers'],
      testers: ['chris@stacksjs.com', 'chrisbreuer93@gmail.com'],
    },
    macos: {
      minimumSystemVersion: '13.0',
      category: 'public.app-category.developer-tools',
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
        NSHumanReadableCopyright: 'QueryBird. MIT licensed.',
      },
    },
    linux: { categories: ['Development', 'Database'] },
  },
} satisfies DesktopConfig
