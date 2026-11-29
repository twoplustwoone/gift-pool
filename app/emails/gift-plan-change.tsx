import * as E from '@react-email/components';

type GiftPlanChangeEmailProps = {
  appName: string;
  // The same sentence the bell shows, rendered by the notification renderer.
  message: string;
  url: string;
  buttonLabel: string;
  managePreferencesUrl: string;
};

export function GiftPlanChangeEmail({
  appName,
  message,
  url,
  buttonLabel,
  managePreferencesUrl,
}: Readonly<GiftPlanChangeEmailProps>) {
  return (
    <E.Html lang="en" dir="ltr">
      <E.Container>
        <E.Text style={{ fontSize: '18px', lineHeight: '28px' }}>
          {message}
        </E.Text>
        <E.Button
          href={url}
          style={{
            backgroundColor: '#0f172a',
            color: '#ffffff',
            padding: '12px 24px',
            borderRadius: '9999px',
            display: 'inline-block',
            textDecoration: 'none',
            fontWeight: 600,
          }}
        >
          {buttonLabel}
        </E.Button>
        <E.Text
          style={{ marginTop: '32px', fontSize: '12px', color: '#64748b' }}
        >
          You are receiving this email because you turned on email for changes
          to gifts you're planning on {appName}. You can update your preferences
          at any time.
        </E.Text>
        <E.Link
          href={managePreferencesUrl}
          style={{ fontSize: '12px', color: '#0f172a' }}
        >
          Manage notification preferences
        </E.Link>
      </E.Container>
    </E.Html>
  );
}
