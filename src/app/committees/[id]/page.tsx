import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AnnouncementForm } from "@/components/announcement-form";
import { AnnouncementList } from "@/components/announcement-list";
import { Card } from "@/components/ui";
import { getCurrentUser } from "@/lib/auth";
import { getAnnouncements, getCommittee, getCommitteeAccess, getEditionCountries } from "@/lib/committee";
import { createClient } from "@/lib/supabase/server";

export async function generateMetadata({ params }: PageProps<"/committees/[id]">): Promise<Metadata> {
  const { id } = await params;
  const committee = await getCommittee(id);
  return { title: committee ? committee.name : "Committee" };
}

export default async function CommitteePage({ params }: PageProps<"/committees/[id]">) {
  const { id } = await params;
  const committee = await getCommittee(id);
  if (!committee) notFound();

  const user = await getCurrentUser();
  const supabase = await createClient();
  // RLS only returns seats, chairs and committee announcements to members of
  // this committee (secretariat, chairs, and its delegates and their advisors
  // once allocations are published).
  const [countries, access, { data: seats }, { data: chairs }, announcements] = await Promise.all([
    getEditionCountries(committee.edition_id),
    getCommitteeAccess(user, committee),
    user
      ? supabase.from("allocations").select("country_id, delegate_name, school_name, user_id").eq("committee_id", id)
      : Promise.resolve({ data: null }),
    user
      ? supabase.from("committee_chairs").select("id, full_name, email").eq("committee_id", id).order("created_at")
      : Promise.resolve({ data: null }),
    user ? getAnnouncements(committee.edition_id, { committeeId: id }) : Promise.resolve([]),
  ]);

  const committeeCountries = countries.filter((c) => c.committee_id === id);
  const seatByCountry = new Map((seats ?? []).map((s) => [s.country_id, s]));
  const mySeat = user ? seats?.find((s) => s.user_id === user.id) : undefined;
  const isMember = access.canPost || (seats?.length ?? 0) > 0;

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10">
      <Link href="/committees" className="text-sm text-muted hover:underline">
        ← All committees
      </Link>
      <div className="mt-2 mb-6">
        <p className="text-sm font-medium uppercase tracking-wide text-brand">{committee.abbreviation}</p>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{committee.name}</h1>
        {mySeat && (
          <p className="mt-2 inline-block rounded-full bg-brand/10 px-3 py-1 text-sm font-medium text-brand">
            You represent {committeeCountries.find((c) => c.id === mySeat.country_id)?.name}
          </p>
        )}
        {access.isChair && (
          <p className="mt-2 inline-block rounded-full bg-brand/10 px-3 py-1 text-sm font-medium text-brand">
            You chair this committee
          </p>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="flex flex-col gap-6">
          <Card>
            {committee.topics.length > 0 && (
              <>
                <h2 className="text-xs font-medium uppercase tracking-wide text-muted">Topics</h2>
                <ol className="mt-1 list-decimal pl-5 text-sm">
                  {committee.topics.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ol>
              </>
            )}
            {committee.description && <p className="mt-3 whitespace-pre-line text-sm text-muted">{committee.description}</p>}
            {committee.study_guide_url && (
              <a
                href={committee.study_guide_url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 inline-block text-sm font-medium text-brand hover:underline"
              >
                Download study guide →
              </a>
            )}
            {committee.topics.length === 0 && !committee.description && !committee.study_guide_url && (
              <p className="text-sm text-muted">More information about this committee will follow.</p>
            )}
          </Card>

          {isMember && (
            <section>
              <h2 className="mb-3 text-lg font-semibold">Announcements</h2>
              {access.canPost && (
                <Card className="mb-4">
                  <h3 className="mb-3 font-medium">Post to {committee.abbreviation}</h3>
                  <AnnouncementForm
                    key={announcements.length}
                    audiences={[{ value: `committee:${id}`, label: committee.abbreviation }]}
                  />
                </Card>
              )}
              <AnnouncementList
                announcements={announcements}
                showAudience={false}
                empty="No announcements for this committee yet."
                canDelete={(a) => access.isAdmin || a.created_by === user?.id}
                renderEdit={(a) =>
                  access.isAdmin || a.created_by === user?.id ? (
                    <AnnouncementForm
                      audiences={[{ value: `committee:${id}`, label: committee.abbreviation }]}
                      announcement={{ id: a.id, title: a.title, body: a.body, audience: `committee:${id}` }}
                    />
                  ) : null
                }
              />
            </section>
          )}
        </div>

        <div className="flex flex-col gap-6">
          {isMember && chairs && chairs.length > 0 && (
            <Card>
              <h2 className="font-semibold">Chairs</h2>
              <ul className="mt-2 flex flex-col gap-2 text-sm">
                {chairs.map((c) => (
                  <li key={c.id}>
                    <p className="font-medium">{c.full_name}</p>
                    <a href={`mailto:${c.email}`} className="text-brand hover:underline">
                      {c.email}
                    </a>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card className="p-0">
            <h2 className="border-b border-border px-4 py-3 font-semibold">
              {isMember ? "Delegates" : "Countries"}{" "}
              <span className="text-sm font-normal text-muted">({committeeCountries.length})</span>
            </h2>
            {committeeCountries.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted">The countries haven&apos;t been announced yet.</p>
            ) : (
              <ul className="divide-y divide-border">
                {committeeCountries.map((c) => {
                  const seat = seatByCountry.get(c.id);
                  return (
                    <li key={c.id} className="px-4 py-2 text-sm">
                      <p className="font-medium">
                        {c.name}
                        {seat && seat.user_id === user?.id && <span className="ml-1 text-brand">(you)</span>}
                      </p>
                      {isMember && (
                        <p className="text-muted">
                          {seat ? `${seat.delegate_name}${seat.school_name ? ` · ${seat.school_name}` : ""}` : "No delegate yet"}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </main>
  );
}
