import { type Password, type User } from '@prisma/client';
import * as Sentry from '@sentry/react-router';
import bcrypt from 'bcryptjs';
import { redirect } from 'react-router';
import { prisma } from './db.server.ts';
import { LEGAL_DOCUMENT_TYPE } from './legal.ts';
import { combineHeaders } from './misc.tsx';
import { getRoutePath } from './route-url.ts';
import { safeRedirectPath } from './safe-redirect.server.ts';
import { authSessionStorage } from './session.server.ts';

export const SESSION_EXPIRATION_TIME = 1000 * 60 * 60 * 24 * 30;
export const getSessionExpirationDate = () =>
  new Date(Date.now() + SESSION_EXPIRATION_TIME);

export const sessionKey = 'sessionId';

export async function getUserId(request: Request) {
  const authSession = await authSessionStorage.getSession(
    request.headers.get('cookie'),
  );
  const sessionId = authSession.get(sessionKey);
  if (!sessionId) return null;
  const session = await prisma.session.findUnique({
    select: { user: { select: { id: true } } },
    where: { id: sessionId, expirationDate: { gt: new Date() } },
  });
  if (!session?.user) {
    throw redirect('/', {
      headers: {
        'set-cookie': await authSessionStorage.destroySession(authSession),
      },
    });
  }
  // Per-request: Sentry's isolation scope is forked for each incoming
  // request (guarded by sentry-isolation.server.test.ts), so this can't tag
  // another user's concurrent errors. Opaque id only — no email or name.
  Sentry.setUser({ id: session.user.id });
  return session.user.id;
}

export async function requireUserId(
  request: Request,
  { redirectTo }: { redirectTo?: string | null } = {},
) {
  const userId = await getUserId(request);
  if (!userId) {
    // getRoutePath, not request.url: on a client-side navigation this is a
    // single-fetch `.data` request, and sending the user back to that URL
    // after login breaks the app (GIFTPOOL-UI-37).
    redirectTo =
      redirectTo === null ? null : (redirectTo ?? getRoutePath(request.url));
    const loginParams = redirectTo ? new URLSearchParams({ redirectTo }) : null;
    const loginRedirect = ['/login', loginParams?.toString()]
      .filter(Boolean)
      .join('?');
    throw redirect(loginRedirect);
  }
  return userId;
}

export async function requireAnonymous(request: Request) {
  const userId = await getUserId(request);
  if (userId) {
    throw redirect('/');
  }
}

export async function login({
  username,
  password,
}: {
  username: User['username'];
  password: string;
}) {
  const user = await verifyUserPassword({ username }, password);
  if (!user) return null;
  const session = await prisma.session.create({
    select: { id: true, expirationDate: true, userId: true },
    data: {
      expirationDate: getSessionExpirationDate(),
      userId: user.id,
    },
  });
  return session;
}

export async function resetUserPassword({
  username,
  password,
}: {
  username: User['username'];
  password: string;
}) {
  const hashedPassword = await getPasswordHash(password);
  return prisma.user.update({
    where: { username },
    data: {
      password: {
        update: {
          hash: hashedPassword,
        },
      },
    },
  });
}

export async function signup({
  email,
  username,
  password,
  name,
  consent,
}: {
  email: User['email'];
  username: User['username'];
  name: User['name'];
  password: string;
  consent: {
    version: string;
    ageAffirmed: boolean;
    ipAddress?: string | null;
  };
}) {
  const hashedPassword = await getPasswordHash(password);

  // The consent row is created as a nested write under the user, so it lands in
  // the same transaction as user creation — an account can never exist without
  // its acceptance record.
  const session = await prisma.session.create({
    data: {
      expirationDate: getSessionExpirationDate(),
      user: {
        create: {
          email: email.toLowerCase(),
          username: username.toLowerCase(),
          name,
          roles: { connect: { name: 'user' } },
          password: {
            create: {
              hash: hashedPassword,
            },
          },
          consents: {
            create: {
              documentType: LEGAL_DOCUMENT_TYPE,
              version: consent.version,
              ageAffirmed: consent.ageAffirmed,
              ipAddress: consent.ipAddress ?? null,
            },
          },
        },
      },
    },
    select: { id: true, expirationDate: true, userId: true },
  });

  return session;
}

export async function logout(
  {
    request,
    redirectTo = '/',
  }: {
    request: Request;
    redirectTo?: string;
  },
  responseInit?: ResponseInit,
) {
  const authSession = await authSessionStorage.getSession(
    request.headers.get('cookie'),
  );
  const sessionId = authSession.get(sessionKey);
  // if this fails, we still need to delete the session from the user's browser
  // and it doesn't do any harm staying in the db anyway.
  if (sessionId) {
    // the .catch is important because that's what triggers the query.
    // learn more about PrismaPromise: https://www.prisma.io/docs/orm/reference/prisma-client-reference#prismapromise-behavior
    prisma.session.deleteMany({ where: { id: sessionId } }).catch(() => {});
  }
  throw redirect(safeRedirectPath(redirectTo), {
    ...responseInit,
    headers: combineHeaders(
      { 'set-cookie': await authSessionStorage.destroySession(authSession) },
      responseInit?.headers,
    ),
  });
}

export async function getPasswordHash(password: string) {
  const hash = await bcrypt.hash(password, 10);
  return hash;
}

export async function verifyUserPassword(
  where: Pick<User, 'username'> | Pick<User, 'id'>,
  password: Password['hash'],
) {
  const userWithPassword = await prisma.user.findUnique({
    where,
    select: { id: true, password: { select: { hash: true } } },
  });

  if (!userWithPassword || !userWithPassword.password) {
    return null;
  }

  const isValid = await bcrypt.compare(
    password,
    userWithPassword.password.hash,
  );

  if (!isValid) {
    return null;
  }

  return { id: userWithPassword.id };
}
