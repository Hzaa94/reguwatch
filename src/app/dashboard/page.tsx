import { revalidatePath } from "next/cache";
import { createClient, createServiceClient } from "@/lib/supabase/server";
import { ApiKeysPanel, type KeyRow } from "./api-keys-panel";
import { SignInForm } from "./sign-in-form";

export const dynamic = "force-dynamic";

interface PendingRow {
  id: string;
  title: string;
  document_type: string;
  obligation_type: string;
  summary: string;
  source_url: string;
  published_date: string | null;
  effective_date: string | null;
  affected_entity_types: string[] | null;
  obligations: unknown[] | null;
}

/**
 * Review a pending record. Approving sets `since_cursor = now()` so the record
 * surfaces to agents polling `/api/updates?since=` from this moment — without
 * this bump, an agent whose cursor already passed the ingest time would never
 * see it.
 */
async function reviewAction(formData: FormData) {
  "use server";
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!id || (status !== "approved" && status !== "rejected")) return;

  const supabase = createServiceClient();
  const patch: Record<string, unknown> = { review_status: status };
  if (status === "approved") patch.since_cursor = new Date().toISOString();

  await supabase.from("regulatory_updates").update(patch).eq("id", id);
  revalidatePath("/dashboard");
}

export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return (
      <main className="mx-auto max-w-2xl p-8">
        <h1 className="text-2xl font-bold">ReguWatch</h1>
        <p className="mt-4 text-gray-600">
          Sign in to access the control panel.
        </p>
        <SignInForm />
      </main>
    );
  }

  const service = createServiceClient();

  const { data: pendingData } = await service
    .from("regulatory_updates")
    .select(
      "id, title, document_type, obligation_type, summary, source_url, published_date, effective_date, affected_entity_types, obligations",
    )
    .eq("review_status", "pending")
    .order("published_date", { ascending: false, nullsFirst: false })
    .limit(50);

  const { data: keysData } = await service
    .from("api_keys")
    .select("id, name, key_prefix, created_at, last_used_at, revoked_at")
    .order("created_at", { ascending: false });

  const pending = (pendingData ?? []) as PendingRow[];
  const keys = (keysData ?? []) as KeyRow[];

  return (
    <main className="mx-auto max-w-4xl space-y-10 p-8">
      <header>
        <h1 className="text-2xl font-bold">ReguWatch control panel</h1>
        <p className="text-sm text-gray-500">Signed in as {user.email}</p>
      </header>

      <section className="space-y-4">
        <h2 className="text-xl font-semibold">
          Pending review{" "}
          <span className="text-sm font-normal text-gray-500">
            ({pending.length})
          </span>
        </h2>

        {pending.length === 0 && (
          <p className="text-sm text-gray-500">Nothing awaiting review.</p>
        )}

        <ul className="space-y-4">
          {pending.map((row) => (
            <li
              key={row.id}
              className="rounded border border-gray-200 p-4 space-y-2"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <a
                    href={row.source_url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-medium hover:underline"
                  >
                    {row.title}
                  </a>
                  <div className="mt-1 flex flex-wrap gap-2 text-xs text-gray-500">
                    <span className="rounded bg-gray-100 px-1.5 py-0.5">
                      {row.document_type}
                    </span>
                    <span className="rounded bg-gray-100 px-1.5 py-0.5">
                      {row.obligation_type}
                    </span>
                    <span>{(row.obligations ?? []).length} obligations</span>
                    {row.effective_date && (
                      <span>effective {row.effective_date}</span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  <form action={reviewAction}>
                    <input type="hidden" name="id" value={row.id} />
                    <input type="hidden" name="status" value="approved" />
                    <button className="rounded bg-green-600 px-3 py-1.5 text-sm font-medium text-white">
                      Approve
                    </button>
                  </form>
                  <form action={reviewAction}>
                    <input type="hidden" name="id" value={row.id} />
                    <input type="hidden" name="status" value="rejected" />
                    <button className="rounded border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700">
                      Reject
                    </button>
                  </form>
                </div>
              </div>
              <p className="text-sm text-gray-700">{row.summary}</p>
              {row.affected_entity_types &&
                row.affected_entity_types.length > 0 && (
                  <p className="text-xs text-gray-500">
                    Affects: {row.affected_entity_types.join(", ")}
                  </p>
                )}
            </li>
          ))}
        </ul>
      </section>

      <ApiKeysPanel initialKeys={keys} />
    </main>
  );
}
