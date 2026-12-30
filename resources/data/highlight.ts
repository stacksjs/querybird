/** Server-side syntax highlighters for SQL, TypeScript models, and buddy CLI commands. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function highlightSql(sql: string): string {
  const escaped = escapeHtml(sql)
  return escaped.replace(
    /('(?:[^']|'')*')|(\b(?:SELECT|FROM|WHERE|AND|OR|ORDER|BY|LIMIT|OFFSET|UPDATE|SET|DELETE|INSERT|INTO|VALUES|BEGIN|COMMIT|ROLLBACK|ALTER|TABLE|ADD|COLUMN|CREATE|INDEX|ON|NULL|IS|NOT|IN|AS|JOIN|LEFT|INNER|COUNT|TEXT|INTEGER|PRIMARY|KEY)\b)|(\b\d+(?:\.\d+)?\b)|(--[^\n]*)/gi,
    (match, str, kw, num, com) => {
      if (str) return `<span class="tok-str">${str}</span>`
      if (kw) return `<span class="tok-kw">${kw}</span>`
      if (num) return `<span class="tok-num">${num}</span>`
      if (com) return `<span class="tok-com">${com}</span>`
      return match
    },
  )
}

export function highlightTs(code: string): string {
  const escaped = escapeHtml(code)
  return escaped.replace(
    /(\/\/[^\n]*)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|(\b(?:import|export|default|const|from|true|false|null|return)\b)|(\b(?:defineModel|schema|Order|Customer)\b)|(\b\d+(?:\.\d+)?\b)/g,
    (match, com, str, kw, fn, num) => {
      if (com) return `<span class="tok-com">${com}</span>`
      if (str) return `<span class="tok-str">${str}</span>`
      if (kw) return `<span class="tok-kw">${kw}</span>`
      if (fn) return `<span class="tok-fn">${fn}</span>`
      if (num) return `<span class="tok-num">${num}</span>`
      return match
    },
  )
}

export function highlightCli(command: string): string {
  const escaped = escapeHtml(command)
  return escaped.replace(
    /^(\S+)|(\s--?[a-z0-9-]+)|(\s[a-z]+:[a-z-]+)|('(?:[^']*)'|"(?:[^"]*)")/gi,
    (match, bin, flag, sub, str) => {
      if (bin) return `<span class="tok-cmd">${bin}</span>`
      if (flag) return `<span class="tok-flag">${flag}</span>`
      if (sub) return `<span class="tok-fn">${sub}</span>`
      if (str) return `<span class="tok-str">${str}</span>`
      return match
    },
  )
}
