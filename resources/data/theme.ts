/**
 * Tiny progressive site scripts for querybird.org.
 * Kept in TypeScript data (not inline template script blocks) so the home page
 * itself contains zero `<script>` tags and never hydrates.
 */
function compactScript(src: string): string {
  return src
    .split('\n')
    .map(line => line.replace(/^\s*\/\/.*$/, '').trim())
    .filter(Boolean)
    .join('\n')
}

export const siteEarlyThemeScript = compactScript(`(() => {
  try {
    const saved = localStorage.getItem('qb-site-theme')
    if (saved === 'light' || saved === 'dark')
      document.documentElement.setAttribute('data-theme', saved)
  }
  catch {}
})()`)

export const siteBootScript = compactScript(`(() => {
  const root = document.documentElement
  const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null
  const isDark = () => {
    const attr = root.getAttribute('data-theme')
    return attr === 'dark' || (!attr && Boolean(mq && mq.matches))
  }

  // Mark active nav link for accessibility
  const path = location.pathname.replace(/\\/$/, '') || '/'
  document.querySelectorAll('.site-nav a[href]').forEach((a) => {
    const href = (a.getAttribute('href') || '').replace(/\\/$/, '') || '/'
    if (href === path || (href !== '/' && path.startsWith(href + '/')))
      a.setAttribute('aria-current', 'page')
  })

  // Desktop-only scroll-reveal header on home hero
  const hero = document.querySelector('.home-hero')
  if (hero && typeof IntersectionObserver !== 'undefined') {
    root.setAttribute('data-home-nav', 'ready')
    root.setAttribute('data-home-nav-visible', 'false')
    const observer = new IntersectionObserver((entries) => {
      const visible = entries[0] && entries[0].isIntersecting ? 'false' : 'true'
      root.setAttribute('data-home-nav-visible', visible)
    }, { threshold: 0.05 })
    observer.observe(hero)
  }

  // Theme switch with OS dark-mode awareness + persistence
  const btn = document.getElementById('qb-site-theme')
  const syncThemeBtn = () => {
    if (!btn) return
    const dark = isDark()
    btn.setAttribute('aria-pressed', dark ? 'true' : 'false')
    btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme')
    const label = btn.querySelector('[data-theme-label]')
    if (label) label.textContent = dark ? 'Light' : 'Dark'
  }
  syncThemeBtn()
  if (btn) {
    btn.addEventListener('click', () => {
      const next = isDark() ? 'light' : 'dark'
      root.setAttribute('data-theme', next)
      try { localStorage.setItem('qb-site-theme', next) } catch {}
      syncThemeBtn()
    })
  }

  // Progressive engine request form submission (never dumps raw JSON in the browser)
  document.querySelectorAll('[data-qb-engine-request-form]').forEach((form) => {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault()
      const status = form.querySelector('[data-qb-form-status]')
      const submitBtn = form.querySelector('button[type="submit"]')
      const fd = new FormData(form)
      const payload = {
        engine: String(fd.get('engine') || '').trim(),
        email: String(fd.get('email') || '').trim(),
        note: String(fd.get('note') || '').trim(),
      }
      if (submitBtn) submitBtn.disabled = true
      if (status) {
        status.textContent = 'Sending request...'
        status.setAttribute('data-tone', 'info')
      }
      try {
        const res = await fetch('/api/engine-requests', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'accept': 'application/json' },
          body: JSON.stringify(payload),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          if (status) {
            status.textContent = data.error || 'Could not record that request. Check your engine name and email.'
            status.setAttribute('data-tone', 'error')
          }
        }
        else {
          if (status) {
            status.textContent = data.duplicate
              ? 'We already have your request for ' + payload.engine + ' and updated your note.'
              : 'Request recorded for ' + payload.engine + '. We will notify ' + payload.email + ' when it ships.'
            status.setAttribute('data-tone', 'ok')
          }
          form.reset()
        }
      }
      catch {
        if (status) {
          status.textContent = 'Network error while submitting your request. Please try again.'
          status.setAttribute('data-tone', 'error')
        }
      }
      if (submitBtn) submitBtn.disabled = false
    })
  })

  // Progressive license key format helper on /account
  document.querySelectorAll('[data-qb-license-checker]').forEach((form) => {
    form.addEventListener('submit', (ev) => {
      ev.preventDefault()
      const input = form.querySelector('input[name="licenseKey"]')
      const out = form.querySelector('[data-qb-license-result]')
      const val = String(input && input.value || '').trim().toUpperCase()
      if (!out) return
      if (/^QBPRO-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(val)) {
        out.textContent = 'Valid QueryBird Pro key format (2 devices, 12 months of updates). Paste it into QueryBird Settings -> License.'
        out.setAttribute('data-tone', 'ok')
      }
      else if (/^QBLIFE-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(val)) {
        out.textContent = 'Valid QueryBird Lifetime key format (4 devices, lifetime updates). Paste it into QueryBird Settings -> License.'
        out.setAttribute('data-tone', 'ok')
      }
      else {
        out.textContent = 'Key should match QBPRO-XXXX-XXXX-XXXX or QBLIFE-XXXX-XXXX-XXXX.'
        out.setAttribute('data-tone', 'error')
      }
    })
  })

  // Highlight matching OS download card on /download
  const ua = navigator.userAgent || ''
  const detected = /Mac/i.test(ua) ? 'macos' : /Win/i.test(ua) ? 'windows' : /Linux/i.test(ua) ? 'linux' : ''
  if (detected) {
    document.querySelectorAll('[data-qb-platform]').forEach((el) => {
      if (el.getAttribute('data-qb-platform') === detected) {
        el.setAttribute('data-recommended', 'true')
        const tag = el.querySelector('[data-qb-platform-badge]')
        if (tag) tag.textContent = 'Detected for this computer'
      }
    })
  }
})()`)
