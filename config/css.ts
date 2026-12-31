import type { CssOptions } from '@stacksjs/ts-css/engine'
import { selectPreflight } from '@stacksjs/ts-css/engine'
import { INTERACTION_CSS, INTERACTION_SHORTCUTS } from '../resources/data/interaction-css'

/**
 * ts-css (utility CSS) - content globs, preflights and shortcuts for STX views.
 *
 * `satisfies` rather than a bare object: this was the one config file checked
 * against nothing, so a misspelled key sat here doing nothing at all. `minify`
 * in particular is read by the dev server and decides whether generated CSS is
 * whitespace-formatted, which is not something you notice by looking.
 *
 * @see https://github.com/stacksjs/ts-css
 */
export default {
  content: [
    './resources/**/*.{stx,html}',
    './storage/framework/defaults/resources/views/**/*.{stx,html}',
    './storage/framework/defaults/resources/components/**/*.{stx,html}',
    './node_modules/@stacksjs/error-handling/dist/views/**/*.{stx,html}',
  ],
  /*
   * One caret for every plain `<select>`, followed by the zero-specificity
   * interaction baseline (`--t-interactive`, focus rings, disabled hygiene,
   * reduced-motion split) shared across marketing and desktop views.
   */
  preflights: [
    selectPreflight,
    { getCSS: () => INTERACTION_CSS },
  ],
  shortcuts: INTERACTION_SHORTCUTS,
  minify: process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production',

  /*
   * Classes that only exist at runtime, so no file names them: an icon chosen
   * by a value in the database (`:class="library.icon"`), a colour built from a
   * string. The scanner reads class attributes, string literals in code and an
   * `i-...` icon named by any component prop (`<EmptyState icon="i-...">`), but
   * it cannot read a value it never sees. List those here and they are always
   * generated. Names only: patterns are not supported.
   */
  // safelist: ['i-hugeicons-note-01', 'i-hugeicons-folder-02'],
} satisfies CssOptions
