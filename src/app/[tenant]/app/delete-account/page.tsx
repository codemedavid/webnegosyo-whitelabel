import type { Metadata } from 'next'
import { AppPageSection, AppPageShell, ContactLink } from '@/components/customer/app-pages/app-page-shell'
import { APP_PAGE_METADATA, loadAppPageContext } from '@/lib/app-store-listing/app-pages'
import { DELETION_FACTS, PRIVACY_CONTACT_EMAIL } from '@/lib/app-store-listing/privacy-facts'
import { DeleteAccountForm } from './delete-account-form'

interface PageProps {
  params: Promise<{ tenant: string }>
}

export const metadata: Metadata = { title: 'Delete your app account', ...APP_PAGE_METADATA }

/**
 * Google Play requires a web page where a customer can delete the account
 * without the app. Same sign-in (texted code) and the same delete as the
 * app's Account tab: it calls the app's own routes as this store's app.
 */
export default async function AppDeleteAccountPage({ params }: PageProps) {
  const { tenant } = await params
  const { app, storeName } = await loadAppPageContext(tenant)

  return (
    <AppPageShell appName={app.displayName} storeName={storeName} title="Delete your account">
      <AppPageSection title="What is deleted">
        <ul className="list-disc space-y-1 pl-5">
          {DELETION_FACTS.removed.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className="text-gray-600">{DELETION_FACTS.kept[0]}</p>
      </AppPageSection>

      <AppPageSection title="Delete it now">
        <p>Sign in with the mobile number you use in {app.displayName}. We text you a code to make sure it is yours.</p>
        <DeleteAccountForm applicationId={app.applicationId} isPaused={app.status === 'paused'} />
      </AppPageSection>

      <AppPageSection title="Can't sign in?">
        <p>
          Email <ContactLink kind="email" value={PRIVACY_CONTACT_EMAIL} /> from any address with the store&apos;s name ({storeName}) and your
          mobile number. We confirm by email once the account is deleted.
        </p>
      </AppPageSection>
    </AppPageShell>
  )
}
