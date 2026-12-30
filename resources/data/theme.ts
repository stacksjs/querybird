/**
 * Tiny progressive scroll-nav + theme-toggle hook for querybird.org.
 * Lives in TypeScript data (not inline template code) so marketing templates
 * never trigger client hydration and never reference `document.*` directly.
 */
export const siteBootScript = `(() => {
  const root = document.documentElement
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
  const btn = document.getElementById('qb-site-theme')
  if (btn) {
    btn.addEventListener('click', () => {
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'
      root.setAttribute('data-theme', next)
    })
  }
})()`
