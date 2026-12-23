'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import {
  ApiError,
  CITIES,
  COMMON_ALLERGENS,
  DIET_OPTIONS,
  getProfile,
  getStoredToken,
  updateProfile,
  type DietProfile,
  type UserProfile,
} from '@/lib/api';

export default function ProfilePage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [diet, setDiet] = useState<DietProfile>('veg');
  const [selectedAllergens, setSelectedAllergens] = useState<string[]>([]);
  const [customAllergens, setCustomAllergens] = useState('');
  const [budget, setBudget] = useState('');
  const [city, setCity] = useState<string>(CITIES[0]);
  const [address, setAddress] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!getStoredToken()) {
      setLoading(false);
      return;
    }

    getProfile()
      .then((profile) => {
        setUser(profile);
        setDiet(profile.diet);
        const common = profile.allergens.filter((a) =>
          (COMMON_ALLERGENS as readonly string[]).includes(a),
        );
        const custom = profile.allergens.filter(
          (a) => !(COMMON_ALLERGENS as readonly string[]).includes(a),
        );
        setSelectedAllergens(common);
        setCustomAllergens(custom.join(', '));
        setBudget(profile.defaultBudget != null ? String(profile.defaultBudget) : '');
        setCity(profile.city);
        setAddress(profile.address ?? '');
      })
      .catch((err) => {
        if (err instanceof ApiError) {
          setError(err.message);
        } else {
          setError('Failed to load profile.');
        }
      })
      .finally(() => setLoading(false));
  }, []);

  function toggleAllergen(allergen: string) {
    setSelectedAllergens((prev) =>
      prev.includes(allergen) ? prev.filter((a) => a !== allergen) : [...prev, allergen],
    );
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSavedMessage(null);
    setSaving(true);

    try {
      const extras = customAllergens
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const allergens = Array.from(new Set([...selectedAllergens, ...extras]));
      const defaultBudget = budget.trim() ? Number.parseInt(budget.trim(), 10) : null;
      if (defaultBudget !== null && (!Number.isFinite(defaultBudget) || defaultBudget < 0)) {
        setError('Budget must be a non-negative integer.');
        setSaving(false);
        return;
      }

      const updated = await updateProfile({
        diet,
        allergens,
        defaultBudget,
        city,
        address: address.trim() || null,
      });
      setUser(updated);
      setSavedMessage('Profile saved.');
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Failed to update profile.');
      }
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-stone-200 bg-white p-8 text-sm text-stone-500">
        Loading profile…
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-stone-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-bold text-stone-900">Sign in required</h1>
        <p className="mt-2 text-sm text-stone-600">
          {error ?? 'Please log in to view and edit your profile.'}
        </p>
        <div className="mt-5 flex justify-center gap-3">
          <Link
            href="/login"
            className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600"
          >
            Log in
          </Link>
          <Link
            href="/signup"
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
          >
            Sign up
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-xl rounded-2xl border border-stone-200 bg-white p-6 shadow-sm sm:p-8">
      <h1 className="text-2xl font-bold text-stone-900">Your Profile</h1>
      <p className="mt-1 text-sm text-stone-600">{user.email}</p>

      {error && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {savedMessage && (
        <div
          role="status"
          className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
        >
          {savedMessage}
        </div>
      )}

      <form onSubmit={handleSave} className="mt-6 space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="city" className="block text-sm font-medium text-stone-700">
              City
            </label>
            <select
              id="city"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
            >
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="budget" className="block text-sm font-medium text-stone-700">
              Default budget (₹)
            </label>
            <input
              id="budget"
              type="number"
              min={0}
              step={1}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
              className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
              placeholder="Not set"
            />
          </div>
        </div>

        <div>
          <span className="block text-sm font-medium text-stone-700">Dietary profile</span>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {DIET_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setDiet(opt.value)}
                className={`rounded-lg border p-3 text-left text-sm transition ${
                  diet === opt.value
                    ? 'border-brand-500 bg-brand-50 text-brand-700'
                    : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-50'
                }`}
              >
                <div className="font-semibold">{opt.label}</div>
                <div className="text-xs text-stone-500">{opt.desc}</div>
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="block text-sm font-medium text-stone-700">Allergens</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {COMMON_ALLERGENS.map((allergen) => {
              const active = selectedAllergens.includes(allergen);
              return (
                <button
                  key={allergen}
                  type="button"
                  onClick={() => toggleAllergen(allergen)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                    active
                      ? 'border-red-500 bg-red-50 text-red-700'
                      : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50'
                  }`}
                >
                  {allergen.replace('_', ' ')}
                </button>
              );
            })}
          </div>
          <input
            type="text"
            value={customAllergens}
            onChange={(e) => setCustomAllergens(e.target.value)}
            placeholder="Other allergens (comma-separated)"
            className="mt-2 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
          />
        </div>

        <div>
          <label htmlFor="address" className="block text-sm font-medium text-stone-700">
            Delivery address
          </label>
          <input
            id="address"
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500"
            placeholder="Enter your delivery address"
          />
        </div>

        <button
          type="submit"
          disabled={saving}
          className="w-full rounded-lg bg-brand-500 py-2.5 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </form>
    </div>
  );
}
