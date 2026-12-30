import { PLANS } from '../../app/Billing/plans'
import { productionOrigin } from '../../config/address'
import { HOME_FAQS } from './home'

export function buildAppStructuredData(siteUrl = productionOrigin()): object {
  const pro = PLANS.find(p => p.id === 'standard')!
  const lifetime = PLANS.find(p => p.id === 'lifetime')!
  return {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    'name': 'QueryBird',
    'applicationCategory': 'DeveloperApplication',
    'operatingSystem': 'macOS, Windows, Linux',
    'url': siteUrl,
    'description': 'Browse, query and edit eight databases. Open a Stacks project and its relations, rules and migrations come with it.',
    'offers': [
      {
        '@type': 'Offer',
        'name': 'Local',
        'price': '0',
        'priceCurrency': 'USD',
      },
      {
        '@type': 'Offer',
        'name': 'Pro',
        'price': String(pro.priceCents / 100),
        'priceCurrency': 'USD',
      },
      {
        '@type': 'Offer',
        'name': 'Lifetime',
        'price': String(lifetime.priceCents / 100),
        'priceCurrency': 'USD',
      },
    ],
  }
}

export function buildFaqStructuredData(): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    'mainEntity': HOME_FAQS.map(item => ({
      '@type': 'Question',
      'name': item.question,
      'acceptedAnswer': {
        '@type': 'Answer',
        'text': item.answer,
      },
    })),
  }
}

export function buildHomeStructuredData(siteUrl = productionOrigin()): object[] {
  return [buildAppStructuredData(siteUrl), buildFaqStructuredData()]
}

const STRUCTURED_JSON_CACHE = new Map<string, string>()

/** Cached JSON-LD string per (origin, includeFaqs) so layout rendering avoids repeated serialization. */
export function getStructuredDataJson(siteUrl = productionOrigin(), includeFaqs = false): string {
  const key = `${siteUrl}|${includeFaqs ? '1' : '0'}`
  let json = STRUCTURED_JSON_CACHE.get(key)
  if (!json) {
    json = JSON.stringify(includeFaqs ? [buildAppStructuredData(siteUrl), buildFaqStructuredData()] : [buildAppStructuredData(siteUrl)])
    STRUCTURED_JSON_CACHE.set(key, json)
  }
  return json
}
