import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { Card, PageHeader } from "@/components/ui";
import { requireAdminPage } from "@/lib/admin";
import { getEditionCountries } from "@/lib/committee";
import { getCommittees } from "@/lib/edition";
import { createClient } from "@/lib/supabase/server";
import { removeAllCountries, removeChair, removeCountry } from "../../actions";
import { AddChairForm, AddCountriesForm } from "./forms";

export const metadata: Metadata = { title: "Committee · Admin" };

export default async function AdminCommitteePage({ params }: PageProps<"/admin/committees/[id]">) {
  const { id } = await params;
  const { edition } = await requireAdminPage();
  const committees = await getCommittees(edition.id);
  const committee = committees.find((c) => c.id === id);
  if (!committee) notFound();

  const supabase = await createClient();
  const [allCountries, { data: chairs }, { data: allocations }] = await Promise.all([
    getEditionCountries(edition.id),
    supabase.from("committee_chairs").select("*").eq("committee_id", id).order("created_at"),
    supabase.from("allocations").select("country_id, delegate_name, school_name").eq("committee_id", id),
  ]);

  const countries = allCountries.filter((c) => c.committee_id === id);
  const seatByCountry = new Map((allocations ?? []).map((a) => [a.country_id, a]));
  const taken = countries.filter((c) => seatByCountry.has(c.id)).length;
  const otherCommittees = committees
    .filter((c) => c.id !== id && allCountries.some((x) => x.committee_id === c.id))
    .map((c) => ({ id: c.id, label: `${c.abbreviation} · ${c.name}` }));

  return (
    <main>
      <Link href="/admin/committees" className="text-sm text-muted hover:underline">
        ← All committees
      </Link>
      <PageHeader
        title={committee.name}
        description={`${committee.abbreviation} · ${countries.length} ${countries.length === 1 ? "country" : "countries"} · ${taken} assigned`}
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <section>
          <h2 className="mb-3 text-lg font-semibold">Countries</h2>
          {countries.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-5 text-sm text-muted">
              No countries yet. Add the countries that are represented in this committee.
            </p>
          ) : (
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
              {countries.map((c) => {
                const seat = seatByCountry.get(c.id);
                return (
                  <li key={c.id} className="flex items-center justify-between gap-3 px-4 py-2">
                    <div className="min-w-0">
                      <p className="font-medium">{c.name}</p>
                      <p className="truncate text-sm text-muted">
                        {seat ? `${seat.delegate_name}${seat.school_name ? ` · ${seat.school_name}` : ""}` : "Free"}
                      </p>
                    </div>
                    <form action={removeCountry}>
                      <input type="hidden" name="id" value={c.id} />
                      <ConfirmSubmit
                        variant="ghost"
                        className="h-8 px-2"
                        aria-label={`Remove ${c.name}`}
                        message={
                          seat
                            ? `Remove ${c.name}? ${seat.delegate_name} will lose this seat.`
                            : `Remove ${c.name} from ${committee.abbreviation}?`
                        }
                      >
                        Remove
                      </ConfirmSubmit>
                    </form>
                  </li>
                );
              })}
            </ul>
          )}
          {countries.length > 0 && (
            <form action={removeAllCountries} className="mt-3">
              <input type="hidden" name="committee_id" value={id} />
              <ConfirmSubmit
                variant="danger"
                message={`Remove all ${countries.length} countries from ${committee.abbreviation}?${taken > 0 ? ` ${taken} delegates will lose their seats.` : ""}`}
              >
                Remove all countries
              </ConfirmSubmit>
            </form>
          )}
        </section>

        <div className="flex flex-col gap-6">
          <Card>
            <AddCountriesForm committeeId={id} otherCommittees={otherCommittees} />
          </Card>

          <Card>
            <h2 className="font-semibold">Chairs</h2>
            <p className="mt-1 text-sm text-muted">
              Chairs sign in with this email. Delegates in the committee can see their chairs&apos; names and emails.
            </p>
            {chairs && chairs.length > 0 && (
              <ul className="mt-3 flex flex-col gap-2">
                {chairs.map((c) => (
                  <li key={c.id} className="flex items-start justify-between gap-2 rounded-md border border-border bg-background p-3">
                    <div className="min-w-0 text-sm">
                      <p className="font-medium">{c.full_name}</p>
                      <p className="truncate text-muted">{c.email}</p>
                      <p className="text-xs text-muted">{c.user_id ? "Has signed in" : "Hasn't signed in yet"}</p>
                    </div>
                    <form action={removeChair}>
                      <input type="hidden" name="id" value={c.id} />
                      <ConfirmSubmit
                        variant="ghost"
                        className="h-8 px-2"
                        message={`Remove ${c.full_name} as chair of ${committee.abbreviation}?`}
                      >
                        Remove
                      </ConfirmSubmit>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 border-t border-border pt-4">
              <AddChairForm key={chairs?.length ?? 0} committeeId={id} />
            </div>
          </Card>
        </div>
      </div>
    </main>
  );
}
