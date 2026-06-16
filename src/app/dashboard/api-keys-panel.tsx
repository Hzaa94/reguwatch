"use client";

import { useState } from "react";

export interface KeyRow {
  id: string;
  name: string;
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export function ApiKeysPanel({ initialKeys }: { initialKeys: KeyRow[] }) {
  const [keys, setKeys] = useState<KeyRow[]>(initialKeys);
  const [name, setName] = useState("");
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function createKey() {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create key");
        return;
      }
      setCreatedKey(data.key);
      setKeys((prev) => [
        {
          id: data.id,
          name: data.name,
          key_prefix: data.key_prefix,
          created_at: data.created_at,
          last_used_at: null,
          revoked_at: null,
        },
        ...prev,
      ]);
      setName("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function revokeKey(id: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/keys?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "Failed to revoke key");
        return;
      }
      setKeys((prev) =>
        prev.map((k) =>
          k.id === id ? { ...k, revoked_at: new Date().toISOString() } : k,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <h2 className="text-xl font-semibold">API keys</h2>

      <div className="flex gap-2">
        <input
          className="flex-1 rounded border border-gray-300 px-3 py-2 text-sm"
          placeholder="Key name (e.g. 'compliance-bot')"
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={busy}
        />
        <button
          className="rounded bg-black px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          onClick={createKey}
          disabled={busy || !name.trim()}
        >
          Create key
        </button>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      {createdKey && (
        <div className="rounded border border-amber-300 bg-amber-50 p-3 text-sm">
          <p className="font-medium text-amber-900">
            Copy this key now — it won&apos;t be shown again:
          </p>
          <code className="mt-1 block break-all rounded bg-white p-2 font-mono text-xs">
            {createdKey}
          </code>
        </div>
      )}

      <ul className="divide-y divide-gray-200 rounded border border-gray-200">
        {keys.length === 0 && (
          <li className="p-3 text-sm text-gray-500">No keys yet.</li>
        )}
        {keys.map((k) => (
          <li
            key={k.id}
            className="flex items-center justify-between gap-3 p-3 text-sm"
          >
            <div>
              <span className="font-medium">{k.name}</span>{" "}
              <code className="font-mono text-xs text-gray-500">
                {k.key_prefix}…
              </code>
              {k.revoked_at && (
                <span className="ml-2 rounded bg-gray-200 px-1.5 py-0.5 text-xs text-gray-600">
                  revoked
                </span>
              )}
            </div>
            {!k.revoked_at && (
              <button
                className="text-xs text-red-600 hover:underline disabled:opacity-50"
                onClick={() => revokeKey(k.id)}
                disabled={busy}
              >
                Revoke
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
