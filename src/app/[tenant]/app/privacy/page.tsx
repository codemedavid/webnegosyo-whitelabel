import type { Metadata } from 'next'
import Link from 'next/link'
import { AppPageSection, AppPageShell, ContactLink } from '@/components/customer/app-pages/app-page-shell'
import { APP_PAGE_METADATA, loadAppPageContext } from '@/lib/app-store-listing/app-pages'
import { APP_PAGE_PATHS, COLLECTED_DATA, DELETION_FACTS, PRIVACY_CONTACT_EMAIL } from '@/lib/app-store-listing/privacy-facts'

interface PageProps {
  params: Promise<{ tenant: string }>
}

export const metadata: Metadata = { title: 'App privacy policy', ...APP_PAGE_METADATA }

/**
 * The privacy policy a store's customer app links to (App Store + Google Play).
 * Built from privacy-facts.ts, the same list both stores' privacy answers come
 * from. Store = the business (controller), WebNegosyo = runs the app for it.
 */
export default async function AppPrivacyPage({ params }: PageProps) {
  const { tenant } = await params
  const { app, storeName, contact } = await loadAppPageContext(tenant)

  return (
    <AppPageShell appName={app.displayName} storeName={storeName} title="Privacy policy" updated="13 November 2026">
      <AppPageSection title="Who we are">
        <p>
          {app.displayName} is the ordering app of {storeName}. {storeName} is the business you order from and decides how your
          orders are handled. WebNegosyo runs the app and its servers for {storeName} and handles your information only to do that.
        </p>
      </AppPageSection>

      <AppPageSection title="What the app collects">
        <ul className="space-y-3">
          {COLLECTED_DATA.map((item) => (
            <li key={item.id}>
              <span className="font-medium text-gray-900">{item.label}</span>
              {item.isOptional ? <span className="text-gray-500"> (optional)</span> : null}
              <br />
              <span>{item.use}</span>
            </li>
          ))}
        </ul>
      </AppPageSection>

      <AppPageSection title="What the app never does">
        <ul className="list-disc space-y-1 pl-5">
          <li>Show ads, or track you across other apps and websites.</li>
          <li>Sell your information.</li>
          <li>Read your location, contacts, photos or camera.</li>
          <li>Sell alcohol.</li>
        </ul>
      </AppPageSection>

      <AppPageSection title="Who sees your information">
        <ul className="list-disc space-y-1 pl-5">
          <li>{storeName} and its staff, to prepare and hand over your order.</li>
          <li>For a delivery, the courier {storeName} books gets your name, number and address so the rider can reach you.</li>
          <li>The companies that host the app and send sign-in codes by text, only to do that for us.</li>
        </ul>
        <p>Everything travels encrypted between your phone and our servers.</p>
      </AppPageSection>

      <AppPageSection title="How long it is kept">
        <p>Your app account is kept until you delete it. {DELETION_FACTS.kept[0]}</p>
      </AppPageSection>

      <AppPageSection title="Your choices and rights">
        <p>
          Delete your account in the app (Account, then Delete account) or{' '}
          <Link href={APP_PAGE_PATHS.deleteAccount} className="font-medium text-gray-900 underline underline-offset-2">
            on the web
          </Link>
          . Under the Philippine Data Privacy Act of 2012 you may also ask for a copy of your information, have it corrected or erased,
          and complain to the National Privacy Commission.
        </p>
      </AppPageSection>

      <AppPageSection title="Contact">
        <p>
          About an order:{' '}
          {contact.email || contact.phone ? (
            <>
              {storeName}
              {contact.email ? (
                <>
                  {' '}
                  at <ContactLink kind="email" value={contact.email} />
                </>
              ) : null}
              {contact.phone ? (
                <>
                  {contact.email ? ' or ' : ' at '}
                  <ContactLink kind="phone" value={contact.phone} />
                </>
              ) : null}
              .
            </>
          ) : (
            <>{storeName}, through the app.</>
          )}
        </p>
        <p>
          About your personal information: <ContactLink kind="email" value={PRIVACY_CONTACT_EMAIL} />.
        </p>
      </AppPageSection>
    </AppPageShell>
  )
}
