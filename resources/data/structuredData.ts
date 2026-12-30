import { PLANS } from '../../app/Billing/plans'
import { HOME_FAQS } from './home'

export function buildHomeStructuredData(siteUrl = 'https://querybird.org'): object[] {
  const pro = PLANS.find(p => p.id === 'standard')!
  return [
    {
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
      ],
    },
    {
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
    },
  ]
}
