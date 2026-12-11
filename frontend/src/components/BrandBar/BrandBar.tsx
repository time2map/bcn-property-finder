import { IconSearch } from '@tabler/icons-react'
import { useSearchStore } from '../../store/searchStore'
import { useTranslation } from 'react-i18next'
import { useShare } from '../../hooks/useShare'
import { PRIVACY_POLICY_URL } from '../../services/mapCredit'
import { BrandMenu } from './BrandMenu'

/**
 * Top-left brand mini-panel: the time2map agency mark (coral, links to time2map.com) + the page
 * heading "Barcelona livability map" as the single <h1> with the small time2map privacy policy link and "Cookie settings" under it,
 * a search button that opens the search field under it (044) and a Share button (TODO-053). Glass style: see
 * .app-brand / .top-panel.
 * On a phone it is only the first-visit header; after the onboarding the search pill takes over (TODO-062).
 */
export function BrandBar() {
  const searchOpen = useSearchStore((s) => s.open)
  const setSearchOpen = useSearchStore((s) => s.setOpen)
  const { t } = useTranslation()
  const { t: tl } = useTranslation('legal')
  const { share, message } = useShare()

  return (
    <div className="app-brand">
      <a
        className="brand-link"
        href="https://time2map.com"
        target="_blank"
        rel="noopener noreferrer"
        title={t('brand.visit')}
      >
        <img
          className="brand-mark"
          src={`${import.meta.env.BASE_URL}time2map-mark.svg`}
          alt="time2map"
        />
      </a>
      <div className="brand-text">
        <h1 className="app-title" title={t('brand.title')}>{t('brand.short')}</h1>
        <div className="brand-legal">
          <a className="legal-link" href={PRIVACY_POLICY_URL} target="_blank" rel="noopener">{tl('credit.privacy')} ↗︎</a>
          {/* reopens the cookie banner of time2map.com/embed/consent.js (see index.html) */}
          <button type="button" className="legal-link" data-consent-open>{tl('credit.cookies')}</button>
        </div>
      </div>
      <button
        type="button"
        className="brand-search"
        aria-label={t('brand.search')}
        aria-expanded={searchOpen}
        aria-pressed={searchOpen}
        onClick={() => setSearchOpen(!searchOpen)}
      >
        <IconSearch size={18} stroke={2} />
      </button>
      <BrandMenu onShare={share} />
      {message && <div className="share-toast" role="status">{message}</div>}
    </div>
  )
}
