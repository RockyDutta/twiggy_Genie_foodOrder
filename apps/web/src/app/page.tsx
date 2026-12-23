'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getProfile, getStoredToken, type UserProfile } from '@/lib/api';

export default function HomePage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    getProfile()
      .then((u) => setUser(u))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-stone-200 bg-white p-8 shadow-sm">
        <h1 className="text-3xl font-bold tracking-tight text-stone-900">
          Order food safely with Twiggy + Genie
        </h1>
        <p className="mt-2 max-w-2xl text-stone-600">
          Your dietary profile, allergens, and budget are enforced deterministically on the
          server across 6 cities.
        </p>

        {!loading && user ? (
          <div className="mt-6 rounded-xl border border-brand-100 bg-brand-50 p-5">
            <p className="text-sm font-medium text-brand-700">Signed in as {user.email}</p>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-stone-500">City</dt>
                <dd className="font-semibold text-stone-900">{user.city}</dd>
              </div>
              <div>
                <dt className="text-stone-500">Diet</dt>
                <dd className="font-semibold capitalize text-stone-900">{user.diet}</dd>
              </div>
              <div>
                <dt className="text-stone-500">Budget</dt>
                <dd className="font-semibold text-stone-900">
                  {user.defaultBudget != null ? `₹${user.defaultBudget}` : 'Not set'}
                </dd>
              </div>
              <div>
                <dt className="text-stone-500">Allergens</dt>
                <dd className="font-semibold text-stone-900">
                  {user.allergens.length > 0 ? user.allergens.join(', ') : 'None'}
                </dd>
              </div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link
                href="/chat"
                className="inline-flex rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600"
              >
                Open Genie Chat
              </Link>
              <Link
                href="/profile"
                className="inline-flex rounded-lg border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-800 hover:bg-stone-100"
              >
                Edit profile
              </Link>
            </div>
          </div>
        ) : (
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/signup"
              className="rounded-lg bg-brand-500 px-5 py-2.5 text-sm font-medium text-white hover:bg-brand-600"
            >
              Create account
            </Link>
            <Link
              href="/login"
              className="rounded-lg border border-stone-300 bg-white px-5 py-2.5 text-sm font-medium text-stone-800 hover:bg-stone-100"
            >
              Log in
            </Link>
          </div>
        )}
      </section>
    </div>
  );
}
