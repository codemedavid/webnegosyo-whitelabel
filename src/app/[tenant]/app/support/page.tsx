import type { Metadata } from 'next'
import Link from 'next/link'
import { AppPageSection, AppPageShell, ContactLink } from '@/components/customer/app-pages/app-page-shell'
import { APP_PAGE_METADATA, loadAppPageContext } from '@/lib/app-store-listing/app-pages'
import { APP_PAGE_PATHS, PRIVACY_CONTACT_EMAIL } from '@/lib/app-store-listing/privacy-facts'

interface PageProps {
  params: Promise<{ tenant: string }>
}

export const metadata: Metadata = { title: 'App support', ...APP_PAGE_METADATA }

/** The support page a store's customer app links to (App Store support URL). */
export default async function AppSupportPage({ params }: PageProps) {
  const { tenant } = await params
  const { app, storeName, contact } = await loadAppPageContext(tenant)
  const hasStoreContact = Boolean(contact.email || contact.phone)

  return (
    <AppPageShell appName={app.displayName} storeName={storeName} title="Help">
      <AppPageSection title="Questions about an order">
        <p>Open the order in the app (Order, then your order) to see where it is. To change or cancel it, contact {storeName}:</p>
        {hasStoreContact || contact.address ? (
          <ul className="space-y-1">
            {contact.phone ? (
              <li>
                Call or text <ContactLink kind="phone" value={contact.phone} />
              </li>
            ) : null}
            {contact.email ? (
              <li>
                Email <ContactLink kind="email" value={contact.email} />
              </li>
            ) : null}
            {contact.address ? <li>Visit {contact.address}</li> : null}
          </ul>
        ) : (
          <p>Use the contact details on the store&apos;s menu page.</p>
        )}
      </AppPageSection>

      <AppPageSection title="Signing in">
        <p>
          Enter your mobile number and the 6-digit code we text you. No code? Wait a minute and ask for a new one, and check that the
          number is right. There is no password to remember.
        </p>
      </AppPageSection>

      <AppPageSection title="Problems with the app">
        <p>
          Email <ContactLink kind="email" value={PRIVACY_CONTACT_EMAIL} /> with the app&apos;s name ({app.displayName}), your phone model and
          what happened.
        </p>
      </AppPageSection>

      <AppPageSection title="Your account">
        <p>
          <Link href={APP_PAGE_PATHS.privacy} className="font-medium text-gray-900 underline underline-offset-2">
            Privacy policy
          </Link>
          {' · '}
          <Link href={APP_PAGE_PATHS.deleteAccount} className="font-medium text-gray-900 underline underline-offset-2">
            Delete your account
          </Link>
        </p>
      </AppPageSection>
    </AppPageShell>
  )
}
