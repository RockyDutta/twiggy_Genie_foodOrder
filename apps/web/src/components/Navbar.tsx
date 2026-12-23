'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { clearStoredToken, getStoredToken } from '@/lib/api';

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const [hasToken, setHasToken] = useState(false);

  useEffect(() => {
    setHasToken(Boolean(getStoredToken()));
  }, [pathname]);

  function handleLogout() {
    clearStoredToken();
    setHasToken(false);
    router.push('/login');
  }

  return (
    <header className="border-b border-stone-200 bg-white">
      <div className="mx-auto flex max-w-4xl items-center justify-between px-4 py-3">
        <Link href="/" className="flex items-center gap-2 font-semibold text-stone-900">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-brand-500 text-sm font-bold text-white">
            T
          </span>
          <span>Twiggy + Genie</span>
        </Link>

        <nav className="flex items-center gap-4 text-sm font-medium">
          {hasToken ? (
            <>
              <Link
                href="/chat"
                className={
                  pathname === '/chat'
                    ? 'text-brand-600'
                    : 'text-stone-600 hover:text-stone-900'
                }
              >
                Chat
              </Link>
              <Link
                href="/profile"
                className={
                  pathname === '/profile'
                    ? 'text-brand-600'
                    : 'text-stone-600 hover:text-stone-900'
                }
              >
                Profile
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-lg border border-stone-300 px-3 py-1.5 text-stone-700 hover:bg-stone-100"
              >
                Log out
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className={
                  pathname === '/login'
                    ? 'text-brand-600'
                    : 'text-stone-600 hover:text-stone-900'
                }
              >
                Log in
              </Link>
              <Link
                href="/signup"
                className="rounded-lg bg-brand-500 px-3 py-1.5 text-white hover:bg-brand-600"
              >
                Sign up
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
